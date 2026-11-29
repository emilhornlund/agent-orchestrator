# Qualification assessment

The deployed qualification candidate is `0b0feb5`. It ran only the disposable
[Trello card](https://trello.com/c/o8K1Ys6P) for
[PR #280](https://github.com/emilhornlund/agent-orchestrator/pull/280) on a separate Podman stack.
The managed repository still used `main` at `1755cbe`. The candidate's source hashes and runtime
identities, exact revisions, commands, and evidence locations are in [EVIDENCE.md](EVIDENCE.md); the
task/commit trace is in [PROGRESS.md](PROGRESS.md).

| Original problem               | Qualification evidence                                                                                                                                                                                                                                                                                                                                                        | Assessment                                                                                                                          |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Scope disagreement             | The scope fixture accepts an alternate implementation and rejects invented plan IDs. The initial #280 implementation passed its first independent review. After a real conflict exposed the need for explicit precedence, the second correction's independent review accepted the new wording with the original criterion satisfied and zero material findings.               | Verified narrow scope replacement in the live task.                                                                                 |
| Missing comparison context     | Real Git fixtures compare committed work, staged rename, unstaged and untracked files, prepared commits, target ancestry, and two dirty snapshots. Unavailable evidence remains unavailable. The live task retained its original tree through correction and restart.                                                                                                         | Verified in deterministic and real Git tests; the live card exercised the committed correction path.                                |
| Evidence presented as defects  | The first correction's second independent review reported a real failure in the configured validation chain without establishing a document defect. The worker recorded `verification-required`, used one of three source repairs, and proceeded toward delivery.                                                                                                             | Evidence-only routing demonstrated live. Exact-command equivalence beyond evidence actually recorded is intentionally not inferred. |
| Repair churn and disagreements | Fixtures cover partial/blocked reports, stable identities, a supported unchanged-source dispute with one adjudication, incompatible evidence, no-op, bounded recovery, and true remaining material issues.                                                                                                                                                                    | Mechanisms are verified; no claim about a general model convergence or pass rate.                                                   |
| Incomplete human feedback      | Review `6103412417` had two body requests and an inline comment; separate PR comment `7257716586` was handled in the same correction. The body asks and conversation request were verified and the inline query was reported unresolved on `70502fef8d2e`. New review `6103601819` then corrected the remaining sentence on `e6a1ff6e1ac0`, with verified reply `7258591662`. | Partial fulfillment, original comment provenance, and repeated request rounds verified live.                                        |
| Draft status                   | #280 was created normal with current validation and a passing review, then was drafted for real requested changes. On the final head the wording fix was verified and GitHub CI passed. The PR stayed draft because the managed repository's configured local integration test failed.                                                                                        | Normal and draft observed live; optional maintenance and exact-head promotion qualified with controlled fixtures.                   |

## Recovery and limits

The first feedback correction's push was accepted before the PR lookup saw the new head. Recovery on
the final candidate consumed the original completed receipt and verified the same commit against
both Git and GitHub. The original primary session, attempt, PR and branch survived two worker
replacements. The accepted push was not repeated. Abrupt writer interruption, unknown execution,
missing advice and terminal races are additionally exercised in the deterministic suites; this run
did not inject provider outages or merge a test PR. No model, variant, budget, authentication, or
ownership policy was tuned to obtain a result.

After evidence collection, #280 was closed unmerged. The orchestrator completed terminal
reconciliation, returned the card to Backlog, removed its owned resources and released the slot. The
card was archived and the isolated worker was stopped with its evidence volumes intact.
