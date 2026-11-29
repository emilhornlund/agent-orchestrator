import { createHash } from "node:crypto";
import { z } from "zod";

const sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu);
export const feedbackScopeEffectSchema = z.strictObject({
  kind: z.enum(["clarification", "additive-request", "withdrawal", "acceptance"]),
  quote: z
    .string()
    .min(1)
    .max(4_000)
    .refine((quote) => quote.trim().length > 0),
});

const feedbackEntrySchema = z.strictObject({
  kind: z.enum(["review", "inline-comment", "conversation-comment"]),
  id: z
    .string()
    .min(1)
    .refine((value) => value.trim() === value),
  author: z.string().nullable(),
  createdAt: z.string().datetime(),
  createdAtSource: z.enum(["provider", "parent-review-submission"]).optional(),
  updatedAt: z.string().datetime().nullable(),
  body: z.string(),
  commitSha: sha.optional(),
  originalCommitSha: sha.optional(),
  parentReviewId: z.string().regex(/^\d+$/u).optional(),
  parentCommentId: z.string().regex(/^\d+$/u).optional(),
  authorAssociation: z.string().min(1).optional(),
  reviewState: z.string().min(1).optional(),
  headSha: sha.optional(),
  path: z.string().min(1).optional(),
  line: z.number().int().positive().optional(),
  originalLine: z.number().int().positive().optional(),
  diffHunk: z.string().optional(),
  threadId: z.string().min(1).optional(),
  isResolved: z.boolean().optional(),
  isOutdated: z.boolean().optional(),
  isCurrent: z.boolean().optional(),
  supersessionOnly: z.boolean().optional(),
  sourceRevision: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
  requestRevision: z.number().int().nonnegative().safe().optional(),
  scopeEffect: feedbackScopeEffectSchema.optional(),
  requests: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[a-f0-9]{16}$/u),
        quote: z.string().min(1).max(4_000),
        status: z.enum(["pending", "verified-fixed", "unresolved", "uncertain"]),
        evidence: z.array(z.string().min(1)),
        reason: z.string().min(1).optional(),
      }),
    )
    .min(2)
    .max(20)
    .optional(),
  supersedes: z
    .array(
      z.strictObject({
        feedbackId: z.string().regex(/^(?:review|inline-comment):\d+$/u),
        sourceRevision: z.string().regex(/^[0-9a-f]{64}$/u),
      }),
    )
    .optional(),
  actionability: z.enum(["unclassified", "actionable", "discussion", "not-actionable"]),
  status: z.enum(["pending", "verified", "escalated", "published", "closed"]),
  unresolvedReason: z.string().min(1).optional(),
  resolution: z.enum(["verified-fixed", "unresolved", "uncertain"]).optional(),
  verificationEvidence: z.array(z.string().min(1)),
  remediationCommitSha: sha.optional(),
  replyId: z.string().min(1).optional(),
  replyOperationId: z.string().min(1).optional(),
  replyState: z.enum(["sending", "outcome-unknown", "sent"]).optional(),
});

const feedbackLedgerSchema = z
  .strictObject({
    version: z.literal(1),
    projectId: z.string().min(1),
    cardId: z.string().min(1),
    revision: z.number().int().positive().safe(),
    updatedAt: z.string().datetime(),
    entries: z.array(feedbackEntrySchema),
    history: z.array(feedbackEntrySchema).optional(),
    replyOutcomes: z
      .record(
        z.string().min(1),
        z.strictObject({
          replyId: z.string().min(1),
          observedAt: z.string().datetime(),
        }),
      )
      .optional(),
  })
  .superRefine((ledger, ctx) => {
    const keys = new Set<string>();
    for (const [index, entry] of ledger.entries.entries()) {
      const key = `${entry.kind}:${entry.id}`;
      if (
        entry.requests &&
        (new Set(entry.requests.map(({ id }) => id)).size !== entry.requests.length ||
          entry.requests.some(
            (request) =>
              !entry.body.includes(request.quote) ||
              (request.status === "verified-fixed" && request.evidence.length === 0),
          ))
      )
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "requests"],
          message:
            "Every sub-request needs a unique identity, exact source quote and evidence for a verified fix",
        });
      if (
        entry.scopeEffect &&
        (!entry.body.includes(entry.scopeEffect.quote) ||
          !entry.author ||
          entry.sourceRevision === undefined ||
          entry.requestRevision === undefined ||
          entry.headSha === undefined)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "scopeEffect"],
          message: "Scope effect requires an exact quotation from revision-bound human feedback",
        });
      }
      if (keys.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "id"],
          message: `Duplicate feedback identity: ${key}`,
        });
      }
      keys.add(key);
      if (entry.status === "verified" && entry.verificationEvidence.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "verificationEvidence"],
          message: "Verified feedback requires evidence",
        });
      }
      if (entry.status === "published" && entry.replyId === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "replyId"],
          message: "Published feedback requires a reply ID",
        });
      }
      if (entry.status === "published" && entry.replyState !== "sent") {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "replyState"],
          message: "Published feedback requires a persisted sent reply state",
        });
      }
      if (entry.status === "escalated" && entry.unresolvedReason === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["entries", index, "unresolvedReason"],
          message: "Escalated feedback requires a concrete unresolved reason",
        });
      }
    }
  });

