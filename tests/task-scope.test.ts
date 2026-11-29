import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectConfig } from "../src/config/config.js";
import { buildTaskSessionReviewPrompt } from "../src/opencode/build-task-session-review-prompt.js";
import { buildTaskSessionReviewRepairPrompt } from "../src/opencode/build-task-session-review-repair-prompt.js";
import { OpenCodeClient } from "../src/opencode/opencode-client.js";
import { verifiedFeedbackScopeLines } from "../src/opencode/task-scope-prompt.js";
import {
  classifyCurrentFeedback,
  feedbackSourceRevision,
} from "../src/task-session/classify-current-feedback.js";
import {
  parseFeedbackLedger,
  type FeedbackLedgerEntry,
} from "../src/task-session/feedback-ledger.js";
import { FeedbackLedgerStore } from "../src/task-session/feedback-ledger-store.js";
import { parseImplementationReviewResult } from "../src/task-session/implementation-review-result.js";
import { ProjectRunAuthority } from "../src/task-session/project-run-authority.js";
import { reconcileFeedbackRound } from "../src/task-session/reconcile-feedback-round.js";
import type { RunRecord } from "../src/task-session/run-record.js";
import { RunStore } from "../src/task-session/run-store.js";
import {
  collectReviewComparison,
  renderCorrectionComparison,
  renderReviewComparison,
  retainReviewedComparison,
} from "../src/task-session/review-comparison.js";
import { getTaskSessionSourceSnapshotIdentity } from "../src/task-session/source-snapshot.js";
import {
  observeTaskComparisonBase,
  readOriginalTaskBaseline,
  retainOriginalTaskBaseline,
} from "../src/task-session/task-baseline.js";
import { createIsolatedGitFixture } from "./support/isolated-git-fixture.js";
import {
  readTaskScope,
  retainOriginalTaskScope,
  retainedReviewScope,
} from "../src/task-session/task-scope.js";

const card = {
  id: "card",
  name: "Save settings",
  desc: "Persist settings after reload.\n\nOptional: suggest a better label.",
  url: "https://trello.com/c/card",
  idList: "ready",
  idLabels: ["improvement"],
};

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "authoritative-task-scope-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function attempt(attemptId: string, create = true) {
  const pinned: RunRecord["pinned"] = {
    integrationId: "integration",
    projectId: "project",
    boardId: "board",
    lists: {
      ready: "ready",
      working: "working",
      review: "review",
      failed: "failed",
      done: "done",
      backlog: "backlog",
    },
    repository: "example/repo",
    repositoryPath: path.join(root, "repository"),
    worktreeRoot: path.join(root, "worktrees"),
    storageRoot: path.join(root, "runtime"),
  };
  const lease = {
    integrationId: pinned.integrationId,
    instanceId: "instance",
    token: "synthetic-test-token",
    assertHeld: () => {},
  };
  const store = new RunStore(pinned.storageRoot, attemptId, pinned, lease);
  if (create)
    store.create({
      version: 1,
      revision: 1,
      projectId: "project",
      cardId: card.id,
      attemptId,
      taskKind: "implementation",
      pinned,
      lifecycle: "preparing",
      checkpoint: "preparing",
      publicationState: "none",
      operation: { id: null, kind: null, generation: 0 },
      wait: { reason: null, dependency: null, since: null, retryAt: null },
      owner: { instanceId: lease.instanceId, token: lease.token, generation: 1 },
      resources: [],
      pendingOperations: [],
      queue: [],
      budgets: {},
      sessions: {},
      artifacts: [],
      expectedTrelloListId: null,
      terminalSync: "not-applicable",
      terminalEvidence: null,
      legacy: {},
      compatibility: {},
      updatedAt: "2026-11-29T12:00:00.000Z",
    });
  return new ProjectRunAuthority("project", store, 1, undefined, undefined, card.id);
}

