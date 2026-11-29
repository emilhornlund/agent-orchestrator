# 17 — Correct optional-check handling during PR maintenance

Dependencies: 16.

## Problem

Maintenance currently demands validation.status === passed even when no validation is configured and
skipped is correct.

## Implementation

Use centralized readiness assessment in additive maintenance checkpoint and continuation paths.
Distinguish skipped-unconfigured from configured skip/failure/unknown. Preserve current source
identity, maintenance ancestry and safety checks; do not change unrelated maintenance policies.

## Acceptance criteria

A clean maintenance candidate with optional validation/coverage absent can become ready when other
requirements pass; configured skipped checks still require draft. No force-push or stale evidence
acceptance.

## Required regression coverage

Unconfigured validation/coverage; configured skipped/fail; passing checks; additive target merge,
recovery and CI readiness; existing maintenance regression suite.

## Starting points

src/orchestrator/maintain-outdated-pr.ts; centralized readiness. REQ-VAL-005. Verify the actual
checkout and requirement IDs before editing; these are investigation leads, not an exhaustive file
list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
