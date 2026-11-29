import {
  isImplementationPreparation,
  withImplementationPreparationRecovery,
} from "../task-session/implementation-preparation-recovery.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import {
  PUBLICATION_WORKTREE_CHANGES_ERROR,
  canRecheckReviewedPublication,
  hasCompletedPublicationReview,
  isUncommittedPublicationCandidate,
} from "../task-session/uncommitted-publication-recovery.js";
import { taskResources, runTaskResources } from "../task-session/task-resources.js";
import path from "node:path";
import type { ProjectConfig } from "../config/config.js";
import {
  buildCardAttachmentPromptLines,
  type CardAttachmentPromptContext,
} from "../context/card-attachment-prompt.js";
import { buildPrimarySessionContext } from "../task-session/build-primary-session-context.js";
import type { GitClient } from "../git/git-client.js";
import { prepareWorktree } from "../git/prepare-worktree.js";
import type {
  CiCheckObservation,
  FailedCheckDiagnostic,
  GitHubClient,
  PullRequestState,
} from "../github/github-client.js";
import { establishCiCheckExpectations } from "../github/ci-check-expectations.js";
import { evaluateCiChecks } from "../github/evaluate-ci-checks.js";
import { getSessionLogPath } from "../logging/session-log.js";
import type { EmailNotifier } from "../notifications/email-notifier.js";
import {
  buildFailedEmail,
  enqueueNotification,
  notifyAttentionRequired,
  prepareAttentionNotification,
  notifyFailed,
} from "../notifications/email-notifier.js";
import type { OpenCodeClient } from "../opencode/opencode-client.js";
import { runBoundedCiReview } from "../task-session/run-bounded-ci-review.js";
import {
  inspectPublishedFeedbackRecovery,
  inspectCommittedFeedbackPublication,
  getCommittedFeedbackPublicationCandidate,
  parsePublishedRecoveryWait,
  publishedRecoveryWaitKey,
  readPublishedRecoveryWait,
  restorePublishedFeedbackCheckpoint,
} from "./published-feedback-recovery.js";
import {
  getLegacyPublishedGitHubReadRecoveryPhase,
  isLegacyFeedbackClassificationFailure,
  isLegacyPublishedGitHubCredentialFailure,
} from "../task-session/reconcile-task-session.js";
import { captureRepositorySnapshot, repositorySnapshotsEqual } from "../opencode/commit-result.js";
import {
  CommitMessageAdviceUnavailableError,
  CommitMessageRecoveryBlockedError,
  runTaskSessionCommitMessage,
} from "../task-session/run-task-session-commit-message.js";
import type { CommandRunner } from "../process/command-runner.js";
import {
  captureSetupEffects,
  assertSetupInventoryIdentity,
  runRepositorySetup,
} from "../process/run-setup.js";
import {
  buildSetupRelevancePrompt,
  getSetupTrackedDelta,
  resolveSetupCommitScope,
  type PersistedSetupDisposition,
} from "../process/setup-commit-scope.js";
import { OPERATION_RECOVERY_MAX_EXECUTIONS } from "../task-session/operation-recovery-policy.js";
import { PrimaryOperationExhaustedError } from "../task-session/primary-operation-ledger.js";
import {
  PrimaryOperationWaitingError,
  type PrimaryOperationEntry,
} from "../task-session/run-primary-operation.js";
import { type TrelloCard, type TrelloClient } from "../trello/trello-client.js";
import { NotificationPreparationError } from "../notifications/notification-outbox.js";
import { redactSecrets, sanitizeControlledText } from "../security/redact-secrets.js";
import { hasVerifiedWorkflowMove } from "./reconcile-workflow-mutations.js";
import { buildTaskSessionReviewRepairPrompt } from "../opencode/build-task-session-review-repair-prompt.js";
import {
  implementationReviewResultSchema,
  parseCachedImplementationReviewResult,
  type ImplementationReviewResult,
} from "../task-session/implementation-review-result.js";
import { buildTaskSessionCiRepairPrompt } from "../opencode/build-task-session-ci-repair-prompt.js";
import {
  inspectPrimaryOpenCodeSession,
  inspectUnboundOpenCodeSessions,
  readOpenCodeSessionInventory,
} from "../opencode/inspect-primary-session.js";
import {
  hasPendingSessionCreation,
  reconcileSessionCreation,
} from "../task-session/reconcile-session-creation.js";
import { PrimarySessionCreationExhaustedError } from "../task-session/primary-task-session.js";
import {
  runTaskPlanningOperation,
  TaskPlanningOperationError,
  TaskClarificationRequiredError,
} from "../task-session/run-task-planning.js";
import {
  runPlanVerification,
  PlanVerificationOperationError,
} from "../task-session/run-plan-verification.js";
import {
  runTaskSessionImplementation,
  assertOwnedTaskWorktreePath,
  TaskSessionImplementationWaitingError,
} from "../task-session/run-task-session-implementation.js";
import {
  hasLiveTaskSessionCheckEvidence,
  runTaskSessionValidation,
  restorePersistedTaskSessionQualityEvidence,
  type TaskSessionValidationResult,
} from "../task-session/run-task-session-validation.js";
import { runTaskSessionCoverage } from "../task-session/run-task-session-coverage.js";
import { runTaskSessionValidationWithRepairs } from "../task-session/run-task-session-validation-repairs.js";
import {
  runTaskSessionReview,
  TaskSessionReviewUnavailableError,
} from "../task-session/run-task-session-review.js";
import {
  carryReviewRepairIntoCiCorrection,
  createReviewRoundRunner,
  parsePrimaryReviewRepairOutcome,
  runTaskSessionReviewWithRepairs,
  TaskSessionReviewRepairError,
} from "../task-session/run-task-session-review-repairs.js";
import { runTaskSessionCiRepairs } from "../task-session/run-task-session-ci-repairs.js";
import {
  runTaskSessionFeedbackCycle,
  refreshCurrentTaskFeedback,
  feedbackOperationId,
  feedbackReplyOperationId,
  persistQualityEvidence,
} from "./run-task-session-feedback-cycle.js";
import { inspectPrimaryOperationEvidence } from "../task-session/inspect-primary-operation.js";
import {
  findOversizedReviewLaunches,
  isOversizedReviewRecoveryCandidate,
} from "../task-session/oversized-review-recovery.js";
import {
  oversizedReviewLaunchProof,
  oversizedReviewLaunchProofKey,
} from "../task-session/owned-process-inventory.js";
import { FeedbackLedgerStore } from "../task-session/feedback-ledger-store.js";
import { canReplyToFeedback } from "../task-session/feedback-ledger.js";
import {
  canResumeFailedFeedbackReview,
  canResumeFeedbackReviewRepair,
} from "../task-session/can-resume-failed-feedback-review.js";
import { canResumeCiReviewRepair } from "../task-session/can-resume-ci-review-repair.js";
import {
  decideHumanReviewPublication,
  decideValidatedHumanReviewPublication,
  type VerifiedPublicationDecisionInput,
} from "../task-session/verified-publication-decision.js";
import { TaskExecutionStore } from "../task-session/task-execution-store.js";
import { TaskPlanStore } from "../task-session/task-plan-store.js";
import {
  cardWithOriginalTaskScope,
  readTaskScope,
  retainOriginalTaskScope,
  retainedReviewScope,
  taskScopeCriterion,
} from "../task-session/task-scope.js";
import { TaskMutationQueue, type TaskMutationEvent } from "../task-session/task-mutation-queue.js";
import {
  reconcileTaskSession,
  expectedTaskTrelloList,
  persistTaskSessionContextWait,
  type TaskSessionRecoverySnapshot,
} from "../task-session/reconcile-task-session.js";
import {
  transitionTaskExecutionRecord,
  type TaskExecutionEvent,
} from "../task-session/task-execution-transition.js";
import {
  primaryOperationSchema,
  type TaskExecutionRecord,
} from "../task-session/task-execution-record.js";
import { runPrMaintenanceReview } from "../task-session/run-pr-maintenance-review.js";
import {
  getTaskSessionReadOnlyIdentity,
  getTaskSessionSourceSnapshotIdentity,
} from "../task-session/source-snapshot.js";
import { publishTaskSessionCard } from "./publish-task-session-card.js";
import { publishCard, type PreparedReviewPublication } from "./publish-card.js";
import {
  assertPrimarySessionReconstructionReadOnly,
  PrimarySessionReconstructionRequiredError,
  runWithPrimaryTaskSession,
} from "../task-session/primary-task-session.js";
import { observeTaskSessionReviewCards } from "./observe-task-session-review-cards.js";
import { reconcileExternalOpenPrHead } from "./reconcile-external-open-pr-head.js";
import { ciRepairEligibleForExternalHead } from "../task-session/ci-repair-event-id.js";
import {
  completeMergedTaskSessionPullRequest,
  returnClosedTaskSessionPullRequestToBacklog,
} from "./reconcile-terminal-task-session-pr.js";
import { getCardsForDiscovery } from "./trello-list-discovery.js";
import { isCardStartDateReached } from "./card-start-eligibility.js";
import { getWorkflowKind } from "./workflow-kind.js";
import {
  hasExhaustedRefinementSetup,
  RefinementSetupAmbiguousError,
  RefinementSetupFailedError,
} from "../refinement/run-refinement-setup.js";
import {
  refinementAnalysisFailure,
  refinementInputKey,
  refinementInputSchema,
} from "../refinement/refinement-input.js";
import {
  refinementCardFields,
  sameRefinementFields,
  guardRefinementFields,
} from "../refinement/refinement-card-guard.js";
import {
  refinementMutationSnapshotKey,
  refinementMutationSnapshotSchema,
} from "../refinement/refinement-mutation-snapshot.js";
import {
  refinementCompletionKey,
  refinementCompletionSchema,
} from "../refinement/refinement-completion.js";
import { runRefinementOperation } from "../refinement/refinement-operation.js";
import {
  canRetryUnclaimedRefinement,
  refinementRecoveryDue,
  withRefinementRecovery,
  withRefinementSourceFetchRecovery,
  RefinementRecoveryDeferredError,
} from "../refinement/refinement-recovery.js";
import {
  readRejectedCommitState,
  readTrustedCommitState,
  readPendingCommitState,
  recoverPendingTaskCommit,
} from "./trusted-commit-state.js";
import { logger } from "../logging/logger.js";
import { readTerminalPrFence, recordTerminalPrFence } from "../task-session/terminal-pr-fence.js";
import { prepareTerminalTaskSession } from "./prepare-terminal-task-session.js";
import { PrMaintenanceStore } from "../task-session/pr-maintenance-store.js";
import { maintainOutdatedPr, reconcileInterruptedPrMaintenance } from "./maintain-outdated-pr.js";
import { reconcileUnobservedTerminalPrEvents } from "./reconcile-unobserved-terminal-pr.js";
import { verifyMergedTaskPrHeadContinuity } from "./verify-merged-task-pr-head-continuity.js";
import { TaskMutationBlockStore } from "./task-mutation-block-store.js";
import { updateMaintenanceStatus } from "./maintenance-status.js";
import { refreshTaskSessionCiOutcome } from "./refresh-task-session-ci-outcome.js";
import { ciRepairEventId as getCiRepairEventId } from "../task-session/ci-repair-event-id.js";
import {
  reconcilePendingFeedbackCardMove,
  ensureFeedbackCardLocation,
  prepareFeedbackCardMove,
} from "./feedback-card-location.js";
import {
  findPrimaryRecoveryError,
  persistPrimaryOperationRecovery,
} from "../task-session/persist-primary-operation-recovery.js";
import { ProjectRunAuthority } from "../task-session/project-run-authority.js";
import { isShutdownCancellation } from "../runtime/shutdown-cancellation.js";
import {
  publicationQualityFacts,
  repairSummary,
  reviewConcernFacts,
  taskRepairFacts,
} from "./publication-quality-summary.js";
import {
  getProcessRuntime,
  isVerifiedStoppedExecution,
  isVerifiedSuccessfulExecution,
} from "../process/process-runtime.js";
import type { RunRecord } from "../task-session/run-record.js";
import { resumeInitialPublication, PublicationWaitingError } from "./initial-publication.js";

const lastLoggedCiState = new Map<string, string>();
const reportedMissingMaintenancePlans = new Set<string>();
const reportedDeferredMaintenance = new Set<string>();
const reportedLegacyAttentionRequired = new Set<string>();
const oversizedReviewRecheck = new Map<string, number>();

export interface RunTaskSessionWorkflowOptions {
  project: ProjectConfig & { contextRoot?: string };
  trello: TrelloClient;
  git: GitClient;
  github: GitHubClient;
  openCode: OpenCodeClient;
  commands: CommandRunner;
  signal: AbortSignal;
  retryIntervalMs?: number;
  emailNotifier?: EmailNotifier;
  prepareAttachmentContext: (card: TrelloCard) => Promise<CardAttachmentPromptContext | undefined>;
  processRefinement?: (
    card: TrelloCard,
    worktree: { path: string; branch: string },
  ) => Promise<void>;
  onHumanReviewCardsObserved?: (cardIds: string[]) => void;
  onHumanReviewCardLeft?: (cardId: string) => void;
}

function timestamp(record: TaskExecutionRecord): string {
  return new Date(Math.max(Date.now(), Date.parse(record.updatedAt) + 1)).toISOString();
}

function recoverableRefinementMutation(
  queue: TaskMutationQueue,
  authority: ProjectRunAuthority | undefined,
): TaskMutationEvent | null {
  const run = authority?.store.read();
  if (
    !authority ||
    run?.taskKind !== "refinement" ||
    !authority.read(refinementInputKey, refinementInputSchema.parse)
  )
    return null;
  const events = queue
    .list()
    .filter(
      (event) =>
        event.kind === "refinement" &&
        event.cardId === run.cardId &&
        ["queued", "active", "failed"].includes(event.status),
    );
  if (events.length > 1)
    throw new RefinementSetupAmbiguousError(
      "Multiple refinement recovery identities require reconciliation; no event was selected",
    );
  return events[0] ?? null;
}

async function completeRefinementAuthority(
  authority: ProjectRunAuthority | undefined,
  trello: TrelloClient,
  project: ProjectConfig,
  cardId: string,
): Promise<void> {
  if (!authority) return;
  await guardRefinementFields(trello, authority, "verify");
  const snapshot = authority.read(
    refinementMutationSnapshotKey,
    refinementMutationSnapshotSchema.parse,
  );
  const completion = authority.read(refinementCompletionKey, refinementCompletionSchema.parse);
  if (
    !snapshot?.reconciliation ||
    !sameRefinementFields(snapshot.reconciliation.verified, snapshot.intended) ||
    !completion?.verified ||
    !hasVerifiedWorkflowMove(authority, project.trello.backlogListId)
  )
    throw new RefinementSetupAmbiguousError(
      "Refinement full fields, completion comment and own Backlog move must be verified before release",
    );
  const observedAt = new Date().toISOString();
  const backlog = await trello.getCards(project.trello.backlogListId);
  const completedCard = backlog.find((card) => card.id === cardId);
  if (
    !completedCard ||
    !sameRefinementFields(refinementCardFields(completedCard), snapshot.intended)
  )
    throw new Error(`Refinement completion is not verified: ${cardId} was not observed in Backlog`);
  await guardRefinementFields(trello, authority, "verify");
  await authority.completeRefinement({
    observationId: `refinement:${cardId}:${observedAt}`,
    observedAt,
    trelloObservationId: `backlog-readback:${cardId}:${observedAt}`,
    trelloVerifiedAt: observedAt,
  });
}

async function finalizeRefinementSetupFailure(options: {
  authority: ProjectRunAuthority;
  queue: TaskMutationQueue;
  queueEventId: string;
  trello: TrelloClient;
  project: ProjectConfig;
  card: TrelloCard;
  reason: string;
  signal: AbortSignal;
  emailNotifier?: EmailNotifier;
}): Promise<void> {
  const { authority, queue, queueEventId, trello, project, card, signal } = options;
  const current = authority.store.assertCurrentLease(authority.ownerGeneration);
  if (current.taskKind !== "refinement" || current.cardId !== card.id)
    throw new Error("Setup failure does not match the canonical refinement attempt");
  if (current.lifecycle === "failed" && current.terminalEvidence?.prOutcome === "no-pr-failure") {
    const failed = await getCardsForDiscovery(
      trello,
      project.id,
      project.trello.failedListId,
      "Could not verify terminal refinement setup failure",
      signal,
    );
    if (!failed.some((candidate) => candidate.id === card.id))
      throw new Error("Canonical failed refinement is absent from Failed");
    if (queue.getActive()?.eventId === queueEventId) queue.complete(queueEventId);
    await authority.releaseVerifiedTerminal();
    return;
  }
  if (
    current.lifecycle !== "refinement" ||
    (!hasExhaustedRefinementSetup(authority, card.id) && !refinementAnalysisFailure(authority))
  )
    throw new Error("Refinement setup failure is not durably exhausted");
  const analysisFailure = refinementAnalysisFailure(authority);
  const verifyOriginalFields = async () => {
    if (!analysisFailure) return;
    const input = authority.read(refinementInputKey, refinementInputSchema.parse);
    const actual = await trello.getCard(card.id);
    if (!input || !sameRefinementFields(input.original, refinementCardFields(actual)))
      throw new RefinementSetupAmbiguousError(
        "Refinement failure has conflicting current fields; preserve human values and retain ownership",
      );
  };
  await verifyOriginalFields();
  const failed = await getCardsForDiscovery(
    trello,
    project.id,
    project.trello.failedListId,
    "Could not inspect Failed list before refinement setup failure finalization",
    signal,
  );
  const comment = [
    analysisFailure
      ? "Agent Orchestrator could not complete refinement."
      : "Agent Orchestrator failed during repository setup for refinement.",
    "",
    analysisFailure ? "Category: refinement" : "Category: repository setup",
    `Reason: ${(analysisFailure ?? options.reason).slice(0, 1_000)}`,
    "Worktree changes and process diagnostics have been preserved.",
    "To retry deliberately, move this card to Ready for Agent.",
  ].join("\n");
  await trello.addComment(card.id, comment);
  const notification = {
    project,
    card,
    category: analysisFailure ? "Refinement" : "Setup",
    reason: analysisFailure ?? options.reason,
  };
  if (options.emailNotifier && (options.emailNotifier.isEventEnabled?.("failed") ?? true))
    enqueueNotification(
      options.emailNotifier,
      project.id,
      "failed",
      card.url,
      buildFailedEmail(notification),
      {
        cardId: card.id,
        listId: project.trello.failedListId,
        boardId: project.trello.boardId,
      },
    );
  if (!failed.some((candidate) => candidate.id === card.id)) {
    const working = await getCardsForDiscovery(
      trello,
      project.id,
      project.trello.workingListId,
      "Could not verify Working before refinement setup failure finalization",
      signal,
    );
    if (!working.some((candidate) => candidate.id === card.id))
      throw new Error("Refinement setup failure card is in neither Working nor Failed");
    await trello.moveCard(card.id, project.trello.failedListId);
  }
  const confirmed = await getCardsForDiscovery(
    trello,
    project.id,
    project.trello.failedListId,
    "Could not verify Failed transition after refinement setup failure",
    signal,
  );
  if (!confirmed.some((candidate) => candidate.id === card.id))
    throw new Error("Trello did not confirm refinement setup failure in Failed");
  const observedAt = new Date().toISOString();
  await verifyOriginalFields();
  await authority.failRefinement({
    observationId: `refinement-setup-failed:${card.id}:${current.attemptId}`,
    observedAt,
    trelloObservationId: `trello-failed-readback:${card.id}:${observedAt}`,
    trelloVerifiedAt: observedAt,
  });
  await notifyFailed(
    options.emailNotifier,
    notification,
    logger.child({ projectId: project.id, cardId: card.id }),
  );
  queue.complete(queueEventId);
  await authority.releaseVerifiedTerminal();
}

function updateRecord(
  store: TaskExecutionStore,
  record: TaskExecutionRecord,
  update: Partial<TaskExecutionRecord>,
): TaskExecutionRecord {
  return store.compareAndSwap(record.cardId, record.revision, {
    ...record,
    ...update,
    revision: record.revision + 1,
    updatedAt: timestamp(record),
  });
}

export function isPlanningOutageSafeToSkip(operation: PrimaryOperationEntry | undefined): boolean {
  return (
    operation?.status === "failed" &&
    operation.retrySafe === true &&
    operation.accountedExecution === operation.executions &&
    operation.lastExecutionClassification === "dependency-outage" &&
    (operation.dependencyOutages ?? 0) >= OPERATION_RECOVERY_MAX_EXECUTIONS
  );
}

function event(record: TaskExecutionRecord, type: TaskExecutionEvent["type"]): TaskExecutionEvent {
  return {
    type,
    eventId: `${record.operationKey}:${type}`,
    projectId: record.projectId,
    cardId: record.cardId,
    operationKey: record.operationKey,
    occurredAt: timestamp(record),
  } as TaskExecutionEvent;
}

async function completeMergedTaskSession(options: {
  queue: TaskMutationQueue;
  mutationBlockStore: TaskMutationBlockStore;
  taskStore: TaskExecutionStore;
  trello: TrelloClient;
  git: GitClient;
  github: GitHubClient;
  project: ProjectConfig;
  card: TrelloCard;
  pullRequest: PullRequestState;
  signal: AbortSignal;
  emailNotifier?: EmailNotifier;
  completionComment?: string;
  releaseMutationEventId?: string;
  onMutationReleased?: () => void;
  preserveLegacyMaintenanceArtifacts?: boolean;
}): Promise<"completed" | "deferred"> {
  const { queue, taskStore, trello, git, project, card, pullRequest, signal } = options;
  const headSha = pullRequest.headRefOid;
  if (headSha === undefined) {
    throw new Error(`Merged pull request has no head identity for ${card.id}`);
  }
  const terminalEventId = `terminal-pr:${card.id}:MERGED:${headSha}`;
  const record = taskStore.read(card.id);
  if (record === null || record.pullRequest?.url !== pullRequest.url) {
    throw new Error(`Merged pull request has no matching task record for ${card.id}`);
  }
  const [owner, repository] = project.repository.github.split("/");
  if (
    pullRequest.state !== "MERGED" ||
    pullRequest.mergedAt === null ||
    pullRequest.baseRefName !== project.repository.defaultBranch ||
    pullRequest.headRefName !== taskResources(project, card.id).branch ||
    pullRequest.headRepository?.name.toLowerCase() !== repository?.toLowerCase() ||
    pullRequest.headRepositoryOwner?.login.toLowerCase() !== owner?.toLowerCase()
  ) {
    throw new Error(`Merged pull request identity is ambiguous for ${card.id}`);
  }
  const authority = ProjectRunAuthority.current(project.id);
  if (authority)
    recordTerminalPrFence(
      authority,
      record,
      pullRequest,
      queue.getActive()?.kind !== "terminal-pr" && queue.getActive() !== null,
      project.repository.defaultBranch,
    );
  let headContinuityVerified = false;
  try {
    await verifyMergedTaskPrHeadContinuity({
      github: options.github,
      project,
      cwd: project.repository.path,
      pullRequestNumber: record.pullRequest.number,
      recordedHeadSha: record.pullRequest.headSha!,
      mergedHeadSha: headSha,
    });
    headContinuityVerified = true;
  } catch {
    logger
      .child({ projectId: project.id, cardId: card.id })
      .info(
        "Merged-head continuity is unavailable; cleanup requires independent local publication evidence",
      );
  }
  const terminalEvent = queue.enqueue({
    projectId: project.id,
    cardId: card.id,
    eventId: terminalEventId,
    operationKey: `${record.operationKey}:MERGED:${headSha}`,
    kind: "terminal-pr",
    enqueuedAt: record.updatedAt,
  });
  const terminalPreparation = await prepareTerminalTaskSession({
    project,
    git,
    taskStore,
    queue,
    cardId: card.id,
    pullRequest,
    headContinuityVerified,
  });
  if (!terminalPreparation.ready) {
    const blocker = queue.getActive();
    if (
      options.mutationBlockStore.report(
        `terminal:${terminalEventId}`,
        `${terminalEventId}|${blocker?.eventId ?? "unknown"}|${blocker?.status ?? "unknown"}|execution-stop`,
        "Terminal release waits for verified stopped execution",
      )
    )
      logger
        .child({ projectId: project.id, cardId: card.id })
        .warn(
          "Deferred merged PR cleanup; execution stop or queue owner still requires reconciliation",
        );
    return "deferred";
  }
  if (terminalEvent.status === "completed" && record.phase === "done") {
    options.mutationBlockStore.resolve(`terminal:${terminalEventId}`);
    const evidence = await readRunTerminalEvidence({
      trello,
      project,
      card,
      pullRequestNumber: record.pullRequest.number,
      headSha,
      outcome: "merged",
    });
    const authority = ProjectRunAuthority.current(project.id);
    const run = authority?.store.read();
    if (authority && run && run.lifecycle !== "done") {
      const next = {
        ...record,
        recoveryWait: undefined,
        revision: record.revision + 1,
        updatedAt: timestamp(record),
      };
      await taskStore.compareAndSwap(card.id, record.revision, next, {
        event: "merged",
        evidence,
      });
    } else if (authority) {
      await authority.releaseVerifiedTerminal();
    }
    return "completed";
  }
  if (options.releaseMutationEventId !== undefined) {
    if (
      queue.getActive()?.eventId !== options.releaseMutationEventId &&
      !queue
        .list()
        .some(
          (event) =>
            event.eventId === options.releaseMutationEventId &&
            ["retired", "completed"].includes(event.status),
        )
    ) {
      throw new Error("Merged PR cannot release a mutation it does not own");
    }
    if (queue.ownsActive(options.releaseMutationEventId))
      queue.complete(options.releaseMutationEventId);
    options.onMutationReleased?.();
  }
  const mutation = queue.claimTerminalForReconciliation(terminalEventId);
  if (mutation === null || mutation.eventId !== terminalEventId) {
    const blocker = queue.getActive();
    const diagnostic = `Deferred merged PR cleanup; blocking mutation ${blocker?.eventId ?? "unknown"} (${blocker?.kind ?? "unknown"}, ${blocker?.status ?? "unknown"}) retains project queue ownership`;
    if (
      options.mutationBlockStore.report(
        `terminal:${terminalEventId}`,
        `${terminalEventId}|${blocker?.eventId ?? "unknown"}|${blocker?.kind ?? "unknown"}|${blocker?.status ?? "unknown"}`,
        diagnostic,
      )
    )
      logger.child({ projectId: project.id, cardId: card.id }).warn(diagnostic);
    return "deferred";
  }
  options.mutationBlockStore.resolve(`terminal:${terminalEventId}`);
  try {
    await completeMergedTaskSessionPullRequest({
      trello,
      git,
      github: options.github,
      project,
      card,
      pullRequest,
      ...(options.completionComment === undefined
        ? {}
        : { completionComment: options.completionComment }),
      ...(options.emailNotifier === undefined ? {} : { emailNotifier: options.emailNotifier }),
      signal,
      ...(terminalPreparation.preserveArtifacts ||
      options.preserveLegacyMaintenanceArtifacts ||
      hasExhaustedPublishedFeedbackCorrection(record)
        ? { preserveWorktree: true }
        : {}),
    });
    if (signal.aborted) {
      queue.fail(terminalEventId);
      return "deferred";
    }
    const latest = taskStore.read(card.id);
    if (latest === null || latest.pullRequest?.url !== pullRequest.url) {
      throw new Error(`Merged task record changed during cleanup for ${card.id}`);
    }
    let terminalProjection: TaskExecutionRecord;
    if (latest.phase !== "done") {
      if (latest.pullRequest?.url !== pullRequest.url) {
        throw new Error(
          `Cannot complete merged task ${card.id} without its active persisted PR identity`,
        );
      }
      terminalProjection = transitionTaskExecutionRecord(
        { ...latest, recoveryWait: undefined, reviewObservation: undefined },
        {
          type: "pull-request-merged",
          eventId: `${latest.operationKey}:pull-request-merged`,
          projectId: project.id,
          cardId: card.id,
          operationKey: latest.operationKey,
          occurredAt: timestamp(latest),
        },
      );
    } else {
      terminalProjection = {
        ...latest,
        recoveryWait: undefined,
        revision: latest.revision + 1,
        updatedAt: timestamp(latest),
      };
    }
    const evidence = await readRunTerminalEvidence({
      trello,
      project,
      card,
      pullRequestNumber: record.pullRequest.number,
      headSha,
      outcome: "merged",
    });
    if (ProjectRunAuthority.current(project.id))
      await taskStore.compareAndSwap(card.id, latest.revision, terminalProjection, {
        event: "merged",
        evidence,
      });
    else taskStore.compareAndSwap(card.id, latest.revision, terminalProjection);
    queue.complete(terminalEventId);
    logger
      .child({ projectId: project.id, cardId: card.id })
      .event("Merged task Done state verified and persisted");
    return "completed";
  } catch (error) {
    if (queue.ownsActive(terminalEventId)) queue.fail(terminalEventId);
    throw error;
  }
}

function hasExhaustedPublishedFeedbackCorrection(record: TaskExecutionRecord): boolean {
  const operationId = record.feedbackRemediation?.operationId;
  const operation = operationId === undefined ? undefined : record.primaryOperations?.[operationId];
  return (
    record.pullRequest !== undefined &&
    operation?.activity === "feedback-remediation" &&
    operation.status === "exhausted" &&
    (operation.failureExecutions ?? operation.executions) >= OPERATION_RECOVERY_MAX_EXECUTIONS
  );
}

async function readRunTerminalEvidence(options: {
  trello: TrelloClient;
  project: ProjectConfig;
  card: TrelloCard;
  pullRequestNumber: number;
  headSha: string;
  outcome: "merged" | "closed-unmerged";
}): Promise<NonNullable<RunRecord["terminalEvidence"]>> {
  const listId =
    options.outcome === "merged"
      ? options.project.trello.doneListId
      : options.project.trello.backlogListId;
  const observedAt = new Date().toISOString();
  const cards = await options.trello.getCards(listId);
  if (!cards.some((candidate) => candidate.id === options.card.id))
    throw new Error(
      `Terminal attempt state is not verified: ${options.card.id} was not observed in its destination list`,
    );
  return {
    prOutcome: options.outcome,
    prObservationId: `github-${options.outcome}:${options.pullRequestNumber}:${options.headSha}`,
    prVerifiedAt: observedAt,
    trelloListId: listId,
    trelloObservationId: `trello-${options.outcome}:${options.card.id}:${observedAt}`,
    trelloVerifiedAt: observedAt,
  };
}

async function persistClosedRunTerminal(
  taskStore: TaskExecutionStore,
  trello: TrelloClient,
  project: ProjectConfig,
  card: TrelloCard,
  record: TaskExecutionRecord,
  observedHeadSha: string,
): Promise<void> {
  if (!ProjectRunAuthority.current(project.id) || !record.pullRequest?.headSha) return;
  const evidence = await readRunTerminalEvidence({
    trello,
    project,
    card,
    pullRequestNumber: record.pullRequest.number,
    headSha: observedHeadSha,
    outcome: "closed-unmerged",
  });
  const latest = taskStore.read(card.id);
  if (!latest) throw new Error(`Task projection disappeared for ${card.id}`);
  await taskStore.compareAndSwap(
    card.id,
    latest.revision,
    {
      ...latest,
      recoveryWait: undefined,
      revision: latest.revision + 1,
      updatedAt: timestamp(latest),
    },
    { event: "closed-unmerged", evidence },
  );
}

function noPullRequestFailureEvidence(
  project: ProjectConfig,
  cardId: string,
  operationKey: string,
): NonNullable<RunRecord["terminalEvidence"]> {
  const observedAt = new Date().toISOString();
  return {
    prOutcome: "no-pr-failure",
    prObservationId: `no-pull-request:${operationKey}`,
    prVerifiedAt: observedAt,
    trelloListId: project.trello.failedListId,
    trelloObservationId: `trello-failed-readback:${cardId}:${observedAt}`,
    trelloVerifiedAt: observedAt,
  };
}

function commitMessageRunOptions(
  project: ProjectConfig,
  signal: AbortSignal,
  sessionLogPath: string,
) {
  return {
    taskEnvironment: project.taskEnvironment,
    model: project.opencode.commit.model,
    variant: project.opencode.commit.variant,
    timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
    signal,
    sessionLogPath,
    sessionLabel: "Task-session commit message",
  };
}

type PersistedQualityEvidence = NonNullable<
  TaskExecutionRecord["publicationQuality"]
>["validation"];

function isLegacySuccessfulQualityEvidence(evidence: PersistedQualityEvidence): boolean {
  return (
    evidence.status === undefined && evidence.exitCode === 0 && evidence.command.trim().length > 0
  );
}

function toPersistedQualityEvidence(result: TaskSessionValidationResult): PersistedQualityEvidence {
  return {
    ...(result.executionId === undefined ? {} : { executionId: result.executionId }),
    ...(result.environmentIdentity === undefined
      ? {}
      : { environmentIdentity: result.environmentIdentity }),
    command: result.command,
    startedAt: result.startedAt,
    completedAt: result.completedAt,
    exitCode: result.exitCode,
    status: result.status,
    diagnostic: result.diagnostic,
    contentIdentity: result.contentIdentity,
  };
}

function previousFindingIdsFromReview(value: unknown): string[] {
  if (
    typeof value !== "object" ||
    value === null ||
    !("previousFindingAssessments" in value) ||
    !Array.isArray(value.previousFindingAssessments)
  )
    return [];
  return value.previousFindingAssessments.flatMap((assessment) =>
    typeof assessment === "object" &&
    assessment !== null &&
    "findingId" in assessment &&
    typeof assessment.findingId === "string"
      ? [assessment.findingId]
      : [],
  );
}

function qualityEvidenceWasSuccessful(evidence: PersistedQualityEvidence): boolean {
  return (
    (evidence.status === "passed" && evidence.exitCode === 0) ||
    isLegacySuccessfulQualityEvidence(evidence)
  );
}

