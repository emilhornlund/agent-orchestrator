import { expect, it } from "vitest";
import {
  applyFeedbackDispositions,
  feedbackVerificationBinding,
  feedbackVerificationInputs,
  reconcileFeedbackVerification,
} from "../src/task-session/feedback-verification.js";
import {
  isOutstandingFeedback,
  type FeedbackLedgerEntry,
} from "../src/task-session/feedback-ledger.js";

it("reuses unchanged requests and evidence, invalidates edited requests, and preserves disagreement", () => {
  const sha = "a".repeat(40);
  const entry: FeedbackLedgerEntry = {
    kind: "review",
    id: "1",
    author: "reviewer",
    body: "Describe retries.",
    status: "pending",
    actionability: "actionable",
    requestRevision: 1,
    createdAt: "2026-11-29T10:00:00.000Z",
    updatedAt: null,
    verificationEvidence: [],
  };
  const input = {
    entries: [entry],
    parentHead: sha,
    scope: [],
    quality: {
      currentContentIdentity: `sha256:${"b".repeat(64)}`,
      validation: null,
      coverage: null,
      review: null,
    },
  };
  const binding = feedbackVerificationBinding(input);
  expect(
    feedbackVerificationBinding({ ...input, entries: [{ ...entry, status: "verified" }] }),
  ).toEqual(binding);
  expect(
    feedbackVerificationBinding({
      ...input,
      entries: [{ ...entry, body: "Describe retries and deadlines.", requestRevision: 2 }],
    }).request,
  ).not.toBe(binding.request);
  const previous = {
    version: 1 as const,
    projectId: "p",
    cardId: "c",
    headSha: sha,
    contentIdentity: input.quality.currentContentIdentity,
    dispositions: [
      { feedbackId: "review:1", status: "verified-fixed" as const, evidence: ["docs/retries.md"] },
    ],
  };
  expect(
    reconcileFeedbackVerification(previous, {
      ...previous,
      headSha: "c".repeat(40),
      dispositions: [{ feedbackId: "review:1", status: "unresolved", reason: "Missing deadline" }],
    }),
  ).toMatchObject({ dispositions: [{ feedbackId: "review:1", status: "uncertain" }] });
});

it("keeps a single outstanding ask after three independently verified fixes in one provider review", () => {
  const quotes = [
    "Add an introductory sentence.",
    "Describe the empty case.",
    "Add a warning.",
    "Include setup steps.",
  ];
  const original: FeedbackLedgerEntry = {
    kind: "review",
    id: "17",
    body: quotes.join("\n"),
    author: "maintainer",
    createdAt: "2026-11-29T10:00:00Z",
    updatedAt: null,
    actionability: "actionable",
    status: "pending",
    verificationEvidence: [],
    requestRevision: 1,
    requests: quotes.map((quote, i) => ({
      id: String(i).repeat(16),
      quote,
      status: "pending",
      evidence: [],
    })),
  };
  const ids = feedbackVerificationInputs([original]).map(({ feedbackId }) => feedbackId);
  const updated = applyFeedbackDispositions(
    original,
    new Map(
      ids.map((feedbackId, i) => [
        feedbackId,
        i === 3
          ? { feedbackId, status: "unresolved" as const, reason: "No setup steps" }
          : { feedbackId, status: "verified-fixed" as const, evidence: [`docs/note.md:${i + 1}`] },
      ]),
    ),
  );
  expect(updated.requests?.filter(({ status }) => status !== "verified-fixed")).toEqual([
    expect.objectContaining({ quote: quotes[3], status: "unresolved" }),
  ]);
  expect(updated.unresolvedReason).toContain("3 of 4 asks verified");
  expect(updated.id).toBe(original.id);
  expect(isOutstandingFeedback(updated)).toBe(true);
  const complete = applyFeedbackDispositions(
    updated,
    new Map([
      [
        ids[3]!,
        {
          feedbackId: ids[3]!,
          status: "verified-fixed",
          evidence: ["docs/note.md:6"],
        },
      ],
    ]),
  );
  expect(complete.status).toBe("verified");
  expect(isOutstandingFeedback(complete)).toBe(false);
});
