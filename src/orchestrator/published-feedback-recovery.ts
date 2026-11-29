import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { ProjectConfig } from "../config/config.js";
import type { GitClient } from "../git/git-client.js";
import { gitMutationRequestSchema } from "../git/git-mutation-request.js";
import type { GitHubClient } from "../github/github-client.js";
import { inspectPrimaryOpenCodeSession } from "../opencode/inspect-primary-session.js";
import type { CommandRunner } from "../process/command-runner.js";
import { ProjectRunAuthority } from "../task-session/project-run-authority.js";
import type { RunRecord } from "../task-session/run-record.js";
import {
  getLegacyPublishedGitHubReadRecoveryPhase,
  isLegacyFeedbackClassificationFailure,
  isLegacyPublishedGitHubCredentialFailure,
} from "../task-session/reconcile-task-session.js";
import { assertOwnedTaskWorktreePath } from "../task-session/run-task-session-implementation.js";
import { startupStopProofForExecution } from "../task-session/startup-stop-attestation.js";
import type { TaskExecutionRecord } from "../task-session/task-execution-record.js";
import { getTaskSessionSourceSnapshotIdentity } from "../task-session/source-snapshot.js";
import { TaskExecutionStore } from "../task-session/task-execution-store.js";
import { TaskMutationQueue } from "../task-session/task-mutation-queue.js";
import { assertTaskResourceProvenance, runTaskResources } from "../task-session/task-resources.js";
import type { TrelloCard } from "../trello/trello-client.js";
import { readPendingCommitState, readTrustedCommitState } from "./trusted-commit-state.js";
import { otherTaskWriterIsActive, readTerminalPrFence } from "../task-session/terminal-pr-fence.js";
import { parseTaskMutationBlock } from "./task-mutation-block-store.js";
import {
  readOwnedProcessInventory,
  processInventoryEntryStopped,
  journalProvesProcessNeverStarted,
} from "../task-session/owned-process-inventory.js";

export const publishedRecoveryWaitKey = "legacy-published-feedback-recovery-v1";
const publishedRecoveryWaitSchema = z.strictObject({
  reason: z.string(),
  retryAt: z.string().datetime(),
  taskRevision: z.number().int().optional(),
});

export function readPublishedRecoveryWait(run: RunRecord, task: TaskExecutionRecord) {
  const wait = publishedRecoveryWaitSchema
    .nullable()
    .parse(run.compatibility[publishedRecoveryWaitKey] ?? null);
  return wait && (wait.taskRevision === undefined || wait.taskRevision === task.revision)
    ? wait
    : null;
}

export const parsePublishedRecoveryWait = publishedRecoveryWaitSchema.parse;

export function getCommittedFeedbackPublicationCandidate(
  run: RunRecord,
  task: TaskExecutionRecord,
) {
  const feedback = task.feedbackRemediation;
  const parent = task.pullRequest?.headSha;
  if (
    run.checkpoint !== "publication" ||
    run.publicationState !== "open" ||
    (task.phase !== "publication" &&
      (task.phase !== "attention-required" ||
        task.recoveryAttentionReason !==
          "Partially published task has no unambiguous trusted commit/remote state")) ||
    feedback?.status !== "changed" ||
    !parent ||
    feedback.headSha !== parent ||
    !feedback.feedbackIds?.length ||
    task.feedbackCommitRecoveryAttemptEventId === feedback.operationId
  )
    return null;
  return { feedback, parent };
}

/** A stopped feedback writer may have made its exact local commit before GitHub
 * became unavailable. The published parent and the unpushed commit are distinct
 * authorities; neither is allowed to stand in for the other. */
