# 05 — Supply cumulative task diffs to independent reviewers

Dependencies: 04.

## Problem

Review prompt uses staged/unstaged/untracked overlays; committed task changes disappear and
prepared-head feedback verification can see an empty diff.

## Implementation

Build a source-bound cumulative task comparison from original baseline through the current
candidate, including committed, staged, unstaged and eligible untracked changes; explicitly
distinguish task changes from target-only changes after additive merges using verified ancestry and
comparison semantics. Keep path inventory and evidence available under existing artifact/read-only
mechanisms; bound prompts and preserve complete accessible evidence or disclose omissions. Wire into
implementation, feedback and maintenance reviewers.

Provide separately labelled original-baseline-to-candidate and task-attributed comparisons, with
incorporated target revisions and inherited upstream changes identified. Preserve task-authored
changes, including any existing merge-resolution changes that affect the candidate. A naive
original-base diff or comparison against an unincorporated target tip is insufficient for task
attribution. Where attribution cannot be established, disclose the ambiguity rather than excluding
potentially relevant changes.

## Acceptance criteria

Earlier committed task changes remain inspectable after later corrections and on clean prepared
commits. Target-only changes are distinguishable; no arbitrary stale or missing comparison is
described as complete. No new Git access is granted to agents.

## Required regression coverage

Include a target branch advancing without incorporation, an additive merge with overlapping edits,
and any supported merge-resolution changes; verify that upstream-only edits are not attributed to
the task. Real Git fixture: initial commit then correction; staged/unstaged/untracked;
deletion/rename; clean candidate; target merge; large diff; missing baseline; source changes during
capture.

## Starting points

src/task-session/run-task-session-review.ts; run-task-session-feedback-verification.ts;
run-pr-maintenance-review.ts; existing artifact mechanism. Verify the actual checkout and
requirement IDs before editing; these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
