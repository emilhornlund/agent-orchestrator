import path from "node:path";
import { z } from "zod";

const stableId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u, "Must be a nonempty stable ID");

const nonEmptyText = z.string().refine((value) => value.trim().length > 0, {
  message: "Must not be blank",
});

const contentIdentity = z.string().regex(/^(?:sha256:[0-9a-f]{64}|[0-9a-f]{40}|[0-9a-f]{64})$/u);

const requirementAssessmentSchema = z.strictObject({
  requirementId: stableId,
  status: z.enum(["satisfied", "unsatisfied", "unverified"]),
  details: nonEmptyText,
  evidence: z.array(nonEmptyText),
  // Attached from the stored plan by the orchestrator, never trusted from output.
  requirement: nonEmptyText.optional(),
});

const reviewLocationSchema = z.strictObject({
  filePath: nonEmptyText.refine(
    (filePath) =>
      !path.isAbsolute(filePath) &&
      !path.win32.isAbsolute(filePath) &&
      filePath.split(/[\\/]/u).every((component) => component !== ".."),
    "Review location must be a repository-relative path without traversal",
  ),
  line: z.number().int().positive().optional(),
});

export const materialFindingBasisSchema = z
  .strictObject({
    anchor: stableId,
    evidence: nonEmptyText,
    impact: nonEmptyText,
    actionability: z.enum(["actionable", "blocked"]),
    prerequisite: nonEmptyText.optional(),
  })
  .refine(
    (basis) => basis.actionability === "actionable" || basis.prerequisite !== undefined,
    "A blocked material finding requires a prerequisite",
  );

const verificationGapSchema = z.strictObject({
  id: stableId,
  summary: nonEmptyText,
  required: z.boolean(),
  requirementId: stableId.optional(),
  command: nonEmptyText.optional(),
});

const blockingFindingSchema = z.strictObject({
  id: stableId.optional(),
  sourceContentIdentity: contentIdentity.optional(),
  kind: z.enum(["defect", "incomplete", "contract-violation"]),
  summary: nonEmptyText,
  detail: nonEmptyText,
  location: reviewLocationSchema.optional(),
  recommendation: nonEmptyText.optional(),
  requirementIds: z.array(stableId).optional(),
  basis: materialFindingBasisSchema.optional(),
});

const previousFindingAssessmentSchema = z
  .strictObject({
    findingId: stableId,
    status: z.enum(["resolved", "unresolved", "superseded"]),
    justification: nonEmptyText.optional(),
  })
  .superRefine((assessment, ctx) => {
    if (assessment.status === "superseded" && assessment.justification === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["justification"],
        message: "Superseded findings require justification",
      });
    }
  });

export const implementationReviewResultSchema = z
  .strictObject({
    version: z.literal(1),
    projectId: stableId,
    cardId: stableId,
    verdict: z.enum(["pass", "fail"]),
    requirementAssessments: z.array(requirementAssessmentSchema),
    blockingFindings: z.array(blockingFindingSchema),
    previousFindingAssessments: z.array(previousFindingAssessmentSchema).optional(),
    verificationGaps: z.array(verificationGapSchema).optional(),
    advice: z.array(nonEmptyText).optional(),
    reviewedContentIdentity: contentIdentity,
    scopeRevision: z.number().int().positive().safe().optional(),
  })
  .superRefine((result, ctx) => {
    const assessmentIds = new Set<string>();
    let hasUnsatisfiedRequirement = false;
    const gaps = result.verificationGaps ?? [];
    const hasRequiredGap = gaps.some((gap) => gap.required);
    if (new Set(gaps.map((gap) => gap.id)).size !== gaps.length)
      ctx.addIssue({
        code: "custom",
        path: ["verificationGaps"],
        message: "Duplicate verification gap",
      });
    if (
      (result.verificationGaps !== undefined || result.advice !== undefined) &&
      result.blockingFindings.some((finding) => finding.basis === undefined)
    )
      ctx.addIssue({
        code: "custom",
        path: ["blockingFindings"],
        message: "Material findings require a concrete anchor, evidence and impact",
      });

    for (const [index, assessment] of result.requirementAssessments.entries()) {
      if (assessmentIds.has(assessment.requirementId)) {
        ctx.addIssue({
          code: "custom",
          path: ["requirementAssessments", index, "requirementId"],
          message: `Duplicate requirement assessment: ${assessment.requirementId}`,
        });
      }

      assessmentIds.add(assessment.requirementId);

      if (assessment.status === "satisfied" && assessment.evidence.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["requirementAssessments", index, "evidence"],
          message: "Satisfied requirements require concrete evidence",
        });
      }

      if (assessment.status === "unsatisfied") {
        hasUnsatisfiedRequirement = true;
      }
      if (
        assessment.status === "unverified" &&
        !gaps.some((gap) => gap.required && gap.requirementId === assessment.requirementId)
      )
        ctx.addIssue({
          code: "custom",
          path: ["requirementAssessments", index, "status"],
          message: "An unverified mandatory criterion requires a corresponding evidence gap",
        });
    }

    if (
      result.verdict === "pass" &&
      (hasUnsatisfiedRequirement || hasRequiredGap || result.blockingFindings.length > 0)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["verdict"],
        message: "A passing review cannot contain unsatisfied requirements or blocking findings",
      });
    }

    if (
      result.verdict === "fail" &&
      !hasUnsatisfiedRequirement &&
      !hasRequiredGap &&
      result.blockingFindings.length === 0
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["blockingFindings"],
        message: "A failed review requires an unsatisfied requirement or blocking finding",
      });
    }
  });

