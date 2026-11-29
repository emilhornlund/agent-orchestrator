# 02 — Separate advisory planning from mandatory acceptance criteria

Dependencies: 01.

## Problem

The writer may disregard advisory plans while reviewers fail every unsatisfied generated plan
requirement.

## Implementation

Wire authoritative scope into planning, plan review, implementation and independent review.
Explicitly label proposed design, implementation steps and optional verification as advice. Assess
mandatory criteria once and keep demonstrated material correctness defects and applicable repository
violations eligible as blockers. A plan-review objection is evidence to assess, not automatically a
new requirement. Avoid broad schema migration beyond the necessary adapters; preserve current
behavior for legitimate blockers.

## Acceptance criteria

A correct implementation that chooses a different valid design passes despite an advisory plan
preference; an unmet original requirement still fails. Reviewer outputs cannot expand authorized
scope through invented IDs or unsupported interpretations.

## Required regression coverage

Plan with extra feature; alternative correct implementation; legitimate missing requirement;
demonstrable regression outside literal card wording; negative plan review with correct
implementation; legacy plan.

## Starting points

src/opencode/build-task-session-implementation-prompt.ts; build-task-session-review-prompt.ts;
run-plan-verification.ts; implementation-review-result.ts. Verify the actual checkout and
requirement IDs before editing; these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