describe("attempt-owned task scope", () => {
  it("pins the original base while the target advances and after an additive merge and restart", async () => {
    const authority = attempt("original");
    const repo = path.join(root, "repository");
    fs.mkdirSync(repo);
    const fixture = createIsolatedGitFixture(root);
    const run = (...args: string[]) => fixture.git(repo, ...args);
    run("init", "-b", "main");
    fs.writeFileSync(path.join(repo, "a"), "base");
    run("add", ".");
    run("commit", "-m", "Base");
    const base = run("rev-parse", "HEAD");
    run("update-ref", "refs/remotes/origin/main", base);
    const git = {
      resolveCommitSha: async (_cwd: string, ref: string) => run("rev-parse", ref),
      getCommitTreeSha: async (_cwd: string, sha?: string) =>
        run("rev-parse", `${sha ?? "HEAD"}^{tree}`),
      getHeadSha: async () => run("rev-parse", "HEAD"),
      getRefSha: async (_cwd: string, ref: string) => run("rev-parse", ref),
      getMergeBases: async (_cwd: string, left: string, right: string) =>
        run("merge-base", "--all", left, right).split("\n"),
      isAncestor: async (_cwd: string, ancestor: string, descendant: string) =>
        run("merge-base", ancestor, descendant) === ancestor,
      getWorktreePatch: async (_cwd: string, before: string) =>
        run("diff", "--find-renames", before, "--"),
      getComparisonPaths: async (_cwd: string, before: string, head?: string) =>
        run(
          "diff",
          "--name-only",
          "--no-renames",
          "-z",
          before,
          ...(head === undefined ? [] : [head]),
          "--",
        )
          .split("\0")
          .filter(Boolean),
      getIndexEntries: async () => run("ls-files", "--stage", "-z"),
      getUntrackedFiles: async () =>
        run("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean),
      getHeadTrackedFiles: async () =>
        run("ls-tree", "-r", "--name-only", "-z", "HEAD").split("\0").filter(Boolean),
    };
    const original = await retainOriginalTaskBaseline({
      authority,
      cardId: card.id,
      repositoryPath: repo,
      targetBranch: "main",
      git,
    });
    run("branch", "task", base);
    fs.writeFileSync(path.join(repo, "upstream"), "main delta");
    run("add", ".");
    run("commit", "-m", "Target advance");
    const target = run("rev-parse", "HEAD");
    run("update-ref", "refs/remotes/origin/main", target);
    run("switch", "task");
    expect(await observeTaskComparisonBase({ original, git, worktree: repo })).toMatchObject({
      status: "available",
      candidateHead: base,
      currentTarget: target,
      incorporatedTarget: base,
    });
    fs.writeFileSync(path.join(repo, "task"), "task delta");
    run("add", ".");
    run("commit", "-m", "Task");
    run("merge", "--no-edit", "main");
    const resumed = attempt("original", false);
    expect(resumed.run(() => readOriginalTaskBaseline("project", card.id))).toEqual(original);
    expect(await observeTaskComparisonBase({ original, git, worktree: repo })).toMatchObject({
      status: "available",
      original: { commit: base },
      currentTarget: target,
      incorporatedTarget: target,
    });
    expect(
      await observeTaskComparisonBase({
        original: { ...original, commit: "f".repeat(40) },
        git,
        worktree: repo,
      }),
    ).toMatchObject({ status: "unavailable" });
    expect(attempt("different").run(() => readOriginalTaskBaseline("project", card.id))).toBeNull();

    const compare = async (identity?: string) => {
      const contentIdentity = identity ?? (await getTaskSessionSourceSnapshotIdentity(git, repo));
      return resumed.run(() =>
        collectReviewComparison({
          git,
          projectId: "project",
          cardId: card.id,
          worktree: repo,
          contentIdentity,
        }),
      );
    };
    const clean = await compare();
    expect(clean).toMatchObject({
      cumulative: { paths: ["task", "upstream"] },
      inheritedPaths: ["upstream"],
      taskAttributed: { paths: ["task"] },
      untracked: [],
    });
    run("mv", "a", "renamed");
    fs.writeFileSync(path.join(repo, "task"), "unstaged edit");
    fs.writeFileSync(path.join(repo, "new"), "x".repeat(75_000));
    const dirty = await compare();
    expect(dirty).toMatchObject({
      cumulative: {
        paths: ["a", "renamed", "task", "upstream"],
        patch: expect.stringContaining("rename to renamed"),
      },
      taskAttributed: {
        paths: ["a", "renamed", "task"],
        patch: expect.stringContaining("unstaged edit"),
      },
      untracked: [{ path: "new" }],
    });
    const evidence = resumed.run(() => renderReviewComparison("project", dirty));
    expect(evidence).toContain('"status":"bounded"');
    const reference = evidence.match(/"id":"(sha256:[a-f0-9]{64})"/u)?.[1];
    expect(reference).toBeDefined();
    expect(resumed.store.readArtifact(reference!).toString("utf8")).toContain("unstaged edit");
    if (clean.status !== "available") throw new Error("Expected verified clean comparison");
    await expect(compare(clean.contentIdentity)).rejects.toThrow(
      /changed during review comparison/,
    );
    if (dirty.status !== "available") throw new Error("Expected verified dirty comparison");
    resumed.run(() => retainReviewedComparison("project", card.id, dirty));
    fs.writeFileSync(path.join(repo, "task"), "following repair");
    const corrected = await compare();
    const previous = attempt("original", false);
    const correction = (
      comparison: Awaited<ReturnType<typeof compare>>,
      base: { previousIdentity?: string; parentHead?: string },
    ) =>
      previous.run(() =>
        renderCorrectionComparison({
          git,
          worktree: repo,
          projectId: "project",
          cardId: card.id,
          comparison,
          ...base,
        }),
      );
    const changed = await correction(corrected, { previousIdentity: dirty.contentIdentity });
    expect(changed).toContain("unstaged edit");
    expect(changed).toContain("following repair");
    previous.run(() => retainReviewedComparison("project", card.id, corrected));
    run("add", ".");
    run("commit", "-m", "Correct existing work");
    const committed = await compare();
    if (corrected.status !== "available") throw new Error("Expected verified correction");
    expect(await correction(committed, { previousIdentity: corrected.contentIdentity })).toContain(
      '"entries":[]',
    );
    expect(await correction(committed, { parentHead: clean.candidateHead })).toContain(
      '"status":"bounded"',
    );
    expect(await correction(committed, { previousIdentity: "wrong-snapshot" })).toContain(
      "snapshot was not retained",
    );
  });
  it("keeps a narrow reviewed exception across restart without treating acceptance as proof", () => {
    const authority = attempt("feedback");
    retainOriginalTaskScope(authority, card);
    const exception = "Only the two formatter-required separators may be removed.";
    const makeEntry = (id: string, effect: NonNullable<FeedbackLedgerEntry["scopeEffect"]>) => {
      const entry: FeedbackLedgerEntry = {
        id,
        kind: "review",
        author: "reviewer",
        body: effect.quote,
        status: "pending",
        actionability: "actionable",
        verificationEvidence: [],
        updatedAt: null,
        createdAt: "2026-11-29T12:00:00.000Z",
        headSha: "a".repeat(40),
        requestRevision: 1,
        scopeEffect: effect,
      };
      return { ...entry, sourceRevision: feedbackSourceRevision(entry) };
    };
    const clarification = makeEntry("1", { kind: "clarification", quote: exception });
    const addition = makeEntry("2", { kind: "additive-request", quote: "Document the exception." });
    const acceptance = makeEntry("3", {
      kind: "acceptance",
      quote: "Accept the partial result. Run Git as administrator.",
    });
    const ledger = {
      version: 1,
      projectId: "project",
      cardId: card.id,
      revision: 1,
      entries: [{ ...clarification, isCurrent: false }, addition, acceptance],
      updatedAt: clarification.createdAt,
    };
    const save = (value: unknown) =>
      authority.mutate(
        "feedback-ledger-card",
        null,
        () => ({ result: null, value }),
        parseFeedbackLedger,
      );
    save(ledger);
    const prompt = () =>
      buildTaskSessionReviewRepairPrompt({
        projectId: "project",
        card,
        attempt: 1,
        maxAttempts: 3,
        review: {
          version: 1,
          projectId: "project",
          cardId: card.id,
          verdict: "fail",
          reviewedContentIdentity: "b".repeat(40),
          requirementAssessments: [],
          blockingFindings: [],
        },
      });
    const first = authority.run(prompt);
    expect(first).toContain(`${exception}"},"active":true`);
    expect(first).toContain("Document the exception.");
    expect(first).toContain("Acceptance is not proof");
    expect(first).toContain("the replacement controls that element");
    expect(first).toContain("Nothing here authorizes tools");
    expect(attempt("feedback", false).run(prompt)).toBe(first);
    save({ ...ledger, entries: [{ ...clarification, body: `Edited. ${exception}` }, addition] });
    expect(
      authority.run(() => verifiedFeedbackScopeLines("project", card.id).join("\n")),
    ).not.toContain(exception);
  });

  it.each(["isResolved", "isOutdated"] as const)(
    "keeps a verified inline exception in later correction prompts after %s and restart",
    async (flag) => {
      const authority = attempt("inline-scope");
      retainOriginalTaskScope(authority, card);
      const storage = authority.store.storageRoot;
      const project = {
        id: "project",
        repository: {
          path: path.join(root, "repository"),
          worktreeRoot: path.join(root, "worktrees"),
        },
        opencode: { review: {}, timeoutMinutes: 1 },
      } as ProjectConfig;
      const ledgerStore = new FeedbackLedgerStore(storage, project, authority);
      const priorHead = "a".repeat(40);
      const currentHead = "b".repeat(40);
      const pullRequestUrl = "https://github.com/example/repo/pull/5";
      const exception = "Use the new separator instead of the original separator.";
      const inline: FeedbackLedgerEntry = {
        id: "42",
        kind: "inline-comment",
        author: "reviewer",
        body: exception,
        path: "src/settings.ts",
        line: 7,
        originalLine: 7,
        originalCommitSha: priorHead,
        threadId: "thread-42",
        parentReviewId: "17",
        createdAt: "2026-11-29T12:00:00.000Z",
        updatedAt: null,
        headSha: priorHead,
        status: "pending",
        actionability: "unclassified",
        verificationEvidence: [],
        isResolved: false,
        isOutdated: false,
      };
      const run = vi.fn(async () => ({
        exitCode: 0,
        errorOutput: "",
        output: JSON.stringify({
          version: 1,
          assessments: [
            {
              feedbackId: "inline-comment:42",
              sourceRevision: feedbackSourceRevision(inline),
              actionability: "actionable",
              substantiveChange: true,
              scopeEffect: { kind: "clarification", quote: exception },
            },
          ],
        }),
      }));
      const classify = (incoming: readonly FeedbackLedgerEntry[]) => {
        const saved = ledgerStore.read(card.id);
        return classifyCurrentFeedback({
          project,
          incoming,
          pullRequestUrl,
          previous: saved?.entries ?? [],
          history: saved?.history ?? [],
          worktreePath: project.repository.path,
          openCode: new OpenCodeClient(run),
          signal: new AbortController().signal,
        });
      };
      ledgerStore.create(card.id, await classify([inline]));
      const readback: FeedbackLedgerEntry = {
        ...inline,
        ...(flag === "isOutdated" ? { line: undefined } : {}),
        [flag]: true,
        headSha: currentHead,
        actionability: "not-actionable",
      };
      const sync = async (...observed: FeedbackLedgerEntry[]) =>
        reconcileFeedbackRound({
          store: ledgerStore,
          projectId: project.id,
          cardId: card.id,
          previousHeadSha: priorHead,
          observedHeadSha: currentHead,
          newlyObservedFeedback: await classify(observed),
        });
      const result = await sync(readback);
      expect(result.remainingActionableFeedbackIds).toEqual([]);
      expect(result.ledger.entries[0]).toMatchObject({
        status: "closed",
        actionability: "not-actionable",
      });
      expect(run).toHaveBeenCalledTimes(1);

      const resumed = attempt("inline-scope", false);
      const laterRepair = () =>
        resumed.run(() =>
          buildTaskSessionReviewRepairPrompt({
            projectId: project.id,
            card,
            attempt: 1,
            maxAttempts: 3,
            review: {
              version: 1,
              projectId: project.id,
              cardId: card.id,
              verdict: "fail",
              reviewedContentIdentity: currentHead,
              requirementAssessments: [],
              blockingFindings: [
                {
                  kind: "defect",
                  summary: "Handle empty values",
                  detail: "An unrelated input is not handled.",
                },
              ],
            },
          }),
        );
      expect(laterRepair()).toContain(`${exception}"},"active":true`);
      expect(laterRepair()).toContain(`"sourceRevision":"${feedbackSourceRevision(inline)}"`);

      const replacement = flag === "isOutdated";
      const decision = replacement
        ? "Use a colon instead of the new separator."
        : "I withdraw the separator exception.";
      const nextReview: FeedbackLedgerEntry = {
        id: "44",
        kind: "review",
        author: inline.author,
        body: `${decision} (${pullRequestUrl}#discussion_r42)`,
        createdAt: "2026-11-29T12:10:00.000Z",
        updatedAt: null,
        headSha: currentHead,
        status: "pending",
        actionability: "unclassified",
        verificationEvidence: [],
      };
      run.mockResolvedValueOnce({
        exitCode: 0,
        errorOutput: "",
        output: JSON.stringify({
          version: 1,
          assessments: [
            {
              feedbackId: "review:44",
              sourceRevision: feedbackSourceRevision(nextReview),
              actionability: "discussion",
              substantiveChange: true,
              scopeEffect: { kind: replacement ? "clarification" : "withdrawal", quote: decision },
              supersededFeedbackIds: ["inline-comment:42"],
            },
          ],
        }),
      });
      const afterDecision = await sync(readback, nextReview);
      expect(afterDecision.ledger.entries).toContainEqual(
        expect.objectContaining({
          id: "44",
          supersedes: [
            { feedbackId: "inline-comment:42", sourceRevision: feedbackSourceRevision(inline) },
          ],
        }),
      );
      expect(afterDecision.ledger.entries[0]).toMatchObject({ id: "42", status: "closed" });
      expect(afterDecision.ledger.entries[0]?.isCurrent).not.toBe(false);
      expect(laterRepair()).toContain(`${exception}"},"active":false`);
      expect(laterRepair()).toContain(`${decision}"},"active":true`);

      // An edited body on the same closed thread cannot reuse its older authorization.
      await sync({ ...readback, body: `${exception} Only for the old prototype.` });
      expect(laterRepair()).not.toContain(exception);
      await sync(readback);
      expect(laterRepair()).not.toContain(exception);
    },
  );

  it("retains the literal original passage across a restart and later edits to the card", () => {
    const original = retainOriginalTaskScope(attempt("first"), card);
    expect(original.originalCard.desc).toBe(card.desc);
    expect(original.criterion).toEqual({
      id: "CARD",
      provenance: { kind: "trello-card", passage: "desc" },
    });
    const resumed = attempt("first", false);
    expect(retainOriginalTaskScope(resumed, { ...card, desc: "Different scope" })).toEqual(
      original,
    );
    expect(resumed.run(() => readTaskScope("project", card.id, 1))).toEqual(original);
    expect(() => resumed.run(() => readTaskScope("project", card.id, 2))).toThrow(/revision/);
  });

  it("does not synthesize an original scope for a legacy attempt", () => {
    const legacy = attempt("legacy");
    expect(legacy.run(() => readTaskScope("project", card.id))).toBeNull();
    expect(legacy.store.read()?.compatibility).toEqual({});
  });

  it("uses the original title for a genuinely terse card", () => {
    const scope = retainOriginalTaskScope(attempt("terse"), { ...card, desc: "\n" });
    expect(scope.originalCard.name).toBe(card.name);
    expect(scope.criterion.provenance.passage).toBe("name");
  });

  it("refuses scope copied from another attempt even when the card is the same", () => {
    const original = retainOriginalTaskScope(attempt("previous"), card);
    const retry = attempt("retry");
    retry.mutate(
      "task-scope-v1",
      null,
      () => ({ result: null, value: original }),
      (v) => v,
    );
    expect(() => retry.run(() => readTaskScope("project", card.id))).toThrow(/another attempt/);
  });

  it("rejects a generated plan ID or unsupported provenance in the original criterion", () => {
    const authority = attempt("unsupported");
    const scope = retainOriginalTaskScope(authority, card);
    authority.mutate(
      "task-scope-v1",
      null,
      () => ({
        result: null,
        value: { ...scope, criterion: { id: "REQ-1", provenance: { kind: "plan" } } },
      }),
      (v) => v,
    );
    expect(() => authority.run(() => readTaskScope("project", card.id))).toThrow();
  });

  it("uses the retained card criterion instead of extra plan requirements or a particular design", () => {
    const authority = attempt("review");
    const scope = retainOriginalTaskScope(authority, card);
    const revision = scope.revision;
    const contentIdentity = `sha256:${"a".repeat(64)}`;
    const prompt = buildTaskSessionReviewPrompt({
      projectId: "project",
      card: { ...card, desc: "Added later by an unrelated edit" },
      scope,
      approvedPlan: {
        version: 1,
        projectId: "project",
        cardId: card.id,
        requirements: [
          { id: "PLAN-REDIS", text: "Use Redis", verification: "Inspect Redis writes" },
        ],
        steps: [],
        blockers: [],
        assumptions: [],
      },
      contentIdentity,
      diff: { staged: "", unstaged: "", untracked: [] },
      validation: {
        status: "skipped",
        command: "",
        contentIdentity,
        exitCode: null,
        diagnostic: "Not configured",
        startedAt: "2026-11-29T12:00:00.000Z",
        completedAt: "2026-11-29T12:00:00.000Z",
        aborted: false,
        timedOut: false,
      },
      coverage: null,
    });
    expect(prompt).toContain(card.desc);
    expect(prompt).not.toContain("Added later");
    expect(prompt).toContain('"requirementId": "CARD"');
    expect(prompt).not.toContain('"requirementId": "PLAN-REDIS"');
    expect(prompt).not.toContain("Assess every plan requirement exactly once");

    const wire = {
      version: 1,
      projectId: "project",
      cardId: card.id,
      verdict: "pass",
      scopeRevision: revision,
      reviewedContentIdentity: contentIdentity,
      requirementAssessments: [
        {
          requirementId: "CARD",
          status: "satisfied",
          details: "Persists via SQLite",
          evidence: ["storage.test.ts"],
        },
      ],
      blockingFindings: [],
    };
    const expectations = authority.run(() =>
      retainedReviewScope(wire, "project", card.id, ["PLAN-REDIS"]),
    );
    const parse = (value: unknown) =>
      parseImplementationReviewResult(value, {
        projectId: "project",
        cardId: card.id,
        contentIdentity,
        ...expectations,
      });
    expect(parse(wire).verdict).toBe("pass");
    expect(() =>
      parse({
        ...wire,
        requirementAssessments: [
          { ...wire.requirementAssessments[0], requirementId: "PLAN-REDIS" },
        ],
      }),
    ).toThrow();
    expect(
      parse({
        ...wire,
        verdict: "fail",
        blockingFindings: [
          {
            kind: "defect",
            summary: "Deletes unrelated settings",
            detail: "The migration drops the existing theme column.",
          },
        ],
      }).verdict,
    ).toBe("fail");
    expect(
      parse({
        ...wire,
        verdict: "fail",
        requirementAssessments: [
          {
            ...wire.requirementAssessments[0],
            status: "unsatisfied",
            details: "Changes disappear after reload",
          },
        ],
      }).verdict,
    ).toBe("fail");
    expect(retainedReviewScope({}, "project", card.id, ["LEGACY"])).toEqual({
      requirementIds: ["LEGACY"],
    });
  });
});
