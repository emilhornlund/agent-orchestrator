import { ZodError } from "zod";

import type { ProjectConfig } from "../config/config.js";
import { getSessionLogPath } from "../logging/session-log.js";
import { verifiedFeedbackScopeLines } from "../opencode/task-scope-prompt.js";
import { describeReviewValidationEvidence } from "./review-validation-evidence.js";
import {
  collectReviewComparison,
  renderCorrectionComparison,
  renderReviewComparison,
  type ReviewComparisonGit,
} from "./review-comparison.js";
import type { OpenCodeClient } from "../opencode/opencode-client.js";
import type { TrelloCard } from "../trello/trello-client.js";
import {
  parseImplementationReviewResult,
  withReviewRequirementText,
  type ImplementationReviewResult,
} from "./implementation-review-result.js";
import type { TaskSessionValidationResult } from "./run-task-session-validation.js";

export interface RunPrMaintenanceReviewOptions {
  openCode: Pick<OpenCodeClient, "run">;
  project: ProjectConfig;
  card: TrelloCard;
  worktreePath: string;
  changedFiles: string;
  approvedRequirements: readonly {
    id: string;
    text: string;
    verification: string;
  }[];
  requirementIds: readonly string[];
  scopeRevision?: number;
  comparisonGit?: ReviewComparisonGit;
  incorporatedTarget?: string;
  previousHead?: string;
  preparedHead: string;
  contentIdentity: string;
  validation: TaskSessionValidationResult;
  coverage: TaskSessionValidationResult | null;
  signal: AbortSignal;
}