async function readTaskSessionRecoverySnapshot(options: {
  project: ProjectConfig;
  card: TrelloCard;
  record: TaskExecutionRecord;
  worktreePath: string;
  git: GitClient;
  github: GitHubClient;
  commands: CommandRunner;
  signal: AbortSignal;
}): Promise<TaskSessionRecoverySnapshot> {
  const { project, card, record, worktreePath, git, github, commands, signal } = options;
  const pullRequestLookup = {
    cwd: project.repository.path,
    repository: project.repository.github,
    headBranch: record.expectedBranch ?? `agent/${card.id}`,
    baseBranch: project.repository.defaultBranch,
    project,
  };
  const earlyPullRequest =
    record.phase === "publication" || record.pullRequest !== undefined
      ? await github.findPullRequestState(pullRequestLookup)
      : null;
  if (
    earlyPullRequest !== null &&
    (earlyPullRequest.state === "MERGED" || earlyPullRequest.state === "CLOSED")
  ) {
    const number = Number(new URL(earlyPullRequest.url).pathname.split("/").at(-1));
    return {
      primarySessionAccessible: null,
      worktreeExists: false,
      worktreeBranch: null,
      worktreeHeadSha: null,
      worktreeRebaseActive: false,
      trustedCommitSha: null,
      remoteBranchHeadSha: null,
      trelloListId: card.idList,
      pullRequest: {
        number,
        url: earlyPullRequest.url,
        headSha: earlyPullRequest.headRefOid ?? record.pullRequest?.headSha ?? "",
        state: earlyPullRequest.state,
      },
      ciEvaluation: null,
      feedbackHeadSha: null,
      uncertainReplyIds: [],
      reconciledReplyIds: [],
    };
  }
  const stat = fs.lstatSync(worktreePath, { throwIfNoEntry: false });
  const worktreeExists = stat !== undefined;
  const isDirectory = stat?.isDirectory() === true && !stat.isSymbolicLink();
  const worktreeBranch = isDirectory ? await git.getCurrentBranch(worktreePath) : null;
  const worktreeHeadSha = isDirectory ? await git.getHeadSha(worktreePath) : null;
  const worktreeRebaseActive = isDirectory
    ? (await git.getRebaseState(worktreePath)) !== null
    : false;
  if (isDirectory && (await git.getConflictedPaths(worktreePath)).length > 0)
    throw new Error("Owned task worktree has unresolved conflict paths");
  if (
    isDirectory &&
    record.phase === "publication" &&
    (await git.getStatus(worktreePath)).trim().length > 0 &&
    !(
      isUncommittedPublicationCandidate(record) && readTrustedCommitState(project, card.id) === null
    )
  )
    throw new Error(PUBLICATION_WORKTREE_CHANGES_ERROR);

  const headSha = record.pullRequest?.headSha;
  let trusted = readTrustedCommitState(project, card.id);
  const trustedExhaustedPublication =
    record.phase === "publication" &&
    (record.reviewRepair?.status === "exhausted" || record.reviewUnavailable !== undefined) &&
    trusted !== null &&
    worktreeHeadSha === trusted.commitSha &&
    isDirectory &&
    !worktreeRebaseActive &&
    (await git.getStatus(worktreePath)).trim().length === 0;
  const sessionId = record.primarySessionId;
  let primarySessionAccessible = trustedExhaustedPublication
    ? true
    : sessionId === undefined
      ? record.phase === "planning"
        ? true
        : null
      : !isDirectory
        ? null
        : await inspectPrimaryOpenCodeSession({
            commands,
            cwd: worktreePath,
            sessionId,
            signal,
            timeoutMilliseconds: 30_000,
          });

  const rejected = readRejectedCommitState(project, card.id);
  if (
    rejected !== null &&
    worktreeHeadSha !== null &&
    (worktreeHeadSha === rejected.commitSha ||
      (await git.isAncestor(worktreePath, rejected.commitSha, worktreeHeadSha)))
  ) {
    throw new Error("Task worktree HEAD descends from a rejected commit");
  }

  let pullRequest = null as TaskSessionRecoverySnapshot["pullRequest"];
  const actual = earlyPullRequest;
  if (record.phase === "publication" || record.pullRequest !== undefined) {
    if (actual !== null) {
      if (actual.headRefOid === undefined)
        throw new Error("Authoritative pull request has no observed head SHA");
      const number = Number(new URL(actual.url).pathname.split("/").at(-1));
      if (!Number.isSafeInteger(number) || number < 1)
        throw new Error("Authoritative pull request URL has an invalid number");
      pullRequest = {
        number,
        url: actual.url,
        headSha: actual.headRefOid,
        state: actual.state,
      };
    }
  }

  const authoritativeHead = pullRequest?.headSha ?? headSha;
  const ciObservation =
    (record.phase === "ci" || record.phase === "human-feedback") && authoritativeHead !== undefined
      ? await github.getCiObservations({
          cwd: project.repository.path,
          repository: project.repository.github,
          defaultBranch: project.repository.defaultBranch,
          headSha: authoritativeHead,
          ...(pullRequest === null ? {} : { pullRequestNumber: pullRequest.number }),
          project,
        })
      : null;
  const ciEvaluation =
    ciObservation === null || authoritativeHead === undefined
      ? null
      : evaluateCiChecks({
          expectedHeadSha: authoritativeHead,
          observedHeadSha: ciObservation.headSha,
          expectations: establishCiCheckExpectations(ciObservation.expectationSources),
          checks: ciObservation.checks,
        });
  const remoteBranchHeadSha =
    record.phase === "publication" || record.pullRequest !== undefined
      ? await git.getRemoteBranchSha(
          project.repository.path,
          "origin",
          record.expectedBranch ?? `agent/${card.id}`,
          project,
        )
      : null;

  if (
    record.phase === "publication" &&
    isDirectory &&
    !worktreeRebaseActive &&
    readPendingCommitState(project, card.id) !== null
  ) {
    trusted = await recoverPendingTaskCommit({
      project,
      cardId: card.id,
      worktreePath,
      git,
      remoteHeadSha: remoteBranchHeadSha,
      pullRequestExists: pullRequest !== null,
    });
    if (
      trusted !== null &&
      worktreeHeadSha === trusted.commitSha &&
      (record.validationRepair?.status === "exhausted" || record.reviewUnavailable !== undefined) &&
      record.reviewRepair?.finalReview === undefined
    )
      primarySessionAccessible = true;
  }

  const verifiedUncommittedPublication =
    isUncommittedPublicationCandidate(record) &&
    trusted === null &&
    pullRequest === null &&
    remoteBranchHeadSha === null &&
    isDirectory &&
    !worktreeRebaseActive &&
    worktreeHeadSha !== null &&
    (await git.getCommitCountBetween(
      worktreePath,
      `origin/${project.repository.defaultBranch}`,
      worktreeHeadSha,
    )) === 0 &&
    (await git.getStatus(worktreePath)).trim().length > 0 &&
    (!hasCompletedPublicationReview(record) ||
      ((await git.getMergeHead(worktreePath)) === null &&
        record.reviewRepair!.finalReview!.reviewedContentIdentity ===
          (await getTaskSessionSourceSnapshotIdentity(git, worktreePath))));
  return {
    verifiedUncommittedPublication,
    primarySessionAccessible,
    worktreeExists,
    worktreeBranch,
    worktreeHeadSha,
    worktreeRebaseActive,
    trustedCommitSha: trusted?.commitSha ?? null,
    remoteBranchHeadSha,
    trelloListId: card.idList,
    pullRequest,
    ciEvaluation,
    feedbackHeadSha:
      record.phase === "human-feedback" ? (record.reviewObservation?.headSha ?? null) : null,
    uncertainReplyIds: [],
    reconciledReplyIds: [],
  };
}

async function readTerminalPullRequestState(
  project: ProjectConfig,
  github: GitHubClient,
  record: TaskExecutionRecord,
): Promise<{
  number: number;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
} | null> {
  const pullRequest = await github.findPullRequestState({
    cwd: project.repository.path,
    repository: project.repository.github,
    headBranch: record.expectedBranch ?? `agent/${record.cardId}`,
    baseBranch: project.repository.defaultBranch,
    project,
  });
  if (pullRequest === null) return null;
  return {
    number: Number(new URL(pullRequest.url).pathname.split("/").at(-1)),
    url: pullRequest.url,
    state: pullRequest.state,
  };
}

async function collectCiFailureDiagnostics(
  github: GitHubClient,
  project: ProjectConfig,
  headSha: string,
  failures: readonly CiCheckObservation[],
): Promise<FailedCheckDiagnostic[]> {
  const checkRunFailures = failures.filter(
    (failure): failure is Extract<CiCheckObservation, { source: "check-run" }> =>
      failure.source === "check-run",
  );
  const checkRunDiagnostics =
    checkRunFailures.length === 0
      ? []
      : await github.getCiCheckRunDiagnostics({
          cwd: project.repository.path,
          repository: project.repository.github,
          headSha,
          checks: checkRunFailures,
          project,
        });
  const statusDiagnostics: FailedCheckDiagnostic[] = failures
    .filter(
      (failure): failure is Extract<CiCheckObservation, { source: "commit-status" }> =>
        failure.source === "commit-status",
    )
    .map((failure) => ({
      name: failure.context,
      headSha,
      logUrl: failure.url,
      available: failure.description !== null,
      diagnostic:
        failure.description ??
        `Commit status ${failure.context} concluded ${failure.state}${failure.url === null ? "" : ` (${failure.url})`}`,
    }));
  return [...checkRunDiagnostics, ...statusDiagnostics];
}

/** Executes one new Ready for Agent implementation through the task-session gates. */
export async function runTaskSessionWorkflow(
  options: RunTaskSessionWorkflowOptions,
): Promise<void> {
  return withImplementationPreparationRecovery({
    project: options.project,
    github: options.github,
    signal: options.signal,
    ...(options.emailNotifier ? { emailNotifier: options.emailNotifier } : {}),
    execute: () => runTaskSessionWorkflowAttempt(options),
  });
}

