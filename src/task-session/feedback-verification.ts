import { z } from "zod";
import { createHash } from "node:crypto";
import type { FeedbackLedgerEntry } from "./feedback-ledger.js";
import type { VerifiedPublicationDecisionInput } from "./verified-publication-decision.js";

const dispositionSchema = z.discriminatedUnion("status", [
  z.strictObject({
    feedbackId: z.string().min(1),
    status: z.literal("verified-fixed"),
    evidence: z.array(z.string().min(1)).min(1),
  }),
  z.strictObject({
    feedbackId: z.string().min(1),
    status: z.literal("unresolved"),
    reason: z.string().min(1),
  }),
  z.strictObject({
    feedbackId: z.string().min(1),
    status: z.literal("uncertain"),
    reason: z.string().min(1),
  }),
]);

const feedbackVerificationSchema = z.strictObject({
  version: z.literal(1),
  projectId: z.string().min(1),
  cardId: z.string().min(1),
  headSha: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu),
  contentIdentity: z.string().regex(/^sha256:[0-9a-f]{64}$/u),
  dispositions: z.array(dispositionSchema),
});

export type FeedbackDisposition = z.infer<typeof dispositionSchema>;
export type FeedbackVerificationResult = z.infer<typeof feedbackVerificationSchema>;

export function feedbackVerificationBinding(input: {
  entries: readonly FeedbackLedgerEntry[];
  parentHead: string;
  quality: VerifiedPublicationDecisionInput;
  scope: readonly string[];
}) {
  const digest = (value: unknown) =>
    createHash("sha256").update(JSON.stringify(value)).digest("hex");
  const request = digest([
    input.parentHead,
    input.quality.currentContentIdentity,
    input.scope,
    feedbackVerificationInputs(input.entries)
      .map((entry) => [
        entry.feedbackId,
        entry.sourceRevision ?? null,
        entry.requestRevision ?? null,
        entry.body,
        entry.requestedAction ?? null,
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  ]);
  return { request, evidence: digest([request, input.quality]) };
}

/** Two observations of identical requests/source do not get to silently outvote each other. */
export function reconcileFeedbackVerification(
  previous: FeedbackVerificationResult,
  next: FeedbackVerificationResult,
): FeedbackVerificationResult {
  if (previous.contentIdentity !== next.contentIdentity) return next;
  const prior = new Map(previous.dispositions.map((item) => [item.feedbackId, item]));
  return {
    ...next,
    dispositions: next.dispositions.map((item) => {
      const before = prior.get(item.feedbackId);
      if (!before || before.status === item.status) return item;
      return {
        feedbackId: item.feedbackId,
        status: "uncertain" as const,
        reason: `Independent checks disagree on the same source (${before.status} vs ${item.status}); verify before claiming fulfillment.`,
      };
    }),
  };
}

export function feedbackVerificationInputs(entries: readonly FeedbackLedgerEntry[]) {
  return entries.flatMap<FeedbackLedgerEntry & { feedbackId: string; requestedAction?: string }>(
    (entry) => {
      const providerId = `${entry.kind}:${entry.id}`;
      return (
        entry.requests?.map((request) => ({
          ...entry,
          feedbackId: `${providerId}/ask:${request.id}`,
          requestedAction: request.quote,
        })) ?? [{ ...entry, feedbackId: providerId }]
      );
    },
  );
}

/** Verify each independently, then group reporting by the original provider item. */
export function applyFeedbackDispositions(
  entry: FeedbackLedgerEntry,
  dispositions: ReadonlyMap<string, FeedbackDisposition>,
): FeedbackLedgerEntry {
  const providerId = `${entry.kind}:${entry.id}`;
  let disposition = dispositions.get(providerId);
  let requests = entry.requests;
  if (requests) {
    if (!requests.some((request) => dispositions.has(`${providerId}/ask:${request.id}`)))
      return entry;
    requests = requests.map((request) => {
      const result = dispositions.get(`${providerId}/ask:${request.id}`);
      if (result === undefined) return request;
      return result.status === "verified-fixed"
        ? { ...request, status: result.status, evidence: result.evidence, reason: undefined }
        : { ...request, status: result.status, reason: result.reason, evidence: [] };
    });
    const fixed = requests.filter((request) => request.status === "verified-fixed");
    disposition =
      fixed.length === requests.length
        ? {
            feedbackId: providerId,
            status: "verified-fixed",
            evidence: fixed.flatMap((request) => request.evidence),
          }
        : {
            feedbackId: providerId,
            status: requests.some((request) => request.status === "unresolved")
              ? "unresolved"
              : "uncertain",
            reason: `${fixed.length} of ${requests.length} asks verified. Remaining: ${requests
              .filter((request) => request.status !== "verified-fixed")
              .map(
                (request) =>
                  `${request.quote.slice(0, 250)} — ${request.reason ?? "not yet verified"}`,
              )
              .join("; ")
              .slice(0, 1_500)}`,
          };
  }
  if (!disposition) return entry;
  const updated = { ...entry, ...(requests === undefined ? {} : { requests }) };
  return disposition.status === "verified-fixed"
    ? {
        ...updated,
        status: "verified",
        verificationEvidence: disposition.evidence,
        resolution: disposition.status,
        unresolvedReason: undefined,
      }
    : {
        ...updated,
        status: "escalated",
        resolution: disposition.status,
        unresolvedReason: disposition.reason,
        verificationEvidence: [],
      };
}

export interface FeedbackVerificationExpectations {
  projectId: string;
  cardId: string;
  headSha: string;
  contentIdentity: string;
  actionableFeedbackIds: readonly string[];
}

export function parseFeedbackVerificationResult(
  value: unknown,
  expected: FeedbackVerificationExpectations,
): FeedbackVerificationResult {
  const result = feedbackVerificationSchema.parse(value);
  if (
    result.projectId !== expected.projectId ||
    result.cardId !== expected.cardId ||
    result.headSha !== expected.headSha ||
    result.contentIdentity !== expected.contentIdentity
  ) {
    throw new Error(
      "Feedback verification identity or source snapshot does not match the current task",
    );
  }
  const expectedIds = new Set(expected.actionableFeedbackIds);
  const dispositionIds = new Set(result.dispositions.map((item) => item.feedbackId));
  if (expectedIds.size !== expected.actionableFeedbackIds.length || expectedIds.size === 0) {
    throw new Error("Expected actionable feedback IDs must be unique and nonempty");
  }
  if (dispositionIds.size !== result.dispositions.length) {
    throw new Error("Feedback verification contains duplicate dispositions");
  }
  for (const id of expectedIds) {
    if (!dispositionIds.has(id)) throw new Error(`Feedback verification omitted item: ${id}`);
  }
  for (const id of dispositionIds) {
    if (!expectedIds.has(id)) throw new Error(`Feedback verification invented item: ${id}`);
  }
  return result;
}