export async function runPrMaintenanceReview(
  options: RunPrMaintenanceReviewOptions,
): Promise<ImplementationReviewResult> {
  if (
    options.validation.contentIdentity !== options.contentIdentity ||
    (options.coverage !== null && options.coverage.contentIdentity !== options.contentIdentity)
  )
    throw new Error("Independent maintenance review requires exact-source quality evidence");

  const identity = {
    version: 1,
    projectId: options.project.id,
    cardId: options.card.id,
    reviewedContentIdentity: options.contentIdentity,
    ...(options.scopeRevision === undefined ? {} : { scopeRevision: options.scopeRevision }),
  };
  const comparison =
    options.comparisonGit === undefined
      ? null
      : await collectReviewComparison({
          git: options.comparisonGit,
          projectId: options.project.id,
          cardId: options.card.id,
          worktree: options.worktreePath,
          contentIdentity: options.contentIdentity,
          ...(options.incorporatedTarget === undefined
            ? {}
            : { incorporatedTarget: options.incorporatedTarget }),
        });
  const prompt = [
    "Independently review the prepared implementation after target synchronization against each task requirement. This is a READ-ONLY advisory review: never edit files or perform Git/GitHub actions. Negative or unavailable checks do not veto publishing safe changes.",
    "Inspect current repository source and tests, not .git internal paths.",
    `Task: ${JSON.stringify({ name: options.card.name, description: options.card.desc })}`,
    ...verifiedFeedbackScopeLines(options.project.id, options.card.id),
    `Prepared commit: ${options.preparedHead}`,
    `Approved requirements: ${JSON.stringify(options.approvedRequirements)}`,
    `Committed file paths changed between pinned base and prepared head: ${JSON.stringify(options.changedFiles.split("\n").filter(Boolean))}`,
    ...(comparison === null
      ? []
      : [
          `Cumulative and task-attributed comparison: ${renderReviewComparison(options.project.id, comparison)}`,
          `Correction from previous published head: ${await renderCorrectionComparison({
            git: options.comparisonGit!,
            worktree: options.worktreePath,
            projectId: options.project.id,
            cardId: options.card.id,
            comparison,
            ...(options.previousHead === undefined ? {} : { parentHead: options.previousHead }),
          })}`,
        ]),
    `Required assessment IDs: ${JSON.stringify(options.requirementIds)}`,
    `Orchestrator-owned validation and coverage results for this exact source snapshot: ${JSON.stringify({ validation: options.validation, coverage: options.coverage })}`,
    `Verification provenance: ${JSON.stringify(describeReviewValidationEvidence(options))}`,
    "The orchestrator already ran these commands and verified their exact-source identities. Do NOT mark tests or validation unverified merely because your read-only session cannot execute commands. Assess actual code coverage and correctness independently; successful tests do not automatically imply the requirements are satisfied.",
    "A blocking finding must be a material issue: an unsatisfied approved requirement, a demonstrable correctness defect, a violation of an applicable repository contract, or a regression introduced by this implementation. Serious demonstrable defects remain blocking even when not explicitly mentioned in the task. Explain evidence and impact; do not block on an issue that is not material.",
    "Do not report unrelated refactoring opportunities, stylistic preferences without an applicable contract, optional enhancements beyond approved scope, unsupported hypothetical problems, or requests to redesign an otherwise correct implementation as blocking findings. These may not cause a failed review.",
    `Return ONLY one JSON object with exactly: version, projectId, cardId, verdict ('pass'|'fail'), requirementAssessments, blockingFindings, reviewedContentIdentity${options.scopeRevision === undefined ? "" : `, and scopeRevision (${options.scopeRevision})`}.`,
    "Every requirementAssessments item has requirementId, status ('satisfied'|'unsatisfied'), details (nonblank string), evidence (array of nonblank strings). Include each requested ID exactly once.",
    "Every blockingFindings entry must be an object: {kind: 'defect'|'incomplete'|'contract-violation', summary: nonblank string, detail: nonblank string, location?: {filePath: repository-relative string, line?: positive integer}, recommendation?: nonblank string, requirementIds?: string[]}. Explain concrete evidence and impact. Include an actionable correction and location when available, and exact approved IDs in requirementIds if the finding explains why those requirements are unsatisfied.",
    "Verdict 'pass' requires all requirements satisfied and no blocking findings. A valid 'fail' requires an unsatisfied requirement or a structured blocking finding. Never change a genuine finding just to pass.",
    `Example structured failure: ${JSON.stringify({
      ...identity,
      verdict: "fail",
      requirementAssessments: options.requirementIds.map((requirementId, index) => ({
        requirementId,
        status: index === 0 ? "unsatisfied" : "satisfied",
        details: index === 0 ? "Missing required behavior" : "Implemented",
        evidence: index === 0 ? [] : ["src/example.ts"],
      })),
      blockingFindings: [
        {
          kind: "incomplete",
          summary: "Missing behavior",
          detail:
            "Defect: the required case is not handled. Requirement: the approved requirement calls for this case. Evidence: src/example.ts returns before applying the required behavior for this input. Expected behavior: apply the requested behavior for this case.",
        },
      ],
    })}`,
  ].join("\n\n");

  let previousOutput = "";
  let previousError = "";
  for (let attempt = 0; attempt <= 1; attempt += 1) {
    const result = await options.openCode.run({
      taskEnvironment: options.project.taskEnvironment,
      cwd: options.worktreePath,
      model: options.project.opencode.review.model,
      variant: options.project.opencode.review.variant,
      timeoutMilliseconds: options.project.opencode.timeoutMinutes * 60_000,
      signal: options.signal,
      readOnly: true,
      sessionLogPath: getSessionLogPath(options.project.id, options.card.id),
      sessionLabel:
        attempt === 0
          ? "PR maintenance independent review"
          : "PR maintenance review format correction",
      prompt:
        attempt === 0
          ? prompt
          : [
              prompt,
              "FORMAT-ONLY CORRECTION: The previous response violated the JSON format. Correct its structure without changing the verdict, findings, assessments or evidence. Do not rerun checks or re-review content.",
              `Contract error: ${previousError}`,
              "Previous response:",
              previousOutput,
            ].join("\n\n"),
    });
    if (result.exitCode !== 0)
      throw new Error(`Maintenance review exited with code ${result.exitCode}`);
    try {
      return withReviewRequirementText(
        parseImplementationReviewResult(JSON.parse(result.output) as unknown, {
          projectId: options.project.id,
          cardId: options.card.id,
          requirementIds: options.requirementIds,
          contentIdentity: options.contentIdentity,
          scopeRevision: options.scopeRevision,
        }),
        options.approvedRequirements,
      );
    } catch (error) {
      if (attempt === 1 || !(error instanceof SyntaxError || error instanceof ZodError))
        throw new Error(
          "Independent maintenance review returned invalid, stale, or out-of-scope evidence",
          { cause: error },
        );
      previousOutput = result.output;
      previousError = error instanceof Error ? error.message : "Invalid review format";
    }
  }
  throw new Error("PR maintenance review format correction was exhausted");
}
