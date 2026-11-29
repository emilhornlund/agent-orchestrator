# Qualification

## Local and real-provider isolation

Use the existing local Docker/Podman configuration and `yarn local up`, `yarn local logs`. Verify
running image/source matches the candidate branch. The supervising OpenCode agent owns initiative
edits; the orchestrator processes only clearly identified disposable E2E cards on the real
agent-orchestrator board/repository. Before dispatch, verify no unrelated active task/PR or queued
card can be claimed by the test worker. Use an existing supported isolated project/test
configuration or a safe idle window; do not move unrelated cards, change production configuration,
duplicate project ownership or disable coordination. If isolation is not achievable, record the
blocker and continue deterministic fixtures. Do not stop/rebuild during an unrelated active
operation. Preserve runtime volumes and credentials; graceful stop/restart only for owned test runs
when safe.

The candidate worker executes candidate orchestration code; the E2E target repository normally uses
its configured base branch. Do not confuse those two revisions or change the target base merely to
test the worker. Use small synthetic cards with precise requirements and unique run identifiers, not
real backlog implementation work. Before creating or submitting any card/review/PR, persist intent
and reconcile existing identities to prevent duplicates after interruption. Move test cards to Ready
only when eligible and safe. Observe actual lifecycle, do not manually advance workflow states to
simulate success. Use a legitimate reviewer identity distinct from PR author where GitHub requires
it; do not bypass protections or fabricate reviews. Close only owned disposable PRs after evidence
collection; verify expected unmerged closure/backlog reconciliation and slot release, and archive
only owned test cards if safe. Never merge any test PR. A merged-to-Done path must be covered by
controlled fixtures or pre-existing evidence, not by violating the no-merge rule.

## Matrix

| Scenario                              | Required observations                                                                                                                          | Preferred level                                            |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Correct bounded task                  | Normal initial PR, current checks and no material blocker; record actual AI result                                                             | Real card + fixture                                        |
| One/multiple real defects             | Material findings reach writer, meaningful corrections, independent verification, bounded accounting                                           | Deterministic fixture; real card if naturally observed     |
| Advisory plan overreach               | Correct alternative passes without invented mandatory requirement                                                                              | Fixture                                                    |
| Missing evidence                      | Evidence-only route, no pointless writer, explicit uncertainty when required proof unavailable                                                 | Fixture; real where feasible                               |
| Cumulative and correction comparisons | Earlier committed changes, clean candidate, target merge, source identity, large evidence                                                      | Real Git fixture                                           |
| Dispute and new regression            | Valid dispute resolved with evidence; unsupported dismissal fails; genuine introduced regression detected                                      | Fixture                                                    |
| Human requested changes               | Real review body with multiple asks plus inline/general comments, correction and per-ask verification, second round, no duplicate reply        | Real card + fixture                                        |
| Partial/withdrawn/edited feedback     | Prior verified asks retained, outstanding asks carried, explicit withdrawal not replayed, revision race handled                                | Fixture + real where safe                                  |
| Draft readiness                       | Failed configured checks/material issues vs absent optional checks; accurate reason; pending CI no downgrade; exact-head promotion             | Fixture + real normal/draft observations                   |
| No-op and exhausted repairs           | No invented commit or success, bounded stop and truthful delivery                                                                              | Fixture                                                    |
| Recovery                              | Before/after review, during writer, after edits/exit, before push with existing local commit; no duplicate logical repair, commit, PR or reply | Controlled fixtures; safe restart on owned disposable card |
| Historical interruption regressions   | Large prompt stdin, retained oversized result, missing commit advice, exact parent/candidate recovery                                          | Focused fixtures and candidate smoke                       |
| Compatibility                         | Existing active/legacy persisted records, optional config, ownership, isolation, redaction, unrelated lifecycle paths                          | Full suite + fixtures                                      |

Do not try to force a nondeterministic real model to produce a specific defect by weakening prompts
or injecting fake production state. Deterministic controlled fixtures establish adverse cases;
actual live runs are reported as observed, including unexpected outcomes. Do not count unavailable
GitHub checks as passes. If a live case reveals a defect, fix it on the initiative branch, add
regression coverage, rebuild and repeat affected verification safely. No fabricated evidence or
indefinite loops: use existing bounded policies, record stop reason and defer external blockers.

## Checkpoints

Baseline before changes; full validation/build at each phase. After phase 2 run candidate
evidence/normal lifecycle smoke when safe; after phase 3 exercise review/remediation routing; after
phase 4 exercise real human requested changes; after phase 5 verify readiness and maintenance; after
phase 6 final full suite, build and real-provider qualification. Earlier phases can use
deterministic fixtures when behavior is not yet fully integrated. Record actual candidate revision
for every gate; never claim an old run qualifies a new build.

Final independent assessment: compare the full candidate branch and recorded outcomes against the
six original problem families (scope disagreement, incomplete review context, evidence/materiality
confusion, remediation convergence, incomplete human feedback, and draft readiness). For each, cite
concrete evidence and classify resolution or remaining uncertainty. Verify intermediate
persisted-state compatibility and bounded no-progress handling, including dispute replay across
restart and upstream/task change attribution.

Final report: task/commit traceability, requirements changes, baseline versus candidate outcomes
(sample sizes, no generalized pass-rate claim), actual command exits, live card/PR URLs, readiness
reasons, recovery evidence, cleanup and remaining limitations. Create one initiative PR; no merge.