async function runTaskSessionWorkflowAttempt(
  options: RunTaskSessionWorkflowOptions,
): Promise<void> {
  const { project, trello, git, github, openCode, commands, signal, emailNotifier } = options;
  const authority = ProjectRunAuthority.current(project.id);
  // Polling is not permission to redispatch a blocked refinement. The absolute
  // deadline and internal failure allowance survive worker/service restarts.
  if (!refinementRecoveryDue(authority)) return;
  const processRefinement = options.processRefinement
    ? (card: TrelloCard, worktree: { path: string; branch: string }) =>
        withRefinementRecovery({
          project,
          card,
          worktreePath: worktree.path,
          signal,
          ...(emailNotifier ? { emailNotifier } : {}),
          execute: () => options.processRefinement!(card, worktree),
        })
    : undefined;
  // Publication resumes before general session recovery/list discovery. A lost
  // move acknowledgment can leave the card in Review while its task checkpoint
  // is still publication; neither absence from Working nor an outage may claim
  // new work or turn this into an absorbing attention-required operation.
  if (
    !readTerminalPrFence(ProjectRunAuthority.current(project.id)) &&
    (await resumeInitialPublication({
      project,
      trello,
      git,
      github,
      signal,
      opencode: openCode,
      ...(emailNotifier === undefined ? {} : { emailNotifier }),
    }))
  )
    return;
  const validationCommand = project.repository.validationCommand ?? "";
  const root = project.contextRoot;
  if (root === undefined)
    throw new Error("Task-session workflow requires a configured external context root");
  const taskStore = new TaskExecutionStore(root, project);
  const correctionPublicationLocation = (source: TaskExecutionRecord | null) => {
    if (!source?.pullRequest || !source.feedbackRemediation) return {};
    const location = {
      project,
      cardId: source.cardId,
      taskStore,
      trello,
      github,
    };
    return {
      beforeHumanReviewTransition: () =>
        prepareFeedbackCardMove(
          location,
          project.trello.reviewListId,
          `${source.feedbackRemediation!.operationId}:review`,
        ),
      afterHumanReviewTransition: () => reconcilePendingFeedbackCardMove(location),
    };
  };
  const planStore = new TaskPlanStore(root, project);
  const inspectSessionForWorktree = (cwd: string) => (sessionId: string) =>
    inspectPrimaryOpenCodeSession({
      commands,
      cwd,
      sessionId,
      signal,
      timeoutMilliseconds: 30_000,
    });
  const finalizePrimaryFailureEffects = async (
    cardId: string,
    operationKey: string,
    reason: string,
    kind: "implementation" | "clarification" = "implementation",
  ): Promise<void> => {
    const failureCard = await trello.getCard(cardId);
    enqueueNotification(
      emailNotifier,
      project.id,
      "failed",
      `${operationKey}:primary-failure`,
      buildFailedEmail({
        project,
        card: { name: failureCard.name, url: failureCard.url },
        category:
          kind === "clarification"
            ? "essential task information missing"
            : "primary implementation failure",
        reason,
      }),
      {
        cardId,
        listId: project.trello.failedListId,
        boardId: project.trello.boardId,
      },
    );
    await trello.addComment(
      cardId,
      [
        kind === "clarification"
          ? "Agent Orchestrator needs clarification before work can proceed."
          : "Agent Orchestrator failed during primary implementation.",
        "",
        `Category: ${kind === "clarification" ? "essential task information missing" : "primary implementation failure"}`,
        `Reason: ${reason}`,
        ...(kind === "clarification"
          ? [
              "Please clarify the questions above, then explicitly move this card to Ready for Agent.",
            ]
          : ["Partial work and diagnostics are preserved."]),
        "To retry deliberately, move this card to Ready for Agent.",
      ].join("\n"),
    );
  };
  const reconstructPrimarySession = async (
    sourceCard: TrelloCard,
    sourceRecord: TaskExecutionRecord,
    sourceWorktree: string,
  ): Promise<TaskExecutionRecord | null> => {
    const storedPlan = planStore.read(sourceCard.id, undefined, sourceRecord.operationKey);
    const expectedBranch = sourceRecord.expectedBranch;
    const persistRecoveryBlock = (
      reason: string,
      status: "reconstruction-blocked" | "reconstruction-process-failed" = "reconstruction-blocked",
    ): never => {
      const current = taskStore.read(sourceCard.id);
      if (current !== null)
        taskStore.compareAndSwap(sourceCard.id, current.revision, {
          ...current,
          sessionRecovery: {
            ...(current.sessionRecovery ?? {
              originalSessionId: current.primarySessionId ?? "unknown-session",
              status: "reconstruction-blocked" as const,
            }),
            status,
            blockReason: reason.slice(0, 1_000),
          },
          revision: current.revision + 1,
          updatedAt: new Date(
            Math.max(Date.now(), Date.parse(current.updatedAt) + 1),
          ).toISOString(),
        });
      throw new Error(reason);
    };
    const persistContextWait = (reason: string): null => {
      const current = taskStore.read(sourceCard.id);
      if (current === null)
        throw new Error("Task record disappeared while waiting for recovery context");
      if (options.retryIntervalMs !== undefined) {
        persistTaskSessionContextWait(
          taskStore,
          current,
          {
            project,
            cardId: sourceCard.id,
            expectedBranch:
              expectedBranch ??
              current.expectedBranch ??
              taskResources(project, sourceCard.id).branch,
            operationKey: current.operationKey,
            worktreePath: sourceWorktree,
            taskRecordStore: taskStore,
            signal,
            retryIntervalMs: options.retryIntervalMs,
            readAuthoritativeSnapshot: async () => {
              throw new Error("Context wait persistence does not read a snapshot");
            },
          },
          reason,
        );
      } else {
        taskStore.compareAndSwap(sourceCard.id, current.revision, {
          ...current,
          sessionRecovery: {
            ...(current.sessionRecovery ?? {
              originalSessionId: current.primarySessionId ?? "unknown-session",
              status: "inspection-pending" as const,
            }),
            contextAvailability: "unavailable",
            contextAvailabilityReason: reason.slice(0, 1_000),
          },
          revision: current.revision + 1,
          updatedAt: new Date(
            Math.max(Date.now(), Date.parse(current.updatedAt) + 1),
          ).toISOString(),
        });
      }
      return null;
    };
    if (expectedBranch === undefined)
      return persistRecoveryBlock(
        "Cannot reconstruct a primary session without a persisted task branch",
      );
    const beforeContext = taskStore.read(sourceCard.id);
    if (
      beforeContext === null ||
      beforeContext.sessionCreationStatus === "creating" ||
      beforeContext.sessionCreationStatus === "ambiguous" ||
      beforeContext.sessionRecovery?.status === "replacement-creating" ||
      beforeContext.sessionRecovery?.status === "replacement-ambiguous"
    )
      return null;
    const currentCard = await trello
      .getCard(sourceCard.id)
      .catch((error: unknown) =>
        persistContextWait(
          `Current task card is unavailable for reconstruction: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    if (currentCard === null) return null;
    const attachments = await options
      .prepareAttachmentContext(currentCard)
      .catch((error: unknown) =>
        persistContextWait(
          `Current task attachments are unavailable for reconstruction: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    if (attachments === null) return null;
    try {
      buildCardAttachmentPromptLines(attachments);
    } catch (error) {
      return persistContextWait(
        `Materialized attachment evidence is unsafe: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const [
      beforeIdentity,
      beforeHead,
      beforeBranch,
      beforeBranchRef,
      beforeDefaultRef,
      beforeRefsIdentity,
    ] = await Promise.all([
      getTaskSessionReadOnlyIdentity(git, sourceWorktree),
      git.getHeadSha(sourceWorktree),
      git.getCurrentBranch(sourceWorktree),
      git.getRefSha(sourceWorktree, `refs/heads/${expectedBranch}`),
      git.getRefSha(sourceWorktree, `refs/remotes/origin/${project.repository.defaultBranch}`),
      git.getRefsIdentity(sourceWorktree),
    ]).catch((error: unknown) =>
      persistRecoveryBlock(
        `Could not establish reconstruction baseline: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    const baseline = {
      sourceIdentity: beforeIdentity,
      head: beforeHead,
      branch: beforeBranch,
      branchRef: beforeBranchRef,
      refsIdentity: JSON.stringify([beforeBranchRef, beforeDefaultRef, beforeRefsIdentity]),
    };
    const authority = ProjectRunAuthority.current(project.id);
    if (authority === undefined)
      return persistRecoveryBlock(
        "Cannot build reconstruction context without canonical attempt authority",
      );
    const context = await buildPrimarySessionContext({
      git,
      projectId: project.id,
      card: currentCard,
      attemptId: authority.store.attemptId,
      worktreePath: sourceWorktree,
      record: sourceRecord,
      plan: storedPlan?.plan ?? null,
      ...(sourceRecord.sessionCreationResult === undefined
        ? {}
        : {
            recoveredPlanningOutput:
              primaryOperationSchema.shape.result.parse(
                taskStore.readPrimaryResultArtifact(sourceRecord.sessionCreationResult.reference),
              )?.output ?? "",
          }),
      ...(storedPlan === null ? {} : { planRevision: storedPlan.planRevision }),
      ...(storedPlan?.verification === undefined
        ? {}
        : { planReviewAdvice: storedPlan.verification }),
      ...(feedbackLedgerStore.read(sourceCard.id) === null
        ? {}
        : {
            feedbackContent: JSON.stringify(feedbackLedgerStore.read(sourceCard.id)),
          }),
      ...(attachments === undefined ? {} : { attachments }),
    }).catch((error: unknown) =>
      persistContextWait(
        `Required reconstruction evidence is unavailable: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    if (context === null) return null;
    let result: Awaited<ReturnType<typeof runWithPrimaryTaskSession>>;
    try {
      result = await runWithPrimaryTaskSession(
        taskStore,
        openCode,
        project.id,
        sourceCard.id,
        {
          cwd: sourceWorktree,
          taskEnvironment: project.taskEnvironment,
          model: project.opencode.implementation.model,
          variant: project.opencode.implementation.variant,
          timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
          signal,
          sessionLabel: "Primary task session reconstruction",
          readOnly: true,
          sessionLogPath: getSessionLogPath(project.id, sourceCard.id),
          prompt:
            "Restore continuity for this same task from the supplied durable context. Inspect but do not modify the preserved changes. Return a concise reconstruction acknowledgement; do not commit or publish.",
        },
        {
          inspect: (sessionId) =>
            inspectPrimaryOpenCodeSession({
              commands,
              cwd: sourceWorktree,
              sessionId,
              signal,
              timeoutMilliseconds: 30_000,
            }),
          context,
          contextDirectory: path.join(root, "primary-session-context", project.id, sourceCard.id),
          forbiddenPaths: [project.repository.path, project.repository.worktreeRoot],
          persistArtifact: (content) => {
            const authority = ProjectRunAuthority.current(project.id);
            if (authority === undefined)
              throw new Error(
                "Cannot persist reconstruction context without canonical run authority",
              );
            const artifact = authority.store.writeArtifact(content, "application/json");
            return { reference: artifact.id, path: artifact.path };
          },
          attemptId: authority.store.attemptId,
          baseline,
        },
        {
          role: "reconstruction",
          operationId: `${sourceRecord.operationKey}:reconstruction-ack:${sourceRecord.primarySessionId ?? sourceRecord.sessionRecovery?.originalSessionId ?? "session"}`,
          readOnlyAcknowledged: true,
          inspectPending: (entry) =>
            inspectPrimaryOperationEvidence(taskStore, sourceCard.id, entry.id, {
              trustedRoot:
                ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                getProcessRuntime().artifactRoot,
              cwd: sourceWorktree,
            }),
          inspectOwningPrimary: (entry) =>
            inspectPrimaryOperationEvidence(taskStore, sourceCard.id, entry.id, {
              trustedRoot:
                ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                getProcessRuntime().artifactRoot,
              cwd: sourceWorktree,
            }),
        },
      );
    } catch (error) {
      if (options.retryIntervalMs === undefined) throw error;
      const current = taskStore.read(sourceCard.id);
      if (current === null) throw error;
      const disposition = persistPrimaryOperationRecovery(
        taskStore,
        current,
        error,
        options.retryIntervalMs,
      );
      if (
        disposition === "waiting" ||
        disposition === "published-blockage" ||
        disposition === "prepublication-failure"
      )
        return null;
      throw error;
    }
    const bound = taskStore.read(sourceCard.id);
    if (
      bound?.primarySessionId === undefined ||
      bound.sessionCreationStatus !== "bound" ||
      (result.sessionId !== undefined && bound.primarySessionId !== result.sessionId)
    )
      return persistRecoveryBlock("Reconstructed primary session binding was not durably verified");
    if (result.exitCode !== 0)
      persistRecoveryBlock(
        `Primary session reconstruction exited with code ${result.exitCode}; normal task resume is blocked`,
        "reconstruction-process-failed",
      );
    const [
      afterIdentity,
      afterHead,
      afterBranch,
      afterBranchRef,
      afterDefaultRef,
      afterRefsIdentity,
    ] = await Promise.all([
      getTaskSessionReadOnlyIdentity(git, sourceWorktree),
      git.getHeadSha(sourceWorktree),
      git.getCurrentBranch(sourceWorktree),
      git.getRefSha(sourceWorktree, `refs/heads/${expectedBranch}`),
      git.getRefSha(sourceWorktree, `refs/remotes/origin/${project.repository.defaultBranch}`),
      git.getRefsIdentity(sourceWorktree),
    ]);
    try {
      assertPrimarySessionReconstructionReadOnly(
        {
          ...baseline,
        },
        {
          sourceIdentity: afterIdentity,
          head: afterHead,
          branch: afterBranch,
          branchRef: afterBranchRef,
          refsIdentity: JSON.stringify([afterBranchRef, afterDefaultRef, afterRefsIdentity]),
        },
      );
    } catch {
      persistRecoveryBlock(
        "Primary session reconstruction violated its read-only boundary; repository state changed and normal resume is blocked",
      );
    }
    const verified = taskStore.read(sourceCard.id);
    if (verified?.sessionRecovery === undefined)
      throw new Error("Reconstruction verification state disappeared");
    taskStore.compareAndSwap(sourceCard.id, verified.revision, {
      ...verified,
      recoveryWait: undefined,
      sessionRecovery: {
        ...verified.sessionRecovery,
        status: "reconstruction-verified",
        reconstructionBaseline: undefined,
        contextAvailability: "available",
        contextAvailabilityReason: undefined,
      },
      revision: verified.revision + 1,
      updatedAt: new Date(Math.max(Date.now(), Date.parse(verified.updatedAt) + 1)).toISOString(),
    });
    return bound;
  };
  const reconcileOwnedTaskForResume = async (
    card: TrelloCard,
    record: TaskExecutionRecord,
    worktreePath: string,
  ) => {
    const authority = ProjectRunAuthority.current(project.id);
    const run = authority?.store.read();
    const phase = getLegacyPublishedGitHubReadRecoveryPhase(run ?? null, record);
    const log = logger.child({ projectId: project.id, cardId: card.id });
    if (authority && run && isOversizedReviewRecoveryCandidate(run, record)) {
      if (Date.now() < (oversizedReviewRecheck.get(run.attemptId) ?? 0)) return null;
      oversizedReviewRecheck.set(
        run.attemptId,
        Date.now() + Math.max(options.retryIntervalMs ?? 0, 60_000),
      );
      const proof = findOversizedReviewLaunches({
        authority,
        store: taskStore,
        task: record,
        worktreePath,
      });
      const branch = taskResources(project, card.id).branch;
      const queueOwner = queue.getActive();
      if (
        !proof ||
        card.idList !== project.trello.workingListId ||
        run.expectedTrelloListId !== project.trello.workingListId ||
        record.expectedBranch !== branch ||
        queueOwner?.kind !== "implementation" ||
        queueOwner.status !== "failed" ||
        queueOwner.cardId !== card.id ||
        queueOwner.operationKey !== record.operationKey
      )
        return null;
      const reviewing = { ...record, phase: "review" as const };
      assertOwnedTaskWorktreePath(project, worktreePath);
      const snapshot = await readTaskSessionRecoverySnapshot({
        project,
        card,
        record: reviewing,
        worktreePath,
        git,
        github,
        commands,
        signal,
      });
      if (
        !snapshot.worktreeExists ||
        snapshot.worktreeBranch !== branch ||
        snapshot.worktreeHeadSha === null ||
        snapshot.worktreeRebaseActive ||
        snapshot.trustedCommitSha !== null ||
        snapshot.primarySessionAccessible !== "reachable" ||
        readPendingCommitState(project, card.id) !== null ||
        (await git.getMergeHead(worktreePath)) !== null ||
        (await git.getCommitCountBetween(
          worktreePath,
          `origin/${project.repository.defaultBranch}`,
          snapshot.worktreeHeadSha,
        )) !== 0 ||
        (await getTaskSessionSourceSnapshotIdentity(git, worktreePath)) !==
          record.validationRepair!.evidence!.contentIdentity ||
        // Rebuild the lower bound on the old argument from the same validated
        // source. Reconciliation must not treat empty receipts as stop proof.
        Buffer.byteLength(
          redactSecrets(await git.getDiff(worktreePath), getProcessRuntime().secretValues),
        ) <
          128 * 1024 ||
        (await git.getRemoteBranchSha(project.repository.path, "origin", branch, project)) !==
          null ||
        (await github.findPullRequestState({
          cwd: project.repository.path,
          repository: project.repository.github,
          baseBranch: project.repository.defaultBranch,
          headBranch: branch,
          project,
        })) !== null ||
        signal.aborted
      )
        return null;
      authority.mutate(
        oversizedReviewLaunchProofKey,
        proof,
        () => ({ value: proof, result: undefined }),
        oversizedReviewLaunchProof,
      );
      record = taskStore.compareAndSwap(card.id, record.revision, {
        ...reviewing,
        revision: record.revision + 1,
        updatedAt: timestamp(record),
      });
      oversizedReviewRecheck.delete(run.attemptId);
      log.event(
        "Restored initial independent review after verified oversized OpenCode launch refusal",
      );
    }
    if (
      authority &&
      run &&
      phase &&
      (isLegacyFeedbackClassificationFailure(record) ||
        isLegacyPublishedGitHubCredentialFailure(run, record))
    ) {
      const prior = readPublishedRecoveryWait(run, record);
      if (prior && Date.now() < Date.parse(prior.retryAt))
        return {
          status: "waiting" as const,
          checkpoint: phase,
          reason: prior.reason,
          record,
        };
      try {
        if (hasUnresolvedLegacyMaintenance)
          throw new Error("Published checkpoint has unresolved legacy maintenance effects");
        const proof = await inspectPublishedFeedbackRecovery({
          project,
          authority,
          card,
          task: record,
          git,
          github,
          commands,
          signal,
        });
        restorePublishedFeedbackCheckpoint(taskStore, record, proof.phase);
        log.event(
          `Restored published ${proof.phase} checkpoint for ${proof.pullRequestUrl}; attempt ${proof.attemptId}; cleared: ${record.recoveryAttentionReason}`,
        );
        return {
          status: "resume" as const,
          phase: proof.phase,
          record: taskStore.read(card.id)!,
        };
      } catch (error) {
        if (signal.aborted) throw error;
        const reason = sanitizeControlledText(
          error instanceof Error ? error.message : "Published feedback recovery inspection failed",
        ).slice(0, 2_000);
        const deferred = {
          reason,
          retryAt: new Date(
            Date.now() + Math.max(options.retryIntervalMs ?? 0, 60_000),
          ).toISOString(),
          taskRevision: record.revision,
        };
        authority.mutate(
          publishedRecoveryWaitKey,
          deferred,
          () => ({ value: deferred, result: undefined }),
          parsePublishedRecoveryWait,
        );
        if (prior?.reason !== reason)
          log.warn(
            `Published checkpoint recovery blocked for ${record.pullRequest?.url}; retry at ${deferred.retryAt}: ${reason}`,
          );
        return {
          status: "waiting" as const,
          checkpoint: phase,
          reason,
          record,
        };
      }
    }
    const reconcile = (ownedRecord: TaskExecutionRecord) =>
      reconcileTaskSession({
        project,
        cardId: card.id,
        expectedBranch: taskResources(project, card.id).branch,
        operationKey: ownedRecord.operationKey,
        worktreePath,
        taskRecordStore: taskStore,
        setupGit: git,
        signal,
        readTerminalPullRequest: (current) =>
          readTerminalPullRequestState(project, github, current),
        ...(options.retryIntervalMs === undefined
          ? {}
          : { retryIntervalMs: options.retryIntervalMs }),
        readAuthoritativeSnapshot: (current) =>
          readTaskSessionRecoverySnapshot({
            project,
            card,
            record: current,
            worktreePath,
            git,
            github,
            commands,
            signal,
          }),
      });
    let recovery = await reconcile(record);
    if (recovery.status === "reconstruction-required") {
      const bound = await reconstructPrimarySession(card, recovery.record, worktreePath);
      if (bound === null) return null;
      recovery = await reconcile(bound);
    }
    if (recovery.status === "attention-required" && record.phase !== "attention-required")
      log.error(`Task entered attention-required from ${record.phase}: ${recovery.reason}`);
    if (
      recovery.status === "waiting" &&
      recovery.record.recoveryWait?.kind === "dependency" &&
      (record.recoveryWait?.kind !== "dependency" || record.recoveryWait.reason !== recovery.reason)
    )
      log.warn(
        `Dependency retry scheduled for ${recovery.checkpoint} at ${recovery.record.recoveryWait.retryAt}: ${recovery.reason}`,
      );
    if (recovery.status === "resume" && record.recoveryWait?.kind === "dependency")
      log.event(`Dependency recovered; verified and resumed ${recovery.phase} checkpoint`);
    return recovery;
  };
  const queue = new TaskMutationQueue(root, project);
  const mutationBlockStore = new TaskMutationBlockStore(root, project.id);
  const maintenanceStore = new PrMaintenanceStore(root, project);
  const feedbackLedgerStore = new FeedbackLedgerStore(root, project);
  const unresolvedLegacyMaintenance = maintenanceStore.inspect().filter((operation) => {
    if (operation.strategy === "merge") return false;
    if (!["completed", "cancelled"].includes(operation.status)) return true;
    if (operation.publication?.status === "push-intended") return true;
    const locallyPreparedHead = operation.localPreparation?.resultingHead;
    return (
      locallyPreparedHead !== undefined &&
      (operation.publication?.status !== "verified" ||
        operation.publication.resultingHead !== locallyPreparedHead)
    );
  });
  const hasUnresolvedLegacyMaintenance = unresolvedLegacyMaintenance.length > 0;
  await reconcileInterruptedPrMaintenance({
    project,
    taskStore,
    maintenanceStore,
    mutationQueue: queue,
    github,
    git,
    signal,
    readCard: (cardId) => trello.getCard(cardId),
  });
  const shouldPreserveTerminalMaintenanceArtifacts = (cardId: string): boolean =>
    hasUnresolvedLegacyMaintenance ||
    maintenanceStore.inspect().some((operation) => operation.cardId === cardId);
  if (unresolvedLegacyMaintenance.length > 0) {
    const details = unresolvedLegacyMaintenance
      .map((operation) => `${operation.cardId}/${operation.operationId} (${operation.status})`)
      .join(", ");
    logger
      .child({ projectId: project.id })
      .warn(
        `Published PR maintenance is unavailable; preserving unresolved legacy operation(s): ${details}. Terminal PR reads/reconciliation continue; all project branch writers and new claims remain blocked until these effects are reconciled.`,
      );
  }
  // Retire only provable stale Ready claims before terminal PR processing can
  // try to acquire the project-wide mutation queue. Trello lists and task
  // records are authoritative; PID data alone is not used to infer orphanhood.
  const preflightReadyCards = await getCardsForDiscovery(
    trello,
    project.id,
    project.trello.readyListId,
    "Could not retrieve Ready cards for mutation recovery",
    signal,
  );
  const preflightWorkingCards = await getCardsForDiscovery(
    trello,
    project.id,
    project.trello.workingListId,
    "Could not inspect Working cards for mutation recovery",
    signal,
  );
  const preflightReadyIds = new Set(preflightReadyCards.map((card) => card.id));
  const preflightWorkingIds = new Set(preflightWorkingCards.map((card) => card.id));
  let orphanRecoveryBlocked = false;
  const ownedRefinementAuthority = ProjectRunAuthority.current(project.id);
  const ownedRefinementRun = ownedRefinementAuthority?.store.read();
  for (const queued of queue.list()) {
    if (
      (queued.kind !== "implementation" && queued.kind !== "refinement") ||
      !["queued", "active", "failed", "completed"].includes(queued.status)
    )
      continue;
    const orphanScope = `orphan:${queued.eventId}`;
    if (
      queued.kind === "refinement" &&
      ownedRefinementRun?.taskKind === "refinement" &&
      ownedRefinementRun.cardId === queued.cardId &&
      ownedRefinementRun.lifecycle === "refinement" &&
      (ownedRefinementAuthority!.read(refinementInputKey, refinementInputSchema.parse) !== null ||
        hasVerifiedWorkflowMove(ownedRefinementAuthority!, project.trello.workingListId))
    ) {
      // A started refinement intentionally has no implementation projection.
      // Its Backlog/Failed obligations and unexpected moves retain this owner.
      mutationBlockStore.resolve(orphanScope);
      continue;
    }
    if (queued.status === "completed") {
      if (preflightReadyIds.has(queued.cardId) && taskStore.read(queued.cardId) === null) continue;
      mutationBlockStore.resolve(orphanScope);
      continue;
    }
    if (
      preflightReadyIds.has(queued.cardId) ||
      preflightWorkingIds.has(queued.cardId) ||
      taskStore.read(queued.cardId) !== null
    ) {
      mutationBlockStore.resolve(orphanScope);
      continue;
    }
    const attempt = queued.eventId.match(/:attempt:([1-9][0-9]*)$/)?.[1];
    const baseEventId =
      attempt === undefined
        ? queued.eventId
        : queued.eventId.slice(0, -`:attempt:${attempt}`.length);
    const baseOperationKey =
      attempt === undefined
        ? queued.operationKey
        : queued.operationKey.slice(0, -`:attempt:${attempt}`.length);
    const digest = /^[a-f0-9]{16}$/.exec(baseEventId.split(":").at(-1) ?? "")
      ? baseEventId.split(":").at(-1)
      : undefined;
    const eventIdentityMatches =
      digest !== undefined &&
      baseEventId === `implementation:${queued.cardId}:${digest}` &&
      baseOperationKey === `task-session:${queued.cardId}:${digest}`;
    if (!eventIdentityMatches) {
      orphanRecoveryBlocked = true;
      const diagnostic = `Mutation ${queued.eventId} (${queued.kind}, ${queued.status}) has an ambiguous Ready-event identity; preserved for operator recovery`;
      prepareAttentionNotification(emailNotifier, {
        project,
        category: "Workflow",
        reason: diagnostic,
        cardIds: [queued.cardId],
      });
      if (
        mutationBlockStore.report(
          `orphan:${queued.eventId}`,
          `${queued.eventId}|${queued.kind}|${queued.status}|identity-ambiguous`,
          diagnostic,
        )
      ) {
        logger.child({ projectId: project.id, cardId: queued.cardId }).error(diagnostic);
        await notifyAttentionRequired(
          emailNotifier,
          {
            project,
            category: "Workflow",
            reason: diagnostic,
            cardIds: [queued.cardId],
          },
          logger.child({ projectId: project.id, cardId: queued.cardId }),
        );
      }
      continue;
    }
    if (queued.status === "failed") {
      orphanRecoveryBlocked = true;
      const diagnostic = `Failed mutation ${queued.eventId} (${queued.kind}, failed) retains recovery obligations; it was not retired and requires verified task recovery or operator intervention`;
      prepareAttentionNotification(emailNotifier, {
        project,
        category: "Workflow",
        reason: diagnostic,
        cardIds: [queued.cardId],
      });
      if (
        mutationBlockStore.report(
          `orphan:${queued.eventId}`,
          `${queued.eventId}|${queued.kind}|failed|recovery-required`,
          diagnostic,
        )
      ) {
        logger.child({ projectId: project.id, cardId: queued.cardId }).error(diagnostic);
        await notifyAttentionRequired(
          emailNotifier,
          {
            project,
            category: "Workflow",
            reason: diagnostic,
            cardIds: [queued.cardId],
          },
          logger.child({ projectId: project.id, cardId: queued.cardId }),
        );
      }
      continue;
    }
    try {
      queue.retireOrphanedReadyEvent(queued.eventId);
      mutationBlockStore.resolve(`orphan:${queued.eventId}`);
      logger
        .child({ projectId: project.id, cardId: queued.cardId })
        .warn(
          `Recovered orphaned mutation ${queued.eventId} (${queued.kind}, ${queued.status}); retired before terminal PR reconciliation`,
        );
    } catch (error) {
      orphanRecoveryBlocked = true;
      const diagnostic = `Could not recover mutation ${queued.eventId} (${queued.kind}, ${queued.status}); operator intervention required: ${error instanceof Error ? error.message : String(error)}`;
      if (
        mutationBlockStore.report(
          `orphan:${queued.eventId}`,
          `${queued.eventId}|${queued.kind}|${queued.status}|${error instanceof Error ? error.message : String(error)}`,
          diagnostic,
        )
      )
        logger.child({ projectId: project.id, cardId: queued.cardId }).error(diagnostic);
    }
  }
  if (orphanRecoveryBlocked) return;
  const humanReviewCards = await getCardsForDiscovery(
    trello,
    project.id,
    project.trello.reviewListId,
    "Could not retrieve task-session Human Review cards",
    signal,
  );
  const canonicalCardId = ProjectRunAuthority.current(project.id)?.cardId;
  const canonicalTask = canonicalCardId ? taskStore.read(canonicalCardId) : null;
  let executionRecoveryCard: TrelloCard | undefined;
  if (
    canonicalCardId &&
    canonicalTask?.pullRequest !== undefined &&
    canonicalTask.phase !== "done"
  ) {
    const currentCard =
      humanReviewCards.find((candidate) => candidate.id === canonicalCardId) ??
      (await trello.getCard(canonicalCardId));
    // A published PR's terminal outcome is independent of the local session
    // and worktree. Include the owned card in the read-only terminal observer
    // even if an operator moved it out of Human Review; execution recovery is
    // deliberately deferred until after terminal reconciliation.
    if (!humanReviewCards.some((candidate) => candidate.id === canonicalCardId))
      humanReviewCards.push(currentCard);
    if (
      canonicalTask.recoveryWait !== undefined ||
      canonicalTask.phase === "attention-required" ||
      canonicalTask.feedbackCardMove !== undefined ||
      currentCard.idList !== project.trello.reviewListId
    )
      executionRecoveryCard = currentCard;
    // Include a published canonical task even when it was moved out of Human
    // Review or is waiting, so terminal PR observation and its owning
    // checkpoint recovery both run before any other task can be claimed.
  }
  options.onHumanReviewCardsObserved?.(humanReviewCards.map((card) => card.id));
  await reconcileUnobservedTerminalPrEvents({
    project,
    queue,
    taskStore,
    maintenanceStore,
    github,
    trello,
    signal,
    observedReviewCardIds: humanReviewCards.map((card) => card.id),
  });
  let observedExternalCardId: string | undefined;
  const observations = await observeTaskSessionReviewCards({
    project,
    cards: humanReviewCards,
    taskRecordStore: taskStore,
    github,
    cwd: project.repository.path,
    onExternalHead: (cardId) => {
      observedExternalCardId ??= cardId;
    },
    ...(executionRecoveryCard === undefined ||
    (canonicalTask?.recoveryWait?.kind === "dependency" &&
      canonicalTask.externalHeadAdoption?.head === canonicalTask.pullRequest?.headSha &&
      ["ci", "human-feedback"].includes(canonicalTask.phase) &&
      executionRecoveryCard.idList === project.trello.reviewListId)
      ? {}
      : { terminalOnlyCardIds: new Set([executionRecoveryCard.id]) }),
  });
  const pendingTerminalMutation = queue.getActive();
  if (pendingTerminalMutation?.kind === "terminal-pr") {
    const isMerged = pendingTerminalMutation.eventId.includes(":MERGED:");
    const isClosed = pendingTerminalMutation.eventId.includes(":CLOSED:");
    if (!isMerged && !isClosed) {
      throw new Error("Persisted terminal PR mutation has an invalid identity");
    }
    const cardId = pendingTerminalMutation.cardId;
    const destinationListId = isMerged ? project.trello.doneListId : project.trello.backlogListId;
    const terminalCards = await getCardsForDiscovery(
      trello,
      project.id,
      destinationListId,
      `Could not recover terminal PR card ${cardId}`,
      signal,
    );
    const card =
      humanReviewCards.find((candidate) => candidate.id === cardId) ??
      terminalCards.find((candidate) => candidate.id === cardId);
    const record = taskStore.read(cardId);
    if (card === undefined || record?.pullRequest === undefined) {
      throw new Error(
        `Persisted terminal PR mutation has no matching task card and record for ${cardId}`,
      );
    }
    const authoritative = await github.findPullRequestState({
      cwd: project.repository.path,
      repository: project.repository.github,
      headBranch: taskResources(project, cardId).branch,
      baseBranch: project.repository.defaultBranch,
      project,
    });
    const expectedState = isMerged ? "MERGED" : "CLOSED";
    const terminalHead = authoritative?.headRefOid;
    const expectedEventId = `terminal-pr:${cardId}:${expectedState}:${terminalHead}`;
    const expectedOperationKey = `${record.operationKey}:${expectedState}:${terminalHead}`;
    if (
      authoritative &&
      authoritative.state !== "OPEN" &&
      authoritative.url === record.pullRequest.url &&
      (authoritative.state !== expectedState || pendingTerminalMutation.eventId !== expectedEventId)
    ) {
      const outcome = await prepareTerminalTaskSession({
        project,
        git,
        taskStore,
        queue,
        cardId,
        pullRequest: authoritative,
      });
      if (outcome.ready)
        logger
          .child({ projectId: project.id, cardId })
          .info("A newer human PR outcome superseded the old terminal descriptor");
      return;
    }
    if (
      authoritative === null ||
      authoritative.state !== expectedState ||
      authoritative.url !== record.pullRequest.url ||
      authoritative.baseRefName !== project.repository.defaultBranch ||
      authoritative.headRefName !== taskResources(project, cardId).branch ||
      authoritative.headRefOid === undefined ||
      pendingTerminalMutation.eventId !== expectedEventId ||
      pendingTerminalMutation.operationKey !== expectedOperationKey
    ) {
      throw new Error(
        `Persisted terminal PR mutation no longer matches authoritative PR state for ${cardId}`,
      );
    }
    if (
      isMerged &&
      authoritative.headRefOid === record.pullRequest.headSha &&
      !readTerminalPrFence(ProjectRunAuthority.current(project.id))?.preserveArtifacts
    ) {
      await verifyMergedTaskPrHeadContinuity({
        github,
        project,
        cwd: project.repository.path,
        pullRequestNumber: record.pullRequest.number,
        recordedHeadSha: record.pullRequest.headSha!,
        mergedHeadSha: authoritative.headRefOid,
      });
    }
    const terminalPreparation = await prepareTerminalTaskSession({
      project,
      git,
      taskStore,
      queue,
      cardId,
      pullRequest: authoritative,
    });
    if (!terminalPreparation.ready) return;
    const recoveredTerminalMutation = queue.claimTerminalForReconciliation(
      pendingTerminalMutation.eventId,
    );
    if (recoveredTerminalMutation !== null) {
      try {
        if (isMerged) {
          const outcome = await completeMergedTaskSession({
            github,
            queue,
            mutationBlockStore,
            taskStore,
            trello,
            git,
            project,
            card,
            pullRequest: authoritative,
            preserveLegacyMaintenanceArtifacts: shouldPreserveTerminalMaintenanceArtifacts(cardId),
            ...(emailNotifier === undefined ? {} : { emailNotifier }),
            signal,
          });
          if (outcome === "completed") options.onHumanReviewCardLeft?.(cardId);
        } else {
          await returnClosedTaskSessionPullRequestToBacklog({
            trello,
            git,
            github,
            project,
            card,
            pullRequest: authoritative,
            preserveWorktree:
              terminalPreparation.preserveArtifacts ||
              shouldPreserveTerminalMaintenanceArtifacts(cardId) ||
              hasExhaustedPublishedFeedbackCorrection(record),
            signal,
          });
        }
        if (!isMerged) options.onHumanReviewCardLeft?.(cardId);
        if (!isMerged) {
          if (signal.aborted) queue.fail(recoveredTerminalMutation.eventId);
          else {
            await persistClosedRunTerminal(
              taskStore,
              trello,
              project,
              card,
              record,
              authoritative.headRefOid,
            );
            queue.complete(recoveredTerminalMutation.eventId);
          }
        }
      } catch (error) {
        if (!isMerged && queue.ownsActive(recoveredTerminalMutation.eventId)) {
          queue.fail(recoveredTerminalMutation.eventId);
        }
        throw error;
      }
    } else if (isMerged) {
      const outcome = await completeMergedTaskSession({
        github,
        queue,
        mutationBlockStore,
        taskStore,
        trello,
        git,
        project,
        card,
        pullRequest: authoritative,
        preserveLegacyMaintenanceArtifacts: shouldPreserveTerminalMaintenanceArtifacts(cardId),
        ...(emailNotifier === undefined ? {} : { emailNotifier }),
        signal,
      });
      if (outcome === "completed") options.onHumanReviewCardLeft?.(cardId);
    }
  }
  const externalCardId =
    pendingTerminalMutation?.kind === "external-pr-head"
      ? pendingTerminalMutation.cardId
      : observedExternalCardId;
  const headReadbackRun = ProjectRunAuthority.current(project.id)?.store.read();
  const pendingOwnFeedback =
    headReadbackRun && canonicalTask
      ? getCommittedFeedbackPublicationCandidate(headReadbackRun, canonicalTask)
      : null;
  const keepOwningFeedback =
    pendingOwnFeedback !== null &&
    pendingTerminalMutation?.kind === "feedback" &&
    pendingTerminalMutation.eventId === pendingOwnFeedback.feedback.operationId &&
    pendingTerminalMutation.status === "failed";
  if (
    externalCardId &&
    !keepOwningFeedback &&
    !observations.some((item) => item.state === "MERGED" || item.state === "CLOSED")
  ) {
    const card = humanReviewCards.find((item) => item.id === externalCardId);
    if (!card) throw new Error("External PR head reconciliation lost its owned card");
    const scope = `external-pr-head:${card.id}`;
    try {
      await reconcileExternalOpenPrHead({
        project,
        card,
        git,
        github,
        taskStore,
        queue,
        maintenanceStore,
        feedbackLedgerStore,
        signal,
      });
      mutationBlockStore.resolve(scope);
    } catch (error) {
      signal.throwIfAborted();
      const reason = sanitizeControlledText(
        error instanceof Error ? error.message : "Reconciliation failed",
      ).slice(0, 2000);
      if (mutationBlockStore.report(scope, reason, reason))
        logger
          .child({ projectId: project.id, cardId: card.id })
          .warn(`External PR head adoption deferred: ${reason}`);
    }
    return;
  }
  let executionRecoveryBlocked = false;
  const recoveryCheckedThisPoll = new Set<string>();
  for (const observation of observations) {
    if (observation.state !== "OPEN") {
      const record = taskStore.read(observation.cardId);
      const card = humanReviewCards.find((candidate) => candidate.id === observation.cardId);
      if (record === null || card === undefined) {
        throw new Error(`Terminal PR observation lost task ownership for ${observation.cardId}`);
      }
      const headIdentity = observation.headSha ?? record.pullRequest?.headSha;
      if (headIdentity === undefined) {
        throw new Error(`Terminal PR has no stable head identity for ${observation.cardId}`);
      }
      const terminalEventId = `terminal-pr:${observation.cardId}:${observation.state}:${headIdentity}`;
      queue.enqueue({
        projectId: project.id,
        cardId: observation.cardId,
        eventId: terminalEventId,
        operationKey: `${record.operationKey}:${observation.state}:${headIdentity}`,
        kind: "terminal-pr",
        enqueuedAt: record.updatedAt,
      });
      if (observation.state === "MERGED") {
        const outcome = await completeMergedTaskSession({
          github,
          queue,
          mutationBlockStore,
          taskStore,
          trello,
          git,
          project,
          card,
          pullRequest: observation.pullRequest,
          preserveLegacyMaintenanceArtifacts: shouldPreserveTerminalMaintenanceArtifacts(
            observation.cardId,
          ),
          ...(emailNotifier === undefined ? {} : { emailNotifier }),
          signal,
        });
        if (outcome === "completed") options.onHumanReviewCardLeft?.(card.id);
        // A verified human terminal outcome owns this poll boundary. Do not
        // claim another Ready card until a subsequent poll observes the
        // completed Trello transition.
        return;
      }
      const terminalPreparation = await prepareTerminalTaskSession({
        project,
        git,
        taskStore,
        queue,
        cardId: observation.cardId,
        pullRequest: observation.pullRequest,
      });
      if (!terminalPreparation.ready) return;
      const terminalMutation = queue.claimTerminalForReconciliation(terminalEventId);
      if (terminalMutation === null) continue;
      try {
        await returnClosedTaskSessionPullRequestToBacklog({
          trello,
          git,
          github,
          project,
          card,
          pullRequest: observation.pullRequest,
          preserveWorktree:
            terminalPreparation.preserveArtifacts ||
            shouldPreserveTerminalMaintenanceArtifacts(card.id) ||
            hasExhaustedPublishedFeedbackCorrection(record),
          signal,
        });
        options.onHumanReviewCardLeft?.(card.id);
        if (signal.aborted) queue.fail(terminalMutation.eventId);
        else {
          await persistClosedRunTerminal(
            taskStore,
            trello,
            project,
            card,
            record,
            observation.pullRequest.headRefOid!,
          );
          queue.complete(terminalMutation.eventId);
        }
      } catch (error) {
        queue.fail(terminalMutation.eventId);
        throw error;
      }
      return;
    }
    if (readTerminalPrFence(ProjectRunAuthority.current(project.id))) continue;
    if (taskStore.read(observation.cardId)?.feedbackCardMove) {
      await reconcilePendingFeedbackCardMove({
        project,
        cardId: observation.cardId,
        taskStore,
        trello,
        github,
      });
      const currentCard = await trello.getCard(observation.cardId);
      const index = humanReviewCards.findIndex((candidate) => candidate.id === currentCard.id);
      if (index >= 0) humanReviewCards[index] = currentCard;
    }
    const executionCard = humanReviewCards.find((candidate) => candidate.id === observation.cardId);
    const recoveryRecord = taskStore.read(observation.cardId);
    const isCanonicalActiveTask =
      ProjectRunAuthority.current(project.id)?.cardId === observation.cardId;
    if (
      observation.state === "OPEN" &&
      executionCard &&
      recoveryRecord &&
      (isCanonicalActiveTask ||
        recoveryRecord.recoveryWait !== undefined ||
        executionCard.idList !== project.trello.reviewListId)
    ) {
      const recoveryPath = taskResources(project, observation.cardId).path;
      const recovery = await reconcileOwnedTaskForResume(
        executionCard,
        recoveryRecord,
        recoveryPath,
      );
      if (recovery === null || recovery.status !== "resume") {
        executionRecoveryBlocked = true;
        continue;
      }
      recoveryCheckedThisPoll.add(observation.cardId);
    }
    if (executionRecoveryBlocked) continue;
    let record = taskStore.read(observation.cardId);
    if (
      record &&
      ["ci", "human-feedback"].includes(record.phase) &&
      !hasUnresolvedLegacyMaintenance &&
      queue.getActive()?.kind !== "feedback" &&
      !(
        record.feedbackRemediation?.status === "no-op" &&
        record.feedbackRemediation.outcomeReported !== true
      ) &&
      !(await refreshCurrentTaskFeedback({
        project,
        cardId: observation.cardId,
        observation,
        ledgerStore: feedbackLedgerStore,
        openCode,
        worktreePath: taskResources(project, observation.cardId).path,
        signal,
        ...(emailNotifier === undefined ? {} : { emailNotifier }),
      }))
    )
      return;
    if (
      record &&
      ["ci", "human-feedback"].includes(record.phase) &&
      record.ciRepair?.activePrimaryOperation === undefined &&
      (queue.getActive() === null || queue.getActive()?.kind === "ci-repair")
    ) {
      const card = humanReviewCards.find((candidate) => candidate.id === observation.cardId)!;
      await refreshTaskSessionCiOutcome({
        project,
        card,
        github,
        record,
        maintenanceStore,
        evaluation: observation.ciEvaluation,
      });
      await updateMaintenanceStatus(
        github,
        project,
        card,
        observation.pullRequestUrl,
        null,
        "CI observation completed",
        logger.child({ projectId: project.id, cardId: card.id }),
      );
      const active = queue.getActive();
      if (
        active?.kind === "ci-repair" &&
        record.ciRepair &&
        queue.claimForRecovery(active.eventId)
      ) {
        if (record.ciRepair.status !== "active") queue.complete(active.eventId);
        else {
          queue.requeueAfterVerifiedRecovery(active.eventId);
          queue.setQueuedCiEligibility(
            active.eventId,
            observation.ciEvaluation.status === "failed",
          );
        }
      }
    }
    if (
      record &&
      ["ci", "human-feedback"].includes(record.phase) &&
      !hasUnresolvedLegacyMaintenance &&
      queue.getActive()?.kind !== "feedback"
    ) {
      const card = humanReviewCards.find((candidate) => candidate.id === observation.cardId)!;
      const worktreePath = taskResources(project, card.id).path;
      const noOpReportPending =
        record.feedbackRemediation?.status === "no-op" &&
        record.feedbackRemediation.outcomeReported !== true;
      const pending =
        feedbackLedgerStore
          .read(card.id)
          ?.entries.filter(
            (entry) =>
              entry.isCurrent !== false &&
              entry.status === "pending" &&
              entry.actionability === "actionable",
          ) ?? [];
      const selectedFeedbackId =
        pending.length === 0 ? null : feedbackOperationId(observation.headSha, pending);
      const feedbackLedger = feedbackLedgerStore.read(card.id);
      const currentFeedback = feedbackLedger?.entries ?? [];
      const repliesPending = currentFeedback.some(
        (entry) =>
          canReplyToFeedback(entry, feedbackLedger?.history) &&
          ["verified", "escalated"].includes(entry.status) &&
          entry.remediationCommitSha === observation.headSha,
      );
      const replyEventId = repliesPending
        ? feedbackReplyOperationId(observation.headSha, currentFeedback, feedbackLedger?.history)
        : null;
      const ciEventId = getCiRepairEventId(record, observation.headSha);
      const ciEligible = ciRepairEligibleForExternalHead(record, observation.ciEvaluation);
      const maintenanceNeeded =
        project.maintenance?.enabled !== false &&
        ["behind", "diverged"].includes(observation.baseRelation);
      const maintenanceEvent = queue.observePrMaintenance({
        cardId: card.id,
        headSha: observation.headSha,
        enqueuedAt: record.updatedAt,
        eligible: maintenanceNeeded,
      });
      for (const queued of queue.list()) {
        if (queued.cardId !== card.id || queued.status !== "queued") continue;
        if (queued.kind === "ci-repair" && queued.eventId === ciEventId)
          queue.setQueuedCiEligibility(
            queued.eventId,
            ciEligible &&
              observation.ciEvaluation.status === "failed" &&
              !["exhausted", "stopped"].includes(record.ciRepair?.status ?? ""),
          );
        if (
          (queued.kind === "feedback" &&
            (queued.observationArtifactId === undefined ||
              (!noOpReportPending &&
                observation.queuedFeedbackObservationIds?.includes(queued.eventId))) &&
            queued.eventId !== selectedFeedbackId &&
            queued.eventId !== replyEventId) ||
          (queued.kind === "ci-repair" && queued.eventId !== ciEventId) ||
          (queued.kind === "pr-maintenance" && queued.eventId !== maintenanceEvent?.eventId)
        )
          queue.retireSupersededObservation(queued.eventId);
      }
      if (
        ciEligible &&
        observation.ciEvaluation.status === "failed" &&
        !["exhausted", "stopped"].includes(record.ciRepair?.status ?? "")
      )
        queue.enqueue({
          projectId: project.id,
          cardId: card.id,
          eventId: ciEventId,
          operationKey: `${record.operationKey}:ci:${observation.headSha}`,
          kind: "ci-repair",
          enqueuedAt: record.updatedAt,
        });
      if (selectedFeedbackId !== null)
        queue.enqueue({
          projectId: project.id,
          cardId: card.id,
          eventId: selectedFeedbackId,
          operationKey: selectedFeedbackId,
          kind: "feedback",
          enqueuedAt: new Date().toISOString(),
        });
      if (replyEventId !== null)
        queue.enqueue({
          projectId: project.id,
          cardId: card.id,
          eventId: replyEventId,
          operationKey: replyEventId,
          kind: "feedback",
          enqueuedAt: record.createdAt,
        });
      if (selectedFeedbackId !== null || replyEventId !== null || noOpReportPending) {
        const operationId =
          replyEventId ??
          selectedFeedbackId ??
          `feedback-report:${record.feedbackRemediation!.operationId}`;
        if (queue.getActive() === null) {
          if (record.phase === "ci") {
            record = taskStore.compareAndSwap(
              card.id,
              record.revision,
              transitionTaskExecutionRecord(record, {
                type: "human-feedback-pending",
                eventId: `${operationId}:pending`,
                projectId: project.id,
                cardId: card.id,
                operationKey: record.operationKey,
                occurredAt: timestamp(record),
              }),
            );
          }
          const result = await runTaskSessionFeedbackCycle({
            project,
            card,
            observation,
            taskStore,
            planStore,
            ledgerStore: feedbackLedgerStore,
            mutationQueue: queue,
            trello,
            git,
            github,
            openCode,
            commands,
            worktreePath,
            prepareAttachmentContext: () => options.prepareAttachmentContext(card),
            signal,
            ...(emailNotifier === undefined ? {} : { emailNotifier }),
            ...(options.retryIntervalMs === undefined
              ? {}
              : { retryIntervalMs: options.retryIntervalMs }),
          });
          if (result !== "idle") return;
        }
      }
    }
    const ciStateKey = `${project.id}/${observation.cardId}/${observation.headSha}`;
    const ciState = observation.ciEvaluation.status;
    if (lastLoggedCiState.get(ciStateKey) !== ciState) {
      logger
        .child({ projectId: project.id, cardId: observation.cardId })
        .event(
          ciState === "waiting"
            ? `CI waiting for ${observation.headSha}`
            : ciState === "failed"
              ? `CI failed for ${observation.headSha}`
              : ciState === "passed"
                ? `CI passed for ${observation.headSha}`
                : `CI state uncertain for ${observation.headSha}`,
        );
      lastLoggedCiState.set(ciStateKey, ciState);
    }
    if (
      record !== null &&
      record.phase === "human-feedback" &&
      observation.ciEvaluation.status === "failed" &&
      ciRepairEligibleForExternalHead(record, observation.ciEvaluation) &&
      !["exhausted", "stopped"].includes(record.ciRepair?.status ?? "")
    ) {
      taskStore.compareAndSwap(
        record.cardId,
        record.revision,
        transitionTaskExecutionRecord(record, {
          type: "feedback-ci-failed",
          eventId: `${record.operationKey}:feedback-ci-failed:${observation.headSha}`,
          projectId: project.id,
          cardId: record.cardId,
          operationKey: record.operationKey,
          occurredAt: timestamp(record),
        }),
      );
      record = taskStore.read(observation.cardId);
    }
    if (hasUnresolvedLegacyMaintenance) continue;
    const resumingCiReview = canResumeCiReviewRepair(record, queue.getActive());
    if (record === null || (record.phase !== "ci" && !resumingCiReview)) continue;
    if (
      observation.ciEvaluation.status === "failed" &&
      !ciRepairEligibleForExternalHead(record, observation.ciEvaluation)
    ) {
      taskStore.compareAndSwap(
        record.cardId,
        record.revision,
        transitionTaskExecutionRecord(record, event(record, "human-feedback-pending")),
      );
      continue;
    }
    if (
      !resumingCiReview &&
      (observation.ciEvaluation.status === "waiting" ||
        observation.ciEvaluation.status === "uncertain")
    ) {
      if (
        record.ciObservationWindow?.headSha === observation.headSha &&
        record.ciObservationWindow.timedOut
      ) {
        taskStore.compareAndSwap(
          record.cardId,
          record.revision,
          transitionTaskExecutionRecord(record, event(record, "human-feedback-pending")),
        );
        logger
          .child({ projectId: project.id, cardId: record.cardId })
          .warn(
            `CI observation deadline reached; results remain uncertain for ${observation.headSha}: ${observation.ciEvaluation.diagnostic}`,
          );
      }
      continue;
    }
    if (observation.ciEvaluation.status === "failed" || resumingCiReview) {
      const ciEventId =
        queue.getActive()?.kind === "ci-repair"
          ? queue.getActive()!.eventId
          : getCiRepairEventId(record, observation.headSha);
      queue.enqueue({
        projectId: project.id,
        cardId: observation.cardId,
        eventId: ciEventId,
        operationKey: `${record.operationKey}:ci:${observation.headSha}`,
        kind: "ci-repair",
        enqueuedAt: record.updatedAt,
      });
      const activeMutation = queue.claimForRecovery(ciEventId);
      if (activeMutation === null || activeMutation.eventId !== ciEventId) continue;
      const card = humanReviewCards.find((candidate) => candidate.id === observation.cardId);
      let ciResult;
      try {
        logger
          .child({ projectId: project.id, cardId: observation.cardId })
          .event("CI repair started");
        if (card === undefined || record.primarySessionId === undefined) {
          throw new Error("CI repair requires the owned review card and primary session");
        }
        const worktreePath = taskResources(project, card.id).path;
        // Published PR correction operations are primary writers too. A lost
        // task session must be reconstructed before the CI repair reserves or
        // resumes its durable operation; otherwise the repair callback only
        // discovers the loss after dispatch has already entered the operation.
        const recovered = await reconcileOwnedTaskForResume(card, record, worktreePath);
        if (recovered === null || recovered.status !== "resume") continue;
        record = recovered.record;
        if (record === null || record.primarySessionId === undefined) continue;
        const ciRecord = record;
        await updateMaintenanceStatus(
          github,
          project,
          card,
          observation.pullRequestUrl,
          "repairing-ci",
          "CI correction",
          logger.child({ projectId: project.id, cardId: card.id }),
        );
        const ciSessionId = ciRecord.primarySessionId;
        if (ciSessionId === undefined) continue;
        const expectedBranch = taskResources(project, card.id).branch;
        const operationKey = record.operationKey;
        const ciRepairCycleId =
          ciRecord.ciRepair?.cycleId ??
          (ciRecord.feedbackRemediation === undefined
            ? `${operationKey}:ci`
            : `${operationKey}:ci:${ciRecord.feedbackRemediation.operationId}`);
        const ciReviewCycleId = `${operationKey}:ci-review:${ciRepairCycleId}`;
        const plan = planStore.read(card.id);
        let ciCard = card;
        let ciAttachments: CardAttachmentPromptContext | undefined;
        const refreshCiContext = async () => {
          ciCard = await trello.getCard(card.id);
          ciAttachments = await options.prepareAttachmentContext(ciCard);
          buildCardAttachmentPromptLines(ciAttachments);
          return {
            card: ciCard,
            ...(ciAttachments === undefined ? {} : { attachmentContext: ciAttachments }),
          };
        };
        const validationOptions = {
          project,
          cardId: card.id,
          expectedBranch,
          operationKey,
          worktreePath,
          taskRecordStore: taskStore,
          git,
          commands,
          signal,
          timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
        };
        let quality: Awaited<ReturnType<typeof runTaskSessionValidationWithRepairs>> | undefined;
        let latestReview: ImplementationReviewResult | null = null;
        const refreshQuality = async () => {
          quality = await runTaskSessionValidationWithRepairs({
            prepareContext: refreshCiContext,
            validation: validationOptions,
            openCode,
            planStore,
            card,
            expectedPrimarySessionId: ciSessionId,
            inspectPrimarySession: inspectSessionForWorktree(worktreePath),
            primaryOperationEvidence: {
              trustedRoot:
                ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                getProcessRuntime().artifactRoot,
              cwd: worktreePath,
            },
            repairRunOptions: {
              model: project.opencode.remediation.model,
              variant: project.opencode.remediation.variant,
              timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
              signal,
            },
          });
        };
        const rerunQualityAndReview = async () => {
          const reservedReview =
            taskStore.read(card.id)?.reviewRepair?.activePrimaryOperation !== undefined;
          if (!reservedReview && taskStore.read(card.id)?.phase === "review") {
            const recoveryOptions = {
              ...validationOptions,
              ciReviewRecovery: true,
            };
            quality = {
              validation: await runTaskSessionValidation(recoveryOptions),
              coverage: await runTaskSessionCoverage(recoveryOptions),
              attempts: taskStore.read(card.id)!.retryCounters.validation,
              record: taskStore.read(card.id)!,
            };
          } else if (!reservedReview) await refreshQuality();
          const runReview = async (
            previousFindings: readonly NonNullable<
              NonNullable<TaskExecutionRecord["reviewRepair"]>["findings"]
            >[number][],
          ) => {
            await refreshCiContext();
            if (quality === undefined)
              throw new Error("CI review recovery lacks current quality evidence");
            return runBoundedCiReview({
              project,
              card: ciCard,
              ...(ciAttachments === undefined ? {} : { attachmentContext: ciAttachments }),
              expectedBranch,
              operationKey,
              worktreePath,
              taskRecordStore: taskStore,
              planStore,
              git,
              openCode,
              validation: quality.validation,
              coverage: quality.coverage,
              previousFindings,
              runOptions: {
                model: project.opencode.review.model,
                variant: project.opencode.review.variant,
                timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
                signal,
              },
            });
          };
          if (taskStore.read(card.id)?.phase === "publication") {
            latestReview = (await runReview([])).review;
            return;
          }
          const existingRepair = taskStore.read(card.id)?.reviewRepair;
          const initialReviewRound =
            existingRepair?.activePrimaryOperation === undefined &&
            !["passed", "exhausted"].includes(existingRepair?.status ?? "")
              ? await runReview(
                  existingRepair?.cycleId === ciReviewCycleId
                    ? (existingRepair.findings ?? [])
                    : [],
                )
              : undefined;
          const reviewRoundRunner = createReviewRoundRunner(
            initialReviewRound === undefined
              ? undefined
              : {
                  review: initialReviewRound.review,
                  contentIdentity: initialReviewRound.contentIdentity,
                },
            async (previousFindings) => {
              const freshReview = await runReview(previousFindings);
              return {
                review: freshReview.review,
                contentIdentity: freshReview.contentIdentity,
              };
            },
          );
          const repairReview = async (
            review: ImplementationReviewResult,
            attempt: number,
            operationId: string,
            persistedPrompt?: string,
          ) => {
            await refreshCiContext();
            let latest = taskStore.read(card.id);
            if (latest === null) throw new Error("Task state disappeared during CI review repair");
            if (latest.phase === "review")
              taskStore.compareAndSwap(
                card.id,
                latest.revision,
                transitionTaskExecutionRecord(latest, event(latest, "review-failed")),
              );
            else if (latest.phase !== "implementation" && latest.phase !== "validation")
              throw new Error("CI review repair lost its owned execution checkpoint");
            if (
              latest.phase === "validation" &&
              latest.primaryOperations?.[operationId]?.status !== "completed"
            )
              throw new Error(
                "CI review validation checkpoint lacks a completed primary operation",
              );
            const prompt =
              persistedPrompt ??
              buildTaskSessionReviewRepairPrompt({
                projectId: project.id,
                card: ciCard,
                ...(ciAttachments === undefined ? {} : { attachmentContext: ciAttachments }),
                ...(plan === null ? {} : { approvedPlan: plan.plan }),
                review,
                attempt,
                maxAttempts: project.opencode.remediation.maxPasses,
              });
            const repaired = await runWithPrimaryTaskSession(
              taskStore,
              openCode,
              project.id,
              card.id,
              {
                taskEnvironment: project.taskEnvironment,
                model: project.opencode.remediation.model,
                variant: project.opencode.remediation.variant,
                timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
                signal,
                cwd: worktreePath,
                prompt,
              },
              { inspect: inspectSessionForWorktree(worktreePath) },
              {
                role: "primary",
                operationId,
                activity: "review-correction",
                inspectPending: (entry) =>
                  inspectPrimaryOperationEvidence(taskStore, card.id, entry.id, {
                    trustedRoot:
                      ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                      getProcessRuntime().artifactRoot,
                    cwd: worktreePath,
                  }),
              },
            );
            if (repaired.exitCode !== 0)
              throw new Error("Primary-session review correction failed during CI repair");
            latest = taskStore.read(card.id);
            if (latest === null)
              throw new Error("Task state disappeared after CI review correction");
            if (latest.phase === "implementation") {
              const validationPhase = transitionTaskExecutionRecord(
                latest,
                event(latest, "implementation-completed"),
              );
              taskStore.compareAndSwap(card.id, latest.revision, validationPhase);
            } else if (latest.phase !== "validation") {
              throw new Error("Task phase changed after CI review repair");
            }
            return parsePrimaryReviewRepairOutcome(
              repaired.output,
              review.blockingFindings.flatMap(({ id }) => (id === undefined ? [] : [id])),
              review.requirementAssessments
                .filter(({ status }) => status === "unsatisfied")
                .map(({ requirementId }) => requirementId),
            );
          };
          const ciReviewResult = await runTaskSessionReviewWithRepairs({
            maxAttempts: project.opencode.remediation.maxPasses,
            store: taskStore,
            projectId: project.id,
            cardId: card.id,
            operationKey,
            reviewCycleId: ciReviewCycleId,
            expectedPrimarySessionId: ciSessionId,
            runReview: reviewRoundRunner,
            repair: repairReview,
            buildRepairPrompt: async (review, attempt) => {
              await refreshCiContext();
              return buildTaskSessionReviewRepairPrompt({
                projectId: project.id,
                card: ciCard,
                ...(ciAttachments === undefined ? {} : { attachmentContext: ciAttachments }),
                ...(plan === null ? {} : { approvedPlan: plan.plan }),
                review,
                attempt,
                maxAttempts: project.opencode.remediation.maxPasses,
              });
            },
            rerunQuality: refreshQuality,
            getCurrentContentIdentity: () =>
              getTaskSessionSourceSnapshotIdentity(git, worktreePath),
          });
          latestReview = ciReviewResult.review;
          let latest = taskStore.read(card.id);
          if (latest === null) throw new Error("Task state disappeared after CI review");
          if (latest.reviewRepair !== undefined && latest.reviewRepair.cycleId !== ciReviewCycleId)
            latest = updateRecord(taskStore, latest, {
              reviewRepair: {
                ...latest.reviewRepair,
                cycleId: ciReviewCycleId,
              },
            });
          taskStore.compareAndSwap(
            card.id,
            latest.revision,
            transitionTaskExecutionRecord(
              latest,
              event(latest, latestReview.verdict === "pass" ? "review-passed" : "review-exhausted"),
            ),
          );
        };
        ciResult = await runTaskSessionCiRepairs({
          getSourceIdentity: () => getTaskSessionSourceSnapshotIdentity(git, worktreePath),
          maxAttempts: project.opencode.remediation.ciMaxPasses ?? 2,
          resumeReviewRepair: resumingCiReview,
          store: taskStore,
          projectId: project.id,
          cardId: card.id,
          operationKey,
          expectedPrimarySessionId: ciSessionId,
          headSha: observation.headSha,
          observeChecks: async (headSha) => {
            const ciObservation = await github.getCiObservations({
              cwd: project.repository.path,
              repository: project.repository.github,
              defaultBranch: project.repository.defaultBranch,
              headSha,
              ...(ciRecord.pullRequest == null
                ? {}
                : { pullRequestNumber: ciRecord.pullRequest.number }),
              project,
            });
            return evaluateCiChecks({
              expectedHeadSha: headSha,
              observedHeadSha: ciObservation.headSha,
              expectations: establishCiCheckExpectations(ciObservation.expectationSources),
              checks: ciObservation.checks,
            });
          },
          collectDiagnostics: (headSha, failures) =>
            collectCiFailureDiagnostics(github, project, headSha, failures),
          repairPrimarySession: async (diagnostics, attempt, sessionId, operationId) => {
            await updateMaintenanceStatus(
              github,
              project,
              card,
              observation.pullRequestUrl,
              "repairing-ci",
              "CI correction pass",
              logger.child({ projectId: project.id, cardId: card.id }),
            );
            const latestOperation = taskStore.read(card.id);
            if (latestOperation?.reviewRepair?.activePrimaryOperation !== undefined)
              throw new Error("CI primary correction cannot replace a reserved review writer");
            const activePrimaryOperation = latestOperation?.ciRepair?.activePrimaryOperation;
            const failedHeadSha =
              diagnostics[0]?.headSha ??
              (activePrimaryOperation?.promptArtifact === undefined
                ? undefined
                : latestOperation?.ciRepair?.headSha);
            if (
              failedHeadSha === undefined ||
              (diagnostics.length > 0 &&
                diagnostics.some((diagnostic) => diagnostic.headSha !== failedHeadSha))
            ) {
              throw new Error("CI repair diagnostics do not share one authoritative current head");
            }
            let latest = taskStore.read(card.id);
            if (latest === null || latest.primarySessionId !== sessionId)
              throw new Error("CI repair primary session ownership changed");
            if (
              latest.reviewObservation !== undefined ||
              latest.publicationQuality !== undefined ||
              latest.reviewRepair !== undefined
            ) {
              const ciReviewRepair = carryReviewRepairIntoCiCorrection(
                latest.reviewRepair,
                ciReviewCycleId,
              );
              latest = updateRecord(taskStore, latest, {
                reviewObservation: undefined,
                publicationQuality: undefined,
                reviewRepair: ciReviewRepair,
              });
            }
            // The card and its attachments are mutable while a task is paused;
            // refresh them at the point the primary writer is about to run.
            let currentCard: TrelloCard;
            let attachmentContext: CardAttachmentPromptContext | undefined;
            try {
              currentCard = await trello.getCard(card.id);
              attachmentContext = await options.prepareAttachmentContext(currentCard);
              buildCardAttachmentPromptLines(attachmentContext);
            } catch (error) {
              throw new Error(
                `CI repair is waiting for current Trello attachment context: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
              );
            }
            const sameCiReviewEpisode = latest.reviewRepair?.cycleId === ciReviewCycleId;
            const ciFailedTransitionInput = sameCiReviewEpisode
              ? {
                  ...latest,
                  reviewRepair: {
                    ...latest.reviewRepair!,
                    status: "active" as const,
                    stopReason: undefined,
                    activePrimaryOperation: undefined,
                    finishAfterNextReview: undefined,
                    finalReview: undefined,
                  },
                }
              : latest;
            latest = taskStore.compareAndSwap(
              card.id,
              latest.revision,
              transitionTaskExecutionRecord(ciFailedTransitionInput, event(latest, "ci-failed")),
            );
            if (!sameCiReviewEpisode) {
              latest = updateRecord(taskStore, latest, {
                retryCounters: { ...latest.retryCounters, review: 0 },
                reviewRepair: {
                  cycleId: ciReviewCycleId,
                  status: "active",
                  maxAttempts: project.opencode.remediation.maxPasses,
                },
              });
            }
            let prompt: string;
            const persistedPromptArtifact = latest.ciRepair?.activePrimaryOperation?.promptArtifact;
            if (persistedPromptArtifact !== undefined) {
              const persisted: unknown = taskStore.readPrimaryResultArtifact({
                reference: persistedPromptArtifact.reference as `sha256:${string}`,
                bytes: persistedPromptArtifact.bytes,
                ...(persistedPromptArtifact.path === undefined
                  ? {}
                  : { path: persistedPromptArtifact.path }),
              });
              if (
                typeof persisted !== "object" ||
                persisted === null ||
                !("prompt" in persisted) ||
                typeof persisted.prompt !== "string"
              )
                throw new Error("Persisted CI repair prompt artifact is invalid");
              prompt = persisted.prompt;
            } else {
              prompt = buildTaskSessionCiRepairPrompt({
                projectId: project.id,
                card: currentCard,
                ...(plan === null ? {} : { approvedPlan: plan.plan }),
                headSha: failedHeadSha,
                attempt,
                maxAttempts:
                  latest.ciRepair?.maxAttempts ?? project.opencode.remediation.ciMaxPasses ?? 2,
                diagnostics,
                ...(attachmentContext === undefined ? {} : { attachmentContext }),
              });
              const promptArtifact = taskStore.writePrimaryResultArtifact(`${operationId}:prompt`, {
                prompt,
              });
              if (latest.ciRepair?.activePrimaryOperation?.operationId !== operationId)
                throw new Error("CI repair primary reservation changed before prompt persistence");
              taskStore.compareAndSwap(card.id, latest.revision, {
                ...latest,
                ciRepair: {
                  ...latest.ciRepair,
                  activePrimaryOperation: {
                    ...latest.ciRepair.activePrimaryOperation,
                    promptArtifact,
                  },
                },
                revision: latest.revision + 1,
                updatedAt: timestamp(latest),
              });
            }
            const repaired = await runWithPrimaryTaskSession(
              taskStore,
              openCode,
              project.id,
              card.id,
              {
                taskEnvironment: project.taskEnvironment,
                model: project.opencode.remediation.model,
                variant: project.opencode.remediation.variant,
                timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
                signal,
                cwd: worktreePath,
                prompt,
              },
              { inspect: inspectSessionForWorktree(worktreePath) },
              {
                role: "primary",
                operationId,
                activity: "ci-correction",
                inspectPending: (entry) =>
                  inspectPrimaryOperationEvidence(taskStore, card.id, entry.id, {
                    trustedRoot:
                      ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                      getProcessRuntime().artifactRoot,
                    cwd: worktreePath,
                  }),
              },
            );
            if (repaired.exitCode !== 0) throw new Error("Primary-session CI repair failed");
            latest = taskStore.read(card.id);
            if (latest === null) throw new Error("Task state disappeared after primary CI repair");
            taskStore.compareAndSwap(
              card.id,
              latest.revision,
              transitionTaskExecutionRecord(latest, event(latest, "implementation-completed")),
            );
            const validationRecord = taskStore.read(card.id);
            if (validationRecord?.reviewRepair?.cycleId !== ciReviewCycleId)
              throw new Error("CI correction lost its durable review budget episode");
          },
          rerunLocalGatesAndReview: async () => {
            await updateMaintenanceStatus(
              github,
              project,
              card,
              observation.pullRequestUrl,
              "validating-pr-changes",
              "CI quality",
              logger.child({ projectId: project.id, cardId: card.id }),
            );
            try {
              await rerunQualityAndReview();
            } catch (error) {
              if (
                !(error instanceof TaskSessionReviewUnavailableError) ||
                signal.aborted ||
                quality === undefined
              )
                throw error;
              const identity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
              if (
                quality.validation.contentIdentity !== identity ||
                quality.coverage.contentIdentity !== identity
              )
                throw error;
              let latest = taskStore.read(card.id)!;
              if (latest.reviewRepair?.status === "active") {
                const reserved = latest.reviewRepair.activePrimaryOperation;
                if (
                  reserved &&
                  latest.primaryOperations?.[reserved.operationId]?.status !== "completed"
                )
                  throw error;
                latest = updateRecord(taskStore, latest, {
                  reviewRepair: {
                    ...latest.reviewRepair,
                    status: "stopped",
                    stopReason: "review-unavailable",
                    activePrimaryOperation: undefined,
                    finishAfterNextReview: undefined,
                    finalReview: undefined,
                  },
                });
              }
              if (latest.phase === "validation")
                latest = taskStore.compareAndSwap(
                  card.id,
                  latest.revision,
                  transitionTaskExecutionRecord(latest, event(latest, "validation-reviewed")),
                );
              if (latest.phase === "review")
                latest = taskStore.compareAndSwap(
                  card.id,
                  latest.revision,
                  transitionTaskExecutionRecord(latest, event(latest, "review-unavailable")),
                );
              updateRecord(taskStore, latest, {
                reviewUnavailable: {
                  contentIdentity: identity,
                  diagnostic: error.message.slice(0, 1000),
                },
              });
              latestReview = null;
            }
          },
          publishSamePullRequest: async () => {
            await updateMaintenanceStatus(
              github,
              project,
              card,
              observation.pullRequestUrl,
              "updating-remote",
              "CI publication",
              logger.child({ projectId: project.id, cardId: card.id }),
            );
            if (quality === undefined)
              throw new Error("CI publication lacks current quality evidence");
            let latest = taskStore.read(card.id);
            if (latest === null || latest.phase !== "publication")
              throw new Error("CI repair did not reach publication phase");
            const qualityIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
            const validationEvidence = quality.validation;
            const gateInput: VerifiedPublicationDecisionInput = {
              currentContentIdentity: qualityIdentity,
              ...(project.repository.validationCommand === undefined ? {} : { validationCommand }),
              validation: validationEvidence,
              ...(project.repository.coverageCommand === undefined
                ? {}
                : { coverageCommand: project.repository.coverageCommand }),
              coverage: quality.coverage,
              review: latestReview,
            };
            updateRecord(taskStore, latest, {
              publicationQuality: {
                contentIdentity: qualityIdentity,
                validation: toPersistedQualityEvidence(quality.validation),
                coverageEvidence: toPersistedQualityEvidence(quality.coverage),
                review: latestReview,
              },
            });
            const existingPullRequestUrl = taskStore.read(card.id)?.pullRequest?.url;
            if (existingPullRequestUrl === undefined) {
              throw new Error("CI repair cannot publish without the persisted existing PR URL");
            }
            const ciRepairOperationId = taskStore.read(card.id)?.ciRepair?.activePrimaryOperation
              ?.operationId;
            if (ciRepairOperationId === undefined)
              throw new Error("CI repair commit message has no durable commit intent");
            let commitMessage = "fix(ci): address observed check failures";
            try {
              commitMessage = await runTaskSessionCommitMessage({
                project,
                card,
                operationKey,
                commitIntentId: ciRepairOperationId,
                operationId: `${ciRepairOperationId}:commit-message`,
                worktreePath,
                taskRecordStore: taskStore,
                git,
                openCode,
                runOptions: commitMessageRunOptions(
                  project,
                  signal,
                  getSessionLogPath(project.id, card.id),
                ),
              });
            } catch (error) {
              if (
                signal.aborted ||
                !(error instanceof CommitMessageAdviceUnavailableError) ||
                findPrimaryRecoveryError(error) !== undefined ||
                error instanceof CommitMessageRecoveryBlockedError
              )
                throw error;
            }
            let preparedGate = gateInput;
            const newHead = await publishTaskSessionCard({
              trello,
              git,
              github,
              opencode: openCode,
              commands,
              project,
              card,
              worktreePath,
              branch: expectedBranch,
              expectedExistingPullRequestUrl: existingPullRequestUrl,
              commitMessage,
              reviewResult:
                latestReview?.verdict === "pass"
                  ? "Passed"
                  : latestReview === null
                    ? "Unavailable"
                    : "Failed",
              remediationResult: repairSummary(
                "CI remediation",
                taskStore.read(card.id)?.retryCounters.ci ?? 1,
                taskStore.read(card.id)?.ciRepair?.maxAttempts ??
                  project.opencode.remediation.ciMaxPasses ??
                  2,
              ),
              ...(emailNotifier === undefined ? {} : { emailNotifier }),
              claimHumanReviewNotification: (commitSha) =>
                taskStore.claimHumanReviewNotification(card.id, commitSha),
              verifiedDescriptionFacts: () => [
                ...publicationQualityFacts(preparedGate),
                ...taskRepairFacts(taskStore.read(card.id)),
                ...reviewConcernFacts(
                  preparedGate.review === null
                    ? taskStore.read(card.id)?.reviewUnavailable?.priorReview
                    : undefined,
                  true,
                ),
              ],
              signal,
              initialEvidence: gateInput,
              verifyPreparedContent: async () => {
                if (
                  (await getTaskSessionSourceSnapshotIdentity(git, worktreePath)) ===
                  gateInput.currentContentIdentity
                )
                  return gateInput;
                await refreshCiContext();
                const validationNow = await runTaskSessionValidation(validationOptions);
                const coverageNow = await runTaskSessionCoverage(validationOptions);
                persistQualityEvidence(
                  taskStore,
                  taskStore.read(card.id)!,
                  operationKey,
                  validationNow,
                  coverageNow,
                );
                let reviewNow: ImplementationReviewResult | null = null;
                try {
                  reviewNow = (
                    await runBoundedCiReview({
                      project,
                      card: ciCard,
                      ...(ciAttachments === undefined ? {} : { attachmentContext: ciAttachments }),
                      expectedBranch,
                      operationKey,
                      worktreePath,
                      taskRecordStore: taskStore,
                      planStore,
                      git,
                      openCode,
                      validation: validationNow,
                      coverage: coverageNow,
                      runOptions: {
                        model: project.opencode.review.model,
                        variant: project.opencode.review.variant,
                        timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
                        signal,
                      },
                    })
                  ).review;
                } catch (error) {
                  if (!(error instanceof TaskSessionReviewUnavailableError) || signal.aborted)
                    throw error;
                  const current = taskStore.read(card.id)!;
                  updateRecord(taskStore, current, {
                    reviewUnavailable: {
                      contentIdentity: validationNow.contentIdentity,
                      diagnostic: error.message.slice(0, 1000),
                    },
                  });
                }
                const identity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
                preparedGate = {
                  currentContentIdentity: identity,
                  ...(project.repository.validationCommand === undefined
                    ? {}
                    : { validationCommand }),
                  validation: validationNow,
                  ...(project.repository.coverageCommand === undefined
                    ? {}
                    : { coverageCommand: project.repository.coverageCommand }),
                  coverage: coverageNow,
                  review: reviewNow,
                };
                const evidenceRecord = taskStore.read(card.id);
                if (evidenceRecord === null)
                  throw new Error(
                    "Task record disappeared while storing CI repair publication evidence",
                  );
                updateRecord(taskStore, evidenceRecord, {
                  publicationQuality: {
                    contentIdentity: identity,
                    validation: toPersistedQualityEvidence(validationNow),
                    coverageEvidence: toPersistedQualityEvidence(coverageNow),
                    review: reviewNow,
                    reviewPreviousFindingIds:
                      reviewNow?.previousFindingAssessments?.map(({ findingId }) => findingId) ??
                      [],
                  },
                });
                return preparedGate;
              },
            });
            const pr = await github.findPullRequestState({
              cwd: project.repository.path,
              repository: project.repository.github,
              headBranch: expectedBranch,
              baseBranch: project.repository.defaultBranch,
              project,
            });
            if (pr === null || pr.headRefOid !== newHead || pr.state !== "OPEN")
              throw new Error(
                "CI correction did not update the existing open PR to its published head",
              );
            latest = taskStore.read(card.id);
            if (latest === null || latest.phase !== "publication")
              throw new Error("Task state changed during CI correction publication");
            taskStore.compareAndSwap(
              card.id,
              latest.revision,
              transitionTaskExecutionRecord(latest, {
                type: "publication-completed",
                eventId: `${operationKey}:ci-repair-publication:${taskStore.read(card.id)?.retryCounters.ci ?? 1}`,
                projectId: project.id,
                cardId: card.id,
                operationKey,
                occurredAt: timestamp(latest),
                pullRequest: {
                  number: Number(new URL(pr.url).pathname.split("/").at(-1)),
                  url: pr.url,
                  headSha: newHead,
                },
              }),
            );
            return newHead;
          },
        });
      } catch (error) {
        const current = taskStore.read(observation.cardId);
        if (current !== null && options.retryIntervalMs !== undefined) {
          const disposition = persistPrimaryOperationRecovery(
            taskStore,
            current,
            error,
            options.retryIntervalMs,
          );
          if (disposition === "waiting" || disposition === "published-blockage") {
            if (queue.ownsActive(ciEventId)) queue.releaseForRecovery(ciEventId);
            await updateMaintenanceStatus(
              github,
              project,
              card!,
              observation.pullRequestUrl,
              "automation-recovery",
              "CI recovery",
              logger.child({
                projectId: project.id,
                cardId: observation.cardId,
              }),
            );
            continue;
          }
        }
        if (queue.ownsActive(ciEventId)) queue.fail(ciEventId);
        if (card) {
          try {
            await updateMaintenanceStatus(
              github,
              project,
              card,
              observation.pullRequestUrl,
              "automation-recovery",
              "CI recovery",
              logger.child({ projectId: project.id, cardId: card.id }),
            );
          } catch (statusError) {
            throw new AggregateError(
              [error, statusError],
              "CI correction and status reconciliation require recovery",
              { cause: statusError },
            );
          }
        }
        throw error;
      }
      try {
        const finished = taskStore.read(card.id)!;
        const finalEvaluation =
          ciResult.status === "passed"
            ? {
                status: "passed" as const,
                expectedHeadSha: ciResult.headSha,
                expectedCheckNames: observation.expectedCheckNames,
              }
            : ciResult.status === "waiting"
              ? ciResult.evaluation
              : ciResult.headSha === observation.headSha
                ? observation.ciEvaluation
                : {
                    status: "uncertain" as const,
                    expectedHeadSha: ciResult.headSha,
                    observedHeadSha: ciResult.headSha,
                    expectedCheckNames: observation.expectedCheckNames,
                    diagnostic: "Published correction awaits current-revision CI results",
                  };
        await refreshTaskSessionCiOutcome({
          project,
          card,
          github,
          record: finished,
          maintenanceStore,
          evaluation: finalEvaluation,
        });
        await updateMaintenanceStatus(
          github,
          project,
          card,
          observation.pullRequestUrl,
          null,
          "CI correction finished",
          logger.child({ projectId: project.id, cardId: card.id }),
        );
        if (ciResult.status === "waiting") {
          queue.requeueAfterVerifiedRecovery(ciEventId);
          queue.setQueuedCiEligibility(ciEventId, false);
        } else queue.complete(ciEventId);
      } catch (error) {
        if (queue.ownsActive(ciEventId)) queue.releaseForRecovery(ciEventId);
        throw error;
      }
      logger
        .child({ projectId: project.id, cardId: observation.cardId })
        .event(
          ciResult.status === "passed"
            ? "CI repair succeeded"
            : ciResult.status === "waiting"
              ? "CI repair published; awaiting current-head checks"
              : ciResult.status === "stopped"
                ? `CI repair stopped (${ciResult.reason}); existing PR remains available for human review`
                : "CI repair exhausted; existing PR remains available for human review",
        );
      if (ciResult.status === "passed") {
        const latest = taskStore.read(card.id);
        if (latest !== null && latest.phase === "ci")
          taskStore.compareAndSwap(
            card.id,
            latest.revision,
            transitionTaskExecutionRecord(latest, event(latest, "ci-passed-awaiting-human")),
          );
      }
      continue;
    }
    const checksPassed = observation.ciEvaluation.status === "passed";
    if (!checksPassed) continue;
    taskStore.compareAndSwap(
      record.cardId,
      record.revision,
      transitionTaskExecutionRecord(record, event(record, "ci-passed-awaiting-human")),
    );
    // Passing CI and local quality evidence never authorizes an orchestrator merge.
  }
  if (executionRecoveryBlocked || readTerminalPrFence(ProjectRunAuthority.current(project.id)))
    return;
  if (
    executionRecoveryCard !== undefined &&
    canonicalCardId !== undefined &&
    !recoveryCheckedThisPoll.has(canonicalCardId)
  ) {
    if (taskStore.read(executionRecoveryCard.id)?.feedbackCardMove) {
      await reconcilePendingFeedbackCardMove({
        project,
        cardId: executionRecoveryCard.id,
        taskStore,
        trello,
        github,
      });
      executionRecoveryCard = await trello.getCard(executionRecoveryCard.id);
    }
    const recoveryRecord = taskStore.read(executionRecoveryCard.id);
    if (recoveryRecord === null)
      throw new Error(`Canonical recovery task disappeared: ${executionRecoveryCard.id}`);
    const authority = ProjectRunAuthority.current(project.id);
    const recoveryRun = authority?.store.read();
    let committed: Awaited<ReturnType<typeof inspectCommittedFeedbackPublication>> = null;
    if (
      authority &&
      recoveryRun &&
      !hasUnresolvedLegacyMaintenance &&
      getCommittedFeedbackPublicationCandidate(recoveryRun, recoveryRecord)
    ) {
      const prior = readPublishedRecoveryWait(recoveryRun, recoveryRecord);
      if (prior && Date.now() < Date.parse(prior.retryAt)) return;
      try {
        committed = await inspectCommittedFeedbackPublication({
          project,
          authority,
          card: executionRecoveryCard,
          task: recoveryRecord,
          git,
          github,
          commands,
          signal,
        });
      } catch (error) {
        if (signal.aborted) throw error;
        const reason = sanitizeControlledText(
          error instanceof Error ? error.message : "Committed feedback recovery inspection failed",
        ).slice(0, 2_000);
        const deferred = {
          reason,
          retryAt: new Date(
            Date.now() + Math.max(options.retryIntervalMs ?? 0, 60_000),
          ).toISOString(),
          taskRevision: recoveryRecord.revision,
        };
        authority.mutate(
          publishedRecoveryWaitKey,
          deferred,
          () => ({ value: deferred, result: undefined }),
          parsePublishedRecoveryWait,
        );
        if (prior?.reason !== reason)
          logger
            .child({ projectId: project.id, cardId: recoveryRecord.cardId })
            .warn(`Committed feedback recovery deferred until ${deferred.retryAt}: ${reason}`);
        return;
      }
    }
    if (committed) {
      const card = executionRecoveryCard;
      mutationBlockStore.resolve(`external-pr-head:${card.id}`);
      taskStore.compareAndSwap(card.id, recoveryRecord.revision, {
        ...recoveryRecord,
        phase: "publication",
        recoveryAttentionReason: undefined,
        recoveryWait: undefined,
        feedbackCommitRecoveryAttemptEventId: committed.operationId,
        revision: recoveryRecord.revision + 1,
        updatedAt: timestamp(recoveryRecord),
      });
      logger
        .child({ projectId: project.id, cardId: card.id })
        .event(
          `Recovered original committed feedback correction ${committed.commitSha} for ${committed.pullRequestUrl}`,
        );
      await runTaskSessionFeedbackCycle({
        project,
        card,
        taskStore,
        planStore,
        ledgerStore: feedbackLedgerStore,
        mutationQueue: queue,
        trello,
        git,
        github,
        openCode,
        commands,
        signal,
        worktreePath: committed.resources.path,
        recoveredCommitSha: committed.commitSha,
        recoveredAlreadyPublished: committed.alreadyPublished,
        observation: {
          state: "OPEN",
          cardId: card.id,
          pullRequestUrl: committed.pullRequestUrl,
          headSha: committed.parent,
          ciEvaluation: {
            status: "uncertain",
            expectedHeadSha: committed.parent,
            observedHeadSha: committed.parent,
            expectedCheckNames: [],
            diagnostic: "Recovering a local commit; CI will be observed after publication",
          },
          expectedCheckNames: [],
          feedbackIds: [],
          requestedChanges: null,
          conversationComments: [],
          baseRelation: "uncertain",
        },
        prepareAttachmentContext: () => options.prepareAttachmentContext(card),
        ...(emailNotifier === undefined ? {} : { emailNotifier }),
        ...(options.retryIntervalMs === undefined
          ? {}
          : { retryIntervalMs: options.retryIntervalMs }),
      });
      return;
    }
    const recoveryPath = taskResources(project, executionRecoveryCard.id).path;
    const recovery = await reconcileOwnedTaskForResume(
      executionRecoveryCard,
      recoveryRecord,
      recoveryPath,
    );
    if (recovery === null || recovery.status !== "resume") {
      return;
    }
    recoveryCheckedThisPoll.add(canonicalCardId);
  }
  const latestHumanReviewCards = await getCardsForDiscovery(
    trello,
    project.id,
    project.trello.reviewListId,
    "Could not re-read task-session Human Review cards",
    signal,
  );
  const latestCanonicalCardId = ProjectRunAuthority.current(project.id)?.cardId;
  const latestCanonicalTask = latestCanonicalCardId ? taskStore.read(latestCanonicalCardId) : null;
  if (
    latestCanonicalCardId &&
    (latestCanonicalTask?.phase === "ci" ||
      latestCanonicalTask?.phase === "human-feedback" ||
      canResumeFailedFeedbackReview(latestCanonicalTask, queue.getActive()) ||
      canResumeFeedbackReviewRepair(latestCanonicalTask, queue.getActive())) &&
    !latestHumanReviewCards.some((candidate) => candidate.id === latestCanonicalCardId)
  )
    latestHumanReviewCards.push(await trello.getCard(latestCanonicalCardId));
  options.onHumanReviewCardsObserved?.(latestHumanReviewCards.map((card) => card.id));
  let externalHeadDuringPoll = false;
  const latestObservations = await observeTaskSessionReviewCards({
    project,
    cards: latestHumanReviewCards,
    taskRecordStore: taskStore,
    github,
    cwd: project.repository.path,
    onExternalHead: () => {
      externalHeadDuringPoll = true;
    },
  });
  if (externalHeadDuringPoll) return;
  await reconcileUnobservedTerminalPrEvents({
    project,
    queue,
    taskStore,
    maintenanceStore,
    github,
    trello,
    signal,
    observedReviewCardIds: latestHumanReviewCards.map((card) => card.id),
  });
  for (const observation of latestObservations) {
    if (observation.state !== "OPEN") continue;
    const card = latestHumanReviewCards.find((candidate) => candidate.id === observation.cardId);
    const record = taskStore.read(observation.cardId);
    if (!card || !record) continue;
    if (
      ProjectRunAuthority.current(project.id)?.cardId !== observation.cardId &&
      record.recoveryWait === undefined &&
      card.idList === project.trello.reviewListId &&
      !recoveryCheckedThisPoll.has(observation.cardId)
    )
      continue;
    const recoveryPath = taskResources(project, observation.cardId).path;
    const recovery = await reconcileOwnedTaskForResume(card, record, recoveryPath);
    if (recovery === null || recovery.status !== "resume") return;
  }
  if (
    project.maintenance?.enabled !== false ||
    maintenanceStore
      .inspect()
      .some(
        (operation) =>
          operation.strategy === "merge" && !["completed", "cancelled"].includes(operation.status),
      )
  ) {
    for (const observation of latestObservations) {
      if (
        observation.state !== "OPEN" ||
        (observation.baseRelation !== "behind" &&
          observation.baseRelation !== "diverged" &&
          !maintenanceStore
            .inspect()
            .some(
              (operation) =>
                operation.strategy === "merge" &&
                operation.cardId === observation.cardId &&
                !["completed", "cancelled"].includes(operation.status),
            ))
      )
        continue;
      const task = taskStore.read(observation.cardId);
      const card = latestHumanReviewCards.find((candidate) => candidate.id === observation.cardId);
      const storedPlan = planStore.read(observation.cardId);
      if (task === null || card === undefined) continue;
      const scope = readTaskScope(project.id, card.id);
      const requirements =
        scope === null
          ? (storedPlan?.plan.requirements ?? [
              {
                id: "TASK",
                text: `${card.name}\n${card.desc}`,
                verification:
                  "Inspect the actual task implementation and available quality evidence",
              },
            ])
          : [taskScopeCriterion(scope)];
      if (storedPlan === null) {
        const diagnosticKey = `${project.id}:${observation.cardId}:${observation.headSha}`;
        if (!reportedMissingMaintenancePlans.has(diagnosticKey)) {
          logger
            .child({ projectId: project.id, cardId: observation.cardId })
            .warn(
              "PR maintenance has no advisory plan; reviewing against the current task purpose instead",
            );
          reportedMissingMaintenancePlans.add(diagnosticKey);
        }
      }
      const pendingHuman =
        feedbackLedgerStore
          .read(card.id)
          ?.entries.some(
            (entry) =>
              entry.isCurrent !== false &&
              entry.actionability === "actionable" &&
              entry.status === "pending",
          ) ?? false;
      const maintenanceResult = await maintainOutdatedPr({
        project,
        card,
        task,
        worktreePath: taskResources(project, card.id).path,
        git,
        github,
        commands,
        mutationQueue: queue,
        taskStore,
        maintenanceStore,
        signal,
        eligible: observation.baseRelation === "behind" || observation.baseRelation === "diverged",
        hasRequestedChanges: pendingHuman,
        hasUnresolvedFeedback: pendingHuman,
        requirementIds: requirements.map((requirement) => requirement.id),
        review: async ({
          contentIdentity,
          preparedHead,
          baseHead,
          previousHead,
          requirementIds,
          validation,
          coverage,
          signal: reviewSignal,
        }) =>
          runPrMaintenanceReview({
            openCode,
            project,
            card: cardWithOriginalTaskScope(card, scope),
            worktreePath: taskResources(project, card.id).path,
            approvedRequirements: requirements,
            ...(scope === null ? {} : { scopeRevision: scope.revision }),
            comparisonGit: git,
            incorporatedTarget: baseHead,
            previousHead,
            changedFiles: await git.getChangedFiles(taskResources(project, card.id).path, baseHead),
            requirementIds,
            preparedHead,
            contentIdentity,
            validation,
            coverage,
            signal: reviewSignal,
          }),
        remediateConflict: async ({
          conflictedPaths,
          merge,
          operationId: conflictOperationId,
          attempt,
          signal: remediationSignal,
        }) => {
          if (task.primarySessionId === undefined)
            throw new Error(
              "PR maintenance conflict remediation requires the primary task session",
            );
          const currentCard = await trello.getCard(card.id);
          const attachmentContext = await options.prepareAttachmentContext(currentCard);
          const result = await runWithPrimaryTaskSession(
            taskStore,
            openCode,
            project.id,
            card.id,
            {
              cwd: taskResources(project, card.id).path,
              taskEnvironment: project.taskEnvironment,
              model: project.opencode.remediation.model,
              variant: project.opencode.remediation.variant,
              timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
              signal: remediationSignal,
              sessionLogPath: getSessionLogPath(project.id, card.id),
              sessionLabel: `PR maintenance conflict remediation pass ${attempt}`,
              prompt: [
                "Resolve only the active conflicts in this additive target merge on the existing published task branch.",
                `Task: ${currentCard.name}`,
                `Task description: ${currentCard.desc.trim() || "(No task description was provided.)"}`,
                ...buildCardAttachmentPromptLines(attachmentContext),
                `Task branch: ${taskResources(project, card.id).branch}`,
                `Merge target commit: ${merge.targetHead}`,
                `Original task head: ${merge.originalHead}`,
                `Attempt: ${attempt} of ${project.opencode.remediation.maxPasses}`,
                `Exact currently conflicted paths:\n${conflictedPaths.map((file) => `- ${file}`).join("\n")}`,
                "Preserve both the task's intended changes and compatible changes from upstream. Edit only the exact conflicted paths; never discard either side automatically. Do not run Git commands, stage, commit or complete the merge. The orchestrator owns staging, merge completion, validation and publication.",
                "Do not push, create or modify pull requests, or perform unrelated work.",
              ].join("\n\n"),
            },
            {
              inspect: inspectSessionForWorktree(taskResources(project, card.id).path),
            },
            {
              role: "primary",
              operationId: conflictOperationId,
              activity: "merge-conflict-correction",
              inspectPending: (entry) =>
                inspectPrimaryOperationEvidence(taskStore, card.id, entry.id, {
                  trustedRoot:
                    ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                    getProcessRuntime().artifactRoot,
                  cwd: taskResources(project, card.id).path,
                }),
            },
          );
          if (result.exitCode !== 0)
            throw new Error(
              `PR maintenance conflict remediation exited with code ${result.exitCode}`,
            );
        },
      });
      if (maintenanceResult === "deferred") {
        const diagnosticKey = `${project.id}:${observation.cardId}:${observation.pullRequestUrl}`;
        if (!reportedDeferredMaintenance.has(diagnosticKey)) {
          logger
            .child({ projectId: project.id, cardId: observation.cardId })
            .warn(
              `Routine PR maintenance is unavailable; preserving published history, local worktree, and PR ${observation.pullRequestUrl}`,
            );
          reportedDeferredMaintenance.add(diagnosticKey);
        }
        // Avoid repeatedly dispatching routine maintenance this poll. Do not
        // claim the unresolved legacy-operation block: ordinary maintenance
        // deferral alone does not block unrelated safe writers.
      } else return; // Reobserve the published head or retained merge before any later writer.
    }
  }
  let feedbackNeedsAttention = false;
  for (const observation of latestObservations) {
    if (observation.state !== "OPEN") continue;
    if (hasUnresolvedLegacyMaintenance) continue;
    const initialRecord = taskStore.read(observation.cardId);
    if (initialRecord === null) continue;
    const resumableFeedbackReview = canResumeFailedFeedbackReview(initialRecord, queue.getActive());
    const resumableFeedbackRepair = canResumeFeedbackReviewRepair(initialRecord, queue.getActive());
    if (
      initialRecord.phase !== "human-feedback" &&
      !resumableFeedbackReview &&
      !resumableFeedbackRepair
    )
      continue;
    // A healthy, idle Human Review task has no operation to resume. Avoid
    // turning a routine poll into a primary-session/worktree recovery check;
    // that check is required immediately before acting on feedback, but an
    // idle review remains owned by the human. PR terminal state was already
    // authoritatively observed above and remains handled by the terminal path.
    const idleHumanReview =
      initialRecord.phase === "human-feedback" &&
      !resumableFeedbackReview &&
      observation.feedbackIds.length === 0 &&
      observation.requestedChanges === null &&
      observation.conversationComments.length === 0;
    const card = latestHumanReviewCards.find((candidate) => candidate.id === initialRecord.cardId);
    if (card === undefined)
      throw new Error(`Observed task-session review card disappeared: ${initialRecord.cardId}`);
    const recovery = idleHumanReview
      ? null
      : await reconcileOwnedTaskForResume(
          card,
          initialRecord,
          taskResources(project, card.id).path,
        );
    if (!idleHumanReview && (recovery === null || recovery.status !== "resume")) continue;
    const record = recovery?.record ?? initialRecord;
    if (record.primarySessionId === undefined) continue;
    if (resumableFeedbackReview) {
      // Durable one-shot authorization. An unsuccessful retry must not be
      // reattempted by every poll or by a fresh worker after restart.
      taskStore.compareAndSwap(record.cardId, record.revision, {
        ...record,
        feedbackRecoveryAttemptEventId: queue.getActive()!.eventId,
        revision: record.revision + 1,
        updatedAt: timestamp(record),
      });
    }
    const feedbackResult = await runTaskSessionFeedbackCycle({
      project,
      card,
      observation,
      taskStore,
      planStore,
      ledgerStore: feedbackLedgerStore,
      mutationQueue: queue,
      trello,
      git,
      github,
      openCode,
      commands,
      worktreePath: taskResources(project, card.id).path,
      prepareAttachmentContext: () => options.prepareAttachmentContext(card),
      ...(emailNotifier === undefined ? {} : { emailNotifier }),
      signal,
      ...(options.retryIntervalMs === undefined
        ? {}
        : { retryIntervalMs: options.retryIntervalMs }),
    });
    if (feedbackResult === "attention-required") feedbackNeedsAttention = true;
  }
  if (feedbackNeedsAttention) return;
  const pendingFeedbackReview = queue.getActive();
  const pendingFeedbackTask =
    pendingFeedbackReview?.kind === "feedback"
      ? taskStore.read(pendingFeedbackReview.cardId)
      : null;
  if (
    pendingFeedbackTask?.feedbackRemediation?.status === "changed" &&
    ["implementation", "validation", "review", "publication"].includes(pendingFeedbackTask.phase)
  ) {
    // A feedback-owned review must never fall through to initial implementation
    // recovery if its reservation, identity or owning queue cannot be resumed.
    return;
  }
  if (pendingFeedbackReview?.kind === "ci-repair") {
    const pendingCi = taskStore.read(pendingFeedbackReview.cardId);
    if (
      pendingCi?.ciRepair?.activePrimaryOperation !== undefined &&
      pendingCi.reviewRepair !== undefined &&
      ["implementation", "validation", "review"].includes(pendingCi.phase)
    )
      return;
  }
  const refinementAuthority = ProjectRunAuthority.current(project.id);
  const canonicalRun = refinementAuthority?.store.read();
  if (
    refinementAuthority &&
    canonicalRun?.taskKind === "refinement" &&
    canonicalRun.lifecycle === "failed" &&
    canonicalRun.terminalEvidence?.prOutcome === "no-pr-failure"
  ) {
    const failed = await getCardsForDiscovery(
      trello,
      project.id,
      project.trello.failedListId,
      "Could not verify terminal refinement failure before releasing ownership",
      signal,
    );
    if (!failed.some((candidate) => candidate.id === canonicalRun.cardId))
      throw new Error("Terminal refinement failure is not present in Failed");
    const event = queue.getActive();
    if (event?.kind === "refinement" && event.cardId === canonicalRun.cardId) {
      const owner = queue.claimForRecovery(event.eventId);
      if (owner === null) throw new Error("Could not recover terminal refinement queue event");
      queue.complete(owner.eventId);
    }
    await refinementAuthority.releaseVerifiedTerminal();
    return;
  }
  const pendingRefinementFailure =
    queue.getActive() ?? recoverableRefinementMutation(queue, refinementAuthority);
  if (
    refinementAuthority &&
    pendingRefinementFailure?.kind === "refinement" &&
    (hasExhaustedRefinementSetup(refinementAuthority, pendingRefinementFailure.cardId) ||
      refinementAnalysisFailure(refinementAuthority))
  ) {
    const owner = queue.claimForRecovery(pendingRefinementFailure.eventId);
    if (owner === null) throw new Error("Could not claim exhausted refinement setup for recovery");
    try {
      const failureCard = await trello.getCard(owner.cardId);
      await finalizeRefinementSetupFailure({
        ...(emailNotifier ? { emailNotifier } : {}),
        authority: refinementAuthority,
        queue,
        queueEventId: owner.eventId,
        trello,
        project,
        card: failureCard,
        reason:
          "Repository setup failed after three bounded executions; setup effects and process evidence are preserved",
        signal,
      });
    } catch (error) {
      if (queue.ownsActive(owner.eventId)) queue.releaseForRecovery(owner.eventId);
      throw error;
    }
    return;
  }
  const creationOwner = queue.getActive();
  const creationRecord =
    creationOwner?.kind === "implementation"
      ? taskStore.read(creationOwner.cardId)
      : canonicalCardId
        ? taskStore.read(canonicalCardId)
        : null;
  if (creationRecord && hasPendingSessionCreation(creationRecord)) {
    const ownedPath = taskResources(project, creationRecord.cardId).path;
    const outcome = await reconcileSessionCreation({
      store: taskStore,
      cardId: creationRecord.cardId,
      cwd: ownedPath,
      retryIntervalMs: options.retryIntervalMs ?? 15_000,
      verifyOwnership: async () => {
        assertOwnedTaskWorktreePath(project, ownedPath);
        const card = await trello.getCard(creationRecord.cardId);
        return (
          creationOwner?.kind === "implementation" &&
          creationOwner.operationKey === creationRecord.operationKey &&
          creationRecord.expectedBranch === taskResources(project, creationRecord.cardId).branch &&
          card.id === creationRecord.cardId &&
          card.idList === project.trello.workingListId &&
          (await git.getCurrentBranch(ownedPath)) === creationRecord.expectedBranch &&
          (await git.getRebaseState(ownedPath)) === null &&
          queue.claimForRecovery(creationOwner.eventId) !== null
        );
      },
      readSessions: () =>
        readOpenCodeSessionInventory({
          commands,
          cwd: ownedPath,
          signal,
          timeoutMilliseconds: 30_000,
        }),
    }).catch((error: unknown) => {
      if (creationOwner && queue.ownsActive(creationOwner.eventId))
        queue.releaseForRecovery(creationOwner.eventId);
      throw error;
    });
    if (outcome === "waiting") {
      if (creationOwner && queue.ownsActive(creationOwner.eventId))
        queue.releaseForRecovery(creationOwner.eventId);
      const waiting = taskStore.read(creationRecord.cardId);
      if (
        waiting &&
        (waiting.recoveryWait?.attempts ?? 0) >= OPERATION_RECOVERY_MAX_EXECUTIONS &&
        !waiting.sessionCreationAttentionNotified &&
        emailNotifier &&
        emailNotifier.isEventEnabled?.("attentionRequired") !== false
      ) {
        await notifyAttentionRequired(
          emailNotifier,
          {
            project,
            category: "Session creation recovery",
            reason:
              "Initial OpenCode session creation remains unresolved. Automatic evidence rechecks retain ownership; inspect the retained process and session diagnostics if operator proof is needed.",
            cardIds: [waiting.cardId],
            sessionLogPaths: [getSessionLogPath(project.id, waiting.cardId)],
          },
          logger.child({ projectId: project.id, cardId: waiting.cardId }),
        );
        const current = taskStore.read(waiting.cardId)!;
        taskStore.compareAndSwap(current.cardId, current.revision, {
          ...current,
          sessionCreationAttentionNotified: true,
          revision: current.revision + 1,
          updatedAt: timestamp(current),
        });
      }
      return;
    }
    if (creationOwner && queue.ownsActive(creationOwner.eventId))
      queue.releaseForRecovery(creationOwner.eventId);
  }
  const strandedMutation = queue.getActive();
  const strandedTask =
    strandedMutation?.kind === "implementation" ? taskStore.read(strandedMutation.cardId) : null;
  if (
    strandedMutation?.kind === "implementation" &&
    strandedTask?.phase === "attention-required" &&
    !canRecheckReviewedPublication(authority?.store.read() ?? null, strandedTask) &&
    !isOversizedReviewRecoveryCandidate(authority?.store.read() ?? null, strandedTask)
  ) {
    const strandedRecord = strandedTask;
    if (
      strandedRecord.projectId !== project.id ||
      strandedRecord.operationKey !== strandedMutation.operationKey ||
      strandedRecord.expectedBranch !== taskResources(project, strandedMutation.cardId).branch
    )
      throw new Error("Terminal failure record and queue identity do not match");
    const failedCards = await getCardsForDiscovery(
      trello,
      project.id,
      project.trello.failedListId,
      "Could not verify Failed list before terminal recovery",
      signal,
    );
    const alreadyFailed = failedCards.some((candidate) => candidate.id === strandedMutation.cardId);
    if (!alreadyFailed) {
      if (
        strandedRecord.terminalFailure?.kind !== "implementation" &&
        strandedRecord.terminalFailure?.kind !== "clarification"
      ) {
        // This state predates the terminal-failure protocol. Keep the task,
        // queue and worktree intact, but never throw the same un-actionable
        // error every poll (which sends repeated attention emails).
        if (!reportedLegacyAttentionRequired.has(strandedMutation.eventId)) {
          reportedLegacyAttentionRequired.add(strandedMutation.eventId);
          logger
            .child({
              projectId: project.id,
              cardId: strandedMutation.cardId,
            })
            .warn(
              "Legacy attention-required publication remains preserved and blocked. Explicit operator recovery is required; no automatic Trello move, queue retirement, or repeated failure notification.",
            );
        }
        return;
      }
      const working = await getCardsForDiscovery(
        trello,
        project.id,
        project.trello.workingListId,
        "Could not verify Working list before terminal recovery",
        signal,
      );
      if (!working.some((candidate) => candidate.id === strandedMutation.cardId))
        throw new Error(
          `Terminal failure card ${strandedMutation.cardId} is in neither its expected Working nor Failed list`,
        );
      await trello.moveCard(strandedMutation.cardId, project.trello.failedListId);
      const confirmed = await getCardsForDiscovery(
        trello,
        project.id,
        project.trello.failedListId,
        "Could not confirm Failed transition during terminal recovery",
        signal,
      );
      if (!confirmed.some((candidate) => candidate.id === strandedMutation.cardId))
        throw new Error(
          `Trello did not confirm terminal Failed transition for ${strandedMutation.cardId}`,
        );
      logger
        .child({ projectId: project.id, cardId: strandedMutation.cardId })
        .event("Terminal failure transition to Failed confirmed");
    }
    // Establish the operator-authorized terminal state before mutating queue
    // ownership. A missing authorization must leave a failed event recoverable
    // on the next poll without stranding it as an active claim.
    const owner = queue.claimForRecovery(strandedMutation.eventId);
    if (owner === null)
      throw new Error(
        `Terminal failure recovery cannot claim the verified queue event for ${strandedMutation.cardId}`,
      );
    const currentRecord = taskStore.read(strandedMutation.cardId);
    if (
      currentRecord === null ||
      currentRecord.operationKey !== strandedMutation.operationKey ||
      currentRecord.expectedBranch !== taskResources(project, strandedMutation.cardId).branch
    )
      throw new Error("Terminal failure identity changed during reconciliation");
    if (
      (currentRecord.terminalFailure?.kind === "implementation" ||
        currentRecord.terminalFailure?.kind === "clarification") &&
      currentRecord.terminalFailure.outcome !== "confirmed"
    ) {
      try {
        await finalizePrimaryFailureEffects(
          strandedMutation.cardId,
          currentRecord.operationKey,
          currentRecord.terminalFailure.reason,
          currentRecord.terminalFailure.kind,
        );
      } catch (error) {
        if (queue.ownsActive(owner.eventId)) queue.releaseForRecovery(owner.eventId);
        throw error;
      }
    }
    // Canonical project authority must observe the terminal failure only after
    // Failed-list readback and all journaled effects have reconciled. Also run
    // this projection when the compatibility record was already confirmed but
    // the process stopped before updating the canonical RunStore.
    const latestTerminalRecord = taskStore.read(strandedMutation.cardId);
    if (latestTerminalRecord?.terminalFailure === undefined) {
      // Preserve legacy terminal records: they have no verified failure
      // outcome to project into canonical RunStore terminal evidence.
      queue.complete(owner.eventId);
      return;
    }
    if (
      latestTerminalRecord === null ||
      (latestTerminalRecord.terminalFailure?.kind !== "implementation" &&
        latestTerminalRecord.terminalFailure?.kind !== "clarification")
    )
      throw new Error("Terminal failure disappeared before canonical projection");
    const confirmedFailure = {
      ...latestTerminalRecord,
      terminalFailure: {
        ...latestTerminalRecord.terminalFailure,
        outcome: "confirmed" as const,
      },
      revision: latestTerminalRecord.revision + 1,
      updatedAt: timestamp(latestTerminalRecord),
    };
    if (
      ProjectRunAuthority.current(project.id) &&
      latestTerminalRecord.pullRequest === undefined &&
      latestTerminalRecord.externalRecovery === undefined
    ) {
      taskStore.compareAndSwap(
        latestTerminalRecord.cardId,
        latestTerminalRecord.revision,
        confirmedFailure,
        {
          event: "failed",
          evidence: noPullRequestFailureEvidence(
            project,
            latestTerminalRecord.cardId,
            latestTerminalRecord.operationKey,
          ),
        },
      );
    } else if (latestTerminalRecord.terminalFailure.outcome !== "confirmed") {
      taskStore.compareAndSwap(
        latestTerminalRecord.cardId,
        latestTerminalRecord.revision,
        confirmedFailure,
      );
    }
    queue.complete(owner.eventId);
    return;
  }

  const workingCards = await getCardsForDiscovery(
    trello,
    project.id,
    project.trello.workingListId,
    "Could not inspect task-session Working cards",
    signal,
  );
  const ownedCardId = ProjectRunAuthority.current(project.id)?.cardId;
  const ownedTask = ownedCardId ? taskStore.read(ownedCardId) : null;
  if (
    ownedCardId &&
    ownedTask &&
    ownedTask.phase !== "human-feedback" &&
    ownedTask.phase !== "ci" &&
    !workingCards.some((candidate) => candidate.id === ownedCardId)
  ) {
    workingCards.push(await trello.getCard(ownedCardId));
  }
  // Terminal PR observation/reconciliation above is read-only-safe, but legacy
  // maintenance may represent a branch effect for any card, including an
  // archived or manually moved card. Do not resume Working/refinement writers.
  if (hasUnresolvedLegacyMaintenance) return;
  const activeMutation =
    queue.getActive() ?? recoverableRefinementMutation(queue, refinementAuthority);
  if (
    refinementAuthority &&
    canonicalRun?.taskKind === "refinement" &&
    canonicalRun.lifecycle === "refinement" &&
    activeMutation?.kind === "refinement" &&
    activeMutation.cardId === canonicalRun.cardId
  ) {
    const currentCard = await trello.getCard(canonicalRun.cardId);
    if (currentCard.idList === project.trello.backlogListId) {
      if (!hasVerifiedWorkflowMove(refinementAuthority, project.trello.backlogListId))
        throw new RefinementSetupAmbiguousError(
          "Manual Backlog movement is not verified refinement completion; preserve ownership",
        );
      const recovered = queue.claimForRecovery(activeMutation.eventId);
      if (!recovered)
        throw new RefinementSetupAmbiguousError(
          "Refinement completion queue ownership could not be recovered",
        );
      try {
        const retained = refinementAuthority.read(
          refinementMutationSnapshotKey,
          refinementMutationSnapshotSchema.parse,
        );
        if (
          !retained?.reconciliation ||
          !sameRefinementFields(retained.reconciliation.verified, retained.intended)
        )
          throw new RefinementSetupAmbiguousError(
            "Backlog refinement lacks trustworthy complete field provenance; preserve legacy state without redispatch",
          );
        await guardRefinementFields(trello, refinementAuthority, "verify");
        // Completion must not depend on a worktree already safely cleaned up, or
        // redispatch setup/analysis after an accepted Backlog move.
        await runRefinementOperation({
          trello,
          git,
          opencode: openCode,
          project,
          card: currentCard,
          worktreePath: taskResources(project, currentCard.id).path,
          signal,
          cardLog: logger.child({
            projectId: project.id,
            cardId: currentCard.id,
          }),
          ...(options.emailNotifier ? { emailNotifier: options.emailNotifier } : {}),
        });
        await completeRefinementAuthority(refinementAuthority, trello, project, currentCard.id);
        queue.complete(recovered.eventId);
      } catch (error) {
        if (queue.ownsActive(recovered.eventId)) queue.releaseForRecovery(recovered.eventId);
        throw error;
      }
      return;
    }
    if (
      currentCard.idList !== project.trello.workingListId &&
      !(
        currentCard.idList === project.trello.readyListId &&
        canRetryUnclaimedRefinement(refinementAuthority, project)
      )
    )
      throw new RefinementSetupAmbiguousError(
        "Active refinement was moved unexpectedly; preserve state and pause writes",
      );
  }
  // A claim move can be accepted before its local task projection is created.
  // Bind that verified original effect rather than treating the owned Working
  // card as a fresh task (or sending the move again).
  const claimAuthority = ProjectRunAuthority.current(project.id);
  const claimRun = claimAuthority?.store.read();
  if (
    claimRun?.lifecycle === "planning" &&
    activeMutation?.kind === "implementation" &&
    workingCards.some((card) => card.id === claimRun.cardId) &&
    taskStore.read(claimRun.cardId) === null &&
    activeMutation.cardId === claimRun.cardId &&
    hasVerifiedWorkflowMove(claimAuthority!, claimRun.pinned.lists.working)
  ) {
    const ownedPath = runTaskResources(claimRun).path;
    if (
      (await git.getCurrentBranch(ownedPath)) !== runTaskResources(claimRun).branch ||
      (await git.getCommonGitDirectory(ownedPath)) !==
        (await git.getCommonGitDirectory(claimRun.pinned.repositoryPath))
    )
      throw new Error("Accepted claim has ambiguous worktree provenance");
    taskStore.create({
      version: 1,
      projectId: project.id,
      cardId: claimRun.cardId,
      phase: "planning",
      expectedBranch: runTaskResources(claimRun).branch,
      operationKey: activeMutation.operationKey,
      setup: {
        command: project.repository.setupCommand ?? null,
        status: project.repository.setupCommand === undefined ? "not-required" : "pending",
        attempts: 0,
        history: [],
      },
      revision: 1,
      retryCounters: { validation: 0, review: 0, ci: 0, humanFeedback: 0 },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }
  if (
    workingCards.length === 1 &&
    activeMutation?.kind === "refinement" &&
    activeMutation.cardId === workingCards[0]!.id &&
    activeMutation.projectId === project.id
  ) {
    const card = workingCards[0]!;
    const worktreePath = taskResources(project, card.id).path;
    const matchingEvents = queue
      .list()
      .filter(
        (candidate) =>
          candidate.kind === "refinement" &&
          candidate.projectId === project.id &&
          candidate.cardId === card.id &&
          candidate.eventId === activeMutation.eventId &&
          candidate.operationKey === activeMutation.operationKey,
      );
    if (
      matchingEvents.length !== 1 ||
      taskStore.read(card.id) !== null ||
      (await git.getCurrentBranch(worktreePath)) !== taskResources(project, card.id).branch
    ) {
      throw new Error(`Refinement restart ownership is ambiguous for Working card ${card.id}`);
    }
    const recovered = queue.claimForRecovery(activeMutation.eventId);
    if (recovered === null || processRefinement === undefined)
      throw new Error(`Could not safely resume refinement mutation for ${card.id}`);
    try {
      await processRefinement(card, {
        path: worktreePath,
        branch: taskResources(project, card.id).branch,
      });
      await completeRefinementAuthority(
        ProjectRunAuthority.current(project.id),
        trello,
        project,
        card.id,
      );
      if (signal.aborted) queue.fail(recovered.eventId);
      else queue.complete(recovered.eventId);
      return;
    } catch (error) {
      if (error instanceof RefinementSetupFailedError) {
        try {
          const authority = ProjectRunAuthority.current(project.id);
          if (!authority)
            throw new Error("Refinement failure has no canonical authority", {
              cause: error,
            });
          await finalizeRefinementSetupFailure({
            ...(emailNotifier ? { emailNotifier } : {}),
            authority,
            queue,
            queueEventId: recovered.eventId,
            trello,
            project,
            card,
            reason:
              "Repository setup failed after three bounded executions; setup effects and process evidence are preserved",
            signal,
          });
          return;
        } catch (finalizationError) {
          if (queue.ownsActive(recovered.eventId)) queue.releaseForRecovery(recovered.eventId);
          throw finalizationError;
        }
      }
      if (
        error instanceof NotificationPreparationError ||
        error instanceof RefinementSetupAmbiguousError
      )
        queue.releaseForRecovery(recovered.eventId);
      else queue.fail(recovered.eventId);
      if (error instanceof RefinementRecoveryDeferredError) return;
      throw error;
    }
  }
  let selectedCard: TrelloCard | null;
  let mutation: TaskMutationEvent | null = null;
  let recoveryRecord: TaskExecutionRecord | null = null;
  let recoveredUncommittedPublication = false;
  let recoveryWorktreePath: string | null = null;
  if (workingCards.length > 0) {
    const unowned = workingCards.filter((card) => taskStore.read(card.id) === null);
    if (unowned.length > 0) {
      throw new Error(
        `Refusing to process unowned Working card(s) without task-session records; operator recovery is required: ${unowned.map((card) => card.id).join(", ")}`,
      );
    }
    if (workingCards.length > 1) {
      throw new Error(
        `Multiple task-session Working cards require recovery: ${workingCards.map(({ id }) => id).join(", ")}`,
      );
    }
    const card = workingCards[0]!;
    let record = taskStore.read(card.id);
    if (record === null) throw new Error(`Task execution record disappeared for ${card.id}`);
    // A stale-review publication failure is recoverable when its exact
    // committed implementation and final review remain durably recorded.
    // Reopening this checkpoint must never rerun implementation or repairs.
    if (
      record.phase === "attention-required" &&
      record.pullRequest === undefined &&
      record.externalRecovery === undefined &&
      record.terminalFailure === undefined &&
      record.reviewRepair?.finalReview !== undefined &&
      record.publicationQuality !== undefined
    ) {
      const trusted = readTrustedCommitState(project, card.id);
      const ownedPath = taskResources(project, card.id).path;
      if (
        trusted !== null &&
        (await git.getCurrentBranch(ownedPath)) === trusted.taskBranch &&
        (await git.getHeadSha(ownedPath)) === trusted.commitSha &&
        (await git.getStatus(ownedPath)).trim().length === 0
      ) {
        const identity = await getTaskSessionSourceSnapshotIdentity(git, ownedPath);
        if (
          (record.publicationQuality.contentIdentity === identity ||
            record.reviewRepair.status === "exhausted") &&
          JSON.stringify(record.publicationQuality.review) ===
            JSON.stringify(record.reviewRepair.finalReview)
        ) {
          record = taskStore.compareAndSwap(card.id, record.revision, {
            ...record,
            phase: "publication",
            reviewObservation: undefined,
            revision: record.revision + 1,
            updatedAt: timestamp(record),
          });
          logger
            .child({ projectId: project.id, cardId: card.id })
            .event("Restored verified publication checkpoint from attention-required");
        }
      }
    }
    if (record.phase === "attention-required" && record.terminalFailure) {
      const matching = queue
        .list()
        .filter(
          (candidate) =>
            candidate.projectId === project.id &&
            candidate.cardId === card.id &&
            candidate.operationKey === record.operationKey &&
            candidate.kind === "implementation",
        );
      if (matching.length !== 1)
        throw new Error(
          `Terminal failure recovery requires one matching mutation event for ${project.id}/${card.id}`,
        );
      const owner = queue.claimForRecovery(matching[0]!.eventId);
      if (owner === null)
        throw new Error(
          `Terminal failure recovery cannot claim the verified queue event for ${card.id}`,
        );
      const failedCards = await getCardsForDiscovery(
        trello,
        project.id,
        project.trello.failedListId,
        "Could not verify Failed list before terminal recovery",
        signal,
      );
      if (!failedCards.some((candidate) => candidate.id === card.id)) {
        const currentWorkingCard = workingCards.find((candidate) => candidate.id === card.id);
        if (currentWorkingCard === undefined)
          throw new Error("Terminal failure card identity changed during recovery");
        await trello.moveCard(card.id, project.trello.failedListId);
        const confirmed = await getCardsForDiscovery(
          trello,
          project.id,
          project.trello.failedListId,
          "Could not confirm Failed transition during terminal recovery",
          signal,
        );
        if (!confirmed.some((candidate) => candidate.id === card.id))
          throw new Error(`Trello did not confirm terminal Failed transition for ${card.id}`);
        logger
          .child({ projectId: project.id, cardId: card.id })
          .event("Terminal failure transition to Failed confirmed");
      }
      const latestFailureRecord = taskStore.read(card.id);
      if (
        latestFailureRecord === null ||
        latestFailureRecord.operationKey !== record.operationKey ||
        (latestFailureRecord.terminalFailure?.kind !== "implementation" &&
          latestFailureRecord.terminalFailure?.kind !== "clarification")
      )
        throw new Error(`Terminal failure identity changed for ${card.id}`);
      try {
        await finalizePrimaryFailureEffects(
          card.id,
          latestFailureRecord.operationKey,
          latestFailureRecord.terminalFailure.reason,
          latestFailureRecord.terminalFailure.kind,
        );
      } catch (error) {
        if (queue.ownsActive(owner.eventId)) queue.releaseForRecovery(owner.eventId);
        throw error;
      }
      const confirmedFailure = {
        ...latestFailureRecord,
        terminalFailure: {
          ...latestFailureRecord.terminalFailure,
          outcome: "confirmed" as const,
        },
        revision: latestFailureRecord.revision + 1,
        updatedAt: timestamp(latestFailureRecord),
      };
      if (
        ProjectRunAuthority.current(project.id) &&
        latestFailureRecord.pullRequest === undefined &&
        latestFailureRecord.externalRecovery === undefined
      ) {
        taskStore.compareAndSwap(card.id, latestFailureRecord.revision, confirmedFailure, {
          event: "failed",
          evidence: noPullRequestFailureEvidence(
            project,
            card.id,
            latestFailureRecord.operationKey,
          ),
        });
      } else {
        taskStore.compareAndSwap(card.id, latestFailureRecord.revision, confirmedFailure);
      }
      queue.complete(owner.eventId);
      return;
    }
    const worktreePath = taskResources(project, card.id).path;
    const hasReservedPrimaryRepair =
      record.validationRepair?.activePrimaryOperation !== undefined ||
      record.reviewRepair?.activePrimaryOperation !== undefined;
    if (record.reviewRemediationFailure !== undefined && !hasReservedPrimaryRepair) {
      const failure = record.reviewRemediationFailure;
      const identity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
      if (
        !failure.unchanged ||
        failure.after === null ||
        failure.after !== failure.before ||
        identity !== failure.after
      )
        throw new Error(
          "Interrupted review remediation has changed or unverified source; refusing automatic restart",
        );
      const validation = record.validationRepair;
      if (
        signal.aborted ||
        !["implementation", "validation", "review", "publication"].includes(record.phase) ||
        record.expectedBranch !== taskResources(project, card.id).branch ||
        record.primarySessionId === undefined ||
        failure.cycleId !== record.operationKey ||
        validation?.status !== "passed" ||
        validation.evidence?.contentIdentity !== identity ||
        validation.evidence.command !== project.repository.validationCommand ||
        (project.repository.coverageCommand === undefined
          ? validation.coverageEvidence !== undefined
          : validation.coverageEvidence?.command !== project.repository.coverageCommand ||
            validation.coverageEvidence.contentIdentity !== identity) ||
        (await git.getCurrentBranch(worktreePath)) !== record.expectedBranch ||
        (await git.getCommitCountBetween(
          worktreePath,
          `origin/${project.repository.defaultBranch}`,
          await git.getHeadSha(worktreePath),
        )) !== 0 ||
        (await git.getStatus(worktreePath)).trim().length === 0 ||
        (await git.getRebaseState(worktreePath)) !== null ||
        (await git.getRemoteBranchSha(
          project.repository.path,
          "origin",
          record.expectedBranch,
          project,
        )) !== null ||
        (await github.findPullRequestState({
          cwd: project.repository.path,
          repository: project.repository.github,
          headBranch: record.expectedBranch,
          baseBranch: project.repository.defaultBranch,
          project,
        })) !== null
      )
        throw new Error(
          "Interrupted review remediation lacks safe owned quality/branch evidence for handoff",
        );
      let restored = record;
      for (const [phase, type] of [
        ["implementation", "implementation-completed"],
        ["validation", "validation-passed"],
        ["review", "review-unavailable"],
      ] as const) {
        if (restored.phase === phase) {
          restored = taskStore.compareAndSwap(
            card.id,
            restored.revision,
            transitionTaskExecutionRecord(restored, event(restored, type)),
          );
        }
      }
      if (restored.phase !== "publication")
        throw new Error("Interrupted remediation has an invalid recovery phase");
      updateRecord(taskStore, restored, {
        reviewUnavailable: {
          contentIdentity: identity,
          diagnostic:
            "Review remediation interrupted; unchanged implementation requires human review",
        },
        reviewRemediationFailure: undefined,
      });
    }
    const recovery = await reconcileOwnedTaskForResume(card, record, worktreePath);
    if (recovery === null) return;
    if (recovery.status !== "resume") {
      if (recovery.status === "attention-required" && record.phase !== "attention-required")
        throw new Error(
          `Task-session restart requires attention for ${card.id}: ${recovery.reason}`,
        );
      return;
    }
    if (signal.aborted) return;

    if (recovery.verifiedUncommittedPublication === true)
      logger
        .child({ projectId: project.id, cardId: card.id })
        .event(
          "Recovered reviewed pre-commit publication; continuing PR delivery with the preserved implementation",
        );

    if (recovery.record.pullRequest && ["ci", "human-feedback"].includes(recovery.record.phase)) {
      // This card was temporarily routed through Working recovery because its
      // projection was escalated. Its original publication/feedback writer is
      // already completed; the next poll uses normal published-PR scheduling.
      return;
    }

    const correctionOperationId = record.feedbackRemediation?.operationId;
    const correctionEvents =
      correctionOperationId === undefined
        ? []
        : queue
            .list()
            .filter(
              (event) =>
                event.cardId === card.id &&
                event.projectId === project.id &&
                event.kind === "feedback" &&
                event.eventId === correctionOperationId,
            );
    const matchingEvents =
      correctionEvents.length > 0
        ? correctionEvents
        : queue
            .list()
            .filter(
              (event) =>
                event.cardId === card.id &&
                event.projectId === project.id &&
                event.kind === "implementation" &&
                event.operationKey === record.operationKey,
            );
    if (matchingEvents.length !== 1) {
      const latest = taskStore.read(card.id);
      if (latest !== null && latest.phase !== "attention-required")
        taskStore.compareAndSwap(
          card.id,
          latest.revision,
          transitionTaskExecutionRecord(latest, {
            type: "attention-required",
            eventId: `${latest.operationKey}:recovery-missing-queue:${latest.revision}`,
            projectId: project.id,
            cardId: card.id,
            operationKey: latest.operationKey,
            occurredAt: timestamp(latest),
          }),
        );
      throw new Error(`Task-session restart has no unique mutation queue event for ${card.id}`);
    }
    const recoveryEvent = matchingEvents[0]!;
    const activeEvent = queue.getActive();
    if (
      activeEvent !== null &&
      (activeEvent.eventId !== recoveryEvent.eventId ||
        activeEvent.cardId !== card.id ||
        activeEvent.operationKey !== recoveryEvent.operationKey)
    ) {
      throw new Error(
        `Task-session restart cannot resume ${card.id}; another task owns the project mutation queue`,
      );
    }
    if (recoveryEvent.status === "completed") {
      const latest = taskStore.read(card.id);
      if (latest !== null && latest.phase !== "attention-required")
        taskStore.compareAndSwap(
          card.id,
          latest.revision,
          transitionTaskExecutionRecord(latest, {
            type: "attention-required",
            eventId: `${latest.operationKey}:recovery-queue-completed:${latest.revision}`,
            projectId: project.id,
            cardId: card.id,
            operationKey: latest.operationKey,
            occurredAt: timestamp(latest),
          }),
        );
      throw new Error(
        `Task-session restart found a completed queue event for active card ${card.id}`,
      );
    }
    const claimedRecoveryEvent = queue.claimForRecovery(recoveryEvent.eventId);
    if (claimedRecoveryEvent === null)
      throw new Error(
        `Task-session restart could not claim the verified recovery event for ${card.id}`,
      );

    selectedCard = card;
    mutation = claimedRecoveryEvent;
    recoveryRecord = recovery.record;
    recoveredUncommittedPublication = recovery.verifiedUncommittedPublication === true;
    recoveryWorktreePath = worktreePath;
  } else {
    const readyCards = preflightReadyCards;
    const hasActiveHumanReview = humanReviewCards.some((card) => {
      const record = taskStore.read(card.id);
      return record?.phase === "human-feedback" || record?.phase === "ci";
    });
    const authority = ProjectRunAuthority.current(project.id);
    const authorityAttempt = authority?.store.read();
    const eligibleCards =
      hasUnresolvedLegacyMaintenance || hasActiveHumanReview
        ? []
        : readyCards.filter(
            (card) =>
              isCardStartDateReached(card, Date.now()) &&
              getWorkflowKind(card, project) !== null &&
              (authorityAttempt === undefined ||
                authorityAttempt === null ||
                authorityAttempt.cardId === card.id),
          );
    // Ready cards may have been moved externally while their queued claim
    // persisted. Reconcile verified orphans before claiming the next event:
    // otherwise a stale claim can monopolize the project mutation queue and
    // prevent merged PRs from transitioning to Done.
    const readyCardIds = new Set(readyCards.map((card) => card.id));
    const workingCardIds = new Set(workingCards.map((card) => card.id));
    for (const queued of queue.list()) {
      if (
        (queued.kind !== "implementation" && queued.kind !== "refinement") ||
        (queued.status !== "queued" && queued.status !== "active") ||
        readyCardIds.has(queued.cardId) ||
        workingCardIds.has(queued.cardId) ||
        taskStore.read(queued.cardId) !== null
      )
        continue;
      queue.retireOrphanedReadyEvent(queued.eventId);
      logger
        .child({ projectId: project.id, cardId: queued.cardId })
        .event("Retired verified orphaned Ready mutation");
    }
    let readyRecoveryEvent: TaskMutationEvent | null = null;
    let firstEligibleEvent: TaskMutationEvent | null = null;
    for (const [readyIndex, card] of eligibleCards.entries()) {
      if (taskStore.read(card.id) !== null) {
        throw new Error(
          `Ready card ${card.id} already has task-session ownership; refusing to start a duplicate task`,
        );
      }
      const digest = createHash("sha256")
        .update(`${card.name}\0${card.desc}\0${card.idLabels.join(",")}`)
        .digest("hex")
        .slice(0, 16);
      const baseEventId = `implementation:${card.id}:${digest}`;
      const priorAttempts = queue
        .list()
        .filter(
          (event) =>
            event.cardId === card.id &&
            (event.eventId === baseEventId || event.eventId.startsWith(`${baseEventId}:attempt:`)),
        );
      const priorCompleted = priorAttempts.find((event) => event.status === "completed");
      if (priorCompleted !== undefined) {
        const diagnostic = `Ready card ${card.id} has a completed implementation mutation ${priorCompleted.eventId} but no task record; its outcome is ambiguous and operator recovery is required before scheduling`;
        prepareAttentionNotification(emailNotifier, {
          project,
          category: "Workflow",
          reason: diagnostic,
          cardIds: [card.id],
        });
        if (
          mutationBlockStore.report(
            `orphan:${priorCompleted.eventId}`,
            `${priorCompleted.eventId}|completed-without-task-record`,
            diagnostic,
          )
        ) {
          logger.child({ projectId: project.id, cardId: card.id }).error(diagnostic);
          await notifyAttentionRequired(
            emailNotifier,
            {
              project,
              category: "Workflow",
              reason: diagnostic,
              cardIds: [card.id],
            },
            logger.child({ projectId: project.id, cardId: card.id }),
          );
        }
        return;
      }
      const liveAttempts = priorAttempts.filter((event) =>
        ["queued", "active", "failed"].includes(event.status),
      );
      if (liveAttempts.length > 1) {
        const diagnostic = `Ready card ${card.id} has multiple nonterminal mutation attempts for the same operation identity (${liveAttempts.map((event) => event.eventId).join(", ")}); preserved for operator recovery`;
        prepareAttentionNotification(emailNotifier, {
          project,
          category: "Workflow",
          reason: diagnostic,
          cardIds: [card.id],
        });
        if (
          mutationBlockStore.report(
            `attempts:${baseEventId}`,
            liveAttempts
              .map((event) => `${event.eventId}:${event.status}`)
              .sort()
              .join("|"),
            diagnostic,
          )
        ) {
          logger.child({ projectId: project.id, cardId: card.id }).error(diagnostic);
          await notifyAttentionRequired(
            emailNotifier,
            {
              project,
              category: "Workflow",
              reason: diagnostic,
              cardIds: [card.id],
            },
            logger.child({ projectId: project.id, cardId: card.id }),
          );
        }
        return;
      }
      mutationBlockStore.resolve(`attempts:${baseEventId}`);
      mutationBlockStore.resolve(`orphan:${baseEventId}`);
      let queuedEvent = liveAttempts[0];
      if (queuedEvent === undefined) {
        const retiredAttempts = priorAttempts.filter((event) => event.status === "retired");
        const attemptNumber =
          retiredAttempts.length === 0
            ? 0
            : Math.max(
                ...retiredAttempts.map((event) =>
                  event.eventId === baseEventId
                    ? 0
                    : Number(event.eventId.match(/:attempt:([1-9][0-9]*)$/)?.[1]),
                ),
              ) + 1;
        const eventId =
          attemptNumber === 0 ? baseEventId : `${baseEventId}:attempt:${attemptNumber}`;
        const operationKey =
          attemptNumber === 0
            ? `task-session:${card.id}:${digest}`
            : `task-session:${card.id}:${digest}:attempt:${attemptNumber}`;
        queuedEvent = queue.enqueue({
          projectId: project.id,
          cardId: card.id,
          eventId,
          operationKey,
          kind: getWorkflowKind(card, project)!,
          // Preserve Trello's Ready-list order even when cards are observed in
          // the same clock millisecond and the queue's stable tie-break applies.
          enqueuedAt: new Date(Date.now() + readyIndex).toISOString(),
        });
      }
      const activeEvent = queue.getActive();
      firstEligibleEvent ??= queuedEvent;
      if (
        activeEvent !== null &&
        activeEvent.cardId === card.id &&
        activeEvent.operationKey !== queuedEvent.operationKey
      ) {
        throw new Error(
          `Ready card ${card.id} changed identity while its prior task-session operation remains active`,
        );
      }
      if (queuedEvent.status === "completed") continue;
      if (queuedEvent.status === "active" || queuedEvent.status === "failed") {
        if (readyRecoveryEvent !== null)
          throw new Error("Multiple interrupted task-session Ready claims require recovery");
        readyRecoveryEvent = queuedEvent;
      }
    }
    mutation =
      readyRecoveryEvent === null
        ? firstEligibleEvent === null
          ? null
          : queue.claimForRecovery(firstEligibleEvent.eventId)
        : queue.claimForRecovery(readyRecoveryEvent.eventId);
    if (mutation === null) return;
    selectedCard = eligibleCards.find((candidate) => candidate.id === mutation!.cardId) ?? null;
    if (selectedCard === null) {
      // Do not strand ownership when an eligible card disappears between
      // discovery and claim. The next poll will verify and retire the orphan.
      if (queue.ownsActive(mutation.eventId)) queue.releaseForRecovery(mutation.eventId);
      const diagnostic = `Claimed mutation ${mutation.eventId} (${mutation.kind}, ${mutation.status}) was no longer eligible because card ${mutation.cardId} disappeared from Ready for Agent; ownership was released for authoritative reconciliation on the next poll`;
      if (
        mutationBlockStore.report(
          `orphan:${mutation.eventId}`,
          `${mutation.eventId}|${mutation.kind}|disappeared-after-claim`,
          diagnostic,
        )
      )
        logger.child({ projectId: project.id, cardId: mutation.cardId }).warn(diagnostic);
      return;
    }
  }
  if (mutation === null || selectedCard === null) return;
  let card = selectedCard;
  const cardLog = logger.child({ projectId: project.id, cardId: card.id });
  try {
    // The discovery snapshot can become stale while another poller or a user
    // moves the card. Revalidate after claiming and before any implementation
    // setup or Trello transition so an unstarted claim can be retired safely.
    if (recoveryRecord === null) {
      let currentlyReady: TrelloCard[];
      try {
        currentlyReady = await getCardsForDiscovery(
          trello,
          project.id,
          project.trello.readyListId,
          "Could not verify Ready eligibility after mutation claim",
          signal,
        );
      } catch (error) {
        if (queue.ownsActive(mutation.eventId)) queue.releaseForRecovery(mutation.eventId);
        throw error;
      }
      if (!currentlyReady.some((candidate) => candidate.id === card.id)) {
        queue.retireOrphanedReadyEvent(mutation.eventId);
        mutationBlockStore.resolve(`orphan:${mutation.eventId}`);
        return;
      }
      const firstEligible = currentlyReady.find(
        (candidate) =>
          isCardStartDateReached(candidate, Date.now()) &&
          getWorkflowKind(candidate, project) !== null,
      );
      if (
        firstEligible?.id !== card.id ||
        getWorkflowKind(firstEligible, project) !== mutation.kind
      ) {
        queue.requeueAfterVerifiedRecovery(mutation.eventId);
        return;
      }
      card = firstEligible;
    }
    if (recoveryRecord !== null) {
      cardLog.event(`Recovering existing task in ${recoveryRecord.phase} phase`);
      if (
        mutation.kind === "feedback" &&
        recoveryRecord.pullRequest !== undefined &&
        !(
          recoveryRecord.phase === "publication" &&
          expectedTaskTrelloList(project, recoveryRecord) === project.trello.reviewListId
        )
      ) {
        await ensureFeedbackCardLocation(
          { project, cardId: card.id, taskStore, trello, github },
          project.trello.workingListId,
          `${mutation.eventId}:working`,
        );
        recoveryRecord = taskStore.read(card.id)!;
        card = await trello.getCard(card.id);
        await updateMaintenanceStatus(
          github,
          project,
          card,
          recoveryRecord.pullRequest!.url,
          recoveryRecord.phase === "publication"
            ? "publishing-review-changes"
            : "validating-review-changes",
          "feedback recovery",
          cardLog,
        );
      }
    }
    if (mutation.kind === "refinement") {
      if (recoveryRecord !== null) {
        throw new Error("Refinement recovery cannot reuse an implementation task record");
      }
      if (processRefinement === undefined) {
        throw new Error("Unified scheduler has no refinement operation");
      }
      const worktree = await withRefinementSourceFetchRecovery({
        project,
        card,
        worktreePath: taskResources(project, card.id).path,
        signal,
        ...(emailNotifier ? { emailNotifier } : {}),
        execute: () => prepareWorktree(git, project, card.id),
      });
      cardLog.event("Worktree prepared");
      const stillReady = await getCardsForDiscovery(
        trello,
        project.id,
        project.trello.readyListId,
        "Could not verify Ready eligibility before refinement claim",
        signal,
      );
      if (!stillReady.some((candidate) => candidate.id === card.id)) {
        queue.retireOrphanedReadyEvent(mutation.eventId);
        mutationBlockStore.resolve(`orphan:${mutation.eventId}`);
        return;
      }
      const claimedCard = await trello.moveCard(card.id, project.trello.workingListId);
      cardLog.event("Card claimed; transition to Working succeeded");
      try {
        await processRefinement(claimedCard ?? card, worktree);
      } catch (error) {
        if (error instanceof RefinementSetupFailedError) {
          try {
            const authority = ProjectRunAuthority.current(project.id);
            if (!authority)
              throw new Error("Refinement failure has no canonical authority", {
                cause: error,
              });
            await finalizeRefinementSetupFailure({
              ...(emailNotifier ? { emailNotifier } : {}),
              authority,
              queue,
              queueEventId: mutation.eventId,
              trello,
              project,
              card: claimedCard ?? card,
              reason:
                "Repository setup failed after three bounded executions; setup effects and process evidence are preserved",
              signal,
            });
            return;
          } catch (finalizationError) {
            if (queue.ownsActive(mutation.eventId)) queue.releaseForRecovery(mutation.eventId);
            throw finalizationError;
          }
        }
        if (error instanceof RefinementSetupAmbiguousError) {
          if (queue.ownsActive(mutation.eventId)) queue.releaseForRecovery(mutation.eventId);
          return;
        }
        throw error;
      }
      await completeRefinementAuthority(
        ProjectRunAuthority.current(project.id),
        trello,
        project,
        card.id,
      );
      if (signal.aborted) queue.fail(mutation.eventId);
      else queue.complete(mutation.eventId);
      return;
    }
    let worktree: { path: string; branch: string };
    let activeCard: TrelloCard;
    let operationKey: string;
    if (recoveryRecord !== null) {
      worktree = {
        path: recoveryWorktreePath!,
        branch: recoveryRecord.expectedBranch!,
      };
      activeCard = card;
      operationKey = recoveryRecord.operationKey;
    } else {
      worktree = await prepareWorktree(git, project, card.id);
      cardLog.event("Worktree prepared");
      const stillReady = await getCardsForDiscovery(
        trello,
        project.id,
        project.trello.readyListId,
        "Could not verify Ready eligibility before implementation claim",
        signal,
      );
      const readyCard = stillReady.find((candidate) => candidate.id === card.id);
      if (readyCard === undefined) {
        queue.retireOrphanedReadyEvent(mutation.eventId);
        mutationBlockStore.resolve(`orphan:${mutation.eventId}`);
        return;
      }
      const authority = ProjectRunAuthority.current(project.id);
      // Capture the observed original scope before the remote move can be
      // accepted. Claim readback resumes with the same attempt projection.
      if (authority !== undefined) retainOriginalTaskScope(authority, readyCard);
      const claimedCard = await trello.moveCard(card.id, project.trello.workingListId);
      cardLog.event("Card claimed; transition to Working succeeded");
      activeCard = claimedCard ?? card;
      operationKey = mutation.operationKey;
      taskStore.create({
        version: 1,
        projectId: project.id,
        cardId: activeCard.id,
        phase: "planning",
        expectedBranch: worktree.branch,
        operationKey,
        setup: {
          command: project.repository.setupCommand ?? null,
          status: project.repository.setupCommand === undefined ? "not-required" : "pending",
          attempts: 0,
          history: [],
        },
        revision: 1,
        retryCounters: { validation: 0, review: 0, ci: 0, humanFeedback: 0 },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }
    const worktreePath = worktree.path;
    let recordBeforeSetup = taskStore.read(activeCard.id);
    if (project.repository.setupCommand !== undefined) {
      for (
        let retry = 0;
        retry < OPERATION_RECOVERY_MAX_EXECUTIONS && recordBeforeSetup?.setup?.status === "pending";
        retry += 1
      ) {
        const attemptRecord = recordBeforeSetup;
        cardLog.event("Repository setup: capturing pre-execution worktree inventory");
        const before = taskStore.writeSetupArtifact(
          `setup-before-${activeCard.id}-${recordBeforeSetup.revision}`,
          JSON.parse(
            (await captureSetupEffects(git, worktreePath, signal)).toString("utf8"),
          ) as unknown,
        );
        updateRecord(taskStore, attemptRecord, {
          setup: {
            command: project.repository.setupCommand,
            status: "active",
            worktreePath,
            // `before` is the immutable pre-first-attempt baseline used to
            // attribute the cumulative setup effects at publication. Keep a
            // distinct per-dispatch snapshot for recovery/history evidence.
            before: attemptRecord.setup?.before ?? before.reference,
            attemptBefore: before.reference,
            attempts: (attemptRecord.setup?.attempts ?? 0) + 1,
            history: attemptRecord.setup?.history ?? [],
          },
        });
        let setupResult: Awaited<ReturnType<typeof runRepositorySetup>> | undefined;
        let setupError: unknown;
        const setupArtifactDirectory = taskStore.processExecutionDirectory(activeCard.id);
        cardLog.event(
          `Repository setup started (attempt ${(attemptRecord.setup?.attempts ?? 0) + 1}/${OPERATION_RECOVERY_MAX_EXECUTIONS}; timeout ${project.opencode.timeoutMinutes} minutes); process log: ${getSessionLogPath(project.id, activeCard.id)}`,
        );
        try {
          setupResult = await runRepositorySetup(commands, {
            taskEnvironment: project.taskEnvironment,
            cwd: worktreePath,
            command: project.repository.setupCommand,
            timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
            signal,
            ...(setupArtifactDirectory === undefined
              ? {}
              : { artifactDirectory: setupArtifactDirectory }),
            sessionLogPath: getSessionLogPath(project.id, activeCard.id),
            sessionLabel: "Task-session repository setup",
            onExecutionStarted: (executionId) => {
              const runningRecord = taskStore.read(activeCard.id);
              if (
                runningRecord?.setup?.status !== "active" ||
                runningRecord.setup.executionId !== undefined
              )
                throw new Error("Setup execution binding conflicts with persisted intent");
              updateRecord(taskStore, runningRecord, {
                setup: { ...runningRecord.setup, executionId },
              });
            },
          });
          if (setupResult.exitCode !== 0)
            setupError = new Error(
              `Task-session repository setup exited with code ${setupResult.exitCode}`,
            );
        } catch (error) {
          setupError = error;
        }
        cardLog.event("Repository setup process returned; capturing effects and verifying outcome");
        const after = taskStore.writeSetupArtifact(
          `setup-after-${activeCard.id}-${attemptRecord.revision}`,
          JSON.parse(
            (await captureSetupEffects(git, worktreePath, signal, true)).toString("utf8"),
          ) as unknown,
        );
        const setupRecord = taskStore.read(activeCard.id);
        if (setupRecord !== null) {
          const setupState = setupRecord.setup;
          if (!setupState || setupState.status !== "active")
            throw new Error("Setup state changed while setup was running");
          const executionId = setupResult?.executionId ?? setupState.executionId;
          const processEvidence = executionId
            ? taskStore.readProcessExecution(activeCard.id, executionId)
            : null;
          const expectedExecution =
            executionId !== undefined && setupState.command !== null
              ? {
                  executionId,
                  command: setupState.command,
                  cwd: worktreePath,
                }
              : undefined;
          const successfulEvidence =
            expectedExecution !== undefined &&
            isVerifiedSuccessfulExecution(processEvidence, expectedExecution);
          const stopped =
            expectedExecution !== undefined &&
            isVerifiedStoppedExecution(processEvidence, expectedExecution);
          if (setupError === undefined && (setupResult?.exitCode !== 0 || !successfulEvidence))
            setupError = new Error(
              "Setup completion lacks authoritative successful process evidence",
            );
          const attempts = setupState.attempts ?? 1;
          const mayRetry =
            setupError !== undefined && stopped && attempts < OPERATION_RECOVERY_MAX_EXECUTIONS;
          const history = [
            ...(setupState.history ?? []),
            {
              command: setupState.command!,
              worktreePath,
              before: setupState.attemptBefore ?? setupState.before!,
              after: after.reference,
              ...(executionId === undefined ? {} : { executionId }),
              exitCode: setupResult?.exitCode ?? null,
              outcome:
                setupError === undefined && successfulEvidence
                  ? ("passed" as const)
                  : stopped
                    ? ("failed" as const)
                    : ("ambiguous" as const),
            },
          ];
          updateRecord(taskStore, setupRecord, {
            setup: {
              ...setupState,
              status:
                setupError === undefined && successfulEvidence
                  ? "passed"
                  : !stopped
                    ? "ambiguous"
                    : mayRetry
                      ? "pending"
                      : "failed",
              after: after.reference,
              history,
              ...(executionId === undefined ? {} : { executionId }),
              ...(setupResult === undefined ? {} : { exitCode: setupResult.exitCode }),
              ...(setupError === undefined
                ? {}
                : {
                    diagnostic:
                      setupError instanceof Error
                        ? setupError.message.slice(0, 2_000)
                        : String(setupError).slice(0, 2_000),
                  }),
            },
          });
        }
        recordBeforeSetup = taskStore.read(activeCard.id);
        cardLog.event(
          `Repository setup outcome persisted: ${recordBeforeSetup?.setup?.status ?? "unavailable"}`,
        );
        if (
          signal.aborted &&
          (recordBeforeSetup?.setup?.status === "pending" ||
            recordBeforeSetup?.setup?.status === "ambiguous")
        )
          throw new TaskSessionImplementationWaitingError(
            "Setup was interrupted after its effects were recorded; resume from the persisted setup checkpoint",
          );
        if (setupError !== undefined && recordBeforeSetup?.setup?.status !== "pending")
          throw setupError;
      }
    }
    cardLog.event("Task attachment preparation started");
    const attachmentContext = await options.prepareAttachmentContext(activeCard);
    cardLog.event("Task attachment preparation completed");
    const sessionLogPath = getSessionLogPath(project.id, activeCard.id);
    const commonRunOptions = {
      taskEnvironment: project.taskEnvironment,
      model: project.opencode.implementation.model,
      variant: project.opencode.implementation.variant,
      timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
      signal,
      sessionLabel: "Task-session engineering",
      sessionLogPath,
    };
    let taskRecord = taskStore.read(activeCard.id);
    if (taskRecord === null)
      throw new Error("Task record disappeared before task-session execution");
    if (taskRecord.phase === "planning") {
      if (planStore.read(activeCard.id) === null && taskRecord.planningAdvice === undefined) {
        cardLog.event("Planning started");
        try {
          await runTaskPlanningOperation({
            taskRecordStore: taskStore,
            planStore,
            openCode,
            projectId: project.id,
            card: activeCard,
            inspectSessionCreation: () =>
              inspectUnboundOpenCodeSessions({
                commands,
                cwd: worktreePath,
                signal,
                timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
              }),
            ...(attachmentContext === undefined ? {} : { attachmentContext }),
            primaryOperation: {
              operationId: `${operationKey}:planning`,
              activity: "planning",
              trustedRoot:
                ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                getProcessRuntime().artifactRoot,
              cwd: worktreePath,
              inspectPending: (entry) =>
                inspectPrimaryOperationEvidence(taskStore, activeCard.id, entry.id, {
                  trustedRoot:
                    ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                    getProcessRuntime().artifactRoot,
                  cwd: worktreePath,
                }),
            },
            runOptions: {
              taskEnvironment: project.taskEnvironment,
              timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
              signal,
              sessionLabel: "Task-session planning",
              sessionLogPath,
              ...(project.opencode.planning ?? {}),
              cwd: worktreePath,
            },
          });
        } catch (error) {
          if (error instanceof PrimarySessionCreationExhaustedError) {
            const current = taskStore.read(activeCard.id)!;
            const terminal = transitionTaskExecutionRecord(current, {
              type: "attention-required",
              eventId: `${operationKey}:session-creation-exhausted`,
              projectId: project.id,
              cardId: activeCard.id,
              operationKey,
              occurredAt: timestamp(current),
            });
            taskStore.compareAndSwap(activeCard.id, current.revision, {
              ...terminal,
              terminalFailure: {
                kind: "implementation",
                reason: error.message,
                outcome: "pending",
              },
            });
            throw error;
          }
          const failedPlanningOperation =
            error instanceof PrimaryOperationWaitingError
              ? taskStore.read(activeCard.id)?.primaryOperations?.[error.operationId]
              : undefined;
          const exhaustedPlanningOutage =
            error instanceof PrimaryOperationWaitingError &&
            isPlanningOutageSafeToSkip(failedPlanningOperation);
          if (
            (error instanceof TaskPlanningOperationError && error.advisoryFailure) ||
            error instanceof PrimaryOperationExhaustedError ||
            exhaustedPlanningOutage
          ) {
            const current = taskStore.read(activeCard.id);
            if (
              current === null ||
              current.operationKey !== operationKey ||
              current.phase !== "planning"
            )
              throw error;
            taskRecord = updateRecord(taskStore, current, {
              planningAdvice: {
                status:
                  !(error instanceof TaskPlanningOperationError) ||
                  error.runResult === undefined ||
                  error.runResult.exitCode !== 0
                    ? "unavailable"
                    : "invalid",
                diagnostic: error.message.slice(0, 2_000),
              },
            });
            cardLog.event("Planning advice unavailable; continuing with task context");
          } else if (!(error instanceof TaskClarificationRequiredError)) throw error;
          if (error instanceof TaskClarificationRequiredError) {
            if (mutation === null || !queue.ownsActive(mutation.eventId))
              throw new Error("Clarification result has no current task ownership", {
                cause: error,
              });
            const current = taskStore.read(activeCard.id);
            if (
              current === null ||
              current.operationKey !== operationKey ||
              current.phase !== "planning" ||
              current.pullRequest !== undefined ||
              current.externalRecovery !== undefined
            )
              throw new Error(
                "Clarification outcome does not match an unpublished owned planning task",
                { cause: error },
              );
            const observedPullRequest = await github.findPullRequestState({
              cwd: project.repository.path,
              repository: project.repository.github,
              headBranch: worktree.branch,
              baseBranch: project.repository.defaultBranch,
              project,
            });
            if (observedPullRequest !== null) {
              queue.releaseForRecovery(mutation.eventId);
              return;
            }
            const currentCard = await trello.getCard(activeCard.id);
            if (
              currentCard.id !== activeCard.id ||
              currentCard.idList !== project.trello.workingListId
            ) {
              queue.releaseForRecovery(mutation.eventId);
              return;
            }
            const clarification = error.clarification;
            const reason = `${clarification.reason}\n\nQuestions:\n${clarification.questions.map((question) => `- ${question}`).join("\n")}`;
            const artifact = taskStore.writePrimaryResultArtifact(
              `${activeCard.id}-clarification`,
              {
                version: 1,
                decision: clarification,
                task: {
                  projectId: project.id,
                  cardId: activeCard.id,
                  operationKey,
                  title: currentCard.name,
                  description: currentCard.desc,
                  listId: currentCard.idList,
                  labels: currentCard.idLabels,
                },
                attachmentContext:
                  attachmentContext === undefined
                    ? null
                    : {
                        projectId: attachmentContext.projectId,
                        cardId: attachmentContext.cardId,
                        manifest: attachmentContext.manifest,
                      },
              },
            );
            const terminal = transitionTaskExecutionRecord(current, {
              type: "attention-required",
              eventId: `${operationKey}:clarification-required`,
              projectId: project.id,
              cardId: activeCard.id,
              operationKey,
              occurredAt: timestamp(current),
            });
            taskStore.compareAndSwap(activeCard.id, current.revision, {
              ...terminal,
              terminalFailure: {
                kind: "clarification",
                reason: reason.slice(0, 4_000),
                clarificationArtifact: artifact.reference,
                outcome: "pending",
              },
            });
            cardLog.event("Essential task clarification durably recorded");
            // The existing terminal-failure reconciler performs the verified
            // Failed move and journaled comment on this or the next poll.
            if (mutation && queue.ownsActive(mutation.eventId))
              queue.releaseForRecovery(mutation.eventId);
            return;
          }
        }
        if (planStore.read(activeCard.id) !== null) cardLog.event("Planning completed");
      }
      const savedPlan = planStore.read(activeCard.id, undefined, operationKey);
      if (
        savedPlan !== null &&
        savedPlan.verification === undefined &&
        taskStore.read(activeCard.id)?.planReviewAdvice === undefined
      ) {
        cardLog.event("Independent plan verification started");
        try {
          const verification = await runPlanVerification({
            taskRecordStore: taskStore,
            planStore,
            openCode,
            projectId: project.id,
            card: activeCard,
            ...(attachmentContext === undefined ? {} : { attachmentContext }),
            runOptions: {
              taskEnvironment: project.taskEnvironment,
              cwd: worktreePath,
              ...project.opencode.planReview,
              timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
              signal,
              readOnly: true,
            },
          });
          const current = taskStore.read(activeCard.id);
          if (
            current !== null &&
            current.operationKey === operationKey &&
            current.phase === "planning"
          ) {
            updateRecord(taskStore, current, {
              planReviewAdvice: {
                status: "completed",
                diagnostic: `Plan review returned ${verification.verification.verdict}`,
                planRevision: savedPlan.planRevision,
                taskRecordRevision: savedPlan.taskRecordRevision,
                operationKey,
              },
            });
          }
          cardLog.event("Independent plan feedback recorded; continuing");
        } catch (error) {
          if (!(error instanceof PlanVerificationOperationError) || !error.advisoryFailure)
            throw error;
          const current = taskStore.read(activeCard.id);
          if (
            current === null ||
            current.operationKey !== operationKey ||
            current.phase !== "planning"
          )
            throw error;
          updateRecord(taskStore, current, {
            planReviewAdvice: {
              status:
                error.runResult === undefined || error.runResult.exitCode !== 0
                  ? "unavailable"
                  : "invalid",
              diagnostic: error.message.slice(0, 2_000),
              planRevision: savedPlan.planRevision,
              taskRecordRevision: savedPlan.taskRecordRevision,
              operationKey,
            },
          });
          cardLog.event("Independent plan review unavailable; continuing");
        }
      }
      if (
        savedPlan?.verification !== undefined &&
        taskStore.read(activeCard.id)?.planReviewAdvice === undefined
      ) {
        const current = taskStore.read(activeCard.id);
        if (
          current === null ||
          current.operationKey !== operationKey ||
          current.phase !== "planning" ||
          (savedPlan.taskOperationKey === undefined &&
            savedPlan.taskRecordRevision !== current.revision)
        )
          throw new Error(
            "Persisted plan review cannot be associated safely with the current task operation",
          );
        updateRecord(taskStore, current, {
          planReviewAdvice: {
            status: "completed",
            diagnostic: `Persisted plan review returned ${savedPlan.verification.verdict}`,
            planRevision: savedPlan.planRevision,
            taskRecordRevision: savedPlan.taskRecordRevision,
            operationKey,
          },
        });
      }
    }
    taskRecord = taskStore.read(activeCard.id);
    if (taskRecord === null) throw new Error("Task record disappeared before implementation");
    const validationOptions = {
      project,
      cardId: activeCard.id,
      expectedBranch: worktree.branch,
      operationKey,
      worktreePath,
      taskRecordStore: taskStore,
      git,
      commands,
      signal,
      timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
    };

    // A review repair is a durable primary operation, not a request to restart
    // the task's initial implementation. Recover it before the generic
    // implementation or validation routes can dispatch another operation.
    let recoveredQuality:
      Awaited<ReturnType<typeof runTaskSessionValidationWithRepairs>> | undefined;
    if (
      (taskRecord.phase === "implementation" || taskRecord.phase === "validation") &&
      taskRecord.reviewRepair?.activePrimaryOperation !== undefined
    ) {
      if (taskRecord.phase === "implementation") {
        taskRecord = taskStore.compareAndSwap(activeCard.id, taskRecord.revision, {
          ...transitionTaskExecutionRecord(
            taskRecord,
            event(taskRecord, "implementation-completed"),
          ),
        });
      }
      const expectedSession = taskRecord.primarySessionId;
      if (expectedSession === undefined)
        throw new Error("Reserved review repair has no primary session");
      let recoveredValidation: TaskSessionValidationResult | undefined;
      let recoveredCoverage: TaskSessionValidationResult | null = null;
      const runReservedReview = async (
        previousFindings: readonly NonNullable<
          NonNullable<TaskExecutionRecord["reviewRepair"]>["findings"]
        >[number][] = taskStore.read(activeCard.id)?.reviewRepair?.findings ?? [],
      ) => {
        if (recoveredValidation === undefined)
          throw new Error("Reserved review repair quality was not restored");
        const result = await runTaskSessionReview({
          project,
          card: activeCard,
          expectedBranch: worktree.branch,
          operationKey,
          worktreePath,
          taskRecordStore: taskStore,
          planStore,
          git,
          openCode,
          validation: recoveredValidation,
          coverage: recoveredCoverage,
          previousFindings,
          ...(attachmentContext === undefined ? {} : { attachmentContext }),
          runOptions: {
            model: project.opencode.review.model,
            variant: project.opencode.review.variant,
            timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
            signal,
          },
        });
        return {
          review: result.review,
          contentIdentity: result.contentIdentity,
        };
      };
      const runReservedRepair = async (
        review: ImplementationReviewResult,
        attempt: number,
        operationId: string,
        persistedPrompt?: string,
      ) => {
        const current = taskStore.read(activeCard.id);
        if (current === null)
          throw new Error("Task record disappeared during review repair recovery");
        if (current.phase === "review") {
          const implementation = transitionTaskExecutionRecord(
            current,
            event(current, "review-failed"),
          );
          taskStore.compareAndSwap(activeCard.id, current.revision, implementation);
        }
        const plan = planStore.read(activeCard.id);
        const prompt =
          persistedPrompt ??
          buildTaskSessionReviewRepairPrompt({
            projectId: project.id,
            card: activeCard,
            ...(plan === null ? {} : { approvedPlan: plan.plan }),
            review,
            attempt,
            maxAttempts: project.opencode.remediation.maxPasses,
            ...(attachmentContext === undefined ? {} : { attachmentContext }),
          });
        const repaired = await runWithPrimaryTaskSession(
          taskStore,
          openCode,
          project.id,
          activeCard.id,
          {
            ...project.opencode.remediation,
            taskEnvironment: project.taskEnvironment,
            timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
            signal,
            sessionLabel: "Task-session review remediation",
            sessionLogPath,
            cwd: worktreePath,
            prompt,
          },
          { inspect: inspectSessionForWorktree(worktreePath) },
          {
            role: "primary",
            operationId,
            activity: "review-correction",
            inspectPending: (entry) =>
              inspectPrimaryOperationEvidence(taskStore, activeCard.id, entry.id, {
                trustedRoot:
                  ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                  getProcessRuntime().artifactRoot,
                cwd: worktreePath,
              }),
          },
        );
        if (repaired.exitCode !== 0)
          throw new Error(`Primary review repair exited with code ${repaired.exitCode}`);
        const latest = taskStore.read(activeCard.id);
        if (latest === null)
          throw new Error("Task record disappeared after review repair recovery");
        if (latest.phase === "implementation") {
          const validation = transitionTaskExecutionRecord(
            latest,
            event(latest, "implementation-completed"),
          );
          taskStore.compareAndSwap(activeCard.id, latest.revision, validation);
        }
        return parsePrimaryReviewRepairOutcome(
          repaired.output,
          review.blockingFindings.flatMap(({ id }) => (id === undefined ? [] : [id])),
          review.requirementAssessments
            .filter(({ status }) => status === "unsatisfied")
            .map(({ requirementId }) => requirementId),
        );
      };
      try {
        await runTaskSessionReviewWithRepairs({
          maxAttempts: project.opencode.remediation.maxPasses,
          store: taskStore,
          projectId: project.id,
          cardId: activeCard.id,
          operationKey,
          expectedPrimarySessionId: expectedSession,
          runReview: runReservedReview,
          repair: runReservedRepair,
          buildRepairPrompt: (review, attempt) => {
            const advisoryPlan = planStore.read(activeCard.id);
            return buildTaskSessionReviewRepairPrompt({
              projectId: project.id,
              card: activeCard,
              ...(advisoryPlan === null ? {} : { approvedPlan: advisoryPlan.plan }),
              review,
              attempt,
              maxAttempts: project.opencode.remediation.maxPasses,
              ...(attachmentContext === undefined ? {} : { attachmentContext }),
            });
          },
          rerunQuality: async () => {
            recoveredQuality = await runTaskSessionValidationWithRepairs({
              validation: validationOptions,
              openCode,
              planStore,
              card: activeCard,
              expectedPrimarySessionId: expectedSession,
              inspectPrimarySession: inspectSessionForWorktree(worktreePath),
              primaryOperationEvidence: {
                trustedRoot:
                  ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                  getProcessRuntime().artifactRoot,
                cwd: worktreePath,
              },
              ...(attachmentContext === undefined ? {} : { attachmentContext }),
              repairRunOptions: {
                model: project.opencode.remediation.model,
                variant: project.opencode.remediation.variant,
                timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
                signal,
              },
            });
            recoveredValidation = recoveredQuality.validation;
            recoveredCoverage = recoveredQuality.coverage;
          },
          getCurrentContentIdentity: () => getTaskSessionSourceSnapshotIdentity(git, worktreePath),
        });
      } catch (error) {
        const primaryRecoveryError = findPrimaryRecoveryError(error);
        if (primaryRecoveryError !== undefined) throw primaryRecoveryError;
        if (error instanceof TaskSessionReviewUnavailableError) {
          if (signal.aborted) throw error;
          const current = taskStore.read(activeCard.id);
          if (current === null || current.phase !== "review") throw error;
          if (
            current.reviewRepair?.activePrimaryOperation !== undefined ||
            Object.values(current.primaryOperations ?? {}).some(
              (operation) =>
                operation !== undefined &&
                (["intent", "dispatched", "ambiguous"].includes(operation.status) ||
                  (operation.status === "failed" && operation.retrySafe !== true)),
            )
          )
            throw new Error(
              "Cannot skip unavailable independent review while primary execution remains unresolved",
              { cause: error },
            );
          const contentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
          if (
            current.validationRepair?.evidence?.contentIdentity !== contentIdentity ||
            (current.validationRepair?.coverageEvidence !== undefined &&
              current.validationRepair.coverageEvidence.contentIdentity !== contentIdentity)
          )
            throw new Error("Cannot skip unavailable review after the source changed", {
              cause: error,
            });
          const unavailable = taskStore.compareAndSwap(
            activeCard.id,
            current.revision,
            transitionTaskExecutionRecord(
              {
                ...current,
                reviewRepair:
                  current.reviewRepair?.status === "active"
                    ? {
                        ...current.reviewRepair,
                        status: "stopped",
                        stopReason: "review-unavailable",
                        activePrimaryOperation: undefined,
                        finishAfterNextReview: undefined,
                        finalReview: undefined,
                      }
                    : current.reviewRepair,
                reviewUnavailable: {
                  contentIdentity,
                  diagnostic: error.message.slice(0, 500),
                  ...(current.reviewRepair?.finalReview?.verdict === "fail"
                    ? { priorReview: current.reviewRepair.finalReview }
                    : {}),
                },
                revision: current.revision,
                updatedAt: current.updatedAt,
              },
              event(current, "review-unavailable"),
            ),
          );
          taskRecord = unavailable;
        } else throw error;
      }
      taskRecord = taskStore.read(activeCard.id);
      if (taskRecord === null)
        throw new Error("Task record disappeared after review repair recovery");
    }
    if (taskRecord.phase === "planning" || taskRecord.phase === "implementation") {
      cardLog.event("Implementation started");
      await runTaskSessionImplementation({
        taskRecordStore: taskStore,
        planStore,
        git,
        recoveryGit: git,
        commands,
        recoveryContextRoot: root,
        ...(ProjectRunAuthority.current(project.id) === undefined
          ? {}
          : {
              recoveryAttemptId: ProjectRunAuthority.current(project.id)!.store.attemptId,
            }),
        ...(feedbackLedgerStore.read(activeCard.id) === null
          ? {}
          : {
              feedbackContent: JSON.stringify(feedbackLedgerStore.read(activeCard.id)),
            }),
        openCode,
        project,
        card: activeCard,
        expectedBranch: worktree.branch,
        operationKey,
        ...(options.retryIntervalMs === undefined
          ? {}
          : { retryIntervalMs: options.retryIntervalMs }),
        worktreePath,
        ...(attachmentContext === undefined ? {} : { attachmentContext }),
        resume: taskRecord.phase === "implementation",
        runOptions: commonRunOptions,
      });
      cardLog.event("Implementation completed");
    }
    const phaseRecord = taskStore.read(activeCard.id);
    if (phaseRecord === null) throw new Error("Task record disappeared before local quality gates");
    let quality: Awaited<ReturnType<typeof runTaskSessionValidationWithRepairs>>;
    if (phaseRecord.phase === "validation") {
      cardLog.event("Validation started");
      try {
        quality = await runTaskSessionValidationWithRepairs({
          validation: validationOptions,
          openCode,
          planStore,
          card: activeCard,
          expectedPrimarySessionId: phaseRecord.primarySessionId!,
          inspectPrimarySession: inspectSessionForWorktree(worktreePath),
          primaryOperationEvidence: {
            trustedRoot:
              ProjectRunAuthority.current(project.id)?.store.storageRoot ??
              getProcessRuntime().artifactRoot,
            cwd: worktreePath,
          },
          ...(attachmentContext === undefined ? {} : { attachmentContext }),
          repairRunOptions: {
            model: project.opencode.remediation.model,
            variant: project.opencode.remediation.variant,
            timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
            signal,
          },
        });
        cardLog.event(
          `Local quality checks completed: validation ${quality.validation.status}; coverage ${quality.coverage.status}; repair outcome ${quality.record.validationRepair?.status ?? "unavailable"}`,
        );
      } catch (error) {
        cardLog.event(
          isShutdownCancellation(error, signal)
            ? "Validation cancelled; checkpoint preserved for restart"
            : "Validation failed",
        );
        throw error;
      }
    } else if (
      phaseRecord.phase === "publication" &&
      phaseRecord.validationRepair?.status === "exhausted" &&
      phaseRecord.reviewRepair?.finalReview === undefined
    ) {
      // An interrupted validation-exhausted publication has no AI review.
      // Reuse unchanged final evidence; changed source/config gets fresh
      // quality observations without consuming further repair attempts.
      quality = await runTaskSessionValidationWithRepairs({
        validation: validationOptions,
        openCode,
        planStore,
        card: activeCard,
        expectedPrimarySessionId: phaseRecord.primarySessionId!,
        inspectPrimarySession: inspectSessionForWorktree(worktreePath),
        primaryOperationEvidence: {
          trustedRoot:
            ProjectRunAuthority.current(project.id)?.store.storageRoot ??
            getProcessRuntime().artifactRoot,
          cwd: worktreePath,
        },
        ...(attachmentContext === undefined ? {} : { attachmentContext }),
        repairRunOptions: {
          model: project.opencode.remediation.model,
          variant: project.opencode.remediation.variant,
          timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
          signal,
        },
      });
    } else if (phaseRecord.phase === "review" || phaseRecord.phase === "publication") {
      const currentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
      const checkpoint = phaseRecord.publicationQuality;
      const trusted =
        phaseRecord.phase === "publication" ? readTrustedCommitState(project, activeCard.id) : null;
      const verifiedCheckpoint =
        checkpoint !== undefined &&
        trusted !== null &&
        (await git.getHeadSha(worktreePath)) === trusted.commitSha &&
        checkpoint.contentIdentity === currentIdentity &&
        (await git.getRebaseState(worktreePath)) === null &&
        (await git.getStatus(worktreePath)).trim().length === 0;
      const validationEvidence = verifiedCheckpoint
        ? checkpoint.validation
        : phaseRecord.validationRepair?.evidence;
      const coverageEvidence = verifiedCheckpoint
        ? checkpoint.coverageEvidence
        : phaseRecord.validationRepair?.coverageEvidence;
      const qualityExhausted = phaseRecord.validationRepair?.status === "exhausted";
      const trustedPreparedCheckpoint = verifiedCheckpoint;
      if (
        (phaseRecord.validationRepair?.status !== "passed" &&
          phaseRecord.validationRepair?.status !== "skipped" &&
          !qualityExhausted) ||
        validationEvidence === undefined ||
        (project.repository.validationCommand === undefined
          ? validationEvidence.status !== "skipped" &&
            !isLegacySuccessfulQualityEvidence(validationEvidence)
          : validationEvidence.command !== validationCommand ||
            (!qualityExhausted &&
              !trustedPreparedCheckpoint &&
              !qualityEvidenceWasSuccessful(validationEvidence))) ||
        (project.repository.coverageCommand === undefined
          ? coverageEvidence !== undefined &&
            coverageEvidence.status !== "skipped" &&
            !isLegacySuccessfulQualityEvidence(coverageEvidence)
          : coverageEvidence === undefined ||
            coverageEvidence.command !== project.repository.coverageCommand ||
            (!qualityExhausted &&
              !trustedPreparedCheckpoint &&
              !qualityEvidenceWasSuccessful(coverageEvidence)))
      ) {
        throw new Error("Persisted review/publication phase has incomplete local quality evidence");
      }
      const stale =
        currentIdentity !== validationEvidence.contentIdentity ||
        (coverageEvidence !== undefined && currentIdentity !== coverageEvidence.contentIdentity);
      const trustedCommittedPublicationNeedsRefresh =
        stale &&
        phaseRecord.phase === "publication" &&
        trusted !== null &&
        (await git.getHeadSha(worktreePath)) === trusted.commitSha &&
        (await git.getRebaseState(worktreePath)) === null &&
        (await git.getStatus(worktreePath)).trim().length === 0;
      if (trustedCommittedPublicationNeedsRefresh) {
        // A verified clean trusted commit may have a new source snapshot after
        // base maintenance. Refresh local checks without changing their outcome
        // into a pass, then refresh the advisory review below.
        const freshValidation = await runTaskSessionValidation(validationOptions);
        const freshCoverage = await runTaskSessionCoverage(validationOptions);
        const afterChecksIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
        if (afterChecksIdentity !== currentIdentity)
          throw new Error("Prepared publication source changed while refreshing local checks");
        const updated = taskStore.read(activeCard.id);
        if (updated === null) throw new Error("Task record disappeared during legacy recovery");
        const refreshed = updateRecord(taskStore, updated, {
          publicationQuality: {
            contentIdentity: currentIdentity,
            validation: toPersistedQualityEvidence(freshValidation),
            coverageEvidence: toPersistedQualityEvidence(freshCoverage),
            review: null,
          },
        });
        quality = {
          validation: freshValidation,
          coverage: freshCoverage,
          attempts: refreshed.retryCounters.validation,
          record: refreshed,
        };
      } else {
        if (stale)
          throw new Error("Persisted local quality evidence is stale after task-session restart");
        const recoveredReviewQuality =
          phaseRecord.phase === "review" &&
          recoveredQuality?.validation.contentIdentity === currentIdentity &&
          recoveredQuality.coverage.contentIdentity === currentIdentity
            ? recoveredQuality
            : undefined;
        const validation =
          recoveredReviewQuality?.validation ??
          restorePersistedTaskSessionQualityEvidence(validationEvidence);
        const coverage =
          recoveredReviewQuality?.coverage ??
          (coverageEvidence === undefined
            ? await runTaskSessionCoverage(validationOptions)
            : restorePersistedTaskSessionQualityEvidence(coverageEvidence));
        quality = {
          validation,
          coverage,
          attempts: phaseRecord.retryCounters.validation,
          record: phaseRecord,
        };
      }
    } else {
      throw new Error(`Cannot resume local task-session work from phase ${phaseRecord.phase}`);
    }
    const publicationMutationEventId = mutation.eventId;
    const publishWithoutReview = async (
      reason: "validation-exhausted" | "review-unavailable",
      unavailableDiagnostic = "",
    ): Promise<void> => {
      // Quality exhaustion is not a successful AI review. Publish its actual
      // failed diagnostics directly, rather than inventing a review verdict.
      const currentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
      const failedEvidence: VerifiedPublicationDecisionInput = {
        currentContentIdentity: currentIdentity,
        ...(project.repository.validationCommand === undefined ? {} : { validationCommand }),
        validation: quality.validation,
        ...(project.repository.coverageCommand === undefined
          ? {}
          : { coverageCommand: project.repository.coverageCommand }),
        coverage: quality.coverage,
        review: null,
      };
      let beforePublication = taskStore.read(activeCard.id);
      if (beforePublication === null)
        throw new Error("Task record missing before no-review publication");
      const retainedPriorReview =
        beforePublication.reviewRepair?.finalReview?.verdict === "fail"
          ? beforePublication.reviewRepair.finalReview
          : beforePublication.reviewUnavailable?.priorReview;
      const stopReviewRepairForAdvisoryOutcome =
        beforePublication.reviewRepair !== undefined &&
        (beforePublication.reviewRepair.status === "active" ||
          (reason === "review-unavailable" &&
            (beforePublication.reviewRepair.status !== "stopped" ||
              beforePublication.reviewRepair.finalReview !== undefined)));
      if (stopReviewRepairForAdvisoryOutcome) {
        if (beforePublication.reviewRepair?.activePrimaryOperation !== undefined)
          throw new Error(
            "Cannot hand off validation exhaustion while a review-repair writer is reserved",
          );
        const unresolvedWriter = Object.values(beforePublication.primaryOperations ?? {}).find(
          (operation) =>
            operation !== undefined &&
            (["intent", "dispatched", "ambiguous"].includes(operation.status) ||
              (operation.status === "failed" && operation.retrySafe !== true)),
        );
        if (unresolvedWriter !== undefined)
          throw new Error(
            `Cannot hand off validation exhaustion while primary operation ${unresolvedWriter.id} is unresolved`,
          );
      }
      const reviewUnavailableMarker =
        reason === "review-unavailable"
          ? {
              contentIdentity: failedEvidence.currentContentIdentity,
              diagnostic: unavailableDiagnostic,
              ...(retainedPriorReview === undefined ? {} : { priorReview: retainedPriorReview }),
            }
          : undefined;
      const handoffRecord = {
        ...beforePublication,
        ...(stopReviewRepairForAdvisoryOutcome
          ? {
              reviewRepair: {
                ...beforePublication.reviewRepair!,
                status: "stopped" as const,
                stopReason: reason,
                activePrimaryOperation: undefined,
                finishAfterNextReview: undefined,
                finalReview: undefined,
              },
            }
          : {}),
        ...(reviewUnavailableMarker === undefined
          ? {}
          : { reviewUnavailable: reviewUnavailableMarker }),
      };
      if (beforePublication.phase !== "publication") {
        const publication = transitionTaskExecutionRecord(
          handoffRecord,
          event(
            handoffRecord,
            reason === "review-unavailable" ? "review-unavailable" : "validation-exhausted",
          ),
        );
        beforePublication = taskStore.compareAndSwap(
          activeCard.id,
          beforePublication.revision,
          publication,
        );
      } else if (
        stopReviewRepairForAdvisoryOutcome ||
        (reviewUnavailableMarker !== undefined &&
          JSON.stringify(beforePublication.reviewUnavailable) !==
            JSON.stringify(reviewUnavailableMarker))
      ) {
        beforePublication = taskStore.compareAndSwap(activeCard.id, beforePublication.revision, {
          ...handoffRecord,
          revision: beforePublication.revision + 1,
          updatedAt: timestamp(beforePublication),
        });
      }
      const retainedReview = beforePublication.reviewUnavailable?.priorReview;
      let preparedEvidence = failedEvidence;
      const publishOptions = {
        trello,
        git,
        github,
        opencode: openCode,
        commands,
        project,
        card: activeCard,
        worktreePath,
        branch: worktree.branch,
        reviewResult:
          reason === "review-unavailable" ? "Unavailable" : "Skipped (local validation exhausted)",
        remediationResult: taskRepairFacts(taskStore.read(activeCard.id))[0] ?? "Not required",
        ...(emailNotifier === undefined ? {} : { emailNotifier }),
        claimHumanReviewNotification: (commitSha: string) =>
          taskStore.claimHumanReviewNotification(activeCard.id, commitSha),
        verifiedDescriptionFacts: () => [
          ...publicationQualityFacts(preparedEvidence, {
            reviewSkipped: reason !== "review-unavailable",
          }),
          ...taskRepairFacts(taskStore.read(activeCard.id)),
          ...reviewConcernFacts(retainedReview, true),
        ],
        signal,
        beforePushVerification: async () => {
          const currentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
          const finalEvidenceMatchesCurrent =
            currentIdentity === failedEvidence.currentContentIdentity &&
            failedEvidence.validation !== null &&
            failedEvidence.validation.command === validationCommand &&
            failedEvidence.coverage !== null &&
            failedEvidence.coverage.command === (project.repository.coverageCommand ?? "");
          if (finalEvidenceMatchesCurrent) {
            preparedEvidence = failedEvidence;
          } else {
            const validation = await runTaskSessionValidation(validationOptions);
            const coverage = await runTaskSessionCoverage(validationOptions);
            preparedEvidence = {
              ...failedEvidence,
              currentContentIdentity: await getTaskSessionSourceSnapshotIdentity(git, worktreePath),
              validation,
              coverage,
            };
          }
          const decision = decideHumanReviewPublication(preparedEvidence, undefined);
          if (!decision.allowed)
            throw new Error(
              `Prepared unreviewed publication is unsafe: ${decision.reasons.join("; ")}`,
            );
        },
      };
      const trusted = readTrustedCommitState(project, activeCard.id);
      if (beforePublication.phase === "publication" && trusted === null) {
        const freshHead = await git.getHeadSha(worktreePath);
        const remoteTaskBranch = await git.getRemoteBranchSha(
          project.repository.path,
          "origin",
          worktree.branch,
          project,
        );
        const existingPr = await github.findPullRequestState({
          cwd: project.repository.path,
          repository: project.repository.github,
          headBranch: worktree.branch,
          baseBranch: project.repository.defaultBranch,
          project,
        });
        if (
          remoteTaskBranch !== null ||
          existingPr !== null ||
          (await git.getCommitCountBetween(
            worktreePath,
            `origin/${project.repository.defaultBranch}`,
            freshHead,
          )) !== 0 ||
          (await git.getStatus(worktreePath)).trim().length === 0
        )
          throw new Error("Interrupted unreviewed publication has ambiguous untrusted Git state");
      }
      if (
        trusted !== null &&
        ((await git.getHeadSha(worktreePath)) !== trusted.commitSha ||
          (await git.getStatus(worktreePath)).trim().length > 0)
      )
        throw new Error("Interrupted unreviewed publication does not match trusted clean commit");
      let publishedSha: string;
      if (trusted !== null) {
        await publishCard({
          ...publishOptions,
          commitSha: trusted.commitSha,
          ...(recoveryRecord?.pullRequest?.url === undefined
            ? {}
            : {
                expectedExistingPullRequestUrl: recoveryRecord.pullRequest.url,
              }),
          ...correctionPublicationLocation(recoveryRecord),
        });
        publishedSha = await git.getHeadSha(worktreePath);
      } else {
        publishedSha = await publishTaskSessionCard({
          ...publishOptions,
          commitMessage: `chore(task): implement Trello card ${activeCard.id}`,
          initialEvidence: failedEvidence,
          verifyPreparedContent: async () => {
            await publishOptions.beforePushVerification();
            return preparedEvidence;
          },
        });
      }
      const pr = await github.findPullRequestState({
        cwd: project.repository.path,
        repository: project.repository.github,
        headBranch: worktree.branch,
        baseBranch: project.repository.defaultBranch,
        project,
      });
      if (pr === null || pr.state !== "OPEN" || pr.headRefOid !== publishedSha)
        throw new Error("Exhausted-validation publication could not verify the PR head");
      const prNumber = Number(new URL(pr.url).pathname.split("/").at(-1));
      if (!Number.isSafeInteger(prNumber) || prNumber < 1)
        throw new Error("Published PR URL contains an invalid number");
      const current = taskStore.read(activeCard.id);
      if (current === null) throw new Error("Task record disappeared after publication");
      const ci = transitionTaskExecutionRecord(current, {
        type: "publication-completed",
        eventId: `${operationKey}:publication-completed`,
        projectId: project.id,
        cardId: activeCard.id,
        operationKey,
        occurredAt: timestamp(current),
        pullRequest: { number: prNumber, url: pr.url, headSha: publishedSha },
      });
      taskStore.compareAndSwap(activeCard.id, current.revision, ci);
      cardLog.event(`Unreviewed PR published for human review: ${pr.url}`);
      queue.complete(publicationMutationEventId);
      mutation = null;
      return;
    };
    if (phaseRecord.phase === "publication" && phaseRecord.reviewUnavailable !== undefined) {
      await publishWithoutReview(
        phaseRecord.reviewUnavailable === undefined ? "validation-exhausted" : "review-unavailable",
        phaseRecord.reviewUnavailable?.diagnostic,
      );
      return;
    }
    let currentValidation = quality.validation;
    let currentCoverage = quality.coverage;
    const expectedSession = taskStore.read(activeCard.id)!.primarySessionId!;
    const runReview = async (
      previousFindings: readonly NonNullable<
        NonNullable<TaskExecutionRecord["reviewRepair"]>["findings"]
      >[number][] = taskStore.read(activeCard.id)?.reviewRepair?.cycleId === operationKey
        ? (taskStore.read(activeCard.id)?.reviewRepair?.findings ?? [])
        : [],
    ) => {
      cardLog.event("Review started");
      const result = await runTaskSessionReview({
        project,
        card: activeCard,
        expectedBranch: worktree.branch,
        operationKey,
        worktreePath,
        taskRecordStore: taskStore,
        planStore,
        git,
        openCode,
        validation: currentValidation,
        coverage: currentCoverage,
        previousFindings,
        ...(attachmentContext === undefined ? {} : { attachmentContext }),
        runOptions: {
          model: project.opencode.review.model,
          variant: project.opencode.review.variant,
          timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
          signal,
        },
      });
      cardLog.event(result.review.verdict === "pass" ? "Review passed" : "Review failed");
      return {
        review: result.review,
        contentIdentity: result.contentIdentity,
        previousFindings: result.previousFindings,
      };
    };
    const runQualityAgain = async () => {
      quality = await runTaskSessionValidationWithRepairs({
        validation: validationOptions,
        openCode,
        planStore,
        card: activeCard,
        expectedPrimarySessionId: expectedSession,
        inspectPrimarySession: inspectSessionForWorktree(worktreePath),
        primaryOperationEvidence: {
          trustedRoot:
            ProjectRunAuthority.current(project.id)?.store.storageRoot ??
            getProcessRuntime().artifactRoot,
          cwd: worktreePath,
        },
        ...(attachmentContext === undefined ? {} : { attachmentContext }),
        repairRunOptions: {
          model: project.opencode.remediation.model,
          variant: project.opencode.remediation.variant,
          timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
          signal,
        },
      });
      currentValidation = quality.validation;
      currentCoverage = quality.coverage;
    };
    let finalReview: Awaited<ReturnType<typeof runTaskSessionReviewWithRepairs>>;
    if (phaseRecord.phase === "publication") {
      let current = taskStore.read(activeCard.id);
      if (current === null) throw new Error("Task record disappeared during publication recovery");
      const persistedReview = current.reviewRepair?.finalReview;
      let review: Omit<Awaited<ReturnType<typeof runReview>>, "previousFindings"> & {
        previousFindings?: Awaited<ReturnType<typeof runReview>>["previousFindings"];
      };
      const identity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
      const publicationReviewCheckpoint = current.publicationQuality;
      const reviewRequirementIds =
        planStore.read(activeCard.id)?.plan.requirements.map(({ id }) => id) ?? [];
      const priorFindings = current.reviewRepair?.findings ?? [];
      const parsePersistedReview = (
        value: unknown,
        previousFindingIds: readonly string[],
        originalPreviousFindings?: readonly {
          id: string;
          sourceContentIdentity?: string | undefined;
          sourceIdentities: readonly string[];
          status: "unresolved" | "resolved" | "superseded";
        }[],
      ) => {
        return parseCachedImplementationReviewResult(value, {
          projectId: project.id,
          cardId: activeCard.id,
          ...retainedReviewScope(
            implementationReviewResultSchema.parse(value),
            project.id,
            activeCard.id,
            reviewRequirementIds,
          ),
          contentIdentity: identity,
          previousFindingIds,
          ...(originalPreviousFindings === undefined
            ? {}
            : {
                previousFindings: originalPreviousFindings.map(
                  ({ id, sourceContentIdentity, sourceIdentities, status }) => ({
                    id,
                    ...(sourceContentIdentity === undefined ? {} : { sourceContentIdentity }),
                    sourceIdentities,
                    status,
                  }),
                ),
              }),
        });
      };
      if (
        publicationReviewCheckpoint?.contentIdentity === identity &&
        publicationReviewCheckpoint.review !== null &&
        publicationReviewCheckpoint.review !== undefined
      ) {
        const originalPreviousFindings = publicationReviewCheckpoint.reviewPreviousFindings?.map(
          ({ id, sourceContentIdentity, sourceIdentities, status }) => ({
            id,
            ...(sourceContentIdentity === undefined ? {} : { sourceContentIdentity }),
            sourceIdentities,
            status,
          }),
        );
        const previousFindingIds =
          publicationReviewCheckpoint.reviewPreviousFindingIds ??
          originalPreviousFindings?.map(({ id }) => id) ??
          previousFindingIdsFromReview(publicationReviewCheckpoint.review);
        review = {
          review: parsePersistedReview(
            publicationReviewCheckpoint.review,
            previousFindingIds,
            originalPreviousFindings,
          ),
          contentIdentity: identity,
          ...(originalPreviousFindings === undefined
            ? {}
            : { previousFindings: originalPreviousFindings }),
        };
      } else if (
        persistedReview !== undefined &&
        persistedReview.reviewedContentIdentity === identity
      ) {
        review = {
          review: persistedReview,
          contentIdentity: identity,
        };
      } else {
        try {
          // A changed publication snapshot receives a fresh read-only review
          // even after the primary correction budget is exhausted. The result
          // informs disclosure only; it does not authorize or block PR delivery.
          review = await runReview(priorFindings);
        } catch (error) {
          if (!(error instanceof TaskSessionReviewUnavailableError)) throw error;
          if (signal.aborted) throw error;
          const currentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
          if (currentIdentity !== identity)
            throw new Error("Publication review became unavailable after the source changed", {
              cause: error,
            });
          await publishWithoutReview("review-unavailable", error.message);
          return;
        }
      }
      current = taskStore.read(activeCard.id);
      if (current === null)
        throw new Error("Task record disappeared while persisting publication review evidence");
      current = updateRecord(taskStore, current, {
        publicationQuality: {
          contentIdentity: identity,
          validation: toPersistedQualityEvidence(quality.validation),
          coverageEvidence: toPersistedQualityEvidence(quality.coverage),
          review: review.review,
          reviewPreviousFindingIds:
            review.previousFindings?.map(({ id }) => id) ??
            publicationReviewCheckpoint?.reviewPreviousFindingIds ??
            review.review.previousFindingAssessments?.map(({ findingId }) => findingId) ??
            [],
          ...(review.previousFindings === undefined
            ? {}
            : {
                reviewPreviousFindings: review.previousFindings.map(
                  ({ id, sourceContentIdentity, sourceIdentities, status }) => ({
                    id,
                    ...(sourceContentIdentity === undefined ? {} : { sourceContentIdentity }),
                    sourceIdentities: [...sourceIdentities],
                    status,
                  }),
                ),
              }),
        },
      });
      finalReview = {
        ...review,
        attempts: current.retryCounters.review,
        record: current,
      };
    } else {
      try {
        finalReview = await runTaskSessionReviewWithRepairs({
          maxAttempts: project.opencode.remediation.maxPasses,
          store: taskStore,
          projectId: project.id,
          cardId: activeCard.id,
          operationKey,
          expectedPrimarySessionId: expectedSession,
          runReview,
          buildRepairPrompt: (review, attempt) => {
            const advisoryPlan = planStore.read(activeCard.id);
            return buildTaskSessionReviewRepairPrompt({
              projectId: project.id,
              card: activeCard,
              ...(advisoryPlan === null ? {} : { approvedPlan: advisoryPlan.plan }),
              review,
              attempt,
              maxAttempts: project.opencode.remediation.maxPasses,
              ...(attachmentContext === undefined ? {} : { attachmentContext }),
            });
          },
          repair: async (review, attempt, operationId, persistedPrompt) => {
            let current = taskStore.read(activeCard.id);
            if (current === null)
              throw new Error("Task record disappeared during review remediation");
            const failed = transitionTaskExecutionRecord(current, event(current, "review-failed"));
            taskStore.compareAndSwap(activeCard.id, current.revision, failed);
            const plan = planStore.read(activeCard.id);
            const prompt =
              persistedPrompt ??
              buildTaskSessionReviewRepairPrompt({
                projectId: project.id,
                card: activeCard,
                ...(plan === null ? {} : { approvedPlan: plan.plan }),
                review,
                attempt,
                maxAttempts: project.opencode.remediation.maxPasses,
                ...(attachmentContext === undefined ? {} : { attachmentContext }),
              });
            const repaired = await runWithPrimaryTaskSession(
              taskStore,
              openCode,
              project.id,
              activeCard.id,
              {
                ...project.opencode.remediation,
                taskEnvironment: project.taskEnvironment,
                timeoutMilliseconds: project.opencode.timeoutMinutes * 60_000,
                signal,
                sessionLabel: "Task-session review remediation",
                sessionLogPath,
                cwd: worktreePath,
                prompt,
              },
              { inspect: inspectSessionForWorktree(worktreePath) },
              {
                role: "primary",
                operationId,
                activity: "review-correction",
                inspectPending: (entry) =>
                  inspectPrimaryOperationEvidence(taskStore, activeCard.id, entry.id, {
                    trustedRoot:
                      ProjectRunAuthority.current(project.id)?.store.storageRoot ??
                      getProcessRuntime().artifactRoot,
                    cwd: worktreePath,
                  }),
              },
            );
            if (repaired.exitCode !== 0)
              throw new Error(`Primary review repair exited with code ${repaired.exitCode}`);
            current = taskStore.read(activeCard.id);
            if (current === null) throw new Error("Task record disappeared after review repair");
            const implemented = transitionTaskExecutionRecord(
              current,
              event(current, "implementation-completed"),
            );
            taskStore.compareAndSwap(activeCard.id, current.revision, implemented);
            return parsePrimaryReviewRepairOutcome(
              repaired.output,
              review.blockingFindings.flatMap(({ id }) => (id === undefined ? [] : [id])),
              review.requirementAssessments
                .filter(({ status }) => status === "unsatisfied")
                .map(({ requirementId }) => requirementId),
            );
          },
          rerunQuality: runQualityAgain,
          getCurrentContentIdentity: () => getTaskSessionSourceSnapshotIdentity(git, worktreePath),
        });
      } catch (error) {
        const primaryRecoveryError = findPrimaryRecoveryError(error);
        if (primaryRecoveryError !== undefined) throw primaryRecoveryError;
        if (error instanceof TaskSessionReviewRepairError) {
          const failure = error.sourceIdentity;
          const current = taskStore.read(activeCard.id);
          const identity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
          if (
            signal.aborted ||
            current === null ||
            current.phase !== "implementation" ||
            current.reviewRemediationFailure?.unchanged !== true ||
            current.reviewRemediationFailure.after !== identity ||
            failure?.unchanged !== true ||
            failure.after !== identity ||
            identity !== currentValidation.contentIdentity ||
            (currentCoverage !== null && identity !== currentCoverage.contentIdentity) ||
            (await git.getCurrentBranch(worktreePath)) !== worktree.branch ||
            (await git.getRebaseState(worktreePath)) !== null ||
            (await git.getCommitCountBetween(
              worktreePath,
              `origin/${project.repository.defaultBranch}`,
              await git.getHeadSha(worktreePath),
            )) !== 0 ||
            (await git.getStatus(worktreePath)).trim().length === 0 ||
            (await git.getRemoteBranchSha(
              project.repository.path,
              "origin",
              worktree.branch,
              project,
            )) !== null ||
            (await github.findPullRequestState({
              cwd: project.repository.path,
              repository: project.repository.github,
              headBranch: worktree.branch,
              baseBranch: project.repository.defaultBranch,
              project,
            })) !== null
          )
            throw error;
          let handoff = current;
          for (const [phase, type] of [
            ["implementation", "implementation-completed"],
            ["validation", "validation-passed"],
            ["review", "review-unavailable"],
          ] as const) {
            if (handoff.phase === phase) {
              handoff = taskStore.compareAndSwap(
                activeCard.id,
                handoff.revision,
                transitionTaskExecutionRecord(handoff, event(handoff, type)),
              );
            }
          }
          updateRecord(taskStore, handoff, {
            reviewUnavailable: {
              contentIdentity: identity,
              diagnostic:
                "Review remediation failed; unchanged implementation requires human review",
            },
            reviewRemediationFailure: undefined,
          });
          await publishWithoutReview(
            "review-unavailable",
            "Review remediation failed; unchanged implementation requires human review",
          );
          return;
        }
        if (!(error instanceof TaskSessionReviewUnavailableError)) throw error;
        if (signal.aborted) throw error;
        const identity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
        if (
          identity !== currentValidation.contentIdentity ||
          (currentCoverage !== null && identity !== currentCoverage.contentIdentity)
        )
          throw new Error("Refusing unavailable-review publication after source change", {
            cause: error,
          });
        await publishWithoutReview("review-unavailable", error.message.slice(0, 500));
        return;
      }
    }
    const identity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
    const initialEvidence: VerifiedPublicationDecisionInput = {
      currentContentIdentity: identity,
      ...(project.repository.validationCommand === undefined ? {} : { validationCommand }),
      validation: currentValidation,
      ...(project.repository.coverageCommand === undefined
        ? {}
        : { coverageCommand: project.repository.coverageCommand }),
      coverage: currentCoverage,
      review: finalReview.review,
    };
    let exhaustedReview = finalReview.review.verdict === "fail" ? finalReview.review : undefined;
    let reviewResult =
      finalReview.review.verdict === "pass"
        ? "Passed"
        : "Failed (human review required; material findings unresolved)";
    let preparedReviewPublication: PreparedReviewPublication = {
      reviewResult,
      reviewDisclosure: exhaustedReview ?? null,
      qualityNeedsDraft: !decideValidatedHumanReviewPublication(initialEvidence).allowed,
    };
    const trustedCheckpoint = readTrustedCommitState(project, activeCard.id);
    const allowRecoveredExhaustedReview =
      phaseRecord.phase === "publication" &&
      exhaustedReview !== undefined &&
      finalReview.record.publicationQuality?.contentIdentity ===
        initialEvidence.currentContentIdentity &&
      JSON.stringify(finalReview.record.publicationQuality.review) ===
        JSON.stringify(exhaustedReview) &&
      trustedCheckpoint !== null &&
      (await git.getHeadSha(worktreePath)) === trustedCheckpoint.commitSha &&
      (await git.getStatus(worktreePath)).trim().length === 0;
    if (
      !decideHumanReviewPublication(initialEvidence, exhaustedReview, {
        allowStaleExhaustedReview: allowRecoveredExhaustedReview,
      }).allowed
    )
      throw new Error("Final local evidence does not allow task-session publication");
    const recoveredTrustedCommit =
      phaseRecord.phase === "publication" ? readTrustedCommitState(project, activeCard.id) : null;
    if (
      phaseRecord.phase === "publication" &&
      recoveredTrustedCommit === null &&
      !recoveredUncommittedPublication
    )
      throw new Error(
        "Interrupted publication has no trusted commit; refusing to guess whether commit creation completed",
      );
    if (
      recoveredTrustedCommit !== null &&
      (await git.getHeadSha(worktreePath)) !== recoveredTrustedCommit.commitSha
    )
      throw new Error("Trusted publication commit does not match the recovered worktree HEAD");
    let commitMessage: string | undefined;
    let setupDisposition: PersistedSetupDisposition | undefined;
    if (recoveredTrustedCommit === null) {
      cardLog.event("Preparing initial publication: checking worktree and commit scope");
      const commitOptions = commitMessageRunOptions(
        project,
        signal,
        getSessionLogPath(project.id, activeCard.id),
      );
      const snapshotBefore = await captureRepositorySnapshot(git, worktreePath);
      const setupCheckpoint = taskStore.read(activeCard.id)?.setup;
      if (setupCheckpoint?.command !== null && setupCheckpoint !== undefined) {
        if (
          setupCheckpoint.status !== "passed" ||
          setupCheckpoint.before === undefined ||
          setupCheckpoint.after === undefined
        )
          throw new Error(
            "Setup attribution is unavailable or uncertain; initial publication blocked",
          );
        const beforeInventory = taskStore.readSetupArtifact(setupCheckpoint.before);
        const afterInventory = taskStore.readSetupArtifact(setupCheckpoint.after);
        assertSetupInventoryIdentity(beforeInventory, worktreePath, worktree.branch);
        assertSetupInventoryIdentity(afterInventory, worktreePath, worktree.branch);
        const currentInventory = JSON.parse(
          (await captureSetupEffects(git, worktreePath, signal)).toString("utf8"),
        ) as unknown;
        assertSetupInventoryIdentity(currentInventory, worktreePath, worktree.branch);
        const { candidates, contextDigest } = getSetupTrackedDelta(
          beforeInventory,
          afterInventory,
          currentInventory,
        );
        let relevanceVerdict: unknown = {
          version: 1,
          contextDigest,
          changes: [],
        };
        if (candidates.length > 0) {
          const judgment = await openCode.run({
            ...commitOptions,
            cwd: worktreePath,
            prompt: buildSetupRelevancePrompt(
              activeCard.name,
              beforeInventory,
              afterInventory,
              currentInventory,
            ),
            readOnly: true,
            sessionLabel: "Setup change relevance judgment",
          });
          if (judgment.exitCode !== 0)
            throw new Error(
              `Setup relevance judgment failed with exit code ${judgment.exitCode}; initial publication blocked`,
            );
          relevanceVerdict = JSON.parse(judgment.output.trim()) as unknown;
        }
        const resolvedScope = resolveSetupCommitScope(
          beforeInventory as Parameters<typeof resolveSetupCommitScope>[0],
          afterInventory as Parameters<typeof resolveSetupCommitScope>[1],
          currentInventory as Parameters<typeof resolveSetupCommitScope>[2],
          relevanceVerdict,
        );
        const afterJudgmentSnapshot = await captureRepositorySnapshot(git, worktreePath);
        if (!repositorySnapshotsEqual(snapshotBefore, afterJudgmentSnapshot))
          throw new Error(
            "Setup relevance judgment modified repository content; initial publication blocked",
          );
        const persistedJudgment = taskStore.writeSetupArtifact(
          `setup-relevance-${activeCard.id}-${taskStore.read(activeCard.id)?.revision ?? 0}`,
          {
            version: 1,
            before: setupCheckpoint.before,
            after: setupCheckpoint.after,
            current: currentInventory,
            verdict: relevanceVerdict,
            scope: resolvedScope,
          },
        );
        const judgmentRecord = taskStore.read(activeCard.id);
        if (!judgmentRecord?.setup)
          throw new Error("Setup attribution state disappeared before publication");
        updateRecord(taskStore, judgmentRecord, {
          setup: {
            ...judgmentRecord.setup,
            relevance: persistedJudgment.reference,
          },
        });
        setupDisposition = {
          version: 1,
          artifactReference: persistedJudgment.reference,
          contextDigest: resolvedScope.contextDigest,
          exclude: resolvedScope.exclude,
        };
      }
      // AI commit-message generation is optional presentation metadata. Never
      // let it strand a usable implementation, but retain the repository
      // snapshot safety check below even when generation fails.
      const fallbackCommitMessage = `chore(task): implement Trello card ${activeCard.id}`;
      try {
        commitMessage = await runTaskSessionCommitMessage({
          project,
          card: activeCard,
          operationKey,
          commitIntentId: "initial-publication",
          operationId: `${operationKey}:commit-message`,
          worktreePath,
          taskRecordStore: taskStore,
          git,
          openCode,
          runOptions: commitOptions,
        });
      } catch (error) {
        if (signal.aborted) throw error;
        if (
          !(error instanceof CommitMessageAdviceUnavailableError) ||
          findPrimaryRecoveryError(error) !== undefined ||
          error instanceof CommitMessageRecoveryBlockedError
        )
          throw error;
        cardLog.warn(
          `Commit message generation failed (${error instanceof Error ? error.name : "unknown failure"}); diagnostics are available in session log ${getSessionLogPath(project.id, activeCard.id)}. Using deterministic fallback.`,
        );
        commitMessage = fallbackCommitMessage;
      }
      const latest = taskStore.read(activeCard.id);
      if (latest === null) throw new Error("Task record disappeared before publication");
      if (latest.phase === "review") {
        const publication = transitionTaskExecutionRecord(
          latest,
          event(latest, exhaustedReview === undefined ? "review-passed" : "review-exhausted"),
        );
        taskStore.compareAndSwap(activeCard.id, latest.revision, publication);
      } else if (latest.phase !== "publication") {
        throw new Error(`Task phase changed unexpectedly before publication: ${latest.phase}`);
      }
    }

    let preparedEvidence = initialEvidence;
    const verifyPreparedContent = async () => {
      signal.throwIfAborted();
      let freshIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
      let freshValidation = currentValidation;
      let freshCoverage = currentCoverage;
      // A recovered attempt can have freshly run checks in this worker. Only
      // live evidence attests to the current task scope and environment.
      const canReuseQuality =
        (project.repository.validationCommand === undefined ||
          hasLiveTaskSessionCheckEvidence(currentValidation, validationOptions)) &&
        (project.repository.coverageCommand === undefined ||
          hasLiveTaskSessionCheckEvidence(currentCoverage, validationOptions)) &&
        decideValidatedHumanReviewPublication({
          currentContentIdentity: freshIdentity,
          validation: currentValidation,
          coverage: currentCoverage,
          review: null,
          ...(project.repository.validationCommand === undefined
            ? {}
            : { validationCommand: project.repository.validationCommand }),
          ...(project.repository.coverageCommand === undefined
            ? {}
            : { coverageCommand: project.repository.coverageCommand }),
        }).allowed;
      if (canReuseQuality) {
        cardLog.event("Initial publication reused matching local quality evidence");
      } else {
        cardLog.event("Publication quality checks started: matching live evidence unavailable");
        freshValidation = await runTaskSessionValidation(validationOptions);
        freshCoverage = await runTaskSessionCoverage(validationOptions);
        freshIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
        cardLog.event(
          `Publication quality checks completed: validation ${freshValidation.status}; coverage ${freshCoverage.status}`,
        );
      }
      let current = taskStore.read(activeCard.id);
      if (current === null)
        throw new Error("Task record disappeared during publication preparation");
      current = persistQualityEvidence(
        taskStore,
        current,
        operationKey,
        freshValidation,
        freshCoverage,
      );
      currentValidation = freshValidation;
      currentCoverage = freshCoverage;
      const priorFindings = current.reviewRepair?.findings ?? [];
      const parseCurrentReview = (
        value: unknown,
        previousFindingIds: readonly string[],
        originalPreviousFindings?: NonNullable<
          NonNullable<TaskExecutionRecord["publicationQuality"]>["reviewPreviousFindings"]
        >,
      ) => {
        return parseCachedImplementationReviewResult(value, {
          projectId: project.id,
          cardId: activeCard.id,
          ...retainedReviewScope(
            implementationReviewResultSchema.parse(value),
            project.id,
            activeCard.id,
            planStore.read(activeCard.id)?.plan.requirements.map(({ id }) => id) ?? [],
          ),
          contentIdentity: freshIdentity,
          previousFindingIds,
          ...(originalPreviousFindings === undefined
            ? {}
            : { previousFindings: originalPreviousFindings }),
        });
      };
      let currentReview: ImplementationReviewResult | null;
      let unavailableDiagnostic: string | undefined;
      const cachedReview = current.publicationQuality;
      let currentReviewPreviousFindings:
        | readonly {
            id: string;
            sourceContentIdentity?: string | undefined;
            sourceIdentities: readonly string[];
            status: "unresolved" | "resolved" | "superseded";
          }[]
        | undefined = undefined;
      if (
        preparedEvidence.currentContentIdentity === freshIdentity &&
        preparedEvidence.review !== null
      ) {
        currentReview = preparedEvidence.review;
        if (cachedReview?.contentIdentity === freshIdentity)
          currentReviewPreviousFindings = cachedReview.reviewPreviousFindings;
      } else if (current.reviewUnavailable?.contentIdentity === freshIdentity) {
        currentReview = null;
        unavailableDiagnostic = current.reviewUnavailable.diagnostic;
      } else if (finalReview.review.reviewedContentIdentity === freshIdentity) {
        currentReview = finalReview.review;
        currentReviewPreviousFindings = finalReview.previousFindings;
      } else if (
        cachedReview?.contentIdentity === freshIdentity &&
        cachedReview.review !== null &&
        cachedReview.review !== undefined
      ) {
        currentReviewPreviousFindings = cachedReview.reviewPreviousFindings;
        currentReview = parseCurrentReview(
          cachedReview.review,
          cachedReview.reviewPreviousFindingIds ??
            previousFindingIdsFromReview(cachedReview.review),
          cachedReview.reviewPreviousFindings,
        );
      } else if (cachedReview?.contentIdentity === freshIdentity && cachedReview.review === null) {
        currentReview = null;
        unavailableDiagnostic = "The current publication snapshot has no completed review result";
      } else {
        try {
          const reviewResult = await runReview(priorFindings);
          currentReview = reviewResult.review;
          currentReviewPreviousFindings = reviewResult.previousFindings;
        } catch (error) {
          const primaryRecoveryError = findPrimaryRecoveryError(error);
          if (primaryRecoveryError !== undefined) throw primaryRecoveryError;
          if (!(error instanceof TaskSessionReviewUnavailableError)) throw error;
          if (signal.aborted) throw error;
          if ((await getTaskSessionSourceSnapshotIdentity(git, worktreePath)) !== freshIdentity)
            throw new Error("Publication review became unavailable after the source changed", {
              cause: error,
            });
          currentReview = null;
          unavailableDiagnostic = error.message;
        }
      }

      if (unavailableDiagnostic !== undefined) {
        const unresolvedWriter = Object.values(current.primaryOperations ?? {}).find(
          (operation) =>
            operation !== undefined &&
            (["intent", "dispatched", "ambiguous"].includes(operation.status) ||
              (operation.status === "failed" && operation.retrySafe !== true)),
        );
        if (
          current.reviewRepair?.activePrimaryOperation !== undefined ||
          unresolvedWriter !== undefined
        )
          throw new Error(
            "Cannot skip unavailable prepared review while primary execution remains unresolved",
          );
        const priorReview =
          current.reviewUnavailable?.priorReview ??
          (finalReview.review.verdict === "fail" ? finalReview.review : undefined);
        updateRecord(taskStore, current, {
          reviewRepair:
            current.reviewRepair === undefined
              ? undefined
              : {
                  ...current.reviewRepair,
                  status: "stopped",
                  stopReason: "review-unavailable",
                  activePrimaryOperation: undefined,
                  finishAfterNextReview: undefined,
                  finalReview: undefined,
                },
          reviewUnavailable: {
            contentIdentity: freshIdentity,
            diagnostic: unavailableDiagnostic.slice(0, 500),
            ...(priorReview === undefined ? {} : { priorReview }),
          },
          publicationQuality: {
            contentIdentity: freshIdentity,
            validation: toPersistedQualityEvidence(freshValidation),
            coverageEvidence: toPersistedQualityEvidence(freshCoverage),
            review: null,
          },
        });
        reviewResult = "Unavailable";
        exhaustedReview = undefined;
        preparedReviewPublication = {
          reviewResult,
          reviewDisclosure: null,
          qualityNeedsDraft: !decideValidatedHumanReviewPublication({
            ...initialEvidence,
            currentContentIdentity: freshIdentity,
            validation: freshValidation,
            coverage: freshCoverage,
          }).allowed,
        };
      } else {
        if (currentReview === null)
          throw new Error(
            "Current publication review outcome is missing without an unavailable-review marker",
          );
        updateRecord(taskStore, current, {
          publicationQuality: {
            contentIdentity: freshIdentity,
            validation: toPersistedQualityEvidence(freshValidation),
            coverageEvidence: toPersistedQualityEvidence(freshCoverage),
            review: currentReview,
            reviewPreviousFindingIds:
              cachedReview?.contentIdentity === freshIdentity
                ? (cachedReview.reviewPreviousFindingIds ??
                  previousFindingIdsFromReview(currentReview))
                : previousFindingIdsFromReview(currentReview),
            ...(cachedReview?.contentIdentity === freshIdentity &&
            cachedReview.reviewPreviousFindings !== undefined
              ? {
                  reviewPreviousFindings: cachedReview.reviewPreviousFindings,
                }
              : currentReviewPreviousFindings === undefined
                ? {}
                : {
                    reviewPreviousFindings: currentReviewPreviousFindings.map(
                      ({ id, sourceContentIdentity, sourceIdentities, status }) => ({
                        id,
                        ...(sourceContentIdentity === undefined ? {} : { sourceContentIdentity }),
                        sourceIdentities: [...sourceIdentities],
                        status,
                      }),
                    ),
                  }),
          },
        });
        exhaustedReview = currentReview.verdict === "fail" ? currentReview : undefined;
        reviewResult =
          currentReview.verdict === "pass"
            ? "Passed"
            : "Failed (human review required; material findings unresolved)";
        preparedReviewPublication = {
          reviewResult,
          reviewDisclosure: exhaustedReview ?? null,
          qualityNeedsDraft: !decideValidatedHumanReviewPublication({
            ...initialEvidence,
            currentContentIdentity: freshIdentity,
            validation: freshValidation,
            coverage: freshCoverage,
          }).allowed,
        };
      }
      preparedEvidence = {
        currentContentIdentity: freshIdentity,
        ...(project.repository.validationCommand === undefined ? {} : { validationCommand }),
        validation: freshValidation,
        ...(project.repository.coverageCommand === undefined
          ? {}
          : { coverageCommand: project.repository.coverageCommand }),
        coverage: freshCoverage,
        review: currentReview,
      };
      return preparedEvidence;
    };
    let publishedSha: string;
    if (recoveredTrustedCommit !== null) {
      await publishCard({
        trello,
        git,
        github,
        opencode: openCode,
        commands,
        project,
        card: activeCard,
        worktreePath,
        branch: worktree.branch,
        commitSha: recoveredTrustedCommit.commitSha,
        reviewResult,
        qualityNeedsDraft: !decideValidatedHumanReviewPublication(preparedEvidence).allowed,
        remediationResult:
          taskRepairFacts(taskStore.read(activeCard.id), { validation: false })[0] ??
          "Not required",
        ...(exhaustedReview === undefined ? {} : { exhaustedReview }),
        ...(emailNotifier === undefined ? {} : { emailNotifier }),
        claimHumanReviewNotification: (commitSha) =>
          taskStore.claimHumanReviewNotification(activeCard.id, commitSha),
        verifiedDescriptionFacts: () => [
          ...publicationQualityFacts(preparedEvidence),
          ...taskRepairFacts(taskStore.read(activeCard.id)),
          ...reviewConcernFacts(
            preparedEvidence.review === null
              ? taskStore.read(activeCard.id)?.reviewUnavailable?.priorReview
              : undefined,
            true,
          ),
        ],
        signal,
        ...(recoveryRecord?.pullRequest?.url === undefined
          ? {}
          : { expectedExistingPullRequestUrl: recoveryRecord.pullRequest.url }),
        ...correctionPublicationLocation(recoveryRecord),
        beforePushVerification: async () => {
          preparedEvidence = await verifyPreparedContent();
          const reviewDisclosure = preparedReviewPublication.reviewDisclosure ?? undefined;
          if (
            reviewDisclosure !== undefined &&
            reviewDisclosure.reviewedContentIdentity !== preparedEvidence.currentContentIdentity
          )
            throw new Error("Prepared review disclosure belongs to an earlier source snapshot");
          const decision = decideHumanReviewPublication(preparedEvidence, reviewDisclosure);
          if (!decision.allowed)
            throw new Error(
              `Prepared human-review publication evidence is invalid: ${decision.reasons.join("; ")}`,
            );
          return {
            ...preparedReviewPublication,
          };
        },
      });
      publishedSha = await git.getHeadSha(worktreePath);
    } else {
      if (commitMessage === undefined)
        throw new Error("Task-session commit message is unavailable");
      publishedSha = await publishTaskSessionCard({
        trello,
        git,
        github,
        opencode: openCode,
        commands,
        project,
        card: activeCard,
        worktreePath,
        branch: worktree.branch,
        commitMessage,
        ...(setupDisposition === undefined ? {} : { setupDisposition }),
        reviewResult,
        qualityNeedsDraft: !decideValidatedHumanReviewPublication(preparedEvidence).allowed,
        remediationResult:
          taskRepairFacts(taskStore.read(activeCard.id), { validation: false })[0] ??
          "Not required",
        ...(exhaustedReview === undefined ? {} : { exhaustedReview }),
        getPreparedReviewPublication: () => preparedReviewPublication,
        ...(emailNotifier === undefined ? {} : { emailNotifier }),
        claimHumanReviewNotification: (commitSha) =>
          taskStore.claimHumanReviewNotification(activeCard.id, commitSha),
        verifiedDescriptionFacts: () => [
          ...publicationQualityFacts(preparedEvidence),
          ...taskRepairFacts(taskStore.read(activeCard.id)),
          ...reviewConcernFacts(
            preparedEvidence.review === null
              ? taskStore.read(activeCard.id)?.reviewUnavailable?.priorReview
              : undefined,
            true,
          ),
        ],
        signal,
        initialEvidence,
        verifyPreparedContent,
      });
    }
    cardLog.event(
      `${recoveredTrustedCommit === null ? "Commit created" : "Trusted commit reused"}: ${publishedSha}`,
    );
    const pr = await github.findPullRequestState({
      cwd: project.repository.path,
      repository: project.repository.github,
      headBranch: worktree.branch,
      baseBranch: project.repository.defaultBranch,
      project,
    });
    if (pr === null || pr.headRefOid !== publishedSha || pr.state !== "OPEN")
      throw new Error("Published PR could not be verified on its expected head");
    cardLog.event(
      `Pull request published or reused: #${Number(new URL(pr.url).pathname.split("/").at(-1))} ${pr.url}`,
    );
    const current = taskStore.read(activeCard.id);
    if (current === null) throw new Error("Task record disappeared after PR publication");
    const prNumber = Number(new URL(pr.url).pathname.split("/").at(-1));
    if (!Number.isSafeInteger(prNumber) || prNumber < 1)
      throw new Error("Published pull request URL contains an invalid number");
    const ci = transitionTaskExecutionRecord(current, {
      type: "publication-completed",
      eventId: `${operationKey}:publication-completed`,
      projectId: project.id,
      cardId: activeCard.id,
      operationKey,
      occurredAt: timestamp(current),
      pullRequest: { number: prNumber, url: pr.url, headSha: pr.headRefOid },
    });
    taskStore.compareAndSwap(activeCard.id, current.revision, ci);
    if (mutation !== null) queue.complete(mutation.eventId);
  } catch (error) {
    // Preparation bookkeeping also fails outside primary AI operations. Leave
    // its checkpoint intact for the shared bounded guard (including recovery).
    const preparingId = mutation?.cardId ?? recoveryRecord?.cardId;
    const preparing = preparingId ? taskStore.read(preparingId) : null;
    if (ProjectRunAuthority.current(project.id) && isImplementationPreparation(preparing)) {
      if (mutation && queue.ownsActive(mutation.eventId))
        queue.releaseForRecovery(mutation.eventId);
      throw error;
    }
    if (error instanceof NotificationPreparationError) {
      if (mutation && queue.ownsActive(mutation.eventId))
        queue.releaseForRecovery(mutation.eventId);
      throw error;
    }
    if (
      ProjectRunAuthority.current(project.id)
        ?.store.read()
        ?.pendingOperations.some(
          (entry) =>
            entry.id.startsWith("workflow:") && !["completed", "cancelled"].includes(entry.status),
        )
    ) {
      if (mutation && queue.ownsActive(mutation.eventId))
        queue.releaseForRecovery(mutation.eventId);
      throw error;
    }
    const failedRecord = mutation === null ? null : taskStore.read(mutation.cardId);
    const recoveryCandidate =
      mutation === null
        ? recoveryRecord === null
          ? null
          : taskStore.read(recoveryRecord.cardId)
        : failedRecord;
    if (recoveryCandidate !== null && options.retryIntervalMs !== undefined) {
      if (hasPendingSessionCreation(recoveryCandidate)) {
        persistPrimaryOperationRecovery(
          taskStore,
          recoveryCandidate,
          new PrimaryOperationWaitingError(`${recoveryCandidate.operationKey}:session-creation`),
          options.retryIntervalMs,
        );
        if (mutation && queue.ownsActive(mutation.eventId))
          queue.releaseForRecovery(mutation.eventId);
        return;
      }
      const disposition = persistPrimaryOperationRecovery(
        taskStore,
        recoveryCandidate,
        error,
        options.retryIntervalMs,
      );
      if (disposition === "waiting" || disposition === "published-blockage") {
        const owned = queue.getActive();
        if (owned !== null && queue.ownsActive(owned.eventId))
          queue.releaseForRecovery(owned.eventId);
        return;
      }
    }
    if (
      error instanceof TaskSessionImplementationWaitingError ||
      error instanceof RefinementRecoveryDeferredError
    ) {
      if (mutation && queue.ownsActive(mutation.eventId))
        queue.releaseForRecovery(mutation.eventId);
      return;
    }
    if (error instanceof PrimarySessionReconstructionRequiredError) {
      if (mutation && queue.ownsActive(mutation.eventId))
        queue.releaseForRecovery(mutation.eventId);
      return;
    }
    if (error instanceof PublicationWaitingError) {
      if (mutation && queue.ownsActive(mutation.eventId)) queue.fail(mutation.eventId);
      return;
    }
    if (
      mutation !== null &&
      failedRecord?.phase === "attention-required" &&
      (failedRecord.terminalFailure?.kind === "implementation" ||
        failedRecord.terminalFailure?.kind === "clarification") &&
      failedRecord.terminalFailure.outcome === "pending" &&
      queue.ownsActive(mutation.eventId) &&
      !signal.aborted
    ) {
      const failedCards = await getCardsForDiscovery(
        trello,
        project.id,
        project.trello.failedListId,
        "Could not verify Failed list after implementation failure",
        signal,
      );
      if (!failedCards.some((candidate) => candidate.id === mutation!.cardId)) {
        await trello.moveCard(mutation.cardId, project.trello.failedListId);
        const confirmed = await getCardsForDiscovery(
          trello,
          project.id,
          project.trello.failedListId,
          "Could not confirm Failed transition after implementation failure",
          signal,
        );
        if (!confirmed.some((candidate) => candidate.id === mutation!.cardId))
          throw new Error(
            `Trello did not confirm terminal Failed transition for ${mutation.cardId}`,
            { cause: error },
          );
      }
      const latest = taskStore.read(mutation.cardId);
      if (
        latest === null ||
        latest.operationKey !== mutation.operationKey ||
        (latest.terminalFailure?.kind !== "implementation" &&
          latest.terminalFailure?.kind !== "clarification")
      )
        throw new Error(`Terminal failure identity changed for ${mutation.cardId}`, {
          cause: error,
        });
      try {
        await finalizePrimaryFailureEffects(
          mutation.cardId,
          latest.operationKey,
          latest.terminalFailure.reason,
          latest.terminalFailure.kind,
        );
      } catch (finalizationError) {
        if (queue.ownsActive(mutation.eventId)) queue.releaseForRecovery(mutation.eventId);
        throw finalizationError;
      }
      const confirmedFailure = {
        ...latest,
        terminalFailure: {
          ...latest.terminalFailure,
          outcome: "confirmed" as const,
        },
        revision: latest.revision + 1,
        updatedAt: timestamp(latest),
      };
      if (
        ProjectRunAuthority.current(project.id) &&
        latest.pullRequest === undefined &&
        latest.externalRecovery === undefined
      ) {
        taskStore.compareAndSwap(mutation.cardId, latest.revision, confirmedFailure, {
          event: "failed",
          evidence: noPullRequestFailureEvidence(project, mutation.cardId, latest.operationKey),
        });
      } else {
        taskStore.compareAndSwap(mutation.cardId, latest.revision, confirmedFailure);
      }
      queue.complete(mutation.eventId);
      mutation = null;
      throw error;
    }
    if (recoveryRecord !== null && !signal.aborted) {
      const latest = taskStore.read(recoveryRecord.cardId);
      let commitVerified = false;
      if (latest?.phase === "publication") {
        try {
          const trusted = readTrustedCommitState(project, recoveryRecord.cardId);
          commitVerified =
            trusted !== null && (await git.getHeadSha(recoveryWorktreePath!)) === trusted.commitSha;
        } catch {
          commitVerified = false;
        }
      }
      const staleReviewFailure =
        error instanceof Error &&
        (error.message.includes("Persisted exhausted review is stale after publication") ||
          error.message.includes(
            "Task-session publication is blocked: Final implementation review is stale",
          ));
      if (
        latest !== null &&
        latest.phase !== "attention-required" &&
        latest.phase !== "done" &&
        (!commitVerified || staleReviewFailure)
      ) {
        try {
          taskStore.compareAndSwap(
            latest.cardId,
            latest.revision,
            transitionTaskExecutionRecord(latest, {
              type: "attention-required",
              eventId: `${latest.operationKey}:resume-failed:${latest.revision}`,
              projectId: project.id,
              cardId: latest.cardId,
              operationKey: latest.operationKey,
              occurredAt: timestamp(latest),
            }),
          );
        } catch (stateError) {
          throw new AggregateError(
            [error, stateError],
            `Task-session recovery failed and attention state could not be persisted for ${latest.cardId}`,
            { cause: stateError },
          );
        }
      }
    }
    const activeMutation = queue.getActive();
    if (activeMutation !== null && queue.ownsActive(activeMutation.eventId)) {
      queue.fail(activeMutation.eventId);
    }
    throw error;
  }
}
