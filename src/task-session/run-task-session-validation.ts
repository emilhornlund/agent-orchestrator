import { createHash } from "node:crypto";
import type { ProjectConfig } from "../config/config.js";
import type { GitClient } from "../git/git-client.js";
import { buildChildEnvironment } from "../process/child-environment.js";
import {
  CommandRunAbortedError,
  CommandRunInterruptedError,
  CommandRunner,
  CommandTimeoutError,
} from "../process/command-runner.js";
import type { CommandRunOptions } from "../process/command-runner.js";
import {
  presentExternalDiagnostic,
  presentFailedCommandDiagnostic,
} from "../security/bounded-diagnostic.js";
import { getTaskSessionSourceSnapshotIdentity } from "./source-snapshot.js";
import type { TaskExecutionStore } from "./task-execution-store.js";
import type { TaskExecutionRecord } from "./task-execution-record.js";
import { loadOwnedTaskExecutionRecord } from "./task-execution-ownership.js";
import { assertOwnedTaskWorktreePath } from "./run-task-session-implementation.js";
import { getSessionLogPath } from "../logging/session-log.js";

export type TaskSessionValidationStatus =
  "passed" | "failed" | "timed-out" | "aborted" | "uncertain" | "skipped";

export interface TaskSessionValidationResult {
  command: string;
  startedAt: string;
  completedAt: string;
  exitCode: number | null;
  status: TaskSessionValidationStatus;
  timedOut: boolean;
  aborted: boolean;
  diagnostic: string;
  executionId?: string | undefined;
  environmentIdentity?: string | undefined;
  contentIdentity: string;
}

export function restorePersistedTaskSessionQualityEvidence(
  evidence: NonNullable<NonNullable<TaskExecutionRecord["publicationQuality"]>["validation"]>,
): TaskSessionValidationResult {
  const legacySuccessfulEvidence =
    evidence.status === undefined && evidence.exitCode === 0 && evidence.command.trim().length > 0;
  const status = evidence.status ?? (legacySuccessfulEvidence ? "passed" : "uncertain");
  return {
    ...evidence,
    status,
    timedOut: status === "timed-out",
    aborted: status === "aborted",
  };
}

export interface RunTaskSessionValidationOptions {
  project: ProjectConfig;
  cardId: string;
  expectedBranch: string;
  operationKey: string;
  worktreePath: string;
  taskRecordStore: TaskExecutionStore;
  git: Pick<
    GitClient,
    | "getCurrentBranch"
    | "getHeadSha"
    | "getHeadTrackedFiles"
    | "getIndexEntries"
    | "getUntrackedFiles"
  >;
  commands: CommandRunner;
  signal: AbortSignal;
  timeoutMilliseconds: number;
  /** Only after verifying the owning feedback review checkpoint and no reserved writer. */
  feedbackReviewRecovery?: boolean;
  /** Only after verifying a CI-owned review checkpoint with no reserved review writer. */
  ciReviewRecovery?: boolean;
  commandOverride?: string;
  skipWhenUnconfigured?: boolean;
  commandLabel?: string;
  secretValues?: readonly string[];
  sessionLogPath?: string;
}

type ValidationScope = Pick<
  RunTaskSessionValidationOptions,
  "project" | "cardId" | "expectedBranch" | "operationKey" | "worktreePath"
>;

// Execution provenance is process-local. A restored result cannot carry it,
// and the effective environment is never persisted with a quality result.
const liveCheckScopes = new WeakMap<TaskSessionValidationResult, string>();

function validationScopeIdentity(scope: ValidationScope): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        scope.project.id,
        scope.cardId,
        scope.expectedBranch,
        scope.operationKey,
        scope.worktreePath,
        scope.project.repository.validationCommand,
        scope.project.repository.coverageCommand,
        buildChildEnvironment("command", {}, process.env, undefined, scope.project.taskEnvironment),
      ]),
    )
    .digest("hex");
}

/** Check live execution provenance independently of the configured command and source checks. */
export function hasLiveTaskSessionCheckEvidence(
  result: TaskSessionValidationResult,
  scope: ValidationScope,
): boolean {
  const observedScope = liveCheckScopes.get(result);
  if (observedScope === undefined) return false;
  try {
    return observedScope === validationScopeIdentity(scope);
  } catch {
    // Fresh execution reports the environment failure through the normal quality path.
    return false;
  }
}

