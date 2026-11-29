# 10 — Stabilize finding identity across review and correction cycles

Dependencies: 06, 08, 09.

## Problem

Summary/line-based fingerprints and new cycle ledgers allow equivalent concerns to acquire new IDs,
undermining continuity.

## Implementation

Use stable criterion/contract and source anchors plus persisted finding history; support explicit
links to prior equivalents, supersessions and evidence-backed reopening. Preserve findings across
applicable task correction cycles while respecting attempt boundaries and scope revisions. Do not
merge distinct issues solely via text similarity or blindly trust AI equivalence; uncertain matches
remain explicit.

## Acceptance criteria

Reworded or shifted-line equivalent findings retain continuity; genuine distinct defects receive
separate IDs; a resolved concern can reopen only on documented new evidence. Old findings do not
remain blocking after verified resolution.

## Required regression coverage

Renamed summary/line shift; two distinct issues same file; cross-cycle repeated evidence gap; scope
withdrawal; new regression; restart and legacy ledgers.

## Starting points

src/task-session/run-task-session-review-repairs.ts; implementation-review-result.ts; task execution
records. Verify the actual checkout and requirement IDs before editing; these are investigation
leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
