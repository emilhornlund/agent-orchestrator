# Baseline

Status: source, runtime and focused behavior verified on 2026-11-29. The full host validation rerun
is tracked below; historical results do not qualify a new build.

Record before task 01:

- Source branch, HEAD, remote, dirty state, relevant existing commits/open PRs and requirement/spec
  versions.
- Actual Docker/Podman engine, Compose override, worker/container/image identity, deployed source
  identity (prove via label or source hashes), OpenCode/Node/gh versions.
- Effective stage model/variant and repair budgets, configured setup/validation/coverage, runtime
  storage and retention (redact secrets).
- Existing active tasks, PRs and whether local test ownership is safe; existing state compatibility
  concerns.
- Baseline `yarn validate`, `yarn build`, focused lifecycle results and known pre-existing failures;
  exact revision, exit and evidence locations.
- Available historical task/session/artifact evidence, including relevant #783/#785/#786 incidents;
  record unavailable evidence.

## Recorded results

- Checkout: `fix/review-remediation-reliability`, clean at `045c9a2`, with product base
  `1755cbea0476ad25a0af2cf7ec7a4be4a9c76a4f` (`origin/main`). Prepared documentation already
  committed. `origin` is `emilhornlund/agent-orchestrator`; no open PRs for that repository, and
  none for the initiative head at baseline. Requirement/specification Git blobs:
  `928be39ddfea62432a30223f2cfb5ab4830bbd63` and `4819cb212c11c21cc3d927b9e8958bfd2013a02c`.
- Actual stack: Podman 5.8.9, podman-compose 1.6.0, private Compose override, worker `139fd859d270`,
  started `2026-11-29T11:44:22Z`, image
  `d983a92c2d2079a2d4f0185559f0980bf31bf0de54cce3f6d4780c1681e685b7`. Source hash matches `18cd5d1`
  and `1755cbe`; packaged manifest and lockfile hashes match `18cd5d1`. No image revision label.
  Orchestrator 0.1.0, Node 24.22.3, OpenCode 1.19.6, gh 2.106.0.
- Running project is Klurigo. Planning, plan review, and independent review/verification use
  `openai/gpt-6.2-sol` high; implementation/repairs use the same model medium; commit/description
  advice uses `openai/gpt-6-luna` medium. Review/validation/CI repair limits are 3/2/2, dispatch
  timeout is 360 minutes, poll interval 15 seconds. Setup runs Corepack, the toolchain check, frozen
  install, common build and Playwright browser installation. Validation runs repository self-tests,
  hygiene, build, typecheck, lint, formatting, service circular-dependency check, unit coverage,
  service E2E coverage and web E2E. No separate coverage command is configured.
- Persistent mounts: `/opt/repositories`, `/opt/.agent-worktrees`, `/opt/.agent-context`,
  `/var/lib/agent-orchestrator/coordination`, OpenCode home mounts and Playwright cache. The context
  volume contains `orchestrator-logs/`, `attempts/`, `history/` and `artifacts/`; service
  log/context retention is 14 days. `yarn local logs` confirmed the Klurigo worker was polling. Four
  retained local attempts are terminal. Klurigo Ready, Working and Human Review each returned 0
  cards at baseline. The current worker is not a test worker for the target `agent-orchestrator`
  board; recheck that project's ownership and queue before deployment.
- Historical anchors: #783 (`55d92a42`) passed on the third review and created a normal PR; #785
  (`96674b84`) recovered two `E2BIG` review launch refusals and published a draft with real
  omissions and evidence gaps; #786 (`48a8ef3c`) published a draft with green configured checks,
  then recovered a committed feedback correction. Its earlier `95f00cb3` attempt stopped after a
  no-change repair with no PR. Older #782 has GitHub/Trello history but no matching local attempt
  transcripts located in the inspected stores.
- Baseline `yarn build`, exit 0; product sources at `80fb986` equal those at `045c9a2`. First
  `yarn validate` at `80fb986` failed only on Prettier for the 27 prepared Markdown files. Formatted
  baseline lint, formatting and typecheck passed; the first test invocation exceeded the tool's
  240-second deadline, so no full-suite result was inferred. Fresh validation log:
  `/tmp/opencode/review-reliability-045c9a2-baseline-validate.log`.
- Focused baseline lifecycle/planning/implementation/task-store tests exit 0:
  `/tmp/opencode/review-reliability-045c9a2-baseline-focused.log`.
