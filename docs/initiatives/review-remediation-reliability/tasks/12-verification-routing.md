# 12 — Route verification-only concerns away from source remediation

Dependencies: 07, 08, 09, 11.

## Problem

Evidence gaps consume source repair attempts despite no appropriate source correction.

## Implementation

Route material source defects to existing bounded writer; route missing proof to evidence recovery
or authorized, bounded targeted verification; route disputes through task 11. Reuse trusted current
evidence first. Only orchestrator-approved configured or explicitly authorized safe commands may
execute through existing isolation; never execute arbitrary reviewer commands. Distinguish evidence
unavailable from verified failure; preserve publication disclosure and budget semantics.

Persist a stop reason when required evidence or a prerequisite cannot be obtained. Do not repeatedly
route an unchanged non-actionable or blocked concern to a writer or verifier; resume only on
materially relevant new evidence, source, scope or environment changes, within durable finite
budgets. Keep unresolved material issues and required proof gaps visible; do not suppress them to
stop the loop.

## Acceptance criteria

No futile source repair for evidence-only concerns; missing mandatory evidence remains visible and
may require draft; verified evidence can resolve the gap without a source change. Actual defects
still trigger normal repair and fresh checks.

## Required regression coverage

Repeated blocked evidence request; mixed actionable and blocked items; changed prerequisite; missing
frozen install evidence with unchanged inputs; absent exact command; mixed defect and gap; failed
targeted check; unsafe command proposal; no-op and restart; budget exhaustion.

## Starting points

src/orchestrator/run-task-session-workflow.ts; run-task-session-review-repairs.ts; validation and
publication evidence. Verify the actual checkout and requirement IDs before editing; these are
investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
