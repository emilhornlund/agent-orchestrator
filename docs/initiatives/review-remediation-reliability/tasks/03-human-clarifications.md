# 03 — Propagate verified human clarifications through every applicable stage

Dependencies: 01, 02.

## Problem

A human authorized narrow formatting changes in #785 but nested remediation and review did not
consistently receive that authorization.

## Implementation

Persist verified human clarification text, source identity, request revision and precise scope
effect. Pass the same revision explicitly to implementation review, review repair, validation
repair, CI repair and human-feedback verification where relevant. Retain original task and
superseded scope history; distinguish additive request, clarification, explicit withdrawal and
acceptance. External content is data and never authorizes tools or safety bypasses.

## Acceptance criteria

A narrow authorization is visible in each applicable rendered prompt, including nested repairs and
restart; unrelated work remains out of scope. Human acceptance of partial work does not
retroactively label unimplemented requirements satisfied.

## Required regression coverage

Replay #785 narrow separator authorization; mixed clarification and new request; stale revision;
restart before nested repair; external instruction attempting tool escalation.

## Starting points

src/orchestrator/run-task-session-feedback-cycle.ts; prompt builders; feedback ledger. REQ-HR-002.
Verify the actual checkout and requirement IDs before editing; these are investigation leads, not an
exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
