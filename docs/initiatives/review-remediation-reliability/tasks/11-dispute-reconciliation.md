# 11 — Introduce bounded evidence-based dispute reconciliation

Dependencies: 07, 08, 09, 10.

## Problem

Writer disputes may be retained but not adjudicated; unchanged-source disputes end a cycle without
resolving a legitimate disagreement.

## Implementation

Add a bounded reconciliation path using authoritative scope, prior finding, writer rationale and
trusted evidence. Deterministic evidence checks take precedence where sufficient; independent
read-only assessment may resolve remaining ambiguity, with durable attempt accounting and reasoned
outcomes. Preserve unresolved/uncertain cases for human review, never force a pass or allow repeated
adjudication indefinitely.

Evaluate deterministic evidence first. Permit at most one independent AI adjudication per unchanged
finding, scope, source and relevant evidence combination. Persist its reservation and outcome across
restarts using existing operation accounting. Do not recursively adjudicate an adjudication, reset
the limit on restart, or create a separate unbounded loop across changed identities; enforce a
finite episode-wide limit using existing bounded workflow accounting or a fixed documented cap.
Unresolved disputes proceed to human review with accurate disclosure and conservative readiness.

## Acceptance criteria

A well-supported out-of-scope dispute can be cleared without code edits; a genuine defect survives
unsupported disagreement; uncertainty remains explicit; no-op dispute can be evaluated without
manufacturing changes.

## Required regression coverage

Unchanged dispute replay across restart; changed identity without meaningful evidence; episode-wide
exhaustion; no recursive adjudication; valid scope dispute; exact command evidence dispute;
incorrect dismissal; conflicting independent outputs; exhausted budget; restart without duplicate
logical dispatch.

## Starting points

src/task-session/run-task-session-review-repairs.ts; review schemas; operation ledger.
REQ-VAL-003–005. Verify the actual checkout and requirement IDs before editing; these are
investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