export type ImplementationReviewResult = z.infer<typeof implementationReviewResultSchema>;

export function hasMaterialReviewFindings(review: ImplementationReviewResult): boolean {
  return (
    review.blockingFindings.length > 0 ||
    review.requirementAssessments.some((assessment) => assessment.status === "unsatisfied")
  );
}

export function withReviewRequirementText(
  review: ImplementationReviewResult,
  requirements: readonly { id: string; text: string }[],
): ImplementationReviewResult {
  const byId = new Map(requirements.map(({ id, text }) => [id, text]));
  return {
    ...review,
    requirementAssessments: review.requirementAssessments.map(
      ({ requirementId, status, details, evidence }) => {
        const requirement = byId.get(requirementId);
        return {
          requirementId,
          status,
          details,
          evidence,
          ...(requirement === undefined ? {} : { requirement }),
        };
      },
    ),
  };
}

export const primaryDispositionShape = {
  status: z.enum([
    "addressed",
    "dismissed",
    "partial",
    "unresolved",
    "blocked",
    "disputed",
    "verification-needed",
  ]),
  rationale: nonEmptyText.max(4_000),
  remainingWork: nonEmptyText.max(4_000).optional(),
  prerequisite: nonEmptyText.max(4_000).optional(),
  evidence: z.array(nonEmptyText.max(1_000)).max(12).optional(),
};

const primaryFindingDispositionSchema = z.strictObject({
  findingId: stableId,
  ...primaryDispositionShape,
});

const primaryRequirementDispositionSchema = z.strictObject({
  requirementId: stableId,
  ...primaryDispositionShape,
});

const primaryFindingDispositionReportSchema = z.strictObject({
  version: z.literal(1),
  findingDispositions: z.array(primaryFindingDispositionSchema),
  requirementDispositions: z.array(primaryRequirementDispositionSchema),
});

export type PrimaryReviewDispositionReport = z.infer<typeof primaryFindingDispositionReportSchema>;

/** Historical publication label, retained for older checkpoints. */
export const reviewConcernsDismissedAsNonMaterialLabel =
  "Failed (primary assessed review concerns as non-material)";

