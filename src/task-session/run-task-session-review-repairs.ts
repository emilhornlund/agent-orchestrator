import { createHash } from "node:crypto";
import type {
  ImplementationReviewResult,
  PrimaryReviewDispositionReport,
} from "./implementation-review-result.js";
import type { TaskExecutionRecord } from "./task-execution-record.js";
import { getProcessRuntime } from "../process/process-runtime.js";
import { isShutdownCancellation } from "../runtime/shutdown-cancellation.js";
import type { TaskSessionValidationStatus } from "./run-task-session-validation.js";
import { transitionTaskExecutionRecord } from "./task-execution-transition.js";
import { logger } from "../logging/logger.js";
import { TaskExecutionStore } from "./task-execution-store.js";
import { findPrimaryRecoveryError } from "./persist-primary-operation-recovery.js";
import { extractOpenCodeTextOutput } from "../opencode/opencode-client.js";
import { REVIEW_REPAIR_FINISHED_EARLY_MARKER } from "../opencode/build-task-session-review-repair-prompt.js";
import {
  implementationReviewResultSchema,
  parsePrimaryReviewDispositionReport,
} from "./implementation-review-result.js";
import { TaskSessionReviewUnavailableError } from "./run-task-session-review.js";
import { presentExternalDiagnostic } from "../security/bounded-diagnostic.js";

type TrackedFinding = NonNullable<
  NonNullable<TaskExecutionRecord["reviewRepair"]>["findings"]
>[number];

export interface TaskSessionReviewRound {
  review: ImplementationReviewResult;
  contentIdentity: string;
  previousFindings?: readonly {
    id: string;
    sourceContentIdentity?: string | undefined;
    sourceIdentities: readonly string[];
    status: "unresolved" | "resolved" | "superseded";
  }[];
}

/** Carry the same CI episode's review history across its next primary correction. */
export function carryReviewRepairIntoCiCorrection(
  reviewRepair: TaskExecutionRecord["reviewRepair"],
  ciReviewCycleId: string,
): TaskExecutionRecord["reviewRepair"] {
  if (
    reviewRepair === undefined ||
    reviewRepair.cycleId !== ciReviewCycleId ||
    reviewRepair.activePrimaryOperation !== undefined
  )
    return undefined;
  return reviewRepair;
}

/** Reuses a precomputed first round once; all later rounds must read current source. */
export function createReviewRoundRunner(
  initialRound: TaskSessionReviewRound | undefined,
  runFreshReview: (previousFindings: readonly TrackedFinding[]) => Promise<TaskSessionReviewRound>,
): (previousFindings: readonly TrackedFinding[]) => Promise<TaskSessionReviewRound> {
  let pendingInitialRound = initialRound;
  return async (previousFindings) => {
    const cached = pendingInitialRound;
    pendingInitialRound = undefined;
    return cached ?? runFreshReview(previousFindings);
  };
}

export interface RunTaskSessionReviewRepairsOptions {
  store: TaskExecutionStore;
  projectId: string;
  cardId: string;
  operationKey: string;
  reviewCycleId?: string;
  expectedPrimarySessionId: string;
  runReview: (previousFindings: readonly TrackedFinding[]) => Promise<TaskSessionReviewRound>;
  repair: (
    review: ImplementationReviewResult,
    attempt: number,
    operationId: string,
    persistedPrompt?: string,
  ) => Promise<
    | void
    | PrimaryReviewDispositionReport
    | {
        dispositions?: PrimaryReviewDispositionReport;
        finishedEarly?: boolean;
      }
    | undefined
  >;
  buildRepairPrompt?: (
    review: ImplementationReviewResult,
    attempt: number,
  ) => string | Promise<string>;
  rerunQuality: () => Promise<void>;
  getCurrentContentIdentity: () => Promise<string>;
  maxAttempts: number;
}

interface ReviewRepairOutcome {
  dispositions?: PrimaryReviewDispositionReport;
  finishedEarly: boolean;
}

function normalizeRepairOutcome(
  value:
    | void
    | PrimaryReviewDispositionReport
    | { dispositions?: PrimaryReviewDispositionReport; finishedEarly?: boolean }
    | undefined,
): ReviewRepairOutcome {
  if (value === undefined) return { finishedEarly: false };
  if ("findingDispositions" in value) return { dispositions: value, finishedEarly: false };
  return {
    ...(value.dispositions === undefined ? {} : { dispositions: value.dispositions }),
    finishedEarly: value.finishedEarly === true,
  };
}

export function parsePrimaryReviewRepairOutcome(
  output: string,
  expectedFindingIds: readonly string[],
  expectedRequirementIds: readonly string[],
): ReviewRepairOutcome {
  try {
    const text = extractOpenCodeTextOutput(output);
    const lines = text.split(/\r?\n/u);
    const markerLines = lines.flatMap((line, index) =>
      line === REVIEW_REPAIR_FINISHED_EARLY_MARKER ? [index] : [],
    );
    let finishedEarly = false;
    let reportText = text;
    if (markerLines.length > 0) {
      const markerIndex = markerLines[0]!;
      if (
        markerLines.length !== 1 ||
        lines.slice(markerIndex + 1).some((line) => line.trim().length > 0)
      )
        return { finishedEarly: false };
      finishedEarly = true;
      reportText = lines.slice(0, markerIndex).join("\n").trim();
    }
    const dispositions = parsePrimaryReviewDispositionReport(
      reportText,
      expectedFindingIds,
      expectedRequirementIds,
    );
    return {
      ...(dispositions === undefined ? {} : { dispositions }),
      finishedEarly,
    };
  } catch {
    return { finishedEarly: false };
  }
}

export interface TaskSessionReviewRepairResult extends TaskSessionReviewRound {
  attempts: number;
  record: TaskExecutionRecord;
}

