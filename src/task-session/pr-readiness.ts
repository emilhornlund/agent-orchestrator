import {
  hasMaterialReviewFindings,
  reviewConcernsDismissedAsNonMaterialLabel,
  type ImplementationReviewResult,
} from "./implementation-review-result.js";
import type { VerifiedPublicationDecisionInput } from "./verified-publication-decision.js";
import type { CiCheckEvaluation } from "../github/evaluate-ci-checks.js";

export const draftReasonCodes = [
  "local-quality-unverified",
  "validation-unverified",
  "coverage-unverified",
  "review-unavailable",
  "review-stale",
  "material-review-findings",
  "required-verification",
  "human-requests",
  "ci-failed",
  "ci-expired",
] as const;
export type DraftReasonCode = (typeof draftReasonCodes)[number];

/** Readiness advice is separate from the Git publication safety decision. */
export function assessPrReadiness(input: {
  quality?: VerifiedPublicationDecisionInput | undefined;
  qualityNeedsDraft?: boolean | undefined;
  review?: ImplementationReviewResult | null | undefined;
  legacyReviewResult?: string | undefined;
  contentIdentity?: string | undefined;
  unresolvedFeedback?: boolean | undefined;
  ci?: CiCheckEvaluation | undefined;
  publishedHead?: string | undefined;
  ciExpired?: boolean | undefined;
}) {
  const reasons: DraftReasonCode[] = [];
  const quality = input.quality;
  const contentIdentity = input.contentIdentity ?? quality?.currentContentIdentity;
  if (quality) {
    if (!contentIdentity?.trim()) reasons.push("local-quality-unverified");
    for (const name of ["validation", "coverage"] as const) {
      const command = name === "validation" ? quality.validationCommand : quality.coverageCommand;
      const result = quality[name];
      const valid =
        command === undefined
          ? result === null || result.status === "skipped"
          : result !== null &&
            result.command === command &&
            result.status === "passed" &&
            result.exitCode === 0 &&
            result.contentIdentity === contentIdentity &&
            !result.timedOut &&
            !result.aborted;
      if (!valid) reasons.push(`${name}-unverified`);
    }
  } else if (input.qualityNeedsDraft) reasons.push("local-quality-unverified");
  const review = input.review ?? quality?.review;
  if (review) {
    if (contentIdentity !== undefined && review.reviewedContentIdentity !== contentIdentity)
      reasons.push("review-stale");
    const material = hasMaterialReviewFindings(review);
    if (material) reasons.push("material-review-findings");
    const missing =
      (review.verificationGaps ?? []).some((gap) => gap.required) ||
      review.requirementAssessments.some((criterion) => criterion.status === "unverified");
    if (missing) reasons.push("required-verification");
    if (review.verdict === "fail" && !material && !missing) reasons.push("review-unavailable");
  } else if (
    !["Passed", reviewConcernsDismissedAsNonMaterialLabel].includes(input.legacyReviewResult ?? "")
  ) {
    reasons.push(
      input.legacyReviewResult?.startsWith("Failed")
        ? "material-review-findings"
        : "review-unavailable",
    );
  }
  if (input.unresolvedFeedback) reasons.push("human-requests");
  const currentCi =
    input.publishedHead !== undefined && input.ci?.expectedHeadSha === input.publishedHead
      ? input.ci
      : undefined;
  if (
    currentCi?.status === "failed" ||
    (currentCi?.status === "uncertain" && (currentCi.failures?.length ?? 0) > 0)
  )
    reasons.push("ci-failed");
  if (currentCi && currentCi.status !== "passed" && input.ciExpired) reasons.push("ci-expired");
  return {
    reasons,
    contentIdentity,
    headSha: input.publishedHead,
    draft: reasons.length > 0,
    desiredDraft: reasons.length > 0 ? true : currentCi?.status === "passed" ? false : undefined,
  };
}

const reasonLabels: Record<DraftReasonCode, string> = {
  "local-quality-unverified": "configured local checks did not pass or could not be verified",
  "validation-unverified": "configured validation is not verified on this source",
  "coverage-unverified": "configured coverage is not verified on this source",
  "review-unavailable": "independent review is unavailable",
  "review-stale": "independent review is for earlier source",
  "material-review-findings": "material review findings remain",
  "required-verification": "required verification remains unavailable",
  "human-requests": "human requests remain outstanding",
  "ci-failed": "current-head CI failed",
  "ci-expired": "current-head CI could not be completed in the observation window",
};

export function draftReasonFacts(reasons: readonly DraftReasonCode[]): string[] {
  return reasons.length
    ? [`Draft reasons: ${reasons.map((reason) => reasonLabels[reason]).join("; ")}.`]
    : [];
}