function buildCommandOptions(
  options: RunTaskSessionValidationOptions,
  command: string,
): CommandRunOptions {
  return {
    cwd: options.worktreePath,
    command,
    taskEnvironment: options.project.taskEnvironment,
    signal: options.signal,
    timeoutMilliseconds: options.timeoutMilliseconds,
    captureOutput: true,
    capturePolicy: "complete",
    ...(options.secretValues === undefined ? {} : { secretValues: options.secretValues }),
    sessionLabel: options.commandLabel ?? "Task-session repository validation",
    sessionLogPath: options.sessionLogPath ?? getSessionLogPath(options.project.id, options.cardId),
  };
}

export async function runTaskSessionValidation(
  options: RunTaskSessionValidationOptions,
): Promise<TaskSessionValidationResult> {
  const { project, cardId, expectedBranch, operationKey, worktreePath } = options;

  const validationCommand = project.repository.validationCommand;
  const skipped =
    (options.commandOverride === undefined && validationCommand === undefined) ||
    options.skipWhenUnconfigured === true;
  if (validationCommand !== undefined && validationCommand.trim().length === 0)
    throw new Error("Task-session validation command must not be blank");

  const command = skipped ? "" : (options.commandOverride ?? validationCommand!);

  if (!skipped && command.trim().length === 0) {
    throw new Error("Task-session command must not be blank");
  }

  if (!Number.isSafeInteger(options.timeoutMilliseconds) || options.timeoutMilliseconds < 1) {
    throw new Error("Task-session validation timeout must be positive");
  }

  assertOwnedTaskWorktreePath(project, worktreePath);
  const record = loadOwnedTaskExecutionRecord(options.taskRecordStore, {
    projectId: project.id,
    cardId,
    expectedBranch,
    operationKey,
  });

  if (
    record.phase !== "validation" &&
    record.phase !== "publication" &&
    !(
      (options.feedbackReviewRecovery === true || options.ciReviewRecovery === true) &&
      record.phase === "review" &&
      record.reviewRepair !== undefined &&
      ["active", "passed", "exhausted"].includes(record.reviewRepair.status) &&
      record.reviewRepair.activePrimaryOperation === undefined &&
      (options.feedbackReviewRecovery === true
        ? record.feedbackRemediation?.status === "changed"
        : record.ciRepair?.activePrimaryOperation !== undefined)
    )
  ) {
    throw new Error(
      `Task-session validation requires validation or publication preparation, found ${record.phase}`,
    );
  }

  const actualBranch = await options.git.getCurrentBranch(worktreePath);

  if (actualBranch !== expectedBranch) {
    throw new Error(
      `Task-session validation branch mismatch for ${project.id}/${cardId}: expected ${expectedBranch}, found ${actualBranch}`,
    );
  }

  const contentIdentity = await getTaskSessionSourceSnapshotIdentity(options.git, worktreePath);
  if (skipped) {
    const now = new Date().toISOString();
    return {
      command: "",
      startedAt: now,
      completedAt: now,
      exitCode: null,
      status: "skipped",
      timedOut: false,
      aborted: false,
      diagnostic: "Not configured; skipped",
      contentIdentity,
    };
  }
  const startedAt = new Date().toISOString();

  try {
    const scope = validationScopeIdentity(options);
    const result = await options.commands.run(buildCommandOptions(options, command));
    const passed = result.exitCode === 0;
    const diagnostic = passed
      ? presentExternalDiagnostic(
          [result.output, result.errorOutput].filter(Boolean).join("\n"),
          options.secretValues,
        )
      : presentFailedCommandDiagnostic(result.output, result.errorOutput, options.secretValues);

    const observation: TaskSessionValidationResult = {
      command,
      startedAt,
      completedAt: new Date().toISOString(),
      exitCode: result.exitCode,
      status: passed ? "passed" : "failed",
      timedOut: false,
      aborted: false,
      diagnostic,
      contentIdentity,
      environmentIdentity: scope,
      ...(result.executionId === undefined ? {} : { executionId: result.executionId }),
    };
    if (passed && !options.signal.aborted) liveCheckScopes.set(observation, scope);
    return observation;
  } catch (error) {
    const timedOut = error instanceof CommandTimeoutError;
    const aborted = error instanceof CommandRunAbortedError;
    const interrupted = error instanceof CommandRunInterruptedError;

    return {
      command,
      startedAt,
      completedAt: new Date().toISOString(),
      exitCode: null,
      status: timedOut ? "timed-out" : aborted ? "aborted" : "uncertain",
      timedOut,
      aborted,
      diagnostic: presentExternalDiagnostic(
        interrupted
          ? `${error.message}; exit status is unavailable`
          : error instanceof Error
            ? error.message
            : String(error),
        options.secretValues,
      ),
      contentIdentity,
    };
  }
}
