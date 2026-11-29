import { expect, it } from "vitest";
import { assessPrReadiness } from "../src/task-session/pr-readiness.js";
import type { ImplementationReviewResult } from "../src/task-session/implementation-review-result.js";
import type { CiCheckEvaluation } from "../src/github/evaluate-ci-checks.js";

const head = "a".repeat(40);
const pass: ImplementationReviewResult = {
  version: 1,
  projectId: "project",
  cardId: "card",
  verdict: "pass",
  reviewedContentIdentity: head,
  requirementAssessments: [],
  blockingFindings: [],
  advice: ["Optional idea"],
};

it("separates material, evidence, and local-check draft reasons from advisory preferences", () => {
  const quality = { currentContentIdentity: head, validation: null, coverage: null, review: pass };
  expect(assessPrReadiness({ quality }).reasons).toEqual([]);
  expect(
    assessPrReadiness({ quality: { ...quality, review: { ...pass, verdict: "fail" } } }).reasons,
  ).toEqual(["review-unavailable"]);
  expect(
    assessPrReadiness({ quality: { ...quality, validationCommand: "yarn validate" } }).reasons,
  ).toEqual(["validation-unverified"]);
  const review = {
    ...pass,
    verdict: "fail" as const,
    verificationGaps: [{ id: "required-proof", summary: "No source-bound proof", required: true }],
  };
  expect(assessPrReadiness({ quality: { ...quality, review } }).reasons).toEqual([
    "required-verification",
  ]);
  expect(assessPrReadiness({ quality, unresolvedFeedback: true }).reasons).toEqual([
    "human-requests",
  ]);
  expect(
    assessPrReadiness({ quality: { ...quality, currentContentIdentity: "b".repeat(40) } }).reasons,
  ).toEqual(["review-stale"]);
});

it("changes readiness only for exact-head complete or observed CI outcomes", () => {
  const ci = (status: CiCheckEvaluation["status"], expectedHeadSha = head) =>
    ({ status, expectedHeadSha }) as CiCheckEvaluation;
  expect(
    assessPrReadiness({ review: pass, ci: ci("waiting"), publishedHead: head }).desiredDraft,
  ).toBeUndefined();
  expect(
    assessPrReadiness({ review: pass, ci: ci("passed", "previous"), publishedHead: head })
      .desiredDraft,
  ).toBeUndefined();
  expect(
    assessPrReadiness({ review: pass, ci: ci("passed"), publishedHead: head }).desiredDraft,
  ).toBe(false);
  expect(
    assessPrReadiness({ review: pass, ci: ci("failed"), publishedHead: head }).reasons,
  ).toEqual(["ci-failed"]);
});
