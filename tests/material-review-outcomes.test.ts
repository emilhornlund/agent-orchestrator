import { describe, expect, it } from "vitest";
import {
  hasMaterialReviewFindings,
  parseImplementationReviewResult,
  parsePrimaryReviewDispositionReport,
} from "../src/task-session/implementation-review-result.js";
import { stableReviewFindingId } from "../src/task-session/run-task-session-review-repairs.js";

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
  it("keeps an anchored finding stable across cycles while distinguishing another construct", () => {
    const first = {
      kind: "defect" as const,
      summary: "Missing persistence",
      detail: "No disk write",
      location: { filePath: "src/settings.ts", line: 3 },
      basis: {
        anchor: "settings-save",
        evidence: "Only in-memory state",
        impact: "Reload loses settings",
        actionability: "actionable" as const,
      },
    };
    const reworded = {
      ...first,
      summary: "Reload loses edits",
      location: { ...first.location, line: 12 },
    };
    expect(stableReviewFindingId(first, "initial", 1)).toBe(
      stableReviewFindingId(reworded, "feedback", 1),
    );
    expect(stableReviewFindingId(first, "initial", 1)).not.toBe(
      stableReviewFindingId(
        { ...first, basis: { ...first.basis, anchor: "settings-load" } },
        "feedback",
        1,
      ),
    );
  });
  it("retains a complete 30-item blocked report and rejects missing or duplicate outcomes", () => {
    const ids = Array.from({ length: 30 }, (_, i) => `finding-${i}`);
    const report = {
      version: 1,
      requirementDispositions: [],
      findingDispositions: ids.map((findingId, i) => ({
        findingId,
        status: i === 29 ? "partial" : "blocked",
        rationale: "The repository needs an unavailable dependency",
        ...(i === 29
          ? { remainingWork: "One supported parameter shape remains" }
          : { prerequisite: "Install the supported dependency" }),
      })),
    };
    expect(parsePrimaryReviewDispositionReport(JSON.stringify(report), ids, [])).toEqual(report);
    expect(
      parsePrimaryReviewDispositionReport(
        JSON.stringify({ ...report, findingDispositions: report.findingDispositions.slice(1) }),
        ids,
        [],
      ),
    ).toBeUndefined();
    expect(
      parsePrimaryReviewDispositionReport(
        JSON.stringify({
          ...report,
          findingDispositions: [
            ...report.findingDispositions.slice(1),
            report.findingDispositions[1],
          ],
        }),
        ids,
        [],
      ),
    ).toBeUndefined();
  });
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
