# 18 — Add comprehensive lifecycle regression coverage and qualify the initiative

Dependencies: 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13, 14, 15, 16, 17.

## Problem

Individual unit tests do not establish end-to-end convergence, compatibility or safe recovery across
the refactored paths.

## Implementation

Extend real-Git/stateful-provider lifecycle fixtures and replay retained #783/#785/#786 failure
families using sanitized evidence or minimal reproducible fixtures. Exercise recovery boundaries,
actual local candidate container and real isolated Trello/GitHub cards as described in
QUALIFICATION.md. Run full validation, build, review aggregate changes and document requirement
coverage and limitations. Fix related regressions in separate commits; avoid unrelated expansion.

Perform a final independent assessment of the complete branch against the original investigation,
using actual regression and live evidence rather than the implementation checklist alone. Record
each original problem as resolved, partially resolved, unresolved or unverified, with supporting
evidence: consistent acceptance scope; cumulative and correction context; proportionate materiality
classification; bounded actionable remediation and dispute handling; per-request human-feedback
verification; deterministic draft/readiness decisions. Report remaining gaps honestly and fix
relevant reproducible regressions before final delivery. Do not require a particular stochastic AI
pass rate or claim live qualification from fixtures alone.

## Acceptance criteria

All applicable deterministic regressions pass; final candidate build and live scenarios have
recorded outcomes. Every task has traceable evidence and no known introduced regression; unresolved
external blockers are explicitly disclosed. One final implementation PR, no merges.

## Required regression coverage

See QUALIFICATION.md for full matrix; include prior oversized prompt, lost result and pre-push
recovery, exact-head CI, no-op, composite feedback, and legacy persisted state.

## Starting points

Existing integration/lifecycle tests, docs requirements/specification, local container launcher.
REQ-REC-001–005 and all initiative requirements. Verify the actual checkout and requirement IDs
before editing; these are investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
