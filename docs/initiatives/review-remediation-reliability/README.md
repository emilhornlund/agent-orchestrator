# Review and remediation reliability

See [Qualification assessment](ASSESSMENT.md) for the implemented candidate and observed outcomes.

See [Qualification assessment](ASSESSMENT.md) for the implemented candidate and observed outcomes.

This initiative starts from zero implementation progress. The attached roadmap is prepared work, not
an existing feature or a claim that the repository already contains these files.

Goal: make review and remediation converge on actual task requirements and evidence, preserve
independent verification, correctly track human requests, and derive PR readiness from explicit
current quality facts. Do not optimize for pass rate at the cost of correctness.

Read [EXECUTION.md](EXECUTION.md), [ROADMAP.md](ROADMAP.md), [PROGRESS.md](PROGRESS.md),
[BASELINE.md](BASELINE.md), [DECISIONS.md](DECISIONS.md), [EVIDENCE.md](EVIDENCE.md) and
[QUALIFICATION.md](QUALIFICATION.md). Start with baseline, then task 01. The supervising local
OpenCode agent implements the initiative directly; the candidate orchestrator runs isolated real E2E
cards, not the initiative tasks themselves.

Investigation context: retained local sample showed 0/4 first review passes, 2/12 eventual cycle
passes, 30/31 repairs changing source, and 128 new finding IDs across 30 follow-up reviews (not 128
proven distinct defects). The sample is small and concentrated in related tasks. Examples: Klurigo
[#782](https://github.com/emilhornlund/klurigo/pull/782),
[#783](https://github.com/emilhornlund/klurigo/pull/783),
[#785](https://github.com/emilhornlund/klurigo/pull/785),
[#786](https://github.com/emilhornlund/klurigo/pull/786). The investigation identified missing
cumulative source context, evidence-only blockers, inconsistent mandatory scope, inadequate
dispositions and feedback granularity. Legitimate findings also existed. Reconfirm against actual
local source and retained evidence.

Completion: all 18 tasks verified and committed, full validation and build, live qualification where
safely possible, one consolidated PR with evidence and explicit limitations. Never merge.
