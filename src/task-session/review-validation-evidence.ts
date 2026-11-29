import { z } from "zod";
import { sanitizeControlledText } from "../security/redact-secrets.js";
import type { TaskSessionValidationResult } from "./run-task-session-validation.js";
import type { TaskExecutionRecord } from "./task-execution-record.js";
import type { TaskExecutionStore } from "./task-execution-store.js";
import {
  hasMaterialReviewFindings,
  type ImplementationReviewResult,
} from "./implementation-review-result.js";

const toolResult = z.object({
  type: z.literal("tool_use"),
  part: z.object({
    type: z.literal("tool"),
    tool: z.literal("bash"),
    state: z.object({
      status: z.literal("completed"),
      input: z.object({ command: z.string().max(1_000) }),
      metadata: z.object({ exit: z.number().int() }),
    }),
  }),
});

/** Extract observed tool reports, never stdout prose asserting that a command passed. */
export function readPrimaryCheckReports(output: string, expectedSessionId?: string) {
  if (Buffer.byteLength(output) > 2 * 1024 * 1024 || !expectedSessionId) return [];
  const reports: Array<{ command: string; reportedExitCode: number }> = [];
  for (const line of output.split("\n")) {
    if (!line.startsWith("{")) continue;
    try {
      const raw: unknown = JSON.parse(line);
      if (
        typeof raw !== "object" ||
        raw === null ||
        !("sessionID" in raw) ||
        raw.sessionID !== expectedSessionId
      )
        continue;
      const decoded = toolResult.safeParse(raw);
      if (!decoded.success) continue;
      reports.push({
        command: sanitizeControlledText(decoded.data.part.state.input.command),
        reportedExitCode: decoded.data.part.state.metadata.exit,
      });
    } catch {
      // A textual log line is not an execution event.
    }
  }
  return reports.slice(-12);
}

export function confirmsExactInvocation(
  result: TaskSessionValidationResult,
  expected: {
    command: string;
    contentIdentity: string;
    environmentIdentity: string;
  },
): boolean {
  return (
    result.status === "passed" &&
    result.exitCode === 0 &&
    !result.aborted &&
    !result.timedOut &&
    result.executionId !== undefined &&
    result.command === expected.command &&
    result.contentIdentity === expected.contentIdentity &&
    result.environmentIdentity === expected.environmentIdentity
  );
}

/** An exact, current invocation can settle an unlinked check gap. It does not
 * establish an unverified implementation criterion or dismiss a material defect. */
export function reconcileObservedCheckGaps(
  review: ImplementationReviewResult,
  liveChecks: readonly TaskSessionValidationResult[],
): ImplementationReviewResult {
  const before = review.verificationGaps;
  if (!before?.length) return review;
  const remaining = before.filter(
    (gap) =>
      gap.command === undefined ||
      gap.requirementId !== undefined ||
      !liveChecks.some(
        (result) =>
          result.environmentIdentity !== undefined &&
          confirmsExactInvocation(result, {
            command: gap.command!,
            contentIdentity: review.reviewedContentIdentity,
            environmentIdentity: result.environmentIdentity,
          }),
      ),
  );
  if (remaining.length === before.length) return review;
  return {
    ...review,
    verificationGaps: remaining,
    verdict:
      hasMaterialReviewFindings(review) ||
      remaining.some((gap) => gap.required) ||
      review.requirementAssessments.some((assessment) => assessment.status !== "satisfied")
        ? "fail"
        : "pass",
  };
}

export function describeReviewValidationEvidence(options: {
  validation: TaskSessionValidationResult;
  coverage: TaskSessionValidationResult | null;
  contentIdentity: string;
  record?: TaskExecutionRecord;
  store?: TaskExecutionStore;
}) {
  const configured = [
    { label: "validation", result: options.validation },
    { label: "coverage", result: options.coverage },
  ].map(({ label, result }) => ({
    label,
    trust:
      result === null || (result.status === "skipped" && result.command === "")
        ? "not-configured"
        : "orchestrator-observed command",
    source: result?.contentIdentity ?? null,
    freshness:
      result === null
        ? "unavailable"
        : result.contentIdentity === options.contentIdentity
          ? "current source"
          : "stale source",
    command: result?.command ? sanitizeControlledText(result.command) : null,
    status: result?.status ?? "skipped",
    exitCode: result?.exitCode ?? null,
    executionId: result?.executionId ?? null,
    environmentIdentity: result?.environmentIdentity ?? null,
  }));
  const primaryReports = Object.values(options.record?.primaryOperations ?? {})
    .filter(
      (entry) =>
        entry.status === "completed" &&
        entry.lastSessionId &&
        entry.resultArtifact &&
        entry.resultArtifact.bytes <= 2 * 1024 * 1024,
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 6)
    .flatMap((entry) => {
      try {
        const value = options.store?.readPrimaryResultArtifact(entry.resultArtifact!.reference);
        const parsed = z.object({ output: z.string() }).safeParse(value);
        if (!parsed.success) return [];
        return readPrimaryCheckReports(parsed.data.output, entry.lastSessionId).map((report) => ({
          ...report,
          operation: entry.id,
          processExecutionId: entry.processExecutionId ?? null,
          trust: "reported by the primary-session tool, not an orchestrator quality result",
          source: null,
          environmentIdentity: null,
          freshness: "not independently bound to the current checked source",
        }));
      } catch {
        return [];
      }
    })
    .slice(0, 20);
  return {
    configured,
    primaryReports,
    note: "An exact configured aggregate exit is observed. Individual steps of a compound command are not independent invocations unless independently recorded. Compare commands literally; coverage can support test behavior without proving an exact standalone run. Do not infer a pass, freshness, or reusable dependency/input evidence from agent reports or unavailable metadata.",
  };
}
