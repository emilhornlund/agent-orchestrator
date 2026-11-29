import {
  buildCardAttachmentPromptLines,
  type CardAttachmentPromptContext,
} from "../context/card-attachment-prompt.js";
import type { ImplementationReviewResult } from "../task-session/implementation-review-result.js";
import type { TaskPlan } from "../task-session/task-plan.js";
import type { TrelloCard } from "../trello/trello-client.js";
import { taskSessionRepositoryGuidance } from "./task-session-prompt-guidance.js";
import { correctionTaskCard, verifiedFeedbackScopeLines } from "./task-scope-prompt.js";

export const REVIEW_REPAIR_FINISHED_EARLY_MARKER = "REVIEW_REPAIR_FINISHED_EARLY";

export interface TaskSessionReviewRepairPromptInput {
  projectId: string;
  card: TrelloCard;
  approvedPlan?: TaskPlan;
  review: ImplementationReviewResult;
  attempt: number;
  maxAttempts: number;
  attachmentContext?: CardAttachmentPromptContext;
}

export function buildTaskSessionReviewRepairPrompt(
  input: TaskSessionReviewRepairPromptInput,
): string {
  if (
    (input.approvedPlan !== undefined &&
      (input.approvedPlan.projectId !== input.projectId ||
        input.approvedPlan.cardId !== input.card.id)) ||
    input.review.projectId !== input.projectId ||
    input.review.cardId !== input.card.id
  ) {
    throw new Error("Review repair artifacts do not match the task project and card");
  }

  if (
    input.attachmentContext !== undefined &&
    (input.attachmentContext.projectId !== input.projectId ||
      input.attachmentContext.cardId !== input.card.id)
  ) {
    throw new Error("Review repair attachment context does not match the task project and card");
  }

  const card = correctionTaskCard(input.projectId, input.card);
  return [
    "Address the independent implementation review findings in the existing primary task session.",
    "",
    `Task identity: ${JSON.stringify({ projectId: input.projectId, cardId: input.card.id })}`,
    `Task title: ${JSON.stringify(card.name)}`,
    "Original task description:",
    card.desc.trim().length > 0 ? card.desc : "No additional description was provided.",
    ...buildCardAttachmentPromptLines(input.attachmentContext),
    ...verifiedFeedbackScopeLines(input.projectId, card.id),
    "Advisory plan and task scope:",
    input.approvedPlan === undefined
      ? "No usable plan was available. Use the original task, attachments, and repository evidence to assess scope."
      : JSON.stringify(input.approvedPlan, null, 2),
    "Latest independent review result and blocking findings:",
    JSON.stringify(input.review, null, 2),
    "Only the supplied actionable findings and unsatisfied requirement assessments are source work. Verification gaps are context; do not modify source merely to make missing evidence appear available.",
    ...taskSessionRepositoryGuidance,
    `This is bounded review remediation attempt ${input.attempt} of ${input.maxAttempts}.`,
    "Before changing anything, inspect the relevant implementation and existing tests for the review findings.",
    "Re-evaluate each finding against the original task scope and the review's blocking criteria: only material unsatisfied requested behavior, demonstrable correctness defects, applicable repository contract violations, or implementation-introduced regressions require correction. Serious demonstrable defects may be addressed even when not explicitly named in the task.",
    "Do not make changes solely for unrelated refactoring, stylistic preferences without an applicable contract, optional out-of-scope enhancements, unsupported hypothetical problems, or redesign requests for otherwise correct implementation. If a finding does not meet the blocking criteria, preserve the correct implementation rather than introducing an unnecessary change.",
    "Address every blocking finding; do not focus only on the first or leave any finding without explicit consideration.",
    "For each blocking finding, understand the underlying defect, identify and implement the smallest complete correction, and add or update regression tests when appropriate.",
    'After considering every finding and unsatisfied requirement, return one JSON object on one line: {"version":1,"findingDispositions":[{"findingId":string,"status":string,"rationale":string}],"requirementDispositions":[{"requirementId":string,"status":string,"rationale":string}]}. Include exactly one disposition for every supplied ID; use empty arrays when there are none. Allowed statuses: addressed, partial, unresolved, blocked, disputed, verification-needed (legacy dismissed is understood). Every rationale must be no more than 4,000 characters. Optional fields: remainingWork, prerequisite, evidence (array of short strings). For blocked or verification-needed identify what must change or what proof is missing. For partial say what remains. A dispute needs evidence; reporting a correction does not verify it.',
    "Use one requirement disposition per unsatisfied requirement ID. If a finding is invalid, provide a substantive explanation in the dispute rationale. The orchestrator checks for actual source changes; a subsequent independent review evaluates any changed source and makes its own assessment.",
    "After addressing the findings, ensure the original task remains satisfied. Keep changes within the task scope; do not broaden the task.",
    "Do not make superficial changes that merely silence a test or match review wording. Fix the underlying problem rather than hiding its symptoms.",
    "Continue in this primary task session and its existing repository/worktree context. Do not start another AI session or remediation stage.",
    "Leave repository changes in the worktree for orchestrator-owned validation and review; do not run orchestrator-owned validation yourself.",
    "Do not run Git commands or invoke GitHub tools. Do not create commits, change branches, push, or open pull requests; the orchestrator owns all Git and GitHub operations.",
  ].join("\n");
}
