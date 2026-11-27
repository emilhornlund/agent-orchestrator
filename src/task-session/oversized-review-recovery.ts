import fs from "node:fs";
import path from "node:path";
import { isConclusiveOperationResolution, type RunRecord } from "./run-record.js";
import type { TaskExecutionRecord } from "./task-execution-record.js";
import type { TaskExecutionStore } from "./task-execution-store.js";
import {
  journalProvesProcessNeverStarted,
  oversizedReviewLaunchProof,
  oversizedReviewLaunchProofKey,
  processMetadataFingerprint,
  processInventoryEntryStopped,
  readOwnedProcessInventory,
} from "./owned-process-inventory.js";
import type { ProjectRunAuthority } from "./project-run-authority.js";

/** A retained initial advisory launch is distinct from a reserved repair writer. */
export function isOversizedReviewRecoveryCandidate(
  run: RunRecord | null,
  task: TaskExecutionRecord,
): boolean {
  const review = task.reviewRepair;
  const validation = task.validationRepair;
  return (
    run !== null &&
    run.checkpoint === "review" &&
    run.lifecycle === "waiting" &&
    run.wait.reason === "task-attention-required" &&
    run.taskKind === "implementation" &&
    run.publicationState === "none" &&
    run.cardId === task.cardId &&
    run.projectId === task.projectId &&
    run.operation.id === task.operationKey &&
    run.operation.kind === "attention-required" &&
    run.pendingOperations.every(isConclusiveOperationResolution) &&
    task.phase === "attention-required" &&
    task.lastEvent?.id === `${task.operationKey}:resume-failed:${task.revision - 1}` &&
    task.recoveryAttentionReason === undefined &&
    task.pullRequest === undefined &&
    task.externalRecovery === undefined &&
    task.terminalFailure === undefined &&
    task.feedbackRemediation === undefined &&
    task.ciRepair === undefined &&
    task.sessionRecovery === undefined &&
    task.sessionCreationStatus === "bound" &&
    task.primarySessionId !== undefined &&
    task.primarySessionId === run.sessions.primary &&
    task.retryCounters.review === 0 &&
    review?.cycleId === task.operationKey &&
    review.status === "active" &&
    review.finalReview === undefined &&
    review.activePrimaryOperation === undefined &&
    validation !== undefined &&
    ["passed", "exhausted"].includes(validation.status) &&
    validation.evidence !== undefined &&
    validation.activePrimaryOperation === undefined &&
    task.primaryOperations?.[`${task.operationKey}:implementation`]?.status === "completed" &&
    Object.values(task.primaryOperations ?? {}).every((entry) => entry?.status === "completed")
  );
}

function readLog(root: string, date: string): string {
  const file = path.join(root, "orchestrator-logs", `orchestrator-${date}.log`);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > 16 * 1024 * 1024 || fs.realpathSync(file) !== file) return "";
  return fs.readFileSync(file, "utf8");
}

/** An old synchronous E2BIG did not finalize execution evidence. Require the
 * retained launch failure and both correlated initial-review log sections; a
 * pending receipt or absence of a PID alone never proves non-dispatch. */
export function findOversizedReviewLaunches(options: {
  authority: ProjectRunAuthority;
  store: TaskExecutionStore;
  task: TaskExecutionRecord;
  worktreePath: string;
}): Record<string, string> | null {
  const { authority, store, task, worktreePath } = options;
  const run = authority.store.read();
  if (!run || !isOversizedReviewRecoveryCandidate(run, task)) return null;
  const inventory = readOwnedProcessInventory(store, task.cardId);
  const retained = authority.read(oversizedReviewLaunchProofKey, oversizedReviewLaunchProof);
  const incomplete = [...inventory.values()].filter(
    ({ metadata }) =>
      !processInventoryEntryStopped(metadata) &&
      !journalProvesProcessNeverStarted(authority, metadata),
  );
  if (retained) {
    return incomplete.length === 0 &&
      Object.keys(retained).length === 2 &&
      Object.keys(retained).every((id) => {
        const proof = inventory.get(id)?.metadata;
        return proof && journalProvesProcessNeverStarted(authority, proof);
      })
      ? retained
      : null;
  }
  if (incomplete.length !== 2) return null;
  const qualityEnded = Date.parse(task.validationRepair!.evidence!.completedAt);
  const escalatedAt = Date.parse(task.lastEvent!.occurredAt);
  const launches = incomplete.map(({ metadata, file }) => ({
    metadata,
    directory: path.dirname(file),
    started: typeof metadata.startedAt === "string" ? Date.parse(metadata.startedAt) : NaN,
  }));
  if (
    launches.some(
      ({ metadata, directory, started }) =>
        metadata.cwd !== worktreePath ||
        metadata.status !== "running" ||
        metadata.dispatchState !== "dispatch-pending" ||
        metadata.pid !== undefined ||
        typeof metadata.command !== "string" ||
        !metadata.command.startsWith("opencode run") ||
        !["stdout", "stderr"].every((stream) => {
          const file = path.join(directory, `${stream}.txt`);
          const stat = fs.lstatSync(file, { throwIfNoEntry: false });
          return metadata[`${stream}Artifact`] === file && stat?.isFile() && stat.size === 0;
        }) ||
        !(started > qualityEnded && started <= escalatedAt),
    )
  )
    return null;
  for (const entry of Object.values(task.primaryOperations ?? {})) {
    if (!entry?.processExecutionId) return null;
    const proof = inventory.get(entry.processExecutionId)?.metadata;
    if (
      !proof ||
      proof.cwd !== worktreePath ||
      proof.dispatchState !== "dispatched" ||
      proof.treeStopped !== true ||
      !processInventoryEntryStopped(proof)
    )
      return null;
  }
  const [first, retry] = launches.sort((a, b) => a.started - b.started);
  const days = new Set(launches.map(({ started }) => new Date(started).toISOString().slice(0, 10)));
  const lines = [...days].flatMap((day) => readLog(run.pinned.storageRoot, day).split("\n"));
  const cardContext = `[${task.projectId}] [card:${task.cardId}] `;
  const near = (time: number, min: number, max: number, message: (line: string) => boolean) =>
    lines.some((line) => {
      const delta = Date.parse(line.slice(0, 24)) - time;
      return delta >= min && delta <= max && message(line);
    });
  if (
    !near(first!.started, 0, 1_000, (line) =>
      line.endsWith(`[${task.projectId}] Task failed. Category: Workflow; Reason: spawn E2BIG`),
    ) ||
    escalatedAt - retry!.started > 1_000 ||
    launches.some(
      ({ started }) =>
        !near(started, -2_000, 0, (line) => line.endsWith(`${cardContext}Review started`)) ||
        !near(started, 0, 1_000, (line) =>
          line.includes(
            `${cardContext}Review cycle (iteration 1) could not complete during execution; state preserved; 0/`,
          ),
        ),
    )
  )
    return null;
  return Object.fromEntries(
    launches.map(({ metadata }) => [
      String(metadata.executionId),
      processMetadataFingerprint(metadata),
    ]),
  );
}
