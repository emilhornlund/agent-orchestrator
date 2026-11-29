# 13 — Preserve complete GitHub feedback provenance

Dependencies: 03.

## Problem

Inline feedback retains location but loses parent review ID and exact timestamps, making edits and
grouping harder to reconcile.

## Implementation

Retain available provider review/comment/thread identities, parent review ID, author,
original/current commit and line, diff hunk, creation/update timestamps, resolved/outdated state,
body and request revision. Preserve missing fields as unavailable; maintain paginated inventory and
existing bot filtering. Migrate ledger safely and bind collected feedback to observed head.

## Acceptance criteria

Every available provider field survives collection, persistence and prompt generation; missing
metadata does not get invented. Existing reply targets remain correct.

## Required regression coverage

Multiple inline comments and replies, edits, outdated lines, pagination failure, missing timestamps,
legacy records and head race.

## Starting points

src/github/github-client.ts; src/orchestrator/run-task-session-feedback-cycle.ts;
src/task-session/feedback-ledger.ts. REQ-HR-001. Verify the actual checkout and requirement IDs
before editing; these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