export class TaskSessionReviewRepairError extends Error {
  constructor(
    message: string,
    options?: ErrorOptions,
    public readonly sourceIdentity?: {
      before: string;
      after: string | null;
      unchanged: boolean;
    },
  ) {
    super(message, options);
    this.name = "TaskSessionReviewRepairError";
  }
}

export class TaskSessionReviewRepairExhaustedError extends Error {
  constructor(public readonly attempts: number) {
    super(`Implementation review remains blocking after ${attempts} repairs`);
    this.name = "TaskSessionReviewRepairExhaustedError";
  }
}

function nextTimestamp(previous: string): string {
  return new Date(Math.max(Date.now(), Date.parse(previous) + 1)).toISOString();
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
    updatedAt: nextTimestamp(record.updatedAt),
  });
}

const MAX_DIAGNOSTIC_FINDING_IDS = 50;

function boundedIds(ids: readonly string[]): {
  ids: string[];
  omitted: number;
} {
  return {
    ids: ids.slice(0, MAX_DIAGNOSTIC_FINDING_IDS),
    omitted: Math.max(0, ids.length - MAX_DIAGNOSTIC_FINDING_IDS),
  };
}

function logReviewDiagnostic(
  options: RunTaskSessionReviewRepairsOptions,
  event: string,
  fields: Record<string, unknown>,
): void {
  const cardLog = logger.child({ projectId: options.projectId, cardId: options.cardId });
  const maximum =
    options.store.read(options.cardId)?.reviewRepair?.maxAttempts ?? options.maxAttempts;
  const attempts = Number(fields.remediationAttempt ?? 0);
  const budget = `${attempts}/${maximum} repair attempts used; ${Math.max(0, maximum - attempts)} remaining`;
  const iteration = fields.reviewPass === undefined ? "" : ` (iteration ${fields.reviewPass})`;
  // Detailed identities and finding transitions remain available for diagnosis,
  // without printing the bookkeeping payload on the operator console.
  cardLog.debug(`review-cycle ${JSON.stringify({ event, ...fields })}`);
  const summaries: Record<string, string> = {
    "review-round": `Independent review${iteration}: ${fields.verdict === "pass" ? "passed; review remediation complete" : "failed"}${fields.concerns ? ` — ${fields.concerns}` : ""}`,
    "cycle-recovered": `Restored independent review${iteration}: ${fields.verdict === "pass" ? "passed" : "failed"}${fields.stopReason ? ` (${fields.stopReason})` : ""}`,
    "cycle-exhausted":
      "Review remediation stopped: repair limit reached; continuing toward publication",
    "cycle-stopped":
      "Review remediation stopped: repository content was unchanged after repair and checks; continuing toward publication",
    "remediation-started": `Continuing remediation: starting review repair ${attempts} of ${maximum}`,
    "remediation-completed": `Review repair ${attempts} of ${maximum}: local checks finished${fields.noChange ? "" : "; reviewing the updated source"}`,
    "cycle-cancelled": `Review cycle${iteration} interrupted during ${fields.stage ?? fields.category}; state preserved`,
    "cycle-failed": `Review cycle${iteration} could not complete during ${fields.stage ?? fields.category}; state preserved${fields.error ? `: ${fields.error}` : ""}`,
  };
  const summary = summaries[event];
  if (summary === undefined) return;
  const quality =
    fields.validation === undefined
      ? ""
      : `; validation ${fields.validation}; coverage ${fields.coverage}`;
  cardLog.event(`${summary}; ${budget}${quality}`);
}

function summarizeConcerns(review: ImplementationReviewResult): string {
  const entries = [
    ...review.blockingFindings.map(({ summary }) => summary),
    ...review.requirementAssessments.flatMap(({ status, requirement, details }) =>
      status === "unsatisfied" ? [`Unmet: ${requirement ?? details}`] : [],
    ),
  ];
  return entries
    .slice(0, 4)
    .map((entry) => presentExternalDiagnostic(entry, getProcessRuntime().secretValues, 200))
    .concat(entries.length > 4 ? [`${entries.length - 4} more`] : [])
    .join("; ");
}

function qualityDiagnostic(record: TaskExecutionRecord): {
  validation: TaskSessionValidationStatus | "not-passed";
  coverage: TaskSessionValidationStatus | "unavailable";
  validationContentIdentity?: string;
  coverageContentIdentity?: string;
} {
  const validation = record.validationRepair;
  return {
    validation:
      validation?.evidence?.status ?? (validation?.status === "passed" ? "passed" : "not-passed"),
    coverage:
      validation?.coverageEvidence?.status ??
      (validation?.coverageEvidence?.exitCode === 0 ? "passed" : "unavailable"),
    ...(validation?.evidence === undefined
      ? {}
      : { validationContentIdentity: validation.evidence.contentIdentity }),
    ...(validation?.coverageEvidence === undefined
      ? {}
      : {
          coverageContentIdentity: validation.coverageEvidence.contentIdentity,
        }),
  };
}

function logReviewStageFailure(
  options: RunTaskSessionReviewRepairsOptions,
  record: TaskExecutionRecord,
  stage: "execution" | "source-identity-check" | "result-validation",
  contentIdentity?: string,
  error?: unknown,
): void {
  const signal = getProcessRuntime().signal;
  const cancelled = signal !== undefined && isShutdownCancellation(error, signal);
  logReviewDiagnostic(options, cancelled ? "cycle-cancelled" : "cycle-failed", {
    category: "review",
    stage: error instanceof TaskSessionReviewUnavailableError ? error.stage : stage,
    ...(error instanceof TaskSessionReviewUnavailableError ? { error: error.message } : {}),
    reviewPass: record.retryCounters.review + 1,
    remediationAttempt: record.retryCounters.review,
    ...(contentIdentity === undefined ? {} : { contentIdentity }),
    ...qualityDiagnostic(record),
  });
}

