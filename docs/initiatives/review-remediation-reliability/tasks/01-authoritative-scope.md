# 01 — Introduce a shared authoritative task-scope contract

Dependencies: None (baseline checkpoint required).

## Problem

Stages independently interpret card text, repository contracts and human requests; a generated plan
ID is not proof of authorized scope.

## Implementation

Define a small versioned, persisted scope representation using existing task ownership and storage
conventions. Preserve original card text/identity and evidence-backed mandatory criteria; each
criterion carries a stable identity and provenance (card passage, applicable repository contract, or
verified human clarification). Distinguish derived interpretations from authoritative text. Keep
optional advice separate. Bind scope revisions to attempt identity; handle old active records
conservatively without inventing scope. Introduce the contract and adapters without changing review
policy in this task.

## Acceptance criteria

The same original requirements are available to all consumers; no generated criterion becomes
mandatory solely because it exists in a plan. Original evidence and revision survive restart. Legacy
records can be read or explicitly reconciled without data loss.

## Required regression coverage

Round-trip and restart; unsupported criterion provenance; missing/legacy scope; cross-attempt or
stale revision rejection; unchanged existing workflow tests.

## Starting points

src/task-session/task-plan.ts; task execution records and stores; planning and prompt builders.
REQ-IMP-003, REQ-VAL-002. Verify the actual checkout and requirement IDs before editing; these are
investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