export async function inspectCommittedFeedbackPublication(options: {
  project: ProjectConfig;
  authority: ProjectRunAuthority;
  card: TrelloCard;
  task: TaskExecutionRecord;
  git: GitClient;
  github: GitHubClient;
  commands: CommandRunner;
  signal: AbortSignal;
}) {
  const { project, authority, card, task, git, github, commands, signal } = options;
  const run = authority.store.assertCurrentLease(authority.ownerGeneration);
  const candidate = getCommittedFeedbackPublicationCandidate(run, task);
  if (!candidate) return null;
  const { feedback, parent } = candidate;
  const queue = new TaskMutationQueue(run.pinned.storageRoot, project, authority);
  const store = new TaskExecutionStore(run.pinned.storageRoot, project, authority);
  const ownsFailedRound = () => {
    const active = queue.getActive();
    return (
      active?.kind === "feedback" &&
      active.cardId === card.id &&
      active.projectId === project.id &&
      active.status === "failed" &&
      active.eventId === feedback.operationId &&
      active.operationKey === feedback.operationId
    );
  };
  if (!ownsFailedRound()) return null;
  const resources = runTaskResources(run);
  const commitSha = readTrustedCommitState(project, card.id)?.commitSha;
  if (!commitSha || commitSha === parent) return null;
  const externalHeadWaitKey = createHash("sha256")
    .update(`external-pr-head:${card.id}`)
    .digest("hex");
  const assertCheckpoint = () => {
    const current = authority.store.assertCurrentLease(authority.ownerGeneration);
    if (
      !ownsFailedRound() ||
      store.read(card.id)?.revision !== task.revision ||
      otherTaskWriterIsActive(authority) ||
      readTerminalPrFence(authority) ||
      current.pendingOperations.some((op) => !["completed", "cancelled"].includes(op.status)) ||
      authority
        .read(ProjectRunAuthority.mutationBlocksKey(project.id), parseTaskMutationBlock)
        ?.blockers.some(
          (blocker) =>
            blocker.key !== externalHeadWaitKey ||
            blocker.diagnostic !==
              "External PR head reconciliation awaits the existing mutation owner",
        )
    )
      throw new Error("Committed feedback recovery has unresolved execution or mutation ownership");
  };
  assertCheckpoint();
  const review = task.reviewRepair?.finalReview;
  if (
    run.cardId !== card.id ||
    task.cardId !== card.id ||
    task.projectId !== project.id ||
    resources.branch !== task.expectedBranch ||
    card.idList !== project.trello.workingListId ||
    run.expectedTrelloListId !== card.idList ||
    task.expectedTrelloListId !== card.idList ||
    task.feedbackCardMove ||
    task.externalHeadIntent ||
    !task.primarySessionId ||
    task.sessionCreationStatus !== "bound" ||
    task.reviewRepair?.cycleId !== `${task.operationKey}:feedback:${feedback.operationId}` ||
    !["passed", "exhausted"].includes(task.reviewRepair?.status ?? "") ||
    task.reviewRepair?.activePrimaryOperation ||
    !review ||
    Object.values(task.primaryOperations ?? {}).some(
      (op) =>
        ["intent", "dispatched", "ambiguous"].includes(op.status) ||
        (op.status === "failed" && op.retrySafe !== true),
    ) ||
    readPendingCommitState(project, card.id)
  )
    throw new Error("Committed feedback recovery does not match its Working review checkpoint");
  assertTaskResourceProvenance(run);
  assertOwnedTaskWorktreePath(project, resources.path);
  const executions = readOwnedProcessInventory(store, card.id);
  const ids = [
    task.setup?.executionId,
    task.sessionCreationExecutionId,
    ...Object.values(task.primaryOperations ?? {}).map((op) => op.processExecutionId),
  ].filter((id) => id !== undefined);
  if (!executions.size || ids.some((id) => !executions.has(id)))
    throw new Error("Committed feedback recovery lacks bound process evidence");
  for (const { file, metadata } of executions.values()) {
    if (
      !processInventoryEntryStopped(metadata) &&
      !journalProvesProcessNeverStarted(authority, metadata) &&
      !startupStopProofForExecution({ adopt: false, authority, task, file, metadata })
    )
      throw new Error(
        `Committed feedback recovery lacks stopped-process proof: ${path.relative(run.pinned.storageRoot, file)}`,
      );
  }
  const tree = await git.getCommitTreeSha(resources.path);
  const receipts = run.pendingOperations.filter((op) => {
    const mutation = op.mutation;
    if (
      op.status !== "completed" ||
      mutation?.intent.kind !== "git-commit" ||
      !mutation.observations.some((o) => o.outcome === "verified" && o.resourceId === commitSha)
    )
      return false;
    const intent = gitMutationRequestSchema.parse(
      JSON.parse(authority.store.readArtifact(mutation.intent.payloadId).toString("utf8")),
    );
    return (
      intent.route === "git-commit" &&
      intent.args.cwd === resources.path &&
      intent.args.branch === resources.branch &&
      intent.args.parent === parent &&
      intent.args.tree === tree
    );
  });
  const parents = await git.getCommitParentShas(resources.path);
  if (
    receipts.length !== 1 ||
    parents.length !== 1 ||
    parents[0] !== parent ||
    (await git.getHeadSha(resources.path)) !== commitSha ||
    (await git.getCurrentBranch(resources.path)) !== resources.branch ||
    (await git.getCommonGitDirectory(resources.path)) !==
      (await git.getCommonGitDirectory(run.pinned.repositoryPath)) ||
    (await git.getStatus(resources.path)).trim() !== "" ||
    (await git.getRebaseState(resources.path)) !== null ||
    (await git.getMergeHead(resources.path)) !== null ||
    (await getTaskSessionSourceSnapshotIdentity(git, resources.path)) !==
      review.reviewedContentIdentity ||
    (await inspectPrimaryOpenCodeSession({
      commands,
      cwd: resources.path,
      sessionId: task.primarySessionId,
      timeoutMilliseconds: 30_000,
      signal,
    })) !== "reachable"
  )
    throw new Error(
      "Committed feedback recovery could not verify the stopped session and exact reviewed commit",
    );
  const remote = await git.getRemoteBranchSha(
    run.pinned.repositoryPath,
    "origin",
    resources.branch,
    project,
  );
  const pr = await github.findPullRequestState({
    project,
    cwd: run.pinned.repositoryPath,
    repository: run.pinned.repository,
    headBranch: resources.branch,
    baseBranch: project.repository.defaultBranch,
  });
  const [owner, repository] = run.pinned.repository.toLowerCase().split("/");
  const alreadyPublished =
    remote === commitSha &&
    run.pendingOperations.some((op) => {
      const mutation = op.mutation;
      if (
        op.status !== "completed" ||
        mutation?.intent.kind !== "git-push" ||
        !mutation.observations.some(
          (observation) =>
            observation.outcome === "verified" && observation.resourceId === commitSha,
        )
      )
        return false;
      const intent = gitMutationRequestSchema.parse(
        JSON.parse(authority.store.readArtifact(mutation.intent.payloadId).toString("utf8")),
      );
      return (
        intent.route === "git-push" &&
        intent.args.cwd === resources.path &&
        intent.args.branch === resources.branch &&
        intent.args.sha === commitSha
      );
    });
  if (
    (remote !== parent && !alreadyPublished) ||
    !pr ||
    pr.state !== "OPEN" ||
    pr.mergedAt !== null ||
    pr.url !== task.pullRequest?.url ||
    pr.headRefOid !== (alreadyPublished ? commitSha : parent) ||
    pr.headRefName !== resources.branch ||
    pr.baseRefName !== project.repository.defaultBranch ||
    pr.headRepositoryOwner?.login.toLowerCase() !== owner ||
    pr.headRepository?.name.toLowerCase() !== repository
  )
    throw new Error(
      "Committed feedback recovery could not verify the original open PR and published parent",
    );
  signal.throwIfAborted();
  assertCheckpoint();
  return {
    commitSha,
    parent,
    alreadyPublished,
    resources,
    pullRequestUrl: pr.url,
    operationId: feedback.operationId,
  };
}