export function parsePrimaryReviewDispositionReport(
  output: string,
  expectedFindingIds: readonly string[],
  expectedRequirementIds: readonly string[],
): PrimaryReviewDispositionReport | undefined {
  try {
    const parsed = primaryFindingDispositionReportSchema.parse(JSON.parse(output) as unknown);
    const receivedFindingIds = parsed.findingDispositions.map(({ findingId }) => findingId);
    const receivedRequirementIds = parsed.requirementDispositions.map(
      ({ requirementId }) => requirementId,
    );
    if (
      new Set(receivedFindingIds).size !== receivedFindingIds.length ||
      receivedFindingIds.length !== expectedFindingIds.length ||
      expectedFindingIds.some((id) => !receivedFindingIds.includes(id)) ||
      new Set(receivedRequirementIds).size !== receivedRequirementIds.length ||
      receivedRequirementIds.length !== expectedRequirementIds.length ||
      expectedRequirementIds.some((id) => !receivedRequirementIds.includes(id))
    )
      return undefined;
    return parsed;
  } catch {
    // A missing or malformed primary disposition is conservative: reviewers'
    // material findings remain unresolved for publication reporting.
    return undefined;
  }
}

export interface ImplementationReviewExpectations {
  projectId: string;
  cardId: string;
  requirementIds: readonly string[];
  contentIdentity: string;
  scopeRevision?: number | undefined;
  previousFindingIds?: readonly string[];
  previousFindings?: readonly {
    id: string;
    sourceContentIdentity?: string | undefined;
    sourceIdentities: readonly string[];
    status: "unresolved" | "resolved" | "superseded";
  }[];
}

export function parseImplementationReviewResult(
  value: unknown,
  expected: ImplementationReviewExpectations,
): ImplementationReviewResult {
  const result = implementationReviewResultSchema.parse(value);
  if (result.scopeRevision !== expected.scopeRevision)
    throw new Error("Implementation review scope revision does not match");

  const expectedPreviousIds = expected.previousFindingIds ?? [];
  const assessments = result.previousFindingAssessments ?? [];
  const assessedPreviousIds = new Set(assessments.map(({ findingId }) => findingId));
  if (assessedPreviousIds.size !== assessments.length) {
    throw new Error("Implementation review duplicated a previous finding assessment");
  }
  const missingFindingId = expectedPreviousIds.find((id) => !assessedPreviousIds.has(id));
  if (missingFindingId !== undefined) {
    throw new Error(
      `Implementation review omitted previous finding assessment: ${missingFindingId}`,
    );
  }
  const unexpectedFindingId = [...assessedPreviousIds].find(
    (id) => !expectedPreviousIds.includes(id),
  );
  if (unexpectedFindingId !== undefined) {
    throw new Error(
      `Implementation review assessed unknown previous finding: ${unexpectedFindingId}`,
    );
  }
  if (expectedPreviousIds.length > 0 && result.previousFindingAssessments === undefined) {
    throw new Error("Implementation review omitted previous finding assessments");
  }

  const previousAssessments = new Map(
    assessments.map(({ findingId, status }) => [findingId, status]),
  );
  const previousFindings = new Map(
    (expected.previousFindings ?? []).map((finding) => [finding.id, finding]),
  );
  for (const finding of result.blockingFindings) {
    if (finding.id === undefined) continue;
    const status = previousAssessments.get(finding.id);
    const priorFinding = previousFindings.get(finding.id);
    if (status === undefined) {
      throw new Error(
        `Implementation review blocking finding references unknown prior finding: ${finding.id}`,
      );
    }
    if (status === "resolved") {
      const prior = priorFinding;
      if (
        prior === undefined ||
        finding.sourceContentIdentity !== expected.contentIdentity ||
        prior.sourceIdentities.includes(expected.contentIdentity) ||
        finding.location === undefined ||
        finding.detail.trim().length === 0
      ) {
        throw new Error(
          `Implementation review reopened resolved prior finding without new supporting evidence: ${finding.id}`,
        );
      }
      continue;
    }
    if (
      priorFinding?.status === "resolved" &&
      result.scopeRevision !== undefined &&
      (finding.sourceContentIdentity !== expected.contentIdentity ||
        priorFinding.sourceIdentities.includes(expected.contentIdentity) ||
        finding.basis === undefined)
    )
      throw new Error("Reopening a resolved material finding requires fresh source evidence");
    if (status !== "unresolved") {
      throw new Error(
        `Implementation review lists ${status} prior finding as currently blocking: ${finding.id}`,
      );
    }
  }

  for (const assessment of assessments) {
    if (
      assessment.status === "unresolved" &&
      !result.blockingFindings.some((finding) => finding.id === assessment.findingId)
    ) {
      throw new Error(
        `Unresolved prior finding must remain in blockingFindings: ${assessment.findingId}`,
      );
    }
  }

  if (result.projectId !== expected.projectId || result.cardId !== expected.cardId) {
    throw new Error("Implementation review task identity does not match");
  }

  if (result.reviewedContentIdentity !== expected.contentIdentity) {
    throw new Error(
      `Implementation review content identity is stale: expected ${expected.contentIdentity}, received ${result.reviewedContentIdentity}`,
    );
  }

  const expectedIds = new Set(expected.requirementIds);
  if (
    result.verificationGaps?.some(
      (gap) => gap.requirementId !== undefined && !expectedIds.has(gap.requirementId),
    )
  )
    throw new Error(
      "Implementation review linked a verification gap outside the assessed requirements",
    );
  if (
    expected.scopeRevision !== undefined &&
    result.blockingFindings.some((finding) =>
      finding.requirementIds?.some((requirementId) => !expectedIds.has(requirementId)),
    )
  )
    throw new Error("Implementation review linked a finding outside the authoritative scope");

  if (
    expectedIds.size !== expected.requirementIds.length ||
    (expectedIds.size === 0 && result.requirementAssessments.length > 0)
  ) {
    throw new Error("Implementation review assessments must match the available task requirements");
  }

  const assessedIds = new Set(
    result.requirementAssessments.map((assessment) => assessment.requirementId),
  );

  const missingId = expected.requirementIds.find((id) => !assessedIds.has(id));

  if (missingId !== undefined) {
    throw new Error(`Implementation review omitted requirement assessment: ${missingId}`);
  }

  const unexpectedId = [...assessedIds].find((id) => !expectedIds.has(id));

  if (unexpectedId !== undefined) {
    throw new Error(`Implementation review assessed unknown requirement: ${unexpectedId}`);
  }

  return result;
}

