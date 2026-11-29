# Autonomous execution

## Start

The operator has copied these prepared files into the repository. Inspect git status, branches and
remote before changing anything. Read root AGENTS.md, CONTRIBUTING.md, README.md,
docs/requirements.md, docs/specification.md, docs/workflow.md, docs/configuration.md,
docs/operations.md, docs/recovery.md, docs/local-container.md and relevant native skills. Verify the
actual checkout; do not overwrite unrelated changes or assume the latest remote equals the running
worker. Create or safely resume `fix/review-remediation-reliability` from the appropriate current
baseline. Commit the prepared initiative docs on that branch. Complete BASELINE.md before modifying
behavior. Do not stop after setup.

## Per task

Read PROGRESS.md, the next task and applicable instructions/specifications. Confirm dependencies,
mark in-progress, persist the next action before any risky or long operation. Reproduce the defect
or establish the missing behavior; implement the smallest complete change; add focused regression
tests (including negative paths); run relevant tests/static checks; inspect the diff; update
specifications/docs only as warranted; record actual evidence. Create one logical Conventional
Commit for each completed task (and separate commits for newly discovered related defects). Update
PROGRESS.md with commit identity, result and next task. A separate small progress checkpoint commit
is acceptable to avoid a self-referential commit hash. Do not mark done before acceptance criteria
and applicable tests pass. Do not skip ahead except when blocked by an external dependency; record
the blocker and select the next independent eligible task. Revisit blockers at checkpoints. No
routine operator approval.

Commit format: `type(scope): summary`, blank line, bullet points describing changes, blank line,
final sentence on overall impact. No AI attribution. Never commit directly to default branch,
force-push, merge, or overwrite unrelated work. Only one final initiative PR; E2E PRs are disposable
exceptions and never merged.

## Requirements and preservation

Treat requirements and specification as authoritative, retain IDs and traceability. If genuinely
ambiguous or contradictory, record exact wording, evidence, chosen minimal clarification and tests
in DECISIONS.md; update affected normative docs consistently. No weakening safety or converting
missing proof into success. Preserve primary session continuity, independent reviewers, exact source
identities, bounded accounting, restart-safe reservations, no-op handling, orchestrator-owned Git
and configured validation, human merge ownership, configuration and persisted state compatibility,
isolation and secret handling. Avoid model/variant or budget changes absent a separately justified
evidence-backed need; do not use them to manufacture pass rates. Read actual code before choosing
architecture; reuse existing stores and artifacts rather than parallel state systems. Keep each
intermediate commit coherent, with conservative backward-compatible behavior during schema
transitions.

Keep the implementation simple. Extend existing contracts, stores, operation journals and execution
paths wherever possible. Do not introduce generic frameworks, parallel state stores, new
orchestration subsystems, extra configuration knobs or abstraction layers without demonstrating a
concrete need that existing mechanisms cannot meet. Record any such exception in DECISIONS.md.

Distinguish clarification of ambiguous wording from an intentional behavioral change. Do not
reinterpret a clear requirement to accommodate a preferred design. Any behavioral change must be
within this initiative’s authorized scope, justified by investigation evidence, explicitly
documented in the affected normative requirements and specification, and covered by regression
tests. Preserve unrelated requirements.

## Phase gates

Every intermediate phase must remain deployable and internally consistent. Verify that legacy and
active persisted records remain recoverable, existing artifacts remain interpretable, and readiness
behavior remains conservative until all dependent consumers are integrated. Do not activate
partially wired contracts. Exercise compatibility and restart fixtures at each affected phase gate.

At each phase boundary run `yarn validate` and `yarn build`, record exact revision, commands and
exits. Run relevant deterministic integration tests and candidate local container smoke/real E2E at
meaningful checkpoints per QUALIFICATION.md. Rebuild with `yarn local up` (or actual configured
LOCAL_ENGINE override), observe `yarn local logs` and persistent evidence. Never disrupt an active
unrelated task; defer deployment/live qualification if safe isolation is unavailable. Fix relevant
regressions before continuing dependent work. Do not repeatedly redeploy or rerun expensive checks
without a reason; retain valid matching evidence.

## Resume and final delivery

After compaction/interruption read this file, ROADMAP.md, PROGRESS.md, DECISIONS.md, BASELINE.md,
EVIDENCE.md and current task. Reconcile Git commits, working tree, running service, active card/PR
and pending operations with recorded state before repeating any external mutation. A missing receipt
is not proof an operation did not happen. Continue autonomously until completion or no safe
executable work remains. Record external blockers without fabricating results. At the end, review
the whole branch, run final qualification and full validation/build, update docs, push normally and
create one final PR with task/commit summary, verification, specification changes and limitations.
If qualification is incomplete, disclose it and use draft as appropriate; never represent blocked
tasks as complete. Do not merge. No background execution is implied: a stopped OpenCode process
needs to be restarted by the operator unless an already configured local runner safely resumes it.
