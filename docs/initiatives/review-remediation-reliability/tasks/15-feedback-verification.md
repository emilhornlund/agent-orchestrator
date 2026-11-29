# 15 — Reconcile source-bound feedback verification across commit and publication

Dependencies: 05, 06, 07, 13, 14.

## Problem

Pre-commit and prepared-head verifiers can disagree on identical bytes; post-commit empty diff
undermines evidence and provider item alone does not identify a request revision.

## Implementation

Bind per-request verification to substantive request revision, parent/candidate identities,
cumulative and correction evidence and relevant quality evidence. Reuse verification only when
semantics and identities remain valid across commit; otherwise independently reassess. Reconcile
conflicting results using concrete evidence, with bounded uncertainty; neither result wins
automatically. Preserve exact-head publication safety and reply idempotency.

## Acceptance criteria

Same-content candidate with unchanged request/evidence does not require meaningless duplicate
verification; genuine conflicting evidence is retained and resolved or disclosed. Changed request or
candidate cannot inherit obsolete proof; only independently verified fixes receive success replies.

## Required regression coverage

Replay #786 R1 disagreement; clean prepared commit; request edit race; changed candidate; partial
requests; interrupted pre-push recovery; no-op and duplicate reply prevention.

## Starting points

src/task-session/run-task-session-feedback-verification.ts; feedback-verification.ts;
src/orchestrator/run-task-session-feedback-cycle.ts. REQ-HR-003–005. Verify the actual checkout and
requirement IDs before editing; these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
