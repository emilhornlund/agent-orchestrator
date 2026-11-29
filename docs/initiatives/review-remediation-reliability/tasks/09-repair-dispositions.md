# 09 — Support honest partial, blocked and disputed remediation dispositions

Dependencies: 08.

## Problem

Existing addressed/dismissed enum rejects honest blocked reports; addressed can hide incomplete
work.

## Implementation

Extend primary repair disposition contract to represent addressed, partial, unresolved, blocked,
disputed and verification-needed outcomes with per-item rationale, remaining work and evidence where
appropriate. Preserve stable IDs and exact coverage. Treat claims as advisory pending independent
verification. Adapt persistence/recovery and legacy parsing conservatively; distinguish malformed
result from an honest blocked report.

Persist the reason and relevant scope/source/evidence or environment identity for blocked and
verification-needed outcomes. Do not retry the same impossible correction solely because another
review ran or a new finding ID was assigned. Reconsider only when a relevant prerequisite or
evidence materially changes; continue repairing other actionable items within existing budgets.

## Acceptance criteria

A complete blocked report parses and retains all findings; partial never means fixed; a dispute
cannot clear a blocker by assertion. No-op work does not fabricate a commit or success.

## Required regression coverage

Repeated blocked finding with unchanged prerequisites; mixed blocked and actionable findings;
materially changed prerequisite; replay #786 blocked 30-item response; partial report;
duplicate/missing IDs; legacy dismissed; malformed response; unchanged source and restart.

## Starting points

src/task-session/implementation-review-result.ts; build-task-session-review-repair-prompt.ts;
run-task-session-review-repairs.ts. Verify the actual checkout and requirement IDs before editing;
these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
