# 16 — Centralize explicit PR readiness and draft reasons

Dependencies: 08, 11, 12, 14, 15.

## Problem

Initial and later readiness paths rely on review labels rather than typed material issues and
evidence; current and historical findings can be confused.

## Implementation

Create one deterministic readiness assessment with explicit reason codes and evidence identities,
shared by initial publication, feedback, CI and maintenance. Distinguish safe delivery from
readiness. Draft for failed/skipped/unknown configured checks, material unresolved issues,
outstanding actionable human requests or required evidence uncertainty; absent optional checks are
not failures. Honor existing CI promotion rules: pending CI alone cannot downgrade normal PR or
promote draft; exact-head complete passing CI is required where applicable. Do not auto-merge or
override explicit human decisions outside existing policy.

## Acceptance criteria

Normal PR possible with current passing configured checks and no material outstanding issue. Draft
reasons accurately disclose evidence gaps without labelling them code defects. Later verified
resolution clears stale blockers. All publication paths produce consistent reasons; Git and human
ownership unchanged.

## Required regression coverage

Matrix of configured/unconfigured checks, material/advisory/disputed findings, required vs optional
proof, human feedback, stale identity, pending/failing/passing CI, normal/draft creation, promotion
and restart.

## Starting points

src/orchestrator/initial-publication.ts; publish-card.ts; refresh-task-session-ci-outcome.ts;
verified-publication-decision.ts. REQ-VAL-005. Verify the actual checkout and requirement IDs before
editing; these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
