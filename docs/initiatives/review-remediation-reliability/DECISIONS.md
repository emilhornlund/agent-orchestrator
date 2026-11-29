# Decisions

## D03 — Scope clarifications use classified GitHub evidence

In #785 the scope was refined by explicit human review text, then omitted from nested repair. Rather
than adding a second feedback store, task 03 binds typed scope effects to literal excerpts in the
existing ledger. A later vote need not rescind a narrow clarification; explicit revision-bound
withdrawal can. Preserve the original Trello text and use acceptance only as a scope decision, never
as source proof. This clarifies `REQ-HR-002` without widening tools or changing CI.

## D01 — Literal task scope (task 01, 2026-11-29)

The claim now retains one literal criterion, `CARD`, with provenance pointing to the original card
description or, for a terse card, its title. The criterion is a reference to authoritative wording,
not a claim that every sentence is mandatory. We rejected auto-promoting extracted plan items and
splitting Markdown heuristically: neither establishes which text is a requirement. Applicable
repository contracts remain assessable as material findings. Verified human scope effects are a
later task. This clarifies `REQ-IMP-003`/`REQ-VAL-002`; no review verdict or publication policy
changes in task 01. The canonical attempt store fences ownership and supplies restart durability
without a parallel store. Explicit missing scope remains readable for legacy attempts.

For each meaningful decision record ID/date/task, problem and observed evidence, alternatives,
chosen minimal change, requirement IDs and exact clarification if applicable, compatibility/safety
implications, and regression coverage. Record unresolved ambiguities separately. Never silently
redefine requirements to make tests pass.