/** Narrow recovery for an idle, published read or classification failure. This does not
 * authorize resuming a failed mutation or an unknown writer. */
export async function inspectPublishedFeedbackRecovery(options: {
  project: ProjectConfig;
  authority: ProjectRunAuthority;
  card: TrelloCard;
  task: TaskExecutionRecord;
  git: GitClient;
  github: GitHubClient;
  commands: CommandRunner;
  signal: AbortSignal;
}) {
  const { project, authority, card, task, git, github, commands, signal } = options;
  authority.assertHeld();
  const run = authority.store.read();
  const phase = getLegacyPublishedGitHubReadRecoveryPhase(run, task);
  if (
    readTerminalPrFence(authority) ||
    !run ||
    card.id !== run.cardId ||
    !task.pullRequest ||
    !task.primarySessionId ||
    phase === null ||
    !(
      isLegacyFeedbackClassificationFailure(task) ||
      isLegacyPublishedGitHubCredentialFailure(run, task)
    )
  )
    throw new Error("Attempt is not an idle published feedback-classification checkpoint");
  if (
    card.idList !== project.trello.reviewListId ||
    (task.expectedTrelloListId !== undefined && task.expectedTrelloListId !== card.idList) ||
    task.feedbackCardMove !== undefined
  )
    throw new Error("Published feedback recovery requires the original Human Review membership");
  const queue = new TaskMutationQueue(run.pinned.storageRoot, project, authority);
  const hasMutationConflict = () =>
    task.externalHeadIntent !== undefined ||
    otherTaskWriterIsActive(authority) ||
    (authority.read(ProjectRunAuthority.mutationBlocksKey(project.id), parseTaskMutationBlock)
      ?.blockers.length ?? 0) > 0 ||
    queue.getActive() !== null ||
    queue
      .list()
      .some(
        (item) =>
          item.status === "queued" &&
          (item.cardId !== card.id ||
            item.kind === "terminal-pr" ||
            item.kind === "external-pr-head"),
      );
  if (hasMutationConflict())
    throw new Error("Published feedback recovery has conflicting mutation ownership");
  const resources = runTaskResources(run);
  if (
    !run.resources.some(
      (resource) => resource.kind === "worktree" && resource.path === resources.path,
    ) ||
    resources.branch !== task.expectedBranch
  )
    throw new Error("Published feedback recovery requires the recorded branch and worktree");
  assertTaskResourceProvenance(run);
  assertOwnedTaskWorktreePath(project, resources.path);
  const store = new TaskExecutionStore(run.pinned.storageRoot, project, authority);
  const executions = readOwnedProcessInventory(store, card.id);
  if (executions.size === 0)
    throw new Error("Published feedback recovery is missing process termination evidence");
  const boundIds = [
    task.setup?.executionId,
    task.sessionCreationExecutionId,
    ...Object.values(task.primaryOperations ?? {}).map((operation) => operation.processExecutionId),
  ].filter((id): id is string => id !== undefined);
  if (boundIds.some((id) => !executions.has(id)))
    throw new Error("Published feedback recovery lacks bound process evidence");
  for (const { file, metadata } of executions.values()) {
    if (
      !processInventoryEntryStopped(metadata) &&
      !journalProvesProcessNeverStarted(authority, metadata) &&
      !startupStopProofForExecution({
        adopt: false,
        authority,
        task,
        file,
        metadata,
      })
    )
      throw new Error(
        `Published feedback recovery lacks verified process termination; diagnostics: ${path.relative(run.pinned.storageRoot, file)}`,
      );
  }
  const head = task.pullRequest.headSha;
  if (
    !head ||
    readPendingCommitState(project, card.id) ||
    readTrustedCommitState(project, card.id)?.commitSha !== head ||
    (await git.getHeadSha(resources.path)) !== head
  )
    throw new Error(
      "Published feedback recovery trusted commit or local HEAD differs from the recorded PR head",
    );
  if (
    (await git.getCurrentBranch(resources.path)) !== resources.branch ||
    (await git.getCommonGitDirectory(resources.path)) !==
      (await git.getCommonGitDirectory(run.pinned.repositoryPath)) ||
    (await git.getRebaseState(resources.path)) !== null ||
    (await git.getMergeHead(resources.path)) !== null ||
    (await git.getStatus(resources.path)).trim() !== ""
  )
    throw new Error("Published feedback recovery requires the unchanged owned worktree and branch");
  if (
    (await git.getRemoteBranchSha(
      run.pinned.repositoryPath,
      "origin",
      resources.branch,
      project,
    )) !== head
  )
    throw new Error(
      "Published feedback recovery remote branch no longer matches the recorded PR head",
    );
  if (
    (await inspectPrimaryOpenCodeSession({
      commands,
      cwd: resources.path,
      sessionId: task.primarySessionId,
      timeoutMilliseconds: 30_000,
      signal,
    })) !== "reachable"
  )
    throw new Error("Published feedback recovery cannot verify the original primary session");
  const pr = await github.findPullRequestState({
    project,
    cwd: run.pinned.repositoryPath,
    repository: run.pinned.repository,
    headBranch: resources.branch,
    baseBranch: project.repository.defaultBranch,
  });
  const [owner, repository] = run.pinned.repository.toLowerCase().split("/");
  if (
    !pr ||
    pr.state !== "OPEN" ||
    pr.mergedAt !== null ||
    pr.url !== task.pullRequest.url ||
    Number(new URL(pr.url).pathname.split("/").at(-1)) !== task.pullRequest.number ||
    pr.headRefOid !== head ||
    pr.headRefName !== resources.branch ||
    pr.baseRefName !== project.repository.defaultBranch ||
    pr.headRepositoryOwner?.login.toLowerCase() !== owner ||
    pr.headRepository?.name.toLowerCase() !== repository
  )
    throw new Error(
      "Published feedback recovery cannot verify the recorded open PR and exact head",
    );
  signal.throwIfAborted();
  authority.assertHeld();
  if (
    store.read(card.id)?.revision !== task.revision ||
    getLegacyPublishedGitHubReadRecoveryPhase(authority.store.read(), task) !== phase ||
    hasMutationConflict() ||
    readTerminalPrFence(authority)
  )
    throw new Error("Published feedback recovery task or queue changed during inspection");
  return {
    attemptId: run.attemptId,
    cardId: card.id,
    branch: resources.branch,
    head,
    pullRequestUrl: task.pullRequest.url,
    phase,
  };
}

export function restorePublishedFeedbackCheckpoint(
  store: TaskExecutionStore,
  task: TaskExecutionRecord,
  phase: "ci" | "human-feedback",
): void {
  store.compareAndSwap(task.cardId, task.revision, {
    ...task,
    phase,
    recoveryAttentionReason: undefined,
    recoveryWait: undefined,
    revision: task.revision + 1,
    updatedAt: new Date(Math.max(Date.now(), Date.parse(task.updatedAt) + 1)).toISOString(),
  });
}