export type FeedbackLedgerEntry = z.infer<typeof feedbackEntrySchema>;
export type FeedbackLedger = z.infer<typeof feedbackLedgerSchema>;

export function feedbackSourceRevision(entry: FeedbackLedgerEntry): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        kind: entry.kind,
        id: entry.id,
        author: entry.author,
        body: entry.body,
        path: entry.path ?? null,
        line: entry.line ?? null,
        originalLine: entry.originalLine ?? null,
        diffHunk: entry.diffHunk ?? null,
        threadId: entry.threadId ?? null,
        isResolved: entry.isResolved ?? false,
        isOutdated: entry.isOutdated ?? false,
      }),
    )
    .digest("hex");
}

function hasVerifiedScopeEffect(entry: FeedbackLedgerEntry): entry is FeedbackLedgerEntry & {
  scopeEffect: NonNullable<FeedbackLedgerEntry["scopeEffect"]>;
  sourceRevision: string;
} {
  return (
    entry.scopeEffect !== undefined &&
    !!entry.author &&
    !entry.author.toLowerCase().endsWith("[bot]") &&
    entry.headSha !== undefined &&
    entry.requestRevision !== undefined &&
    entry.body.includes(entry.scopeEffect.quote) &&
    entry.sourceRevision === feedbackSourceRevision(entry)
  );
}

/** The original verified revision remains the authority for a closed inline thread. */
export function verifiedFeedbackScopeSource(
  entry: FeedbackLedgerEntry,
  history: readonly FeedbackLedgerEntry[] = [],
) {
  if (entry.kind === "inline-comment" && entry.isCurrent === false) return undefined;
  if (entry.scopeEffect) return hasVerifiedScopeEffect(entry) ? entry : undefined;
  if (entry.kind !== "inline-comment") return undefined;

  for (let i = history.length - 1; i >= 0; i--) {
    const prior = history[i]!;
    if (prior.kind !== entry.kind || prior.id !== entry.id) continue;
    // Do not look behind edits, changed provenance, or disappearance. A later
    // return to the same text does not itself reauthorize an older revision.
    if (
      prior.isCurrent === false ||
      prior.author !== entry.author ||
      prior.body !== entry.body ||
      prior.createdAt !== entry.createdAt ||
      prior.path !== entry.path ||
      prior.originalLine !== entry.originalLine ||
      (prior.originalCommitSha ?? prior.commitSha) !==
        (entry.originalCommitSha ?? entry.commitSha) ||
      prior.threadId !== entry.threadId ||
      prior.parentReviewId !== entry.parentReviewId ||
      prior.parentCommentId !== entry.parentCommentId
    )
      return undefined;
    if (hasVerifiedScopeEffect(prior)) return prior;
    if (prior.scopeEffect) return undefined;
  }
  return undefined;
}

export function isOutstandingFeedback(entry: FeedbackLedgerEntry): boolean {
  return (
    entry.isCurrent !== false &&
    entry.status !== "closed" &&
    entry.isResolved !== true &&
    (entry.actionability === "unclassified" ||
      (entry.actionability === "actionable" &&
        (entry.requests?.some((request) => request.status !== "verified-fixed") ||
          entry.unresolvedReason !== undefined ||
          entry.verificationEvidence.length === 0 ||
          !["verified", "published"].includes(entry.status))))
  );
}

/** An edit to the code can make a thread outdated before its verified reply is sent. */
export function canReplyToFeedback(
  entry: FeedbackLedgerEntry,
  history: readonly FeedbackLedgerEntry[] = [],
): boolean {
  if (entry.isCurrent === false || entry.isResolved === true || entry.status === "closed")
    return false;
  if (entry.actionability === "actionable" && entry.isOutdated !== true) return true;
  return (
    entry.kind === "inline-comment" &&
    entry.isOutdated === true &&
    entry.isResolved === false &&
    entry.threadId !== undefined &&
    entry.sourceRevision !== undefined &&
    entry.remediationCommitSha !== undefined &&
    entry.status === "verified" &&
    entry.resolution === "verified-fixed" &&
    entry.verificationEvidence.length > 0 &&
    history.some(
      (original) =>
        original.kind === entry.kind &&
        original.id === entry.id &&
        original.threadId === entry.threadId &&
        original.author === entry.author &&
        original.body === entry.body &&
        original.path === entry.path &&
        original.originalLine === entry.originalLine &&
        original.commitSha === entry.commitSha &&
        original.sourceRevision === entry.sourceRevision &&
        original.requestRevision === entry.requestRevision &&
        original.remediationCommitSha === entry.remediationCommitSha &&
        original.status === "verified" &&
        original.resolution === "verified-fixed" &&
        original.actionability === "actionable" &&
        original.isOutdated === false &&
        original.isResolved === false,
    )
  );
}

export function parseFeedbackLedger(value: unknown): FeedbackLedger {
  return feedbackLedgerSchema.parse(value);
}
