# Verification evidence

## PR #281 review 6104384007 corrections

All four comments were read against reviewed revision `15d7837a72cc`. The regression cases
reproduced each behavior before its corresponding fix. Reassessing the comments on the combined
product revision `c9fbe52af493` confirmed the following:

- [`4732784257`](https://github.com/emilhornlund/agent-orchestrator/pull/281#discussion_r4732784257),
  `35aff11` (`REQ-HR-002` AC-05, `REQ-REC-001`). In `tests/task-scope.test.ts`, both resolved and
  outdated readbacks lost the verified inline exception before the fix. After classification,
  reconciliation and reopening the attempt store, a later repair now sees the original scope
  revision. The thread does not become pending. Linked, same-author withdrawal and replacement
  supersede scope; text edits and a return to old text alone cannot resurrect old proof. No
  authorization is inferred for older attempts that retained no verifiable source. The adjacent
  six-file feedback group passed 53 tests.
- [`4732784263`](https://github.com/emilhornlund/agent-orchestrator/pull/281#discussion_r4732784263),
  `2a424c9` (`REQ-HR-001` AC-05–06, `REQ-HR-003` AC-04).
  `tests/run-task-session-feedback-cycle-attachments.test.ts` reproduced the single prior review
  becoming `closed` after an unrelated same-author request. The fixed ledger retains both requests
  and restores the earlier unresolved revision from history if an older worker already retired it.
  Reviewing the actual reservation confirmed only the new request is scheduled. Existing
  linked-withdrawal and GitHub observation checks passed in the five-file, 42-test group.
- [`4732784267`](https://github.com/emilhornlund/agent-orchestrator/pull/281#discussion_r4732784267),
  `10c22f8` (`REQ-HR-005` AC-04, `REQ-HR-004` AC-02). The same test file reproduced a CLI-only proof
  being copied to two identical excerpts whose qualifier had changed to API-only. The new revision
  preserves IDs, clears dispositions and evidence, and invalidates the exact verification binding.
  The previous proof remains in history; the formatting-only control does not restart the request.
  The five-file classification, verification, and reply group passed 50 tests.
- [`4732784270`](https://github.com/emilhornlund/agent-orchestrator/pull/281#discussion_r4732784270),
  `c9fbe52` (`REQ-VAL-003` AC-01–03, AC-07; `REQ-REC-001` AC-04). In
  `tests/run-task-session-review-repairs.test.ts`, both the environment change and failed-to-passing
  check were wrongly suppressed before the fix. The reservation now pins the checked context from
  before the writer so a later gate cannot rewrite the prerequisite baseline. A later authorized
  review with identical source can dispatch one bounded repair on fresh applicable proof. Reworded
  evidence, a still-blocked verdict, and an unobserved result remain suppressed. Reopening a
  finished cycle consumes no further repair; old records are readable without optional observation
  fields. The four-file review, validation and recovery group passed 84 tests.

Runtime: `LOCAL_ENGINE=podman yarn local up` exited 0 in the existing isolated candidate checkout.
Container `07c743aaeea0`, image `f763257ae649a632d3d5c88ebe65077628937c05ffe7d1ea17e80a64218e81bb`,
ran `c9fbe52` with matching source, manifest, lockfile and build configuration hashes. Startup
verified one project's resources and polling. A network-disabled fixture container of that same
image ran the four regressions and adjacent paths through the compiled `CommandRunner`: 162 tests
across 12 files, then 16 selected real-Git feedback/CI handoff lifecycle cases (28 filtered).
Execution `da5eb11b-b89b-4c8a-8bb5-594f73f4d41c` exited 0, process tree stopped, and no PID-limit
events were observed. Log: `/tmp/opencode/review-reliability-6104384007-runtime-tests.log`. These
were controlled provider fixtures; no additional cards or PRs were created. The idle isolated worker
was stopped with volumes retained after verification.

The PR's verification summary records the final host `yarn validate`, `yarn build`, and current
GitHub check on the documented head.

## Expanded qualification: #280 validation investigation, 2026-11-29

- #280 changed only its disposable Markdown file relative to `1755cbea`. GitHub's Actions job for
  `e6a1ff6e1ac0` checked out merge ref `f640e8b2b0d1`; it has the same tree
  `82f2f4ae688e71c50c5d4e3bf2fabf1490ff549f` as the PR head. Its Ubuntu runner with Bubblewrap
  0.11.1 passed 3,321 tests, including all 44 lifecycle cases.
- The isolated local worker recorded nonzero exits for the same configured command. Executions
  `35f39560-8494-44e5-b91c-542e11568bfa` and `51102dde-a7ec-4b59-9cba-92eb71aa7dc8` failed before
  the expected CI correction was observed in the `ciReviewRecovery=unknown` fixture. Execution
  `760dbd56-eaa1-46db-8478-15cfcafe1c9b` shows `spawn git EAGAIN` in the same lifecycle cases and
  failures to spawn Vitest workers. Execution `b787a757-c5f2-4c79-b9db-31fa00255dc1` has additional
  Git and Node `EAGAIN` failures. The two assertion-only runs retained no fixture health trace, so
  their exact failed spawn or checkpoint cannot be distinguished retrospectively.
- A clean detached copy of `e6a1ff6e1ac0` ran the exact `unknown` case through the deployed
  `CommandRunner` in image `a63743180f38`, with Podman CPU, memory, PID and namespace settings
  matched. The case passed alone (one pass, 43 skipped, 89 PID slots at peak and zero PID limit
  events). The full configured command also exited 0 in a fresh container, but accumulated 930
  zombie children (916 Git) under the validation namespace's Node PID 1 at one sample and reached at
  least 1,606 of 2,048 PID slots. When an intermediate parent exits, the namespace init adopts its
  children. The Node supervisor waits for its own payload but does not reap these adoptees after
  they exit. This explains how local validation can lose Git dispatches even when the exact source
  and individual test are sound. No production credentials, volumes or provider mutations were
  needed for the replay.

- The regression fixture keeps a real managed command alive while a detached grandchild is adopted
  by namespace PID 1 and exits. It failed on `a27e912` with the old supervisor. It passed with the
  new init alongside 66 existing tests for cancellation, payload status, writable isolation,
  restart, and containment across all command families. `yarn build` exited 0.
- With the corrected supervisor and the same 2,048 PID limit, the exact detached #280 tree passed
  `yarn build && yarn format:check && yarn validate` (3,321 tests, including all 44 lifecycle cases;
  execution `676f8930-24fa-4ee3-a932-44688a27bd12`, 408,161 ms). Peak PID use was 174; no limit
  events or accumulated zombies were observed. Summary:
  `/tmp/opencode/review-reliability-280-podman-reaping-comparison.log`.
- `LOCAL_ENGINE=podman yarn local up` exited 0 on `ac8ee5ad29176`; container `9e3649f2f185`, image
  `c7f98abcc77e5f0dd5cf954d7f028d0957c8166ca23f9a5923d255ca88957e67`. Supervisor, dispatch, review,
  recovery, manifest, lockfile and build config hashes matched the detached checkout. Startup
  confirmed one project and the existing 15-second poll. The Klurigo service was unaffected.
- Integrated product and tests `37f50e6a9798`: `yarn validate` and `yarn build` each exited 0 (3,374
  tests across 204 files), log `/tmp/opencode/review-reliability-37f50e6-verified-gate.log`. The
  added multi-finding fixture uses three source snapshots and two repairs for two material IDs; the
  second repair receives only the outstanding ID, and reopening the store dispatches nothing. The
  focused seven-file review and recovery replay passed 66 tests.

## Expanded live qualification: checklist, 2026-11-29

- [KDch6oGE](https://trello.com/c/KDch6oGE), card `6b0c5da1ad3c7f96d1413507`, attempt
  `65be6fe2-522c-4af4-82d5-32fc2062af1b`, primary `ses_dd7b20aceffesJMuEhaVWT25Kb`. The worker at
  `ac8ee5a` claimed at 17:15:22Z. Setup exited 0 (954 ms); planning and plan review took about 40 s;
  implementation took 7m41s including its own check activity. The separately configured validation
  passed in 414,618 ms (`fba01403-8213-4c54-8c23-c679b9fa006b`); coverage was unconfigured.
  Independent review took 28 s and passed on the first pass with zero blockers, gaps, or review
  repairs.
- [PR #282](https://github.com/emilhornlund/agent-orchestrator/pull/282) opened normal at 17:33:00Z
  on `d6a770d1fea433ac4885fcb13e55b328de26a45a`, reusing identical local quality evidence. It
  changed only the requested Markdown file. The card entered Human Review after publication
  verification.
- Graceful `LOCAL_ENGINE=podman yarn local restart` during pending CI (17:35:29Z) reacquired owner
  generation 2. The attempt, primary session, PR, and head remained identical. One create, one push,
  two Trello moves, and one Trello comment kept one verified dispatch each. The normal PR did not
  downgrade while CI was pending. The intent/readback is in the isolated checklist journal.
- A distinct human reviewer submitted requested-changes review `6104001626` (two body asks), inline
  `4732429965`, and conversation comment `7259822760`. The worker observed feedback at 17:36:33Z,
  while the initial head's CI was still underway. GitHub recorded the bot converting the PR to draft
  at 17:37:16Z; the disclosed reason was outstanding human requests. One remediation writer handled
  the three provider items, producing changed source after 35 s. The initial head's
  [Validate](https://github.com/emilhornlund/agent-orchestrator/actions/runs/46290221754/job/141431912771)
  passed at 17:39:31Z during the correction. Its result could not qualify the next head.
- Correction validation exited 0 in 375,492 ms (`19d494c6-0a7b-42c0-b34b-731d308804ab`). Review
  passed with zero material findings, required gaps, or review repairs. The rendered prompt in
  independent session `ses_dd7979588ffe5FHePsHbRIaxtz` contained separate cumulative and correction
  comparisons, bound to original `1755cbea` and prior published `d6a770d1` respectively. The
  retained comparison artifact is
  `sha256:99410cc317fcf4c916f4ccc1a0707f79a601db0742e0883082078b572840a1fa`.
- Pushed `95f9af4faf877f4114f6cd53546ac9f2d9fbc13b` at 17:45:59Z. The live diff and evidence verify
  all four asks, including preservation of the other original bullet and the exact inline override.
  One reply per provider item was verified (`7259958505`, `4732467772`, `7259960067`). The journal
  has one PR creation and two distinct push receipts. Trello returned to Human Review at 17:46:12Z;
  the corrected head stayed draft while its own CI was pending.
- [Corrected-head Validate](https://github.com/emilhornlund/agent-orchestrator/actions/runs/46291425540/job/141435668177)
  passed at 17:54:34Z. GitHub's timeline records bot `ready_for_review` at 17:55:14Z; the worker
  independently recorded CI passed for `95f9af4` at 17:55:17Z. No human approval or manual ready
  action was used. PR #282 closed unmerged at 17:55:35Z. Trello reached Backlog, terminal sync
  `verified`, cleanup `removed`, and both slot fields empty before the card was archived and the
  next owned case became Ready.

## Expanded live qualification: reducer fixture, 2026-11-29

- [hwIhJnIL](https://trello.com/c/hwIhJnIL), card `6b0c67396a80ace3fb62d154`, attempt
  `1a87c319-69bd-4ac2-8699-b4436a634d64`, primary `ses_dd78c79b4ffeYwzZRd98NDIw2B`; separate task on
  the same candidate and target base. Claimed at 17:56:24Z after #282's slot release and archive.
  Setup exited 0 (888 ms), planning and plan review took 56 s, and implementation took 9m31s
  including its own check activity.
- The single disposable Vitest file implements a pure last-observation summary with unique IDs
  sorted by default string order. Five tests cover empty input, duplicate IDs changing both ways,
  default string ordering, preservation of input, and frozen values. Configured validation exited 0
  in 381,105 ms (`52744225-6c2f-4db2-ba42-52318890c6bb`); coverage was skipped as unconfigured.
  Independent review passed after 25 s with zero material blockers, required gaps, or repairs. The
  preparation checkpoint reused matching local quality evidence.
- [PR #283](https://github.com/emilhornlund/agent-orchestrator/pull/283) opened normal at 18:15:22Z
  on `d5c5dc54eba8d7d607e2e29b55ac5ed72b37d4c3`. The local command ran the five new tests within its
  199-file suite. The card moved to Human Review after verified publication. Exact-head
  [Validate](https://github.com/emilhornlund/agent-orchestrator/actions/runs/46294184533/job/141444300524)
  passed at 18:22:27Z; the PR remained normal. One push and one PR creation were each dispatched and
  verified once. No feedback was submitted for this independent initial-publication case.
- PR #283 closed unmerged at 18:23:23Z. The worker verified GitHub closure and Trello Backlog at
  18:23:35Z, completed resource cleanup, and released the slot before archive. Ready, Working, and
  Human Review returned zero cards; only initiative PR #281 remained open. The isolated worker
  stopped via `LOCAL_ENGINE=podman yarn local down` (exit 0) with volumes retained. Klurigo worker
  `139fd859d270` retained its previous start time and stayed running.

## Final candidate and deterministic gate, 2026-11-29

- Product revision `0b0feb5`: `yarn validate` exit 0 (204 files, 3371 tests) and `yarn build`
  exit 0. Full log: `/tmp/opencode/review-reliability-0b0feb5-final-validate.log`. The focused
  replay of feedback dispatch, PR readback and recovery passed 93 tests. The full suite also covers
  oversized OpenCode prompts, lost results, exact-head CI and terminal task outcomes in controlled
  fixtures.
- Isolated candidate `65890c9c6ae5`, image `a63743180f38`, was rebuilt from `0b0feb5` with
  `yarn local up` exit 0. Recovery/readback/scope source hashes match the detached checkout. At
  15:37:57Z it recovered original trusted feedback commit `70502fef8d2e` on #280 and resumed the
  existing operation. Publication and replies require exact Git and GitHub readback.
- Recovered round: candidate logged that `70502fef8d2e` was already pushed; two push receipts
  remained (initial and first correction), with no repeat. At 15:46:03Z the card returned to Human
  Review with exact-head CI and passing fresh local validation. The two review-body asks and the
  conversation request were verified; the original inline replacement remained unresolved rather
  than falsely reported as fixed. The first review summary reply is `7258359759`.
- Second request `6103601819` on `70502fef8d2e` explicitly replaced the original introductory
  sentence. The final candidate's independent source review marked the task criterion satisfied with
  **zero material findings**. It retained one required validation-evidence gap after the target
  repository's integration test failed and stopped at **zero** source repairs. Independent
  verification of the actual requested correction returned `verified-fixed` on the prepared source;
  publication/CI readback follows.
- The second round published `e6a1ff6e1ac0f131138c08ad5adf4a7ff000733a` to the same #280 branch and
  returned to Human Review at 16:03:31Z. GitHub's diff contains the replacement sentence and both
  earlier Evidence sentences. The ledger records `verified-fixed` and published reply `7258591662`.
  Exactly three push receipts exist: initial, first correction, and second correction. The old
  inline request became outdated and inactive, not falsely verified or programmatically resolved.
  The current PR remained draft with failed local validation and the explicitly disclosed
  required-verification gap. Exact-head GitHub Actions
  [Validate](https://github.com/emilhornlund/agent-orchestrator/actions/runs/46281817944/job/141405492188)
  subsequently passed. That did not replace the recorded failed local invocation.
- Cleanup: #280 was closed unmerged at 16:12:45Z after exact-head CI, all replies and the idle queue
  were verified. The worker confirmed `closed-unmerged`, terminal sync `verified`, resource cleanup
  `removed`, and no active event. Trello returned the card to Backlog before it was archived.
  `yarn local down` stopped the isolated candidate while the original Klurigo worker remained
  running. Qualification volumes and logs are retained.

## Task 18, live regression follow-up (2026-11-29)

Phase 5 passed `yarn validate` and `yarn build` on `d46d674` (203 files, 3369 tests). On live #280
the first correction initially restored the old introductory sentence during review repair. The
candidate verified the two body asks and the PR comment but left the inline request unresolved. The
next review described an actual local verification gap and stopped without further source repairs
(`verification-required`, 1/3 used). The journaled push of
`70502fef8d2ecd7afddc5774ef8220ce94492e3c` was accepted at 15:24:16Z, but the immediately following
PR identity check did not yet observe that head. The task remained owned in publication. Follow-up
commits fix narrow scope precedence and the stale PR readback / exact accepted-push recovery; final
live readback is pending.

## Task 17, 2026-11-29

Candidate based on `463fa75`: readiness and real-Git maintenance tests passed (23), plus typecheck
and ESLint. Prepared maintenance with unconfigured validation retains skipped local validation and
passing overall evidence. It is still draft while awaiting current CI. Configured failures and
unavailable review remain uncertain.

Phase 5 gate on `da2736b` failed one conservative compatibility case: a retained negative label
without a corresponding finding/gap must not qualify readiness. The focused exact-case
initial-publication fixture and typed readiness tests passed after restoring review uncertainty for
that contradictory input. Full phase gate rerun follows.

## Task 16, 2026-11-29

Phase 4 gate on `4d9b537`: `yarn validate` exit 0 (202 files, 3366 tests) and build exit 0. Live
#280 classified the body as two separate asks, retained the inline parent review ID and general
request, and edited the requested source. The first follow-up implementation review reported a
conflict with the earlier exact introductory sentence; retain this as an observed
scope-interpretation defect for final qualification.

Task 16 focused readiness/publication tests passed (83 tests), with typecheck and ESLint passing.
The matrix distinguishes optional quality, required proof gaps, current human requests and stale or
pending CI. The larger initial-publication/CI command hit its tool timeout and its results are not
counted; full Phase 5 qualification follows.

## Task 15, 2026-11-29

Candidate based on `7dd5625`: 44 focused feedback, store and reply tests passed; typecheck passed.
The binding test preserves identical request/evidence across status changes, invalidates a
substantive edit, and records contradictory independent dispositions as uncertain. Actual Phase 4
gate and candidate feedback qualification follow.

Phase 4 gate at `5f9ebda`: build passed; the full suite revealed three dispatch fixtures missing the
new ancestry read. All dispatch cases passed after adding their known parent/candidate
relationships. Candidate `de68d12a9e52` restarted over the same idle #280 attempt, then observed
review `6103412417` with inline `4731883887` and PR comment `7257716586`. It dispatched one real
correction with three provider items and produced changed source. Verification is pending.

## Task 14, 2026-11-29

Candidate based on `7d84e32`: 49 focused feedback, classification, ledger and verification tests
passed, plus typecheck. A four-ask fixture verifies three fixes, keeps exactly one outstanding ask,
and groups the report under the original provider ID. Literal source anchors and active inventory
prevent an ordinary vote from silently discarding a still-present request.

## Task 13, 2026-11-29

Phase 3 gate at `8296a54`: `yarn validate` and `yarn build` exit 0 (201 files, 3364 tests). Phase 2
live #280 reached Human Review with `Validate` passing on `e00267bf187f`. Task 13 passed 117 focused
GitHub, classification and feedback-cycle tests and typecheck. The reviewed REST/thread fixture
preserves the original commit, reply and parent review IDs, and exact comment dates.

## Task 12, 2026-11-29

The candidate based on `ae399c1` filters source work and retains the full verdict separately in the
reserved prompt artifact. Focused repair, provenance and review tests cover no dispatch for a
required evidence gap, restart without extra attempts, and exact verification without running
arbitrary commands. Phase 3 full gate follows this commit.

## Task 11, 2026-11-29

On `0b4babb` plus task 11 changes, 39 focused repair/routing/evidence tests and typecheck passed. A
supported source-identical dispute uses one independent decision and one original repair across
restart; a legacy dismissal alone still ends without another assessment. Exact observed proof can
resolve unlinked check gaps using the deterministic adapter wired in task 12.

## Task 10, 2026-11-29

On `e799739` plus task 10 changes: 85 scope-compatible review, repair and persistence tests passed;
typecheck passed. The new anchor test keeps the same ID across cycle name and line shifts while
distinguishing two constructs in the same file. Legacy fingerprints remain unchanged.

## Task 09, 2026-11-29

The repair parser accepts a complete 30-item blocked/partial report and rejects omissions and
duplicate IDs. The record carries the status, prerequisite, remaining work and scope/source
identity. Bounded routing using these facts is task 12. Focused verification passed: 56 prompt,
parser, and repair tests, `yarn typecheck`, and ESLint.

Phase 2 actual initial publication:
[#280](https://github.com/emilhornlund/agent-orchestrator/pull/280) was created **normal** on
`e00267bf187f5ba9f94b55792ad362c8047434fe` at 14:24:49Z after real local validation and first review
passed. Card [o8K1Ys6P](https://trello.com/c/o8K1Ys6P), attempt
`14060612-dbdf-49b3-bf75-1a408932ff77`, primary session `ses_dd8581028ffe4qSUrTzYmLCvX3`, target
base `1755cbea0476ad25a0af2cf7ec7a4be4a9c76a4f`, candidate worker `5ee0a9a37dec`.

## Task 08, 2026-11-29

Phase 2 gate at `adbb457`: `yarn validate` and `yarn build` exit 0 (200 test files, 3357 tests).
Full log: `/tmp/opencode/review-reliability-adbb457-phase-2-validate.log`. Real candidate `b793bcd`
passed configured validation and the first scoped independent review on
[o8K1Ys6P](https://trello.com/c/o8K1Ys6P); publication readback follows. Task 08 candidate passed 83
focused parser, review, repair and publication-summary tests, typecheck and focused ESLint.

## Task 07, 2026-11-29

Candidate based on `13c6ead`: 81 focused evidence, validation, repair and store tests passed, and
`yarn typecheck` passed. The strict reservation schema accepts the newly optional process and
environment identities across restart. Tool results from another session, arbitrary text, and a
compound command never become exact execution evidence. Reuse is conservative: identical command,
source and environment identities are required; no inferred package-manager input equivalence.

Phase 2 gate at `b793bcd`: `yarn build` passed; `yarn validate` found five resumed-preparation cases
whose Git fixture provided no exact commit/tree lookup. After furnishing the same Git identities
needed by production, all nine affected preparation/scheduling tests passed. Full gate rerun
required. Candidate image `fe2b8a221939` at `b793bcd` started and polled the isolated board; source
and dependency hashes matched. The actual Trello card [o8K1Ys6P](https://trello.com/c/o8K1Ys6P) was
claimed with successful setup, planning and plan review. Publication qualification is in progress.

## Task 06, 2026-11-29

Candidate based on `8cee4e2`: 43 focused tests and `yarn typecheck` passed. The real Git fixture
compares two dirty snapshots after reopening the store, rejects a missing exact prior snapshot,
recognizes unchanged bytes across commit, retains a parent comparison with large evidence, and keeps
cumulative, inherited and correction context separate.

## Task 05, 2026-11-29

Candidate based on `16bb87e`: 43 focused scope, review, maintenance review and feedback verification
tests passed; `yarn typecheck` passed. The real Git fixture verifies clean committed and dirty
candidate comparisons, staged rename, untracked evidence, a large readable artifact, exact-source
rejection after edits, and exclusion of inherited upstream changes only in the attributed view.

## Task 04, 2026-11-29

Phase 1 gate, `22d5bc0`: `yarn validate` exit 0 (199 files, 3354 tests), `yarn build` exit 0.
Validation: `/tmp/opencode/review-reliability-22d5bc0-phase-1-validate.log`.

Task 04 on `22d5bc0`: `yarn typecheck` and focused ESLint exit 0. Three targeted real-Git tests
passed (baseline including unincorporated target, merge and missing object; normal published
lifecycle; maintenance lifecycle). Other selected cases were filtered, not counted as passed. Log:
`/tmp/opencode/review-reliability-task04-focused.log`.

## Task 03, 2026-11-29

Task 03 candidate based on `ffb98c1`: focused scope, feedback classification, nested prompt,
implementation review and feedback-cycle tests passed (5 files, 62 tests); `yarn typecheck` passed.
The real RunStore fixture replays a narrow separator exception with an additive request and a
partial acceptance, verifies identical nested repair input after reopening, and excludes an edited
body with stale provenance. All applicable prompt builders use the shared ledger view.

Phase 1 gate at `0dddddb`: build passed; `yarn validate` exposed 36 lifecycle fixtures returning the
obsolete `REQ-1` review protocol for a claim that now supplies authoritative scope. Adapted the
simulated reviewer to echo the requested scope revision and criterion, leaving its verdicts and
workflow assertions intact. Three focused normal-PR, changed prepared review, and target-sync
lifecycle cases passed after that correction. Full gate rerun required at the new revision.

## Task 02, 2026-11-29

On the task 02 candidate based on `3b0a9aa`, 7 focused scope, planning, plan-review,
implementation-review, maintenance-review and parser files passed (83 tests), and `yarn typecheck`
passed. Tests show a SQLite alternative passes despite Redis advice, while rejected data loss, an
unmet original criterion and an invented plan ID remain distinct. Archived reviews retain their
existing wire contract; new scope-aware results require the exact revision and criterion.

## Task 01, 2026-11-29

On the task 01 candidate based on `045c9a2`, the focused task scope, execution store, mocked
lifecycle and project authority suite passed (19 tests). `yarn typecheck` and focused ESLint passed.
The scope fixture reopens the real attempt store, retains the original despite a subsequent card
edit, and rejects unsupported provenance, wrong attempts, and wrong scope revisions. Production
captures the verified Ready observation before dispatching the claim, including the
acknowledged-move recovery boundary. No live claim was made for task 01. Baseline identity: see
`BASELINE.md`.

For each entry record ID, task/phase, timestamp, exact source revision and candidate/image identity,
command/scenario, exit/observed outcome, relevant source/check/head identities, sanitized evidence
location, and limitations. For live tests include card URL, attempt/session IDs, PR URL, initial
draft reason, relevant feedback/CI transitions, and cleanup confirmation. Use stable references to
local retained logs/artifacts; do not commit raw private logs, credentials or provider payloads.
Distinguish mocked integration, real Git fixtures, container smoke and real-provider E2E. Do not
infer pass from missing output or an agent claim.
