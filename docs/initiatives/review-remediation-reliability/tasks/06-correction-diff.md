# 06 — Supply correction-specific diffs alongside cumulative changes

Dependencies: 04, 05.

## Problem

Full review needs both cumulative task context and what changed since prior review or
requested-changes parent to distinguish old omissions from newly introduced regressions.

## Implementation

Capture or reference the prior reviewed source and feedback parent using existing trusted
snapshot/artifact mechanisms. Provide a separately labelled correction comparison, identities, and
changed-path inventory alongside cumulative evidence. Do not approximate historical dirty snapshots
with HEAD; if unavailable disclose it. Preserve identity checks and ensure prompt size boundaries
and restart semantics.

Explicitly distinguish the latest correction from cumulative task-authored changes, upstream changes
incorporated since the previous review, and any merge-resolution changes. Record the comparison
endpoints and ancestry; do not label an upstream-only change as a remediation regression. If a
historical comparison is unavailable or ambiguous, retain uncertainty.

## Acceptance criteria

A reviewer can distinguish a new regression introduced by correction from an older issue discovered
later. Both comparisons reference the exact current candidate and correct historical identities;
clean post-commit verification still has meaningful correction evidence.

## Required regression coverage

Two dirty review rounds; prior committed feedback parent; no-op; commit with identical bytes;
additive maintenance; stale or missing prior snapshot; large artifact read.

## Starting points

src/task-session/run-task-session-review-repairs.ts; review prompt builders; feedback verification;
source snapshot and process artifacts. Verify the actual checkout and requirement IDs before
editing; these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
