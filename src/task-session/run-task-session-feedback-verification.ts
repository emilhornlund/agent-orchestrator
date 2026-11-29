import type { ProjectConfig } from "../config/config.js";
import type { GitClient } from "../git/git-client.js";
import type { OpenCodeClient, OpenCodeRunOptions } from "../opencode/opencode-client.js";
import { buildTaskSessionFeedbackVerificationPrompt } from "../opencode/build-task-session-feedback-verification-prompt.js";
import type { TrelloCard } from "../trello/trello-client.js";
import { getSessionLogPath } from "../logging/session-log.js";
import type { FeedbackLedgerEntry } from "./feedback-ledger.js";
import type { TaskPlan } from "./task-plan.js";
import {
  feedbackVerificationInputs,
  parseFeedbackVerificationResult,
  type FeedbackVerificationResult,
} from "./feedback-verification.js";
import { assertOwnedTaskWorktreePath } from "./run-task-session-implementation.js";
import { getTaskSessionSourceSnapshotIdentity } from "./source-snapshot.js";
import {
  collectReviewComparison,
  renderCorrectionComparison,
  renderReviewComparison,
  type ReviewComparisonGit,
} from "./review-comparison.js";
import {
  decideHumanReviewPublication,
  type VerifiedPublicationDecisionInput,
} from "./verified-publication-decision.js";

export interface RunTaskSessionFeedbackVerificationOptions {
  project: ProjectConfig;
  card: TrelloCard;
  expectedBranch: string;
  expectedHeadSha: string;
  feedbackParentSha?: string;
  worktreePath: string;
  approvedPlan?: TaskPlan;
  actionableFeedback: readonly FeedbackLedgerEntry[];
  qualityEvidence: VerifiedPublicationDecisionInput;
  git: Pick<
    GitClient,
    | "getCurrentBranch"
    | "getHeadSha"
    | "getHeadTrackedFiles"
    | "getIndexEntries"
    | "getUntrackedFiles"
    | "getDiff"
  > &
    Partial<ReviewComparisonGit>;
  openCode: OpenCodeClient;
  runOptions: Omit<
    OpenCodeRunOptions,
    "cwd" | "prompt" | "sessionId" | "captureSessionId" | "readOnly"
  >;
}

export class TaskSessionFeedbackVerificationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TaskSessionFeedbackVerificationError";
  }
}

