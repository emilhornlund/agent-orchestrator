import { parsePrMaintenanceStore } from "./pr-maintenance-store.js";
import { isConclusiveOperationResolution, type RunRecord } from "./run-record.js";
import type { PrMaintenanceOperation } from "./pr-maintenance-operation.js";
import type { TaskExecutionRecord } from "./task-execution-record.js";

/** Locate a published maintenance checkpoint whose trusted head was not updated
 * by an older worker. Eligibility authorizes readback, not a head mutation. */
export function completedMaintenanceCheckpointForRecovery(
  run: RunRecord | null,
  task: TaskExecutionRecord,
): PrMaintenanceOperation | null {
  if (
    run?.lifecycle !== "waiting" ||
    run.checkpoint !== "human-review" ||
    run.publicationState !== "open" ||
    run.projectId !== task.projectId ||
    run.cardId !== task.cardId ||
    run.operation.id !== task.operationKey ||
    run.operation.kind !== "attention-required" ||
    run.wait.reason !== "task-attention-required" ||
    !run.pendingOperations.every(isConclusiveOperationResolution) ||
    task.phase !== "attention-required" ||
    task.recoveryAttentionReason !== "Worktree HEAD does not match the persisted trusted commit" ||
    !task.pullRequest?.headSha ||
    !task.primarySessionId ||
    task.sessionCreationStatus !== "bound" ||
    run.sessions.primary !== task.primarySessionId ||
    task.terminalFailure ||
    task.externalRecovery ||
    task.externalHeadIntent ||
    task.validationRepair?.activePrimaryOperation ||
    task.reviewRepair?.activePrimaryOperation ||
    task.ciRepair?.activePrimaryOperation ||
    task.feedbackRemediation?.status === "active" ||
    Object.values(task.primaryOperations ?? {}).some(
      (entry) => entry && !["completed", "cancelled"].includes(entry.status),
    )
  )
    return null;
  const value = run.compatibility[`maintenance-${run.projectId}`];
  const trusted = run.compatibility[`trusted-commit-${run.cardId}`];
  if (!value || !trusted || typeof trusted !== "object" || !("commitSha" in trusted)) return null;
  const matching = parsePrMaintenanceStore(value, run.projectId).operations.filter(
    (operation) =>
      operation.strategy === "merge" &&
      operation.status === "completed" &&
      operation.cardId === task.cardId &&
      operation.pullRequest.number === task.pullRequest!.number &&
      operation.pullRequest.url === task.pullRequest!.url &&
      operation.publication?.status === "verified" &&
      operation.publication.resultingHead === task.pullRequest!.headSha &&
      operation.localPreparation?.status === "prepared" &&
      operation.localPreparation.resultingHead === task.pullRequest!.headSha &&
      operation.localPreparation.originalHead === operation.expectedRemoteHead &&
      operation.localPreparation.mergeTree !== undefined &&
      operation.expectedRemoteHead === trusted.commitSha &&
      operation.expectedRemoteHead !== operation.publication.resultingHead,
  );
  return matching.length === 1 ? matching[0]! : null;
}
