# 04 — Persist and expose the original task baseline

Dependencies: 01.

## Problem

Current source hashes identify bytes but cannot reconstruct the original comparison; later
corrections lack the task baseline.

## Implementation

Capture the verified task-start Git base using existing ownership and preparation evidence before
implementation changes. Persist original baseline commit/tree and task/attempt association; keep it
distinct from latest target base, PR parent and current HEAD. Define conservative behavior for old
attempts with unavailable baseline. Do not fetch arbitrary objects from agent-provided refs or
mutate source checkout.

Record separately the original task base, the verified target revision(s) incorporated into the
candidate, the current target tip, and the previous correction/review parent. Preserve ancestry and
merge provenance sufficient to identify inherited changes and task-authored or merge-resolution
changes; do not assume the latest target tip was incorporated. Do not introduce new merge or
conflict-resolution behavior.

## Acceptance criteria

Original baseline remains unchanged across initial commit, feedback commits, additive target merges
and restart. Missing baseline is explicitly unavailable rather than replaced with current HEAD.

## Required regression coverage

New attempt, deliberate retry, existing task recovery, additive merge, missing object, cross-attempt
mismatch; original Git safety tests.

## Starting points

src/task-session/source-snapshot.ts; task execution records; workflow preparation and publication.
REQ-REC-001. Verify the actual checkout and requirement IDs before editing; these are investigation
leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
