import fs from "node:fs";
import path from "node:path";
import { ZodError } from "zod";

import type { ProjectConfig } from "../config/config.js";
import type { CardAttachmentPromptContext } from "../context/card-attachment-prompt.js";
import type { GitClient } from "../git/git-client.js";
import {
  OpenCodeClient,
  OpenCodeRunAbortedError,
  OpenCodeTimeoutError,
  type OpenCodeRunOptions,
  type OpenCodeRunResult,
} from "../opencode/opencode-client.js";
import { ProcessExecutionError } from "../process/process-runtime.js";
import {
  buildTaskSessionReviewPrompt,
  type BuildTaskSessionReviewPromptInput,
  type TaskSessionReviewDiff,
} from "../opencode/build-task-session-review-prompt.js";
import {
  hasLiveTaskSessionCheckEvidence,
  type TaskSessionValidationResult,
} from "./run-task-session-validation.js";
import { TaskExecutionStore } from "./task-execution-store.js";
import { loadOwnedTaskExecutionRecord } from "./task-execution-ownership.js";
import { assertOwnedTaskWorktreePath } from "./run-task-session-implementation.js";
import { getTaskSessionSourceSnapshotIdentity } from "./source-snapshot.js";
import { TaskPlanStore } from "./task-plan-store.js";
import { transitionTaskExecutionRecord } from "./task-execution-transition.js";
import type { ImplementationReviewResult } from "./implementation-review-result.js";
import type { ImplementationReviewExpectations } from "./implementation-review-result.js";
import {
  parseImplementationReviewResult,
  withReviewRequirementText,
} from "./implementation-review-result.js";
import type { TrelloCard } from "../trello/trello-client.js";
import { getSessionLogPath } from "../logging/session-log.js";
import type { TaskExecutionRecord } from "./task-execution-record.js";
import { readTaskScope, taskScopeCriterion } from "./task-scope.js";
import {
  describeReviewValidationEvidence,
  reconcileObservedCheckGaps,
} from "./review-validation-evidence.js";
import {
  collectReviewComparison,
  renderCorrectionComparison,
  renderReviewComparison,
  retainReviewedComparison,
  type ReviewComparisonGit,
} from "./review-comparison.js";

export class TaskSessionReviewError extends Error {
  constructor(
    message: string,
    public readonly runResult?: OpenCodeRunResult,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "TaskSessionReviewError";
  }
}

/** Only execution and format failures qualify for the missing-review fallback. */
export class TaskSessionReviewUnavailableError extends TaskSessionReviewError {
  constructor(
    message: string,
    runResult?: OpenCodeRunResult,
    options?: ErrorOptions,
    public readonly stage: "execution" | "result-parsing" = "execution",
  ) {
    super(message, runResult, options);
    this.name = "TaskSessionReviewUnavailableError";
  }
}

export interface RunTaskSessionReviewOptions {
  project: ProjectConfig;
  card: TrelloCard;
  expectedBranch: string;
  operationKey: string;
  worktreePath: string;
  taskRecordStore: TaskExecutionStore;
  planStore: TaskPlanStore;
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
  validation: TaskSessionValidationResult;
  coverage: TaskSessionValidationResult | null;
  previousFindings?: readonly NonNullable<
    NonNullable<TaskExecutionRecord["reviewRepair"]>["findings"]
  >[number][];
  attachmentContext?: CardAttachmentPromptContext;
  feedbackContext?: BuildTaskSessionReviewPromptInput["feedbackContext"];
  runOptions: Omit<
    OpenCodeRunOptions,
    "cwd" | "prompt" | "sessionId" | "captureSessionId" | "readOnly"
  >;
}

export interface TaskSessionReviewOperationResult {
  review: ImplementationReviewResult;
  runResult: OpenCodeRunResult;
  contentIdentity: string;
  previousFindings: NonNullable<ImplementationReviewExpectations["previousFindings"]>;
}

const MAX_FORMAT_ONLY_RETRIES = 1;

