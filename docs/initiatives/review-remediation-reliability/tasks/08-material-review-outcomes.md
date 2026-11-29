# 08 — Introduce materiality-aware review outcomes

Dependencies: 02, 03, 05, 06, 07.

## Problem

Binary satisfied/unsatisfied and three blocker kinds collapse missing proof, optional improvements
and material defects into the same fail path.

## Implementation

Extend the review contract and parser with explicit material findings, verification gaps/uncertainty
and nonblocking advice; criteria assessments distinguish established unmet from insufficient
evidence. Require concrete source/contract anchors and impact for material findings. Keep a
compatibility projection for legacy readers until readiness migration; validate completeness and
reject contradictory states. Do not classify uncertainty as success.

Keep actionability distinct from materiality: a genuine defect may remain material even when the
current environment prevents its correction. Preserve the blocker and its reason; do not repeatedly
dispatch a source repair for unchanged non-actionable circumstances.

## Acceptance criteria

An observed defect or unmet mandatory requirement remains actionable; missing proof is represented
separately; optional preference cannot become a material blocker. Existing persisted results are
conservatively interpreted, not silently upgraded.

## Required regression coverage

Valid and invalid structured outcomes; legacy pass/fail; contradictory status; unverified mandatory
criterion; genuine regression and optional preference; missing evidence versus absent
implementation.

## Starting points

src/task-session/implementation-review-result.ts; build-task-session-review-prompt.ts; result
consumers. REQ-VAL-002/005. Verify the actual checkout and requirement IDs before editing; these are
investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
