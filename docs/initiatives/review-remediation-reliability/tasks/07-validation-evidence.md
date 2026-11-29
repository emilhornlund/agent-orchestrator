# 07 — Expose source-bound validation and constituent-command evidence

Dependencies: 04.

## Problem

Aggregate validation result omits relevant successful checks and exact commands; #786 repeated
frozen-install and standalone unit evidence gaps despite primary execution records.

## Implementation

Expose observed configured checks, constituent execution evidence when actually available, and
primary-session tool evidence with explicit trust, command, input/source identity, environment and
freshness. Prefer existing process artifacts and conservative adapters; do not infer constituent
success from shell parsing alone, or treat agent prose as authoritative execution. Define
equivalence and input-scoped reuse only where demonstrable; preserve failed tails and optional
skipped semantics. No new arbitrary execution here.

## Acceptance criteria

A reviewer can distinguish exact invocation, equivalent supporting evidence, stale/untrusted
evidence and absent proof. Frozen install evidence may be reused only when relevant dependency
inputs and environment match; coverage command is not falsely labelled as exact standalone test.
Secrets are redacted.

## Required regression coverage

Compound chain success/failure; earlier successful command with changed inputs; unchanged dependency
inputs; missing exact standalone invocation; malicious tool output; optional coverage; existing
failure-tail and recovery tests.

## Starting points

src/task-session/run-task-session-validation.ts; process artifacts; review prompt builder.
REQ-VAL-001–004. Verify the actual checkout and requirement IDs before editing; these are
investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