export async function runTaskSessionFeedbackVerification(
  options: RunTaskSessionFeedbackVerificationOptions,
): Promise<FeedbackVerificationResult> {
  if (
    options.approvedPlan !== undefined &&
    (options.approvedPlan.projectId !== options.project.id ||
      options.approvedPlan.cardId !== options.card.id)
  ) {
    throw new TaskSessionFeedbackVerificationError(
      "Feedback verification plan does not match task ownership",
    );
  }
  assertOwnedTaskWorktreePath(options.project, options.worktreePath);
  if ((await options.git.getCurrentBranch(options.worktreePath)) !== options.expectedBranch) {
    throw new TaskSessionFeedbackVerificationError(
      "Feedback verification branch does not match the owned task branch",
    );
  }
  const identity = await getTaskSessionSourceSnapshotIdentity(options.git, options.worktreePath);
  if (identity !== options.qualityEvidence.currentContentIdentity) {
    throw new TaskSessionFeedbackVerificationError(
      "Feedback verification source identity does not match current validation evidence",
    );
  }
  const decision = decideHumanReviewPublication(options.qualityEvidence, undefined);
  if (!decision.allowed) {
    throw new TaskSessionFeedbackVerificationError(
      `Feedback verification quality gates failed: ${decision.reasons.join("; ")}`,
    );
  }
  const headSha = await options.git.getHeadSha(options.worktreePath);
  if (headSha !== options.expectedHeadSha) {
    throw new TaskSessionFeedbackVerificationError(
      "Feedback verification PR head does not match the current task head",
    );
  }
  const comparison = await collectReviewComparison({
    git: options.git,
    projectId: options.project.id,
    cardId: options.card.id,
    worktree: options.worktreePath,
    contentIdentity: identity,
  });
  const correction = await renderCorrectionComparison({
    git: options.git,
    worktree: options.worktreePath,
    projectId: options.project.id,
    cardId: options.card.id,
    comparison,
    ...(options.feedbackParentSha === undefined ? {} : { parentHead: options.feedbackParentSha }),
  });
  const currentDiff =
    comparison.status === "available"
      ? `Cumulative and task-attributed changes:\n${renderReviewComparison(options.project.id, comparison)}`
      : [
          "Cumulative comparison unavailable; current overlay only:",
          ...(await Promise.all([
            options.git.getDiff(options.worktreePath, true),
            options.git.getDiff(options.worktreePath),
          ])),
        ].join("\n");
  const prompt = buildTaskSessionFeedbackVerificationPrompt({
    projectId: options.project.id,
    card: options.card,
    ...(options.approvedPlan === undefined ? {} : { approvedPlan: options.approvedPlan }),
    currentHeadSha: headSha,
    contentIdentity: identity,
    currentDiff: `${currentDiff}\nCorrection-specific comparison from the observed feedback parent:\n${correction}`,
    actionableFeedback: options.actionableFeedback,
    qualityEvidence: options.qualityEvidence,
  });
  let response: Awaited<ReturnType<typeof options.openCode.run>>;
  try {
    response = await options.openCode.run({
      ...options.runOptions,
      taskEnvironment: options.project.taskEnvironment,
      sessionLogPath:
        options.runOptions.sessionLogPath ?? getSessionLogPath(options.project.id, options.card.id),
      sessionLabel: options.runOptions.sessionLabel ?? "Task-session feedback verification",
      cwd: options.worktreePath,
      prompt,
      readOnly: true,
    });
  } catch (error) {
    throw new TaskSessionFeedbackVerificationError(
      "Independent feedback verification execution unavailable",
      { cause: error },
    );
  }
  if (response.exitCode !== 0) {
    throw new TaskSessionFeedbackVerificationError(
      `Independent feedback verification exited with code ${response.exitCode}`,
    );
  }
  const currentIdentity = await getTaskSessionSourceSnapshotIdentity(
    options.git,
    options.worktreePath,
  );
  if (
    currentIdentity !== identity ||
    (await options.git.getHeadSha(options.worktreePath)) !== headSha
  ) {
    throw new TaskSessionFeedbackVerificationError(
      "Feedback verification source or PR head changed during review",
    );
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(response.output) as unknown;
  } catch (error) {
    throw new TaskSessionFeedbackVerificationError(
      "Independent feedback verifier returned malformed JSON",
      { cause: error },
    );
  }
  try {
    return parseFeedbackVerificationResult(decoded, {
      projectId: options.project.id,
      cardId: options.card.id,
      headSha,
      contentIdentity: identity,
      actionableFeedbackIds: feedbackVerificationInputs(options.actionableFeedback).map(
        ({ feedbackId }) => feedbackId,
      ),
    });
  } catch (error) {
    throw new TaskSessionFeedbackVerificationError(
      "Independent feedback verifier returned incomplete, invented, or stale dispositions",
      { cause: error },
    );
  }
}

/** AI feedback verification is advisory; source and validation evidence are not. */
export async function runAdvisoryTaskSessionFeedbackVerification(
  options: RunTaskSessionFeedbackVerificationOptions,
): Promise<FeedbackVerificationResult> {
  try {
    return await runTaskSessionFeedbackVerification(options);
  } catch (error) {
    if (
      !(error instanceof TaskSessionFeedbackVerificationError) ||
      !(
        error.message.startsWith("Independent feedback verifier returned") ||
        error.message.startsWith("Independent feedback verification exited") ||
        error.message.startsWith("Independent feedback verification execution unavailable")
      )
    )
      throw error;
    const [identity, head, branch] = await Promise.all([
      getTaskSessionSourceSnapshotIdentity(options.git, options.worktreePath),
      options.git.getHeadSha(options.worktreePath),
      options.git.getCurrentBranch(options.worktreePath),
    ]);
    if (
      identity !== options.qualityEvidence.currentContentIdentity ||
      head !== options.expectedHeadSha ||
      branch !== options.expectedBranch ||
      !decideHumanReviewPublication(options.qualityEvidence, undefined).allowed
    ) {
      throw new TaskSessionFeedbackVerificationError(
        "Cannot use advisory feedback fallback after source, branch, head, or validation changed",
        { cause: error },
      );
    }
    return {
      version: 1,
      projectId: options.project.id,
      cardId: options.card.id,
      headSha: head,
      contentIdentity: identity,
      dispositions: feedbackVerificationInputs(options.actionableFeedback).map(
        ({ feedbackId }) => ({
          feedbackId,
          status: "uncertain" as const,
          reason: "Independent AI feedback verification was inconclusive; human review required",
        }),
      ),
    };
  }
}