function assertOwner(
  record: TaskExecutionRecord | null,
  options: RunTaskSessionReviewRepairsOptions,
): asserts record is TaskExecutionRecord {
  if (
    record === null ||
    record.projectId !== options.projectId ||
    record.cardId !== options.cardId ||
    record.operationKey !== options.operationKey ||
    record.primarySessionId !== options.expectedPrimarySessionId ||
    (record.phase !== "review" &&
      record.phase !== "validation" &&
      record.phase !== "implementation" &&
      record.phase !== "publication")
  ) {
    throw new TaskSessionReviewRepairError(
      "Review repair requires the owned task and exact primary session",
    );
  }
}

export function stableReviewFindingId(
  finding: ImplementationReviewResult["blockingFindings"][number],
  cycleId: string,
  scopeRevision?: number,
): string {
  const identity =
    finding.basis === undefined
      ? [cycleId, finding.kind, finding.summary, finding.location ?? null]
      : [
          scopeRevision ?? null,
          finding.kind,
          finding.basis.anchor,
          finding.location?.filePath ?? null,
          [...(finding.requirementIds ?? [])].sort(),
        ];
  return `finding-${createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 32)}`;
}

function updateFindingLedger(
  review: ImplementationReviewResult,
  contentIdentity: string,
  previous: readonly TrackedFinding[],
  cycleId: string,
): { review: ImplementationReviewResult; findings: TrackedFinding[] } {
  const assessments = review.previousFindingAssessments ?? [];
  const byId = new Map(assessments.map((assessment) => [assessment.findingId, assessment]));
  for (const finding of previous) {
    if (!byId.has(finding.id)) {
      throw new TaskSessionReviewRepairError(`Review omitted prior finding ${finding.id}`);
    }
  }

  for (const finding of previous) {
    const assessment = byId.get(finding.id)!;
    const blockingFinding = review.blockingFindings.find(
      (candidate) => candidate.id === finding.id,
    );
    const isReportedBlocking = blockingFinding !== undefined;
    const evidenceBackedReopening =
      assessment.status === "resolved" &&
      blockingFinding !== undefined &&
      blockingFinding.sourceContentIdentity === contentIdentity &&
      !finding.sourceIdentities.includes(contentIdentity) &&
      blockingFinding.location !== undefined;
    if (assessment.status === "unresolved" && !isReportedBlocking) {
      throw new TaskSessionReviewRepairError(
        `Unresolved prior finding must remain blocking: ${finding.id}`,
      );
    }
    if (assessment.status !== "unresolved" && isReportedBlocking && !evidenceBackedReopening) {
      throw new TaskSessionReviewRepairError(
        `Review lists ${assessment.status} prior finding as blocking: ${finding.id}`,
      );
    }
  }
  if (review.verdict === "pass" && assessments.some(({ status }) => status === "unresolved")) {
    throw new TaskSessionReviewRepairError(
      "A passing review cannot leave prior blocking findings unresolved",
    );
  }

  const updated = previous.map((finding) => {
    const assessment = byId.get(finding.id)!;
    return {
      ...finding,
      sourceIdentities: finding.sourceIdentities.includes(contentIdentity)
        ? finding.sourceIdentities
        : [...finding.sourceIdentities, contentIdentity],
      status: assessment.status,
      ...(assessment.justification === undefined
        ? { justification: undefined }
        : { justification: assessment.justification }),
    };
  });
  const normalizedFindings: ImplementationReviewResult["blockingFindings"] = [];
  for (const finding of review.blockingFindings) {
    const id = finding.id ?? stableReviewFindingId(finding, cycleId, review.scopeRevision);
    const old = updated.find((candidate) => candidate.id === id);
    if (normalizedFindings.some((candidate) => candidate.id === id))
      throw new TaskSessionReviewRepairError(
        "Independent review reused a material finding identity twice",
      );
    if (old !== undefined && finding.basis !== undefined && finding.id === undefined)
      throw new TaskSessionReviewRepairError(
        "Independent review must link equivalent material findings to the retained ID",
      );
    if (finding.id !== undefined && old === undefined) {
      throw new TaskSessionReviewRepairError(
        `Review blocking finding references unknown prior finding: ${finding.id}`,
      );
    }
    const priorAssessment = finding.id === undefined ? undefined : byId.get(finding.id);
    const priorFinding =
      finding.id === undefined
        ? undefined
        : previous.find((candidate) => candidate.id === finding.id);
    const evidenceBackedReopening =
      priorAssessment?.status === "resolved" &&
      priorFinding !== undefined &&
      finding.sourceContentIdentity === contentIdentity &&
      !priorFinding.sourceIdentities.includes(contentIdentity) &&
      finding.location !== undefined;
    if (
      finding.id !== undefined &&
      priorAssessment?.status !== "unresolved" &&
      !evidenceBackedReopening
    ) {
      throw new TaskSessionReviewRepairError(
        `Review lists a non-unresolved prior finding as blocking: ${finding.id}`,
      );
    }
    if (old !== undefined) {
      old.summary = finding.summary;
      old.detail = finding.detail;
      old.location = finding.location;
      old.recommendation = finding.recommendation;
      old.basis = finding.basis;
      old.requirementIds = finding.requirementIds;
      old.status = "unresolved";
      old.justification = undefined;
      old.sourceIdentities = old.sourceIdentities.includes(contentIdentity)
        ? old.sourceIdentities
        : [...old.sourceIdentities, contentIdentity];
    } else {
      updated.push({
        ...finding,
        id,
        sourceContentIdentity: contentIdentity,
        sourceIdentities: [contentIdentity],
        status: "unresolved",
        justification: undefined,
      });
    }
    normalizedFindings.push({
      ...finding,
      id,
      sourceContentIdentity: contentIdentity,
    });
  }

  return {
    review: { ...review, blockingFindings: normalizedFindings },
    findings: updated,
  };
}

type PrerequisiteObservation = NonNullable<
  NonNullable<TrackedFinding["primaryDisposition"]>["prerequisiteObservation"]
