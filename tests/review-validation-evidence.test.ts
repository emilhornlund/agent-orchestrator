import { describe, expect, it } from "vitest";
import {
  confirmsExactInvocation,
  describeReviewValidationEvidence,
  readPrimaryCheckReports,
  reconcileObservedCheckGaps,
} from "../src/task-session/review-validation-evidence.js";
import type { TaskSessionValidationResult } from "../src/task-session/run-task-session-validation.js";

const verified: TaskSessionValidationResult = {
  command: "yarn install --frozen-lockfile",
  contentIdentity: `sha256:${"a".repeat(64)}`,
  environmentIdentity: "b".repeat(64),
  executionId: "verified-run",
  status: "passed",
  exitCode: 0,
  aborted: false,
  timedOut: false,
  diagnostic: "",
  startedAt: "2026-11-29T00:00:00.000Z",
  completedAt: "2026-11-29T00:00:01.000Z",
};
const expected = {
  command: verified.command,
  contentIdentity: verified.contentIdentity,
  environmentIdentity: verified.environmentIdentity!,
};

describe("verification provenance for independent review", () => {
  it("settles an unlinked gap from an exact observation without accepting a different command", () => {
    const review = {
      version: 1 as const,
      projectId: "project",
      cardId: "card",
      verdict: "fail" as const,
      requirementAssessments: [],
      blockingFindings: [],
      reviewedContentIdentity: verified.contentIdentity,
      verificationGaps: [
        {
          id: "install",
          summary: "Missing install evidence",
          required: true,
          command: expected.command,
        },
      ],
    };
    expect(reconcileObservedCheckGaps(review, [verified])).toMatchObject({
      verdict: "pass",
      verificationGaps: [],
    });
    expect(reconcileObservedCheckGaps(review, [{ ...verified, command: "yarn install" }])).toBe(
      review,
    );
  });
  it("keeps an aggregate success distinct from the exact frozen install and its inputs", () => {
    expect(confirmsExactInvocation(verified, expected)).toBe(true);
    expect(
      confirmsExactInvocation(
        { ...verified, command: `${verified.command} && yarn test` },
        expected,
      ),
    ).toBe(false);
    expect(confirmsExactInvocation({ ...verified, status: "failed", exitCode: 1 }, expected)).toBe(
      false,
    );
    expect(
      confirmsExactInvocation(verified, {
        ...expected,
        contentIdentity: "changed dependency source",
      }),
    ).toBe(false);
    expect(
      confirmsExactInvocation(verified, {
        ...expected,
        environmentIdentity: "different environment",
      }),
    ).toBe(false);
    expect(confirmsExactInvocation({ ...verified, executionId: undefined }, expected)).toBe(false);
  });

  it("reports unconfigured coverage and never parses an agent's success claim as a tool result", () => {
    const evidence = describeReviewValidationEvidence({
      validation: verified,
      coverage: null,
      contentIdentity: "another source",
    });
    expect(evidence.configured).toEqual([
      expect.objectContaining({
        label: "validation",
        freshness: "stale source",
        executionId: "verified-run",
      }),
      expect.objectContaining({
        label: "coverage",
        trust: "not-configured",
        status: "skipped",
        exitCode: null,
      }),
    ]);
    const event = {
      type: "tool_use",
      sessionID: "primary",
      part: {
        type: "tool",
        tool: "bash",
        state: {
          status: "completed",
          input: { command: "yarn test:unit:coverage" },
          metadata: { exit: 0 },
        },
      },
    };
    expect(
      readPrimaryCheckReports(
        [
          "I ran yarn test:unit and it passed",
          JSON.stringify({
            type: "text",
            sessionID: "primary",
            part: { text: JSON.stringify(event) },
          }),
          JSON.stringify({ ...event, sessionID: "other" }),
          JSON.stringify(event),
        ].join("\n"),
        "primary",
      ),
    ).toEqual([{ command: "yarn test:unit:coverage", reportedExitCode: 0 }]);
  });
});
