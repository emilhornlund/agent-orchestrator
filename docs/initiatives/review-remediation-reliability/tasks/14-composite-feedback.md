# 14 — Track individual actionable requests within composite reviews

Dependencies: 03, 10, 13.

## Problem

One review body can contain several asks, but a single disposition loses partial progress and later
vote supersession can retire still-applicable requests.

## Implementation

Represent stable sub-requests linked to original provider item and substantive revision, with source
text anchors and individual status/evidence. Classify conservatively; retain ambiguous requests for
review, avoid duplicate asks and preserve provider reply grouping. Separate vote supersession from
explicit withdrawal or replacement of an ask. Carry still-applicable unresolved asks forward and
invalidate affected proof when changed.

## Acceptance criteria

A four-ask review with three verified fixes retains exactly one outstanding ask; later additive
review does not discard it; explicitly withdrawn requests do not replay. Replies accurately
summarize partial outcomes without claiming success for the whole review.

## Required regression coverage

Composite body, separate inline and conversation items, repeated equivalent ask, additive review,
explicit withdrawal, edited body, partial completion, restart and legacy item migration.

## Starting points

src/task-session/feedback-ledger.ts; feedback classification and orchestration; GitHub reply
handling. REQ-HR-001–005. Verify the actual checkout and requirement IDs before editing; these are
investigation leads, not an exhaustive file list.

## Completion

Record tests and results in EVIDENCE.md, any specification clarification in DECISIONS.md, and task
status/next action in PROGRESS.md. Follow EXECUTION.md. Do not mark done on implementation alone.