>;

function observedPrerequisite(
  record: TaskExecutionRecord,
  contentIdentity: string,
): PrerequisiteObservation | undefined {
  for (const check of ["validation", "coverage"] as const) {
    const evidence =
      check === "validation"
        ? record.validationRepair?.evidence
        : record.validationRepair?.coverageEvidence;
    if (
      evidence?.contentIdentity === contentIdentity &&
      evidence.command.trim() &&
      evidence.environmentIdentity &&
      evidence.executionId &&
      ((evidence.status === "passed" && evidence.exitCode === 0) ||
        (evidence.status === "failed" && evidence.exitCode !== null && evidence.exitCode !== 0))
    ) {
      return {
        check,
        environmentIdentity: evidence.environmentIdentity,
        executionId: evidence.executionId,
        passed: evidence.status === "passed",
      };
    }
  }
  return undefined;
}

function prerequisiteIdentity(
  finding: Pick<TrackedFinding, "basis">,
  environment?: string,
): string | undefined {
  if (!finding.basis || !environment) return undefined;
  const { anchor, evidence, prerequisite } = finding.basis;
  return createHash("sha256")
    .update(JSON.stringify([anchor, evidence, prerequisite ?? null, environment]))
    .digest("hex");
}

export function routeReviewSourceWork(
  review: ImplementationReviewResult,
  findings: readonly TrackedFinding[],
  environment?: string,
  observed?: PrerequisiteObservation,
) {
  const actionable = review.blockingFindings.filter((finding) => {
    if (finding.basis?.actionability === "blocked") return false;
    const prior = findings.find((candidate) => candidate.id === finding.id)?.primaryDisposition;
    if (!prior || (prior.status !== "blocked" && prior.status !== "verification-needed"))
      return true;
    if (prior.scopeRevision !== review.scopeRevision) return true;
    const before = prior.prerequisiteObservation;
    if (
      before !== undefined &&
      observed !== undefined &&
      before.check === observed.check &&
      before.executionId !== observed.executionId &&
      (before.environmentIdentity !== observed.environmentIdentity ||
        (!before.passed && observed.passed))
    )
      return true;
    // The original combined digest is not enough on unchanged source: its
    // different value could be caused only by reworded model evidence.
    return (
      prior.reviewedContentIdentity !== review.reviewedContentIdentity &&
      (prior.prerequisiteIdentity === undefined ||
        prior.prerequisiteIdentity !== prerequisiteIdentity(finding, environment))
    );
  });
  const requirements = review.requirementAssessments.filter((assessment) => {
    if (assessment.status !== "unsatisfied") return false;
    const linked = review.blockingFindings.filter((finding) =>
      finding.requirementIds?.includes(assessment.requirementId),
    );
    return linked.length === 0 || linked.some((finding) => actionable.includes(finding));
  });
  return {
    actionable,
    requirements,
    reason:
      review.verificationGaps?.some((gap) => gap.required) ||
      review.requirementAssessments.some((assessment) => assessment.status === "unverified")
        ? ("verification-required" as const)
        : ("blocked-prerequisite" as const),
  };
}

async function completePrimaryRepair(
  options: RunTaskSessionReviewRepairsOptions,
  review: ImplementationReviewResult,
  operationId: string,
  outcome: ReviewRepairOutcome,
  afterIdentity: string,
  prerequisiteObservation?: PrerequisiteObservation,
): Promise<{
  record: TaskExecutionRecord;
  noChange: boolean;
  contentIdentity: string;
}> {
  logReviewDiagnostic(options, "repair-content-checked", {
    operationId,
    beforeContentIdentity: review.reviewedContentIdentity,
    afterContentIdentity: afterIdentity,
    changedImmediately: afterIdentity !== review.reviewedContentIdentity,
  });
  await options.rerunQuality();
  const finalIdentity = await options.getCurrentContentIdentity();
  const noChange = finalIdentity === review.reviewedContentIdentity;
  let latest = options.store.read(options.cardId);
  assertOwner(latest, options);
  const findingIds = new Set(
    review.blockingFindings.flatMap(({ id }) => (id === undefined ? [] : [id])),
  );
  const transitionEvent = {
    type: "validation-reviewed" as const,
    eventId: `${options.operationKey}:validation-reviewed`,
    projectId: options.projectId,
    cardId: options.cardId,
    operationKey: options.operationKey,
    occurredAt: nextTimestamp(latest.updatedAt),
  };
  const baseRevision = latest.revision;
  const baseTimestamp = latest.updatedAt;
  const needsReviewTransition = noChange && latest.phase === "validation";
  if (needsReviewTransition) latest = transitionTaskExecutionRecord(latest, transitionEvent);
  const reviewRepair = latest.reviewRepair;
  if (reviewRepair?.activePrimaryOperation?.operationId !== operationId)
    return { record: latest, noChange: false, contentIdentity: finalIdentity };
  const update = {
    reviewRepair: {
      ...reviewRepair,
      ...(noChange
        ? {
            status: "exhausted" as const,
            stopReason: "no-change" as const,
            finishAfterNextReview: undefined,
          }
        : {
            status: "active" as const,
            stopReason: undefined,
            finishAfterNextReview: undefined,
          }),
      activePrimaryOperation: undefined,
      finalReview: review,
      findings: reviewRepair.findings?.map((finding) => {
        if (!findingIds.has(finding.id)) return finding;
        const disposition = outcome.dispositions?.findingDispositions.find(
          (item) => item.findingId === finding.id,
        );
        return disposition === undefined
          ? finding
          : {
              ...finding,
              primaryDisposition: {
                reviewedContentIdentity: review.reviewedContentIdentity,
                scopeRevision: review.scopeRevision,
                prerequisiteIdentity: prerequisiteIdentity(
                  finding,
                  prerequisiteObservation?.environmentIdentity ??
                    latest.validationRepair?.evidence?.environmentIdentity,
                ),
                ...(prerequisiteObservation !== undefined &&
                (disposition.status === "blocked" || disposition.status === "verification-needed")
                  ? { prerequisiteObservation }
                  : {}),
                status: disposition.status,
                rationale: disposition.rationale,
                remainingWork: disposition.remainingWork,
                prerequisite: disposition.prerequisite,
                evidence: disposition.evidence,
              },
            };
      }),
      requirementDispositions: (reviewRepair.requirementDispositions ?? [])
        .filter(
          (item) =>
            !review.requirementAssessments.some(
              (assessment) =>
                assessment.status === "unsatisfied" &&
                assessment.requirementId === item.requirementId,
            ),
        )
        .concat(
          outcome.dispositions?.requirementDispositions.map((disposition) => ({
            ...disposition,
            reviewedContentIdentity: review.reviewedContentIdentity,
            scopeRevision: review.scopeRevision,
          })) ?? [],
        ),
    },
  } satisfies Partial<TaskExecutionRecord>;
  const updated = needsReviewTransition
    ? options.store.compareAndSwap(options.cardId, baseRevision, {
        ...latest,
        ...update,
        revision: baseRevision + 1,
        updatedAt: nextTimestamp(baseTimestamp),
      })
    : updateRecord(options.store, latest, update);
  return { record: updated, noChange, contentIdentity: finalIdentity };
}