/** Validates an orchestrator-normalized cached review using its original prior-finding context. */
export function parseCachedImplementationReviewResult(
  value: unknown,
  expected: ImplementationReviewExpectations,
): ImplementationReviewResult {
  const cached = implementationReviewResultSchema.parse(value);
  if (expected.previousFindings !== undefined) {
    const previousIds = new Set(expected.previousFindingIds ?? []);
    const responseShape = {
      ...cached,
      // The ledger adds IDs to newly introduced findings after validation.
      // Retain IDs known in the original prior-finding set so unresolved
      // assessments remain linked to their blocking finding.
      blockingFindings: cached.blockingFindings.map((finding) =>
        finding.id !== undefined && !previousIds.has(finding.id)
          ? { ...finding, id: undefined }
          : finding,
      ),
    };
    parseImplementationReviewResult(responseShape, expected);
    return cached;
  }

  const legacyResponseShape = {
    ...cached,
    // Without the original prior-finding snapshot, cached IDs cannot reliably
    // distinguish prior findings from IDs assigned after validation.
    blockingFindings: cached.blockingFindings.map((finding) => ({
      ...finding,
      id: undefined,
    })),
  };

  // Older cached publications may not have retained the pre-review finding
  // snapshot. Validate task/content/requirement evidence without rerunning
  // response novelty rules against the already-updated finding ledger.
  parseImplementationReviewResult(
    { ...legacyResponseShape, previousFindingAssessments: [] },
    { ...expected, previousFindingIds: [], previousFindings: [] },
  );
  const assessments = cached.previousFindingAssessments ?? [];
  const assessmentIds = assessments.map(({ findingId }) => findingId);
  if (
    new Set(assessmentIds).size !== assessmentIds.length ||
    assessmentIds.length !== (expected.previousFindingIds ?? []).length ||
    (expected.previousFindingIds ?? []).some((id) => !assessmentIds.includes(id))
  )
    throw new Error("Cached implementation review prior assessments are incomplete");
  for (const assessment of assessments) {
    if (
      assessment.status === "unresolved" &&
      !cached.blockingFindings.some((finding) => finding.id === assessment.findingId)
    )
      throw new Error(
        `Cached unresolved prior finding is missing from blockingFindings: ${assessment.findingId}`,
      );
  }
  return cached;
}