function assertUntrackedPath(worktreePath: string, filePath: string): string {
  if (path.isAbsolute(filePath) || path.win32.isAbsolute(filePath)) {
    throw new Error(`Git returned an absolute untracked path: ${filePath}`);
  }

  const resolvedWorktree = path.resolve(worktreePath);
  const resolvedPath = path.resolve(resolvedWorktree, filePath);
  const relative = path.relative(resolvedWorktree, resolvedPath);

  if (
    relative.length === 0 ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Untracked path escapes task worktree: ${filePath}`);
  }

  return resolvedPath;
}

function readUntrackedFile(
  worktreePath: string,
  filePath: string,
): TaskSessionReviewDiff["untracked"][number] {
  const resolvedPath = assertUntrackedPath(worktreePath, filePath);
  const stats = fs.lstatSync(resolvedPath, { throwIfNoEntry: false });

  if (stats === undefined) {
    throw new Error(`Untracked file disappeared during review: ${filePath}`);
  }

  if (stats.isSymbolicLink()) {
    return {
      path: filePath,
      encoding: "symlink",
      content: fs.readlinkSync(resolvedPath),
    };
  }

  if (!stats.isFile()) {
    throw new Error(`Unsupported untracked file type during review: ${filePath}`);
  }

  const bytes = fs.readFileSync(resolvedPath);
  const text = bytes.toString("utf8");
  const isUtf8 = Buffer.from(text, "utf8").equals(bytes);

  return {
    path: filePath,
    encoding: isUtf8 ? "utf8" : "base64",
    content: isUtf8 ? text : bytes.toString("base64"),
  };
}

async function collectCurrentDiff(
  git: RunTaskSessionReviewOptions["git"],
  worktreePath: string,
): Promise<TaskSessionReviewDiff> {
  const [staged, unstaged, untrackedPaths] = await Promise.all([
    git.getDiff(worktreePath, true),
    git.getDiff(worktreePath),
    git.getUntrackedFiles(worktreePath),
  ]);

  return {
    staged,
    unstaged,
    untracked: untrackedPaths.map((filePath) => readUntrackedFile(worktreePath, filePath)),
  };
}

export async function runTaskSessionReview(
  options: RunTaskSessionReviewOptions,
): Promise<TaskSessionReviewOperationResult> {
  const {
    project,
    card,
    expectedBranch,
    operationKey,
    worktreePath,
    taskRecordStore,
    planStore,
    git,
    openCode,
    validation,
    coverage,
    previousFindings: cycleFindings,
    attachmentContext,
    feedbackContext,
    runOptions,
  } = options;

  assertOwnedTaskWorktreePath(project, worktreePath);
  const record = loadOwnedTaskExecutionRecord(taskRecordStore, {
    projectId: project.id,
    cardId: card.id,
    expectedBranch,
    operationKey,
  });

  if (
    (record.phase !== "validation" &&
      record.phase !== "review" &&
      record.phase !== "publication") ||
    record.sessionCreationStatus !== "bound" ||
    record.primarySessionId === undefined
  ) {
    throw new TaskSessionReviewError(
      `Implementation review requires a bound task session after validation for ${project.id}/${card.id}`,
    );
  }

  const storedPlan = planStore.read(card.id);
  const scope = readTaskScope(project.id, card.id);
  const previousFindings = cycleFindings?.length
    ? cycleFindings
    : record.reviewFindingHistory?.scopeRevision === scope?.revision
      ? (record.reviewFindingHistory?.findings ?? cycleFindings)
      : cycleFindings;
  const requirements =
    scope === null ? (storedPlan?.plan.requirements ?? []) : [taskScopeCriterion(scope)];

  if (
    storedPlan !== null &&
    (storedPlan.plan.projectId !== project.id || storedPlan.plan.cardId !== card.id)
  ) {
    throw new TaskSessionReviewError(
      `Implementation review plan identity does not match ${project.id}/${card.id}`,
    );
  }

  if (
    project.repository.validationCommand === undefined
      ? validation.status !== "skipped"
      : validation.command !== project.repository.validationCommand
  ) {
    throw new TaskSessionReviewError(
      "Implementation review requires current local validation evidence",
    );
  }

  const coverageCommand = project.repository.coverageCommand;
  if (coverageCommand === undefined) {
    if (coverage !== null && coverage.status !== "skipped") {
      throw new TaskSessionReviewError(
        "Coverage evidence was supplied without a configured coverage command",
      );
    }

    if (
      record.validationRepair?.coverageEvidence !== undefined &&
      record.validationRepair.coverageEvidence.status !== "skipped"
    ) {
      throw new TaskSessionReviewError(
        "Persisted coverage evidence conflicts with current coverage configuration",
      );
    }
  } else if (coverage === null || coverage.command !== coverageCommand) {
    throw new TaskSessionReviewError(
      "Implementation review requires successful configured coverage evidence",
    );
  }

  const actualBranch = await git.getCurrentBranch(worktreePath);

  if (actualBranch !== expectedBranch) {
    throw new TaskSessionReviewError(
      `Implementation review branch mismatch: expected ${expectedBranch}, found ${actualBranch}`,
    );
  }

  const contentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);

  if (
    contentIdentity !== validation.contentIdentity ||
    (coverage !== null && contentIdentity !== coverage.contentIdentity)
  ) {
    throw new TaskSessionReviewError(
      "Implementation review quality evidence belongs to a stale source snapshot",
    );
  }

  const comparison = await collectReviewComparison({
    git,
    projectId: project.id,
    cardId: card.id,
    worktree: worktreePath,
    contentIdentity,
  });
  const previousIdentity = previousFindings?.length
    ? record.reviewRepair?.finalReview?.reviewedContentIdentity
    : undefined;
  const parentHead = feedbackContext?.headSha ?? record.pullRequest?.headSha;
  const correctionComparison = await renderCorrectionComparison({
    git,
    projectId: project.id,
    cardId: card.id,
    worktree: worktreePath,
    comparison,
    ...(previousIdentity === undefined ? {} : { previousIdentity }),
    ...(parentHead === undefined ? {} : { parentHead }),
  });
  const diff =
    comparison.status === "available" ? undefined : await collectCurrentDiff(git, worktreePath);
  const prompt = buildTaskSessionReviewPrompt({
    projectId: project.id,
    card,
    ...(storedPlan === null ? {} : { approvedPlan: storedPlan.plan }),
    ...(scope === null ? {} : { scope }),
    contentIdentity,
    ...(diff === undefined ? {} : { diff }),
    comparison: renderReviewComparison(project.id, comparison),
    correctionComparison,
    verificationEvidence: describeReviewValidationEvidence({
      validation,
      coverage,
      contentIdentity,
      record,
      store: taskRecordStore,
    }),
    validation,
    coverage,
    ...(previousFindings === undefined ? {} : { previousFindings }),
    ...(record.reviewRepair?.requirementDispositions === undefined
      ? {}
      : {
          priorRequirementDispositions: record.reviewRepair.requirementDispositions,
        }),
    ...(attachmentContext === undefined ? {} : { attachmentContext }),
    ...(feedbackContext === undefined ? {} : { feedbackContext }),
  });

  if (record.phase === "validation") {
    const reviewedRecord = transitionTaskExecutionRecord(record, {
      type:
        validation.status === "passed" || validation.status === "skipped"
          ? "validation-passed"
          : "validation-reviewed",
      eventId: `${operationKey}:validation-reviewed`,
      projectId: project.id,
      cardId: card.id,
      operationKey,
      occurredAt: new Date(Math.max(Date.now(), Date.parse(record.updatedAt) + 1)).toISOString(),
    });
    taskRecordStore.compareAndSwap(card.id, record.revision, reviewedRecord);
  }

  let runResult: OpenCodeRunResult | undefined;
  let review: ImplementationReviewResult;
  let previousOutput = "";
  let formatErrorMessage = "";

  for (let formatRetry = 0; ; formatRetry += 1) {
    const attemptPrompt =
      formatRetry === 0
        ? prompt
        : [
            prompt,
            "FORMAT-ONLY CORRECTION: Your previous response did not match the required JSON contract. Return only corrected JSON for the same review and same reviewed content. Preserve the prior verdict, assessments, evidence, and findings; only correct JSON syntax or schema-format issues. Do not re-review, change files, run commands, or perform other actions.",
            `Contract error: ${formatErrorMessage}`,
            "Previous response:",
            previousOutput,
          ].join("\n\n");
    try {
      runResult = await openCode.run({
        ...runOptions,
        taskEnvironment: project.taskEnvironment,
        sessionLogPath: runOptions.sessionLogPath ?? getSessionLogPath(project.id, card.id),
        sessionLabel: runOptions.sessionLabel ?? "Task-session implementation review",
        cwd: worktreePath,
        prompt: attemptPrompt,
        readOnly: true,
      });
    } catch (error) {
      if (runOptions.signal?.aborted || error instanceof OpenCodeRunAbortedError) throw error;
      const safelyStoppedTimeout = error instanceof OpenCodeTimeoutError && error.treeStopped;
      const verifiedNeverDispatched =
        error instanceof ProcessExecutionError && error.classification === "spawn-failure";
      if (!safelyStoppedTimeout && !verifiedNeverDispatched) throw error;
      throw new TaskSessionReviewUnavailableError(
        "Independent implementation review execution failed",
        undefined,
        { cause: error },
      );
    }
    previousOutput = runResult.output;

    if (runResult.exitCode !== 0) {
      throw new TaskSessionReviewUnavailableError(
        `Independent implementation review exited with code ${runResult.exitCode}`,
        runResult,
      );
    }

    try {
      review = parseImplementationReviewResult(JSON.parse(runResult.output) as unknown, {
        projectId: project.id,
        cardId: card.id,
        requirementIds: requirements.map((requirement) => requirement.id),
        ...(scope === null ? {} : { scopeRevision: scope.revision }),
        contentIdentity,
        previousFindingIds: (previousFindings ?? []).map(({ id }) => id),
        previousFindings: (previousFindings ?? []).map(
          ({ id, sourceContentIdentity, sourceIdentities, status }) => ({
            id,
            sourceContentIdentity,
            sourceIdentities,
            status,
          }),
        ),
      });
      break;
    } catch (error) {
      const formatError = error instanceof SyntaxError || error instanceof ZodError;

      if (formatError && formatRetry < MAX_FORMAT_ONLY_RETRIES) {
        formatErrorMessage = error instanceof Error ? error.message : "Invalid JSON response";
        continue;
      }

      throw new TaskSessionReviewUnavailableError(
        "Independent implementation review returned malformed, stale, or out-of-scope output",
        runResult,
        { cause: error },
        "result-parsing",
      );
    }
  }

  if (runResult === undefined) {
    throw new TaskSessionReviewError("Independent implementation review did not run");
  }

  const currentContentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);

  if (currentContentIdentity !== contentIdentity) {
    throw new TaskSessionReviewError(
      "Source content changed during independent implementation review",
      runResult,
    );
  }

  retainReviewedComparison(project.id, card.id, comparison);
  return {
    review: withReviewRequirementText(
      reconcileObservedCheckGaps(
        review,
        [validation, coverage].filter(
          (result): result is TaskSessionValidationResult =>
            result !== null &&
            hasLiveTaskSessionCheckEvidence(result, {
              project,
              cardId: card.id,
              expectedBranch,
              operationKey,
              worktreePath,
            }),
        ),
      ),
      requirements,
    ),
    runResult,
    contentIdentity,
    previousFindings: (previousFindings ?? []).map(
      ({ id, sourceContentIdentity, sourceIdentities, status }) => ({
        id,
        ...(sourceContentIdentity === undefined ? {} : { sourceContentIdentity }),
        sourceIdentities,
        status,
      }),
    ),
  };
}
