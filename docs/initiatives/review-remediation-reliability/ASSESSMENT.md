# Qualification assessment

The initial smoke [#280](https://github.com/emilhornlund/agent-orchestrator/pull/280) used
intermediate builds through `0b0feb5`. Expanded qualification uses `ac8ee5a`, the PID reaping fix,
on the same isolated Podman stack. The managed source in both runs is `main` at `1755cbea` plus the
individual task changes. [EVIDENCE.md](EVIDENCE.md) retains exact identities, timings, model
outcomes and replays; [PROGRESS.md](PROGRESS.md) retains the implementation trace.

## Original problem areas

- **Scope disagreement — verified for the tested cases.** The scope fixture accepts an alternate
  implementation and rejects invented plan IDs. A conflict in #280 exposed the need for explicit
  precedence. Its second correction and #282's inline request exercised a narrow replacement of an
  original literal without losing other requirements.
- **Missing comparison context — verified in live feedback and real Git fixtures.** #282's
  independent correction review had separate comparisons bound to the original tree and prior PR
  head. The fixtures additionally cover committed work, staged renames, untracked changes, two dirty
  snapshots, inherited target changes and unavailable evidence.
- **Evidence confused with defects — verified live.** In its last round #280 had a real local
  validation failure and one required verification gap, but no material finding. It stopped with
  `verification-required` and no source repair. Green Actions did not replace the failed local run.
  The process leak investigation and its matched Podman replay are in [EVIDENCE.md](EVIDENCE.md).
- **Remediation convergence — verified with controlled fixtures.** The multi-finding fixture
  preserves two material IDs through two partial edits, passes on the third exact snapshot, and
  reopens the store without replay. Other fixtures cover grounded disputes, unsupported dismissal, a
  new regression, a no-op, and exhausted budgets. Multi-finding convergence is not inferred from a
  live card that happened to pass its first review.
- **Incomplete human feedback — improved in the observed live rounds.** #280 verified 3/4 initial
  asks and disclosed the unresolved inline change, then verified its explicit replacement in the
  second round. #282 verified 4/4 across body, inline and conversation, with one reply per provider
  item. The controlled suite adds edit, withdrawal and concurrent observation cases.
- **Draft readiness — verified live and in fixtures.** #280 stayed draft with a failed configured
  check and verification gap despite exact-head CI. #282 opened normal, converted to draft for
  outstanding human requests, stayed draft while its corrected head's CI was pending, then promoted
  after exact-head CI, passing local validation and all four verified fixes. Additive maintenance
  with optional checks and external-head races are covered in controlled fixtures.

## Observed outcomes

| Cohort                      | First review on initial tasks | Initial eventual passes | Latest passing review across all cycles |
| --------------------------- | ----------------------------- | ----------------------- | --------------------------------------- |
| Historical investigation    | 0/4                           | 1/4                     | 2/12                                    |
| Rebuilt candidate #282/#283 | 2/2                           | 2/2                     | 3/3                                     |
| Including early #280 smoke  | 3/3                           | 3/3                     | 4/6                                     |

Each initial or human-feedback round counts once in the last column, using the latest independent
verdict. Both #280 correction rounds stayed nonpassing because required local evidence was missing,
including its last round with verified source. Historical review repairs changed source in 30 of 31
completed attempts; 128 newly assigned blocker IDs across 30 follow-ups did not mean 128 distinct
defects. The new live cases used zero validation, source-review, or CI repair attempts, so there is
no current live source-review repair change rate (0/0). #282's one human-feedback writer changed
source and satisfied 4/4 asks. The controlled multi-finding case used 2/3 review repairs with two
changes and no no-op; separate fixtures exercise no-op and exhaustion. These small, selected cohorts
are not a statistical comparison or a model pass-rate target.

## Recovery and limits

On #280 the first feedback push was accepted before PR lookup saw the head. The worker recovered the
original receipt and verified the commit in Git and GitHub without another push. On #282 a graceful
restart while CI was pending reacquired ownership of the same attempt, PR, head and primary session,
preserving all initial journal receipts. Later feedback was incorporated on that same PR. Abrupt
writer interruption, unknown execution, terminal races and provider outages use controlled fixtures.
The live tasks are deliberately bounded and do not establish general model performance.

After evidence collection, #280, #282 and #283 were closed unmerged. The orchestrator verified
terminal reconciliation, returned each card to Backlog, removed the owned resources, and released
the slot before archive. The isolated worker is stopped and its evidence volumes are retained.

## Read-only changes audit

The local retained audit at `.local/spec-audits/review-reliability-expanded/` traces the branch from
`1755cbea` through product and test revision `37f50e6`. It assessed 71 affected criteria, including
all 18 added criteria and mappings for all 15 added source statements: 59 compliant in scope, 12
partially compliant because specific real-provider races, failed CI, and upstream maintenance were
only exercised in fixtures. No additional confirmed regression was found. This is a changes audit,
not a verdict on all 331 criteria. Subsequent qualification documentation does not alter audited
product or normative inputs.

## Merge readiness

[Review 6104384007](https://github.com/emilhornlund/agent-orchestrator/pull/281#pullrequestreview-6104384007)
found four material gaps after the original qualification. The fixes and individual reassessment are
in [EVIDENCE.md](EVIDENCE.md#pr-281-review-6104384007-corrections). The live sample above remains
evidence for its recorded candidate; the reviewed changes were rebuilt and exercised by targeted
Podman runtime fixtures.

[PR #281](https://github.com/emilhornlund/agent-orchestrator/pull/281) is ready for normal human
review. The reproduced runtime defect is fixed, full local validation and build passed, and the
critical initial-publication, readiness, feedback, and restart paths were observed live. This
recommendation is scoped to the tested behavior and remains subject to the repository's required
current-head CI and human approval. A live upstream change, provider outage, and forced CI-repair
episode were not run; the corresponding adverse paths are represented by controlled fixtures.
