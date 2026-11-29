import { describe, expect, it } from "vitest";
import {
  hasMaterialReviewFindings,
  parseImplementationReviewResult,
} from "../src/task-session/implementation-review-result.js";

const expected = {
  projectId: "project",
  cardId: "card",
  contentIdentity: "a".repeat(40),
  requirementIds: ["CARD"],
  scopeRevision: 1,
};
const response = {
  version: 1,
  projectId: expected.projectId,
  cardId: expected.cardId,
  scopeRevision: 1,
  reviewedContentIdentity: expected.contentIdentity,
  verdict: "fail",
  blockingFindings: [],
  advice: ["Consider a better label"],
  requirementAssessments: [
    {
      requirementId: "CARD",
      status: "unverified",
      details: "Missing proof of persistence",
      evidence: [],
    },
  ],
  verificationGaps: [
    {
      id: "persistence-test",
      summary: "Persistence check not available",
      required: true,
      requirementId: "CARD",
    },
  ],
};

describe("material implementation-review outcomes", () => {
  it("preserves unknown mandatory evidence without labelling it a source defect", () => {
    expect(hasMaterialReviewFindings(parseImplementationReviewResult(response, expected))).toBe(
      false,
    );
    expect(() =>
      parseImplementationReviewResult({ ...response, verdict: "pass" }, expected),
    ).toThrow();
    expect(() =>
      parseImplementationReviewResult({ ...response, verificationGaps: [] }, expected),
    ).toThrow();
  });

  it("requires anchored evidence and impact for material findings and preserves a blocked prerequisite", () => {
    const defect = {
      summary: "Loses existing settings",
      kind: "defect",
      detail: "Upgrade removes stored data",
    };
    const basis = {
      anchor: "settings-migration",
      evidence: "Migration drops the settings table",
      impact: "Existing accounts lose settings",
      actionability: "blocked",
      prerequisite: "Read-only test environment",
    };
    expect(() =>
      parseImplementationReviewResult({ ...response, blockingFindings: [defect] }, expected),
    ).toThrow();
    expect(
      hasMaterialReviewFindings(
        parseImplementationReviewResult(
          { ...response, blockingFindings: [{ ...defect, basis }] },
          expected,
        ),
      ),
    ).toBe(true);
    expect(() =>
      parseImplementationReviewResult(
        {
          ...response,
          blockingFindings: [{ ...defect, basis: { ...basis, prerequisite: undefined } }],
        },
        expected,
      ),
    ).toThrow();
  });
});