export async function runTaskSessionReviewWithRepairs(
  options: RunTaskSessionReviewRepairsOptions,
): Promise<TaskSessionReviewRepairResult> {
  if (!Number.isSafeInteger(options.maxAttempts) || options.maxAttempts < 0)
    throw new TaskSessionReviewRepairError("Invalid configured review repair limit");
  let record = options.store.read(options.cardId);
  assertOwner(record, options);

  async function settleNoChange(
    current: TaskExecutionRecord,
    review: ImplementationReviewResult,
  ): Promise<TaskSessionReviewRepairResult> {
    const state = current.reviewRepair!;
    const identity = review.reviewedContentIdentity;
    const disputes = [
      ...(state.findings ?? []).flatMap((finding) =>
        finding.primaryDisposition ? [finding.primaryDisposition] : [],
      ),
      ...(state.requirementDispositions ?? []),
    ].filter(
      (item) =>
        item.status === "disputed" &&
        item.reviewedContentIdentity === identity &&
        item.scopeRevision === review.scopeRevision &&
        (item.evidence?.length ?? 0) > 0,
    );
    if (
      state.stopReason === "no-change" &&
      state.disputeAssessment === undefined &&
      disputes.length > 0
    ) {
      // Reserve once for the entire correction episode before independent dispatch.
      updateRecord(options.store, current, {
        reviewRepair: {
          ...state,
          disputeAssessment: { reviewedContentIdentity: identity, status: "reserved" },
        },
      });
      try {
        const round = await options.runReview(state.findings ?? []);
        if (
          round.contentIdentity !== identity ||
          round.review.reviewedContentIdentity !== identity ||
          round.review.scopeRevision !== review.scopeRevision ||
          (await options.getCurrentContentIdentity()) !== identity
        )
          throw new TaskSessionReviewRepairError(
            "Dispute assessment refers to different source or scope",
          );
        const accepted = updateFindingLedger(
          round.review,
          identity,
          state.findings ?? [],
          state.cycleId,
        );
        const latest = options.store.read(options.cardId);
        assertOwner(latest, options);
        review = accepted.review;
        current = updateRecord(options.store, latest, {
          reviewRepair: {
            ...state,
            status: review.verdict === "pass" ? "passed" : "exhausted",
            stopReason: review.verdict === "pass" ? undefined : "no-change",
            finalReview: review,
            findings: accepted.findings,
            disputeAssessment: { reviewedContentIdentity: identity, status: "completed" },
          },
        });
      } catch (error) {
        if (!(error instanceof TaskSessionReviewUnavailableError)) throw error;
        if ((await options.getCurrentContentIdentity()) !== identity) throw error;
        const latest = options.store.read(options.cardId);
        assertOwner(latest, options);
        current = updateRecord(options.store, latest, {
          reviewRepair: {
            ...state,
            disputeAssessment: { reviewedContentIdentity: identity, status: "inconclusive" },
          },
        });
      }
    }
    // A retained reservation after interruption cannot authorize another adjudication.
    return {
      review,
      contentIdentity: identity,
      attempts: current.retryCounters.review,
      record: current,
    };
  }
  const cycleId =
    record.reviewRepair?.activePrimaryOperation !== undefined
      ? record.reviewRepair.cycleId
      : (options.reviewCycleId ?? options.operationKey);

  if (record.reviewRepair?.cycleId !== cycleId) {
    record = updateRecord(options.store, record, {
      retryCounters: { ...record.retryCounters, review: 0 },
      reviewRepair: {
        cycleId,
        status: "active",
        maxAttempts: options.maxAttempts,
        ...(record.reviewFindingHistory === undefined
          ? {}
          : { findings: record.reviewFindingHistory.findings }),
      },
    });
  } else if (record.reviewRepair.maxAttempts === undefined) {
    const legacyMaximum = Math.max(
      options.maxAttempts,
      record.retryCounters.review,
      record.reviewRepair.activePrimaryOperation?.pass ?? 0,
    );
    record = updateRecord(options.store, record, {
      reviewRepair: {
        ...record.reviewRepair,
        maxAttempts: legacyMaximum,
      },
    });
  }
  logReviewDiagnostic(options, "cycle-started", {
    reviewPass: record.retryCounters.review + 1,
    remediationAttempt: record.retryCounters.review,
    status: record.reviewRepair?.status ?? "active",
    ...qualityDiagnostic(record),
  });

  // Older versions could persist a terminal result solely on the primary's
  // request. Reuse the negative verdict to continue the same budget on recovery.
  let retainedFailedReview: TaskSessionReviewRound | undefined;
  if (
    record.reviewRepair?.status === "exhausted" &&
    record.reviewRepair.stopReason === "finished-early" &&
    record.retryCounters.review < (record.reviewRepair.maxAttempts ?? options.maxAttempts)
  ) {
    const review = record.reviewRepair.finalReview;
    if (
      review?.verdict === "fail" &&
      review.reviewedContentIdentity === (await options.getCurrentContentIdentity())
    ) {
      retainedFailedReview = { review, contentIdentity: review.reviewedContentIdentity };
    }
  }

  // A completed review round is durable. Recovery must not consume another
  // repair or run another review when its source snapshot is unchanged.
  if (
    retainedFailedReview === undefined &&
    (record.reviewRepair?.status === "exhausted" || record.reviewRepair?.status === "passed")
  ) {
    if (
      record.reviewRepair.status === "passed" &&
      record.reviewRepair.findings?.some((finding) => finding.status === "unresolved")
    ) {
      throw new TaskSessionReviewRepairError(
        "Persisted passing review contains unresolved blocking findings",
      );
    }
    const previous = record.reviewRepair.finalReview;
    if (previous !== undefined) {
      const contentIdentity = await options.getCurrentContentIdentity();
      if (previous.reviewedContentIdentity !== contentIdentity)
        throw new TaskSessionReviewRepairError(
          "Persisted final review belongs to a stale source snapshot",
        );
      logReviewDiagnostic(options, "cycle-recovered", {
        reviewPass: record.retryCounters.review + 1,
        remediationAttempt: record.retryCounters.review,
        verdict: previous.verdict,
        stopReason: record.reviewRepair.stopReason,
        contentIdentity: previous.reviewedContentIdentity,
        blockingFindingIds: boundedIds(previous.blockingFindings.map(({ id }) => id ?? "unknown")),
        ...qualityDiagnostic(record),
      });
      if (record.reviewRepair.stopReason === "no-change") return settleNoChange(record, previous);
      return {
        review: previous,
        contentIdentity,
        attempts: record.retryCounters.review,
        record,
      };
    }
    // Pre-upgrade exhausted records have no final review evidence. Perform
    // one read-only recovery review, persist it, and never repeat it on restart.
    let round: TaskSessionReviewRound;
    try {
      round = await options.runReview(record.reviewRepair?.findings ?? []);
    } catch (error) {
      logReviewStageFailure(options, record, "execution", undefined, error);
      throw error;
    }
    let currentIdentity: string;
    try {
      currentIdentity = await options.getCurrentContentIdentity();
    } catch (error) {
      logReviewStageFailure(options, record, "source-identity-check", round.contentIdentity, error);
      throw error;
    }
    if (
      round.contentIdentity !== currentIdentity ||
      round.review.reviewedContentIdentity !== currentIdentity
    ) {
      logReviewStageFailure(options, record, "source-identity-check", round.contentIdentity);
      throw new TaskSessionReviewRepairError("Recovered review belongs to a stale source snapshot");
    }
    record = updateRecord(options.store, record, {
      reviewRepair: {
        cycleId,
        status: round.review.verdict === "pass" ? "passed" : "exhausted",
        requirementDispositions: record.reviewRepair?.requirementDispositions,
        finalReview: round.review,
        // The old hardcoded limit was two; do not retroactively change it.
        maxAttempts:
          round.review.verdict === "fail"
            ? record.retryCounters.review
            : Math.max(record.retryCounters.review, options.maxAttempts),
      },
    });
    logReviewDiagnostic(options, "cycle-recovered", {
      reviewPass: record.retryCounters.review + 1,
      remediationAttempt: record.retryCounters.review,
      verdict: round.review.verdict,
      contentIdentity: round.review.reviewedContentIdentity,
      blockingFindingIds: boundedIds(
        round.review.blockingFindings.map(({ id }) => id ?? "unknown"),
      ),
      ...qualityDiagnostic(record),
    });
    return {
      ...round,
      attempts: record.retryCounters.review,
      record,
    };
  }

  for (;;) {
    const active = record.reviewRepair?.activePrimaryOperation;
    if (active !== undefined) {
      if (active.promptArtifact === undefined)
        throw new TaskSessionReviewRepairError(
          "Reserved review repair lacks its persisted prompt; preserving the reservation",
        );
      const stored: unknown = options.store.readPrimaryResultArtifact({
        reference: active.promptArtifact.reference as `sha256:${string}`,
        bytes: active.promptArtifact.bytes,
        ...(active.promptArtifact.path === undefined ? {} : { path: active.promptArtifact.path }),
      });
      if (
        typeof stored !== "object" ||
        stored === null ||
        !("prompt" in stored) ||
        typeof stored.prompt !== "string" ||
        !("review" in stored) ||
        typeof stored.review !== "object" ||
        stored.review === null
      )
        throw new TaskSessionReviewRepairError(
          "Persisted review repair evidence is invalid; preserving the reservation",
        );
      const workReview = stored.review as ImplementationReviewResult;
      const retainedReview =
        "originalReview" in stored
          ? implementationReviewResultSchema.parse(stored.originalReview)
          : workReview;
      updateRecord(options.store, record, {
        reviewRepair: {
          ...record.reviewRepair!,
          finalReview: retainedReview,
        },
      });
      let outcome: ReviewRepairOutcome;
      let afterRepairIdentity: string;
      try {
        outcome = normalizeRepairOutcome(
          await options.repair(workReview, active.pass, active.operationId, stored.prompt),
        );
        afterRepairIdentity = await options.getCurrentContentIdentity();
      } catch (error) {
        throw new TaskSessionReviewRepairError(
          `Reserved review repair pass ${active.pass} did not complete; reservation is preserved`,
          { cause: error },
        );
      }
      const completed = await completePrimaryRepair(
        options,
        retainedReview,
        active.operationId,
        outcome,
        afterRepairIdentity,
        active.prerequisiteObservation,
      );
      record = completed.record;
      logReviewDiagnostic(options, "remediation-completed", {
        reviewPass: active.pass,
        remediationAttempt: active.pass,
        noChange: completed.noChange,
        ...qualityDiagnostic(record),
      });
      if (completed.noChange) {
        logReviewDiagnostic(options, "cycle-stopped", {
          stopReason: "no-change",
          remediationAttempt: active.pass,
          contentIdentity: completed.contentIdentity,
          blockingFindingIds: boundedIds(
            retainedReview.blockingFindings.map(({ id }) => id ?? "unknown"),
          ),
        });
        return settleNoChange(record, retainedReview);
      }
      continue;
    }
    let round: TaskSessionReviewRound;
    try {
      round =
        retainedFailedReview ?? (await options.runReview(record.reviewRepair?.findings ?? []));
    } catch (error) {
      logReviewStageFailure(options, record, "execution", undefined, error);
      throw error;
    }
    let currentIdentity: string;
    try {
      currentIdentity = await options.getCurrentContentIdentity();
    } catch (error) {
      logReviewStageFailure(options, record, "source-identity-check", round.contentIdentity, error);
      throw error;
    }
    if (
      round.contentIdentity !== currentIdentity ||
      round.review.reviewedContentIdentity !== currentIdentity
    ) {
      logReviewStageFailure(options, record, "source-identity-check", round.contentIdentity);
      throw new TaskSessionReviewRepairError(
        "Review result or quality evidence belongs to a stale source snapshot",
      );
    }

    let ledger: ReturnType<typeof updateFindingLedger>;
    try {
      ledger =
        retainedFailedReview === undefined
          ? updateFindingLedger(
              round.review,
              round.contentIdentity,
              record.reviewRepair?.findings ?? [],
              cycleId,
            )
          : { review: round.review, findings: record.reviewRepair?.findings ?? [] };
      retainedFailedReview = undefined;
    } catch (error) {
      logReviewStageFailure(options, record, "result-validation", round.contentIdentity, error);
      throw error;
    }
    const trackedRound = { ...round, review: ledger.review };
    record = options.store.read(options.cardId);
    assertOwner(record, options);
    if (
      round.review.scopeRevision !== undefined &&
      (record.reviewFindingHistory ||
        ledger.findings.some((finding) => finding.basis !== undefined))
    ) {
      record = updateRecord(options.store, record, {
        reviewFindingHistory: {
          scopeRevision: round.review.scopeRevision,
          findings: ledger.findings.filter((finding) => finding.basis !== undefined),
        },
      });
    }

    const assessments = ledger.review.previousFindingAssessments ?? [];
    const previousIds = new Set((record.reviewRepair?.findings ?? []).map(({ id }) => id));
    const resolvedIds = assessments
      .filter(({ status }) => status === "resolved" || status === "superseded")
      .map(({ findingId }) => findingId);
    const unresolvedIds = assessments
      .filter(({ status }) => status === "unresolved")
      .map(({ findingId }) => findingId);
    const newIds = ledger.review.blockingFindings
      .filter(({ id }) => id !== undefined && !previousIds.has(id))
      .map(({ id }) => id!);
    logReviewDiagnostic(options, "review-round", {
      reviewPass: record.retryCounters.review + 1,
      remediationAttempt: record.retryCounters.review,
      verdict: ledger.review.verdict,
      concerns: summarizeConcerns(ledger.review),
      contentIdentity: round.contentIdentity,
      blockingFindingIds: boundedIds(
        ledger.review.blockingFindings.map(({ id }) => id ?? "unknown"),
      ),
      findingsBeforeRemediation: boundedIds([...previousIds]),
      resolvedFindingIds: boundedIds(resolvedIds),
      unresolvedFindingIds: boundedIds(unresolvedIds),
      newlyDiscoveredBlockingFindingIds: boundedIds(newIds),
      ...qualityDiagnostic(record),
    });

    const attempts = record.retryCounters.review;
    if (round.review.verdict === "pass") {
      record = updateRecord(options.store, record, {
        reviewRepair: {
          cycleId,
          status: "passed",
          maxAttempts: record.reviewRepair?.maxAttempts ?? options.maxAttempts,
          requirementDispositions: record.reviewRepair?.requirementDispositions,
          finalReview: ledger.review,
          findings: ledger.findings,
        },
      });
      return { ...trackedRound, attempts: record.retryCounters.review, record };
    }

    if (attempts >= (record.reviewRepair?.maxAttempts ?? options.maxAttempts)) {
      record = updateRecord(options.store, record, {
        reviewRepair: {
          cycleId,
          status: "exhausted",
          stopReason: "attempt-limit",
          maxAttempts: record.reviewRepair?.maxAttempts ?? options.maxAttempts,
          requirementDispositions: record.reviewRepair?.requirementDispositions,
          finalReview: ledger.review,
          findings: ledger.findings,
        },
      });
      logReviewDiagnostic(options, "cycle-exhausted", {
        reviewPass: attempts + 1,
        remediationAttempt: attempts,
        blockingFindingIds: boundedIds(
          ledger.review.blockingFindings.map(({ id }) => id ?? "unknown"),
        ),
        unresolvedFindingIds: boundedIds(
          ledger.findings.filter(({ status }) => status === "unresolved").map(({ id }) => id),
        ),
        contentIdentity: round.contentIdentity,
        ...qualityDiagnostic(record),
      });
      return { ...trackedRound, attempts, record };
    }

    const prerequisiteObservation = observedPrerequisite(record, round.contentIdentity);
    const sourceWork = routeReviewSourceWork(
      ledger.review,
      ledger.findings,
      record.validationRepair?.evidence?.environmentIdentity,
      prerequisiteObservation,
    );
    if (sourceWork.actionable.length === 0 && sourceWork.requirements.length === 0) {
      record = updateRecord(options.store, record, {
        reviewRepair: {
          ...record.reviewRepair!,
          status: "exhausted",
          stopReason: sourceWork.reason,
          finalReview: ledger.review,
          findings: ledger.findings,
        },
      });
      return { ...trackedRound, attempts, record };
    }
    const workReview: ImplementationReviewResult = {
      ...ledger.review,
      blockingFindings: sourceWork.actionable,
      requirementAssessments: ledger.review.requirementAssessments.filter(
        (assessment) =>
          assessment.status === "satisfied" || sourceWork.requirements.includes(assessment),
      ),
    };
    const repairAttempt = attempts + 1;
    const operationId = `${options.operationKey}:review:${cycleId}:pass:${repairAttempt}`;
    const prompt =
      (await options.buildRepairPrompt?.(workReview, repairAttempt)) ??
      JSON.stringify({ review: workReview, attempt: repairAttempt });
    const promptArtifact = options.store.writePrimaryResultArtifact(`${operationId}:prompt`, {
      prompt,
      review: workReview,
      originalReview: ledger.review,
    });
    updateRecord(options.store, record, {
      retryCounters: { ...record.retryCounters, review: repairAttempt },
      // Once a primary repair is durably reserved, older remediation-failure
      // state must not be allowed to classify or publish around it.
      reviewRemediationFailure: undefined,
      reviewRepair: {
        cycleId,
        status: "active",
        maxAttempts: record.reviewRepair?.maxAttempts ?? options.maxAttempts,
        finalReview: ledger.review,
        requirementDispositions: record.reviewRepair?.requirementDispositions,
        findings: ledger.findings,
        activePrimaryOperation: {
          operationId,
          pass: repairAttempt,
          promptArtifact,
          ...(prerequisiteObservation === undefined ? {} : { prerequisiteObservation }),
        },
      },
    });
    logReviewDiagnostic(options, "remediation-started", {
      reviewPass: attempts + 1,
      remediationAttempt: repairAttempt,
      findingsBeforeRemediation: boundedIds(
        ledger.findings.filter(({ status }) => status === "unresolved").map(({ id }) => id),
      ),
      contentIdentity: round.contentIdentity,
    });
    let failureCategory: "remediation-execution" | "source-identity-check" | "validation" =
      "remediation-execution";
    let outcome: ReviewRepairOutcome;
    let afterRepairIdentity: string;
    try {
      outcome = normalizeRepairOutcome(
        await options.repair(workReview, repairAttempt, operationId, prompt),
      );
      failureCategory = "source-identity-check";
      afterRepairIdentity = await options.getCurrentContentIdentity();
      failureCategory = "validation";
      const completed = await completePrimaryRepair(
        options,
        ledger.review,
        operationId,
        outcome,
        afterRepairIdentity,
        prerequisiteObservation,
      );
      record = completed.record;
      logReviewDiagnostic(options, "remediation-completed", {
        reviewPass: attempts + 1,
        remediationAttempt: attempts + 1,
        beforeContentIdentity: round.contentIdentity,
        afterContentIdentity: afterRepairIdentity,
        noChange: completed.noChange,
        ...qualityDiagnostic(options.store.read(options.cardId) ?? record),
      });
      if (completed.noChange) {
        logReviewDiagnostic(options, "cycle-stopped", {
          stopReason: "no-change",
          remediationAttempt: repairAttempt,
          contentIdentity: afterRepairIdentity,
          blockingFindingIds: boundedIds(
            ledger.review.blockingFindings.map(({ id }) => id ?? "unknown"),
          ),
        });
        return settleNoChange(record, ledger.review);
      }
    } catch (error) {
      const primaryRecoveryError = findPrimaryRecoveryError(error);
      if (primaryRecoveryError !== undefined)
        throw new TaskSessionReviewRepairError(
          "Primary review repair requires durable recovery; preserving its reservation and execution outcome",
          { cause: primaryRecoveryError },
        );
      // Failed remediation can leave partial source changes. Inspect rather
      // than interpreting an incomplete repair as an exhausted review verdict.
      let after: string | null = null;
      try {
        after = await options.getCurrentContentIdentity();
      } catch {
        // A failed identity check must never make recovery appear safe.
      }
      const before = currentIdentity;
      const unchanged = after !== null && before === after;
      const latest = options.store.read(options.cardId);
      if (
        latest === null ||
        latest.projectId !== options.projectId ||
        latest.operationKey !== options.operationKey ||
        latest.primarySessionId !== options.expectedPrimarySessionId
      )
        throw new TaskSessionReviewRepairError(
          "Review remediation failed and task ownership changed",
          { cause: error },
          { before, after, unchanged: false },
        );
      if (latest.reviewRepair?.activePrimaryOperation?.operationId !== operationId) {
        updateRecord(options.store, latest, {
          reviewRemediationFailure: {
            cycleId,
            attempt: repairAttempt,
            before,
            after,
            unchanged,
            diagnostic: "Review remediation did not complete",
          },
        });
      }
      logReviewDiagnostic(options, "cycle-failed", {
        category: failureCategory,
        reviewPass: attempts + 1,
        remediationAttempt: repairAttempt,
        blockingFindingIds: boundedIds(
          ledger.review.blockingFindings.map(({ id }) => id ?? "unknown"),
        ),
        findingsBeforeRemediation: boundedIds(
          ledger.findings.filter(({ status }) => status === "unresolved").map(({ id }) => id),
        ),
        beforeContentIdentity: before,
        afterContentIdentity: after,
        unchanged,
      });
      throw new TaskSessionReviewRepairError(
        `${failureCategory === "validation" ? "Review remediation completed but validation or coverage failed" : "Review repair execution failed"} on attempt ${attempts + 1}; ${unchanged ? "source identity unchanged" : "source may have changed or could not be verified"}; task state is preserved`,
        { cause: error },
        { before, after, unchanged },
      );
    }
  }
}
