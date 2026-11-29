import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectConfig } from "../src/config/config.js";
import type { PullRequestReview } from "../src/github/github-client.js";
import type { ObservedTaskSessionReviewCard } from "../src/orchestrator/observe-task-session-review-cards.js";
import * as publication from "../src/orchestrator/publish-task-session-card.js";
import {
  feedbackOperationId,
  persistQualityEvidence,
  refreshCurrentTaskFeedback,
  runTaskSessionFeedbackCycle,
} from "../src/orchestrator/run-task-session-feedback-cycle.js";
import { FeedbackLedgerStore } from "../src/task-session/feedback-ledger-store.js";
import {
  applyFeedbackDispositions,
  feedbackVerificationBinding,
  feedbackVerificationInputs,
} from "../src/task-session/feedback-verification.js";
import { TaskExecutionStore } from "../src/task-session/task-execution-store.js";
import { TaskMutationQueue } from "../src/task-session/task-mutation-queue.js";
import { TaskPlanStore } from "../src/task-session/task-plan-store.js";
import { getTaskSessionSourceSnapshotIdentity } from "../src/task-session/source-snapshot.js";
import type { TrelloCard } from "../src/trello/trello-client.js";
import { OpenCodeClient } from "../src/opencode/opencode-client.js";
import { actionableFeedbackResponse } from "./support/feedback-classification-response.js";

let root: string;

afterEach(() => {
  if (root !== undefined) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "feedback-cycle-attachments-"));
  const project = {
    id: "project",
    trello: { reviewListId: "review", workingListId: "working" },
    repository: {
      path: path.join(root, "repo"),
      github: "owner/repo",
      defaultBranch: "main",
      worktreeRoot: path.join(root, "worktrees"),
      validationCommand: "yarn validate",
    },
    opencode: { timeoutMinutes: 1, review: {} },
  } as ProjectConfig;
  const stateRoot = path.join(root, "state");
  const card: TrelloCard = {
    id: "card",
    name: "Task",
    desc: "Task description",
    idList: "review",
    idLabels: [],
    url: "https://trello.example/card",
  };
  const taskStore = new TaskExecutionStore(stateRoot, project);
  taskStore.create({
    version: 1,
    projectId: project.id,
    cardId: card.id,
    phase: "human-feedback",
    primarySessionId: "session",
    sessionCreationStatus: "bound",
    expectedBranch: "agent/card",
    pullRequest: {
      number: 1,
      url: "https://github.com/owner/repo/pull/1",
      headSha: "a".repeat(40),
    },
    operationKey: "operation",
    revision: 1,
    retryCounters: { validation: 0, review: 0, ci: 0, humanFeedback: 0 },
    createdAt: "2026-10-24T09:00:00.000Z",
    updatedAt: "2026-10-24T09:00:00.000Z",
  });
  const planStore = new TaskPlanStore(stateRoot, project);
  planStore.create(
    {
      version: 1,
      projectId: project.id,
      cardId: card.id,
      requirements: [{ id: "REQ-1", text: "Task", verification: "Check it" }],
      steps: [
        {
          id: "STEP-1",
          description: "Implement task",
          requirementIds: ["REQ-1"],
          verification: "Run validation",
        },
      ],
      assumptions: [],
      blockers: [],
    },
    1,
  );
  planStore.storeVerification(card.id, 1, {
    version: 1,
    projectId: project.id,
    cardId: card.id,
    planRevision: 1,
    verdict: "pass",
    findings: [],
  });
  const common = {
    project,
    card,
    taskStore,
    planStore,
    ledgerStore: new FeedbackLedgerStore(stateRoot, project),
    mutationQueue: new TaskMutationQueue(stateRoot, project),
    trello: {} as never,
    git: {} as never,
    github: { ensurePullRequestDraft: vi.fn(async () => undefined) } as never,
    openCode: new OpenCodeClient(async ({ prompt }) => ({
      exitCode: 0,
      output: actionableFeedbackResponse(prompt),
      errorOutput: "",
    })),
    commands: {} as never,
    worktreePath: path.join(root, "worktrees", card.id),
    signal: new AbortController().signal,
  };
  const observation = {
    state: "OPEN" as const,
    cardId: card.id,
    pullRequestUrl: "https://github.com/owner/repo/pull/1",
    headSha: "a".repeat(40),
    ciEvaluation: { status: "passed" },
    expectedCheckNames: [],
    feedbackIds: [],
    requestedChanges: null,
    conversationComments: [],
  };
  return { common, observation };
}

describe("Human Review attachment preparation", () => {
  it("preserves both operation and cleanup failures when managed activity cannot be reconciled", async () => {
    const f = fixture();
    const startFailure = new Error("status start unavailable");
    const clearFailure = new Error("status clear unavailable");
    const updateStatus = vi
      .fn()
      .mockRejectedValueOnce(startFailure)
      .mockRejectedValueOnce(clearFailure);
    const result = runTaskSessionFeedbackCycle({
      ...f.common,
      github: {
        ensurePullRequestDraft: vi.fn(async () => undefined),
        updatePullRequestDescriptionStatus: updateStatus,
      } as never,
      observation: {
        ...f.observation,
        conversationComments: [
          {
            id: 10,
            author: "human",
            body: "Please fix this",
            createdAt: "2026-10-24T09:00:00.000Z",
            updatedAt: null,
          },
        ],
      } as never,
    });
    await expect(result).rejects.toMatchObject({
      errors: [{ cause: startFailure }, { cause: clearFailure }],
      cause: { cause: clearFailure },
    });
    expect(f.common.mutationQueue.getActive()?.status).toBe("failed");
    expect(f.common.taskStore.read("card")?.phase).toBe("human-feedback");
  });

  it("does not trigger classification or correction from self or bot comments", async () => {
    const f = fixture();
    const classify = vi.spyOn(f.common.openCode, "run");
    const prepareAttachmentContext = vi.fn(async () => undefined);
    const comments = [
      { id: 1, author: "automation", body: "Fix something" },
      { id: 4, author: "agent[bot]", body: "Fix something" },
      {
        id: 2,
        author: "other-bot",
        authorIsBot: true,
        body: "Fix something else",
      },
      {
        id: 3,
        author: "automation",
        body: "<!-- agent-orchestrator-feedback:status --> work complete",
      },
    ].map((item) => ({
      ...item,
      createdAt: "2026-10-24T09:00:00.000Z",
      updatedAt: null,
    }));
    await expect(
      runTaskSessionFeedbackCycle({
        ...f.common,
        observation: {
          ...f.observation,
          automationActor: "automation",
          conversationComments: comments,
        } as never,
        prepareAttachmentContext,
      }),
    ).resolves.toBe("idle");
    expect(classify).not.toHaveBeenCalled();
    expect(prepareAttachmentContext).not.toHaveBeenCalled();
    expect(f.common.mutationQueue.list()).toEqual([]);
  });

  it("retains human requests quoting managed markers for semantic classification", async () => {
    const f = fixture();
    const body = "Please fix this; prior status: <!-- agent-orchestrator-outcome:start -->";
    const classify = vi.spyOn(f.common.openCode, "run");
    await refreshCurrentTaskFeedback({
      ...f.common,
      cardId: f.common.card.id,
      observation: {
        ...f.observation,
        automationActor: "automation",
        conversationComments: [
          {
            id: 11,
            author: "human",
            body,
            createdAt: "2026-10-24T09:00:00.000Z",
            updatedAt: null,
          },
        ],
        requestedChanges: {
          feedback: {
            reviews: [
              {
                id: 12,
                author: "human",
                body,
                submittedAt: "2026-10-24T09:00:00.000Z",
                inlineComments: [
                  { id: 13, author: "human", body, path: "src/example.ts", line: 4 },
                ],
              },
            ],
          },
        },
      } as never,
    });
    expect(classify).toHaveBeenCalledOnce();
    expect(f.common.ledgerStore.read("card")?.entries).toMatchObject([
      { kind: "review", id: "12", body, actionability: "actionable" },
      {
        kind: "inline-comment",
        id: "13",
        body,
        path: "src/example.ts",
        line: 4,
        actionability: "actionable",
      },
      { kind: "conversation-comment", id: "11", body, actionability: "actionable" },
    ]);
  });

  it("keeps an exhausted single-request review outstanding after the same author adds unrelated work", async () => {
    const f = fixture();
    const { card, ledgerStore, mutationQueue, openCode } = f.common;
    const classify = vi.spyOn(openCode, "run");
    const first = {
      id: 12,
      author: "human",
      body: "Restore the old default for empty input.",
      submittedAt: "2026-10-24T09:00:00.000Z",
      inlineComments: [],
    };
    const next = {
      ...first,
      id: 13,
      body: "Document the timeout in the help output.",
      submittedAt: "2026-10-24T10:00:00.000Z",
    };
    const observe = (reviews: PullRequestReview[]): ObservedTaskSessionReviewCard => ({
      ...f.observation,
      baseRelation: "current",
      ciEvaluation: {
        status: "passed",
        expectedHeadSha: f.observation.headSha,
        expectedCheckNames: [],
      },
      requestedChanges: {
        url: f.observation.pullRequestUrl,
        headSha: f.observation.headSha,
        feedback: { reviews },
      },
    });
    const refresh = (observation: ReturnType<typeof observe>) =>
      refreshCurrentTaskFeedback({ ...f.common, cardId: card.id, observation });
    await refresh(observe([first]));
    const saved = ledgerStore.read(card.id)!;
    const exhausted = {
      ...saved.entries[0]!,
      status: "escalated" as const,
      unresolvedReason: "The first correction could not restore the default.",
    };
    expect(exhausted.requests).toBeUndefined();
    ledgerStore.compareAndSwap(card.id, saved.revision, {
      ...saved,
      revision: saved.revision + 1,
      entries: [exhausted],
    });

    const superseded = { ...first, body: null, supersededBody: first.body };
    const observation = observe([superseded, next]);
    await refresh(observation);
    const entries = ledgerStore.read(card.id)!.entries;
    expect(entries[0]).toMatchObject({
      id: "12",
      status: "escalated",
      actionability: "actionable",
      requestRevision: 1,
    });
    expect(entries[0]?.isCurrent).not.toBe(false);
    expect(entries[0]?.unresolvedReason).toBe(exhausted.unresolvedReason);
    expect(entries[1]).toMatchObject({ id: "13", status: "pending", actionability: "actionable" });
    // An attempt saved by an older worker can already have retired the review.
    ledgerStore.mergeIncoming(card.id, [entries[1]!], { replaceCurrent: true });
    expect(ledgerStore.read(card.id)?.entries[0]?.isCurrent).toBe(false);
    await refresh(observation);
    expect(ledgerStore.read(card.id)?.entries[0]).toEqual(entries[0]);

    // The actual feedback scheduler may reserve the new work only. Stop the
    // fixture at the attachment boundary before any real writer runs.
    const intercepted = new Error("Observed feedback dispatch boundary");
    const newOnly = feedbackOperationId(f.observation.headSha, [entries[1]!]);
    const prepareAttachmentContext = vi.fn(async () => {
      throw intercepted;
    });
    await expect(
      runTaskSessionFeedbackCycle({ ...f.common, observation, prepareAttachmentContext }),
    ).rejects.toThrow(intercepted.message);
    expect(mutationQueue.list().map(({ eventId }) => eventId)).toEqual([newOnly]);
    expect(prepareAttachmentContext).toHaveBeenCalledOnce();
    expect(classify).toHaveBeenCalledTimes(2);
    expect(ledgerStore.read(card.id)?.entries[0]?.status).toBe("escalated");
  });

  it.each([true, false])(
    "uses fresh proof for unchanged excerpts only when the edited review changes their meaning (%s)",
    async (substantiveChange) => {
      const f = fixture();
      const { card, ledgerStore, openCode } = f.common;
      const asks = ["Show the timeout.", "Describe when it is applied."];
      const originalBody = `For the CLI:\n\n- ${asks[0]}\n- ${asks[1]}`;
      const changedBody = substantiveChange
        ? originalBody.replace("For the CLI", "For the API responses only")
        : originalBody.replace("For the CLI:", "**For the CLI:**");
      let editing = false;
      vi.spyOn(openCode, "run").mockImplementation(async ({ prompt }) => {
        const { version, assessments } = JSON.parse(actionableFeedbackResponse(prompt)) as {
          version: 1;
          assessments: Array<{ feedbackId: string; sourceRevision: string; actionability: string }>;
        };
        return {
          exitCode: 0,
          output: JSON.stringify({
            version,
            assessments: assessments.map((assessment) => ({
              ...assessment,
              substantiveChange: !editing || substantiveChange,
              actionableQuotes: asks,
            })),
          }),
          errorOutput: "",
        };
      });
      const refresh = (body: string) =>
        refreshCurrentTaskFeedback({
          ...f.common,
          cardId: card.id,
          observation: {
            ...f.observation,
            baseRelation: "current",
            ciEvaluation: {
              status: "passed",
              expectedHeadSha: f.observation.headSha,
              expectedCheckNames: [],
            },
            requestedChanges: {
              url: f.observation.pullRequestUrl,
              headSha: f.observation.headSha,
              feedback: {
                reviews: [
                  {
                    id: 12,
                    author: "human",
                    body,
                    submittedAt: "2026-10-24T09:00:00Z",
                    inlineComments: [],
                  },
                ],
              },
            },
          },
        });
      await refresh(originalBody);
      const initial = ledgerStore.read(card.id)!;
      const ids = feedbackVerificationInputs(initial.entries).map(({ feedbackId }) => feedbackId);
      const verified = applyFeedbackDispositions(
        initial.entries[0]!,
        new Map(
          ids.map((id) => [
            id,
            {
              feedbackId: id,
              status: "verified-fixed" as const,
              evidence: ["docs/cli.md:14"],
            },
          ]),
        ),
      );
      ledgerStore.compareAndSwap(card.id, initial.revision, {
        ...initial,
        revision: initial.revision + 1,
        entries: [verified],
      });
      const binding = (entry: typeof verified) =>
        feedbackVerificationBinding({
          entries: [entry],
          parentHead: f.observation.headSha,
          quality: {
            currentContentIdentity: `sha256:${"b".repeat(64)}`,
            validation: null,
            coverage: null,
            review: null,
          },
          scope: [],
        });

      editing = true;
      await refresh(changedBody);
      const changed = ledgerStore.read(card.id)!;
      const current = changed.entries[0]!;
      expect(feedbackVerificationInputs([current]).map(({ feedbackId }) => feedbackId)).toEqual(
        ids,
      );
      expect(binding(current).request).not.toBe(binding(verified).request);
      expect(current.requestRevision).toBe(substantiveChange ? 2 : 1);
      expect(current.status).toBe(substantiveChange ? "pending" : "verified");
      expect(current.requests).toEqual(
        substantiveChange
          ? verified.requests?.map(({ id, quote }) => ({
              id,
              quote,
              status: "pending",
              evidence: [],
            }))
          : verified.requests,
      );
      if (substantiveChange) {
        expect(current.verificationEvidence).toEqual([]);
        expect(changed.history?.at(-1)).toEqual(verified);
      }
    },
  );

  it("persists semantic discussion classification instead of parking a general PR comment for attention", async () => {
    const f = fixture();
    vi.spyOn(f.common.openCode, "run").mockImplementation(async ({ prompt }) => ({
      exitCode: 0,
      errorOutput: "",
      output: actionableFeedbackResponse(prompt).replaceAll('"actionable"', '"discussion"'),
    }));
    const observation = {
      ...f.observation,
      conversationComments: [
        {
          id: 1,
          author: "human",
          body: "Why was this approach chosen?",
          createdAt: "2026-10-24T09:00:00.000Z",
          updatedAt: null,
        },
      ],
    };
    await expect(
      runTaskSessionFeedbackCycle({
        ...f.common,
        observation: observation as never,
      }),
    ).resolves.toBe("idle");
    await expect(
      runTaskSessionFeedbackCycle({
        ...f.common,
        observation: observation as never,
      }),
    ).resolves.toBe("idle");
    expect(f.common.openCode.run).toHaveBeenCalledOnce();
    expect(f.common.ledgerStore.read("card")?.entries).toMatchObject([
      { actionability: "discussion" },
    ]);
    expect(f.common.taskStore.read("card")?.phase).toBe("human-feedback");
  });

  it.each(["passed", "failed", "new-failure"] as const)(
    "records prepared quality honestly without discarding bounded recovery history (%s)",
    (scenario) => {
      const f = fixture();
      const current = f.common.taskStore.read(f.common.card.id);
      if (current === null) throw new Error("Expected task record");
      const identity = `sha256:${"c".repeat(64)}`;
      const withPriorValidation =
        scenario === "new-failure"
          ? current
          : f.common.taskStore.compareAndSwap(f.common.card.id, current.revision, {
              ...current,
              retryCounters: { ...current.retryCounters, validation: 3 },
              validationRepair: {
                cycleId: "operation",
                status: "exhausted",
                maxAttempts: 4,
                stopReason: "no-change",
                evidence: {
                  command: "yarn validate",
                  startedAt: "2026-10-24T09:00:00.000Z",
                  completedAt: "2026-10-24T09:01:00.000Z",
                  exitCode: 1,
                  status: "failed",
                  diagnostic: "Prior validation failure",
                  contentIdentity: identity,
                },
                coverageEvidence: {
                  command: "",
                  startedAt: "2026-10-24T09:00:00.000Z",
                  completedAt: "2026-10-24T09:00:00.000Z",
                  exitCode: null,
                  status: "skipped",
                  diagnostic: "Coverage is not configured",
                  contentIdentity: identity,
                },
              },
              revision: current.revision + 1,
              updatedAt: new Date().toISOString(),
            });
      const validation = {
        command: "yarn validate",
        startedAt: "2026-10-24T09:02:00.000Z",
        completedAt: "2026-10-24T09:03:00.000Z",
        exitCode: scenario === "passed" ? 0 : 1,
        status: scenario === "passed" ? ("passed" as const) : ("failed" as const),
        timedOut: false,
        aborted: false,
        diagnostic:
          scenario === "passed"
            ? "Prepared feedback content passes validation"
            : "Observed prepared-stage validation failure",
        contentIdentity: identity,
      };
      const coverage = {
        command: "",
        startedAt: "2026-10-24T09:03:00.000Z",
        completedAt: "2026-10-24T09:03:00.000Z",
        exitCode: null,
        status: "skipped" as const,
        timedOut: false,
        aborted: false,
        diagnostic: "Coverage is not configured",
        contentIdentity: identity,
      };

      const persisted = persistQualityEvidence(
        f.common.taskStore,
        withPriorValidation,
        "feedback-operation",
        validation,
        coverage,
      );

      expect(persisted.retryCounters.validation).toBe(scenario === "new-failure" ? 0 : 3);
      expect(persisted.validationRepair).toMatchObject({
        cycleId: scenario === "new-failure" ? "feedback-operation" : "operation",
        ...(scenario === "new-failure" ? {} : { maxAttempts: 4 }),
        status: scenario === "passed" ? "passed" : "exhausted",
        evidence: {
          status: scenario === "passed" ? "passed" : "failed",
          diagnostic:
            scenario === "passed"
              ? "Prepared feedback content passes validation"
              : "Observed prepared-stage validation failure",
        },
      });
      if (scenario !== "passed")
        expect(persisted.validationRepair?.stopReason).toBe(
          scenario === "new-failure" ? "prepared-check-failed" : "no-change",
        );
    },
  );

  it("skips attachment reconciliation across repeated idle polls", async () => {
    const f = fixture();
    const prepareAttachmentContext = vi.fn(async () => undefined);

    for (let poll = 0; poll < 3; poll += 1) {
      await expect(
        runTaskSessionFeedbackCycle({
          ...f.common,
          observation: f.observation as never,
          prepareAttachmentContext,
        }),
      ).resolves.toBe("idle");
    }

    expect(prepareAttachmentContext).not.toHaveBeenCalled();
    expect(f.common.mutationQueue.list()).toEqual([]);
  });

  it.each(["review", "publication"] as const)(
    "resumes the original already verified feedback round from %s",
    async (phase) => {
      const f = fixture();
      const { card, project, taskStore, ledgerStore, mutationQueue, worktreePath, openCode } =
        f.common;
      const observation = {
        ...f.observation,
        conversationComments: [
          {
            id: 10,
            author: "human",
            body: "Please fix this",
            createdAt: "2026-10-24T09:00:00.000Z",
            updatedAt: null,
          },
        ],
      } as never;
      await refreshCurrentTaskFeedback({ ...f.common, cardId: card.id, observation });
      const ledger = ledgerStore.read(card.id)!;
      expect(ledger.entries).toMatchObject([{ id: "10", actionability: "actionable" }]);
      const operationId = feedbackOperationId(f.observation.headSha, ledger.entries);
      const recoveredCommitSha = phase === "publication" ? "b".repeat(40) : undefined;
      ledgerStore.compareAndSwap(card.id, ledger.revision, {
        ...ledger,
        revision: ledger.revision + 1,
        updatedAt: new Date().toISOString(),
        entries: ledger.entries.map((entry) => ({
          ...entry,
          status: "verified",
          resolution: "verified-fixed",
          verificationEvidence: ["The working correction addresses the request"],
        })),
      });
      mutationQueue.enqueue({
        eventId: operationId,
        operationKey: operationId,
        projectId: project.id,
        cardId: card.id,
        kind: "feedback",
        enqueuedAt: ledger.updatedAt,
      });
      mutationQueue.claimForRecovery(operationId);
      mutationQueue.fail(operationId);
      fs.mkdirSync(project.repository.path, { recursive: true });
      fs.mkdirSync(worktreePath, { recursive: true });
      const git = {
        getCurrentBranch: async () => "agent/card",
        getHeadSha: async () => recoveredCommitSha ?? f.observation.headSha,
        getStatus: async () => (recoveredCommitSha === undefined ? " M src.ts" : ""),
        getHeadTrackedFiles: async () => [],
        getIndexEntries: async () => "",
        getUntrackedFiles: async () => [],
        getDiff: async () => "",
      };
      const contentIdentity = await getTaskSessionSourceSnapshotIdentity(git, worktreePath);
      const prior = taskStore.read(card.id)!;
      taskStore.compareAndSwap(card.id, prior.revision, {
        ...prior,
        phase,
        revision: prior.revision + 1,
        updatedAt: new Date().toISOString(),
        feedbackRecoveryAttemptEventId: operationId,
        ...(recoveredCommitSha === undefined
          ? {}
          : { feedbackCommitRecoveryAttemptEventId: operationId }),
        expectedTrelloListId: "working",
        feedbackRemediation: {
          operationId,
          status: "changed",
          headSha: f.observation.headSha,
          ledgerRevision: ledger.revision,
          feedbackIds: ledger.entries.map(({ kind, id }) => `${kind}:${id}`),
        },
        reviewRepair: {
          cycleId: `${prior.operationKey}:feedback:${operationId}`,
          status: "exhausted",
          stopReason: "attempt-limit",
          finalReview: {
            version: 1,
            projectId: project.id,
            cardId: card.id,
            verdict: "fail",
            blockingFindings: [
              {
                kind: "defect",
                summary: "Advisory finding",
                detail: "An unrelated concern remains",
              },
            ],
            requirementAssessments: [],
            reviewedContentIdentity: contentIdentity,
          },
        },
      });
      const stopAtPreparation = new Error("stop at resumed attachment preparation");
      const prepareAttachmentContext = vi.fn(async (): Promise<undefined> => {
        throw stopAtPreparation;
      });
      const dispatch = vi.spyOn(openCode, "run");
      if (recoveredCommitSha !== undefined) {
        await expect(
          runTaskSessionFeedbackCycle({
            ...f.common,
            card: { ...card, idList: "working" },
            git: { ...git, getHeadSha: async () => "c".repeat(40) } as never,
            observation,
            recoveredCommitSha,
            prepareAttachmentContext,
          }),
        ).rejects.toThrow("lacks verified queue, branch, PR head or source evidence");
        expect(prepareAttachmentContext).not.toHaveBeenCalled();

        prepareAttachmentContext.mockResolvedValue(undefined);
        const stopAfterVerification = new Error("stop after prepared feedback verification");
        const publish = vi
          .spyOn(publication, "publishTaskSessionCard")
          .mockImplementation(async (options) => {
            expect(options.recoveredCommitSha).toBe(recoveredCommitSha);
            expect(dispatch).not.toHaveBeenCalled();
            await options.verifyPreparedContent();
            throw stopAfterVerification;
          });
        dispatch.mockResolvedValue({
          exitCode: 0,
          errorOutput: "",
          output: JSON.stringify({
            version: 1,
            projectId: project.id,
            cardId: card.id,
            headSha: recoveredCommitSha,
            contentIdentity,
            dispositions: ledger.entries.map(({ kind, id }) => ({
              feedbackId: `${kind}:${id}`,
              status: "verified-fixed",
              evidence: ["Verified on the prepared commit"],
            })),
          }),
        });
        try {
          await expect(
            runTaskSessionFeedbackCycle({
              ...f.common,
              card: { ...card, idList: "working" },
              trello: { getCard: async () => ({ ...card, idList: "working" }) } as never,
              commands: {
                run: async () => ({ exitCode: 0, output: "passed", errorOutput: "" }),
              } as never,
              git: git as never,
              observation,
              recoveredCommitSha,
              prepareAttachmentContext,
            }),
          ).rejects.toBe(stopAfterVerification);
          expect(publish).toHaveBeenCalledOnce();
          expect(dispatch).toHaveBeenCalledOnce();
          expect(dispatch.mock.calls[0]?.[0].prompt).toContain(recoveredCommitSha);
          expect(ledgerStore.read(card.id)?.entries[0]?.verificationEvidence).toEqual([
            "Verified on the prepared commit",
          ]);
        } finally {
          publish.mockRestore();
        }
        return;
      }
      await expect(
        runTaskSessionFeedbackCycle({
          ...f.common,
          card: { ...card, idList: "working" },
          git: git as never,
          observation,
          ...(recoveredCommitSha === undefined ? {} : { recoveredCommitSha }),
          prepareAttachmentContext,
        }),
      ).rejects.toBe(stopAtPreparation);
      expect(prepareAttachmentContext).toHaveBeenCalledOnce();
      expect(dispatch).not.toHaveBeenCalled();
      expect(mutationQueue.getActive()?.eventId).toBe(operationId);
    },
  );

  it("refreshes attachments for actionable feedback before remediation", async () => {
    const f = fixture();
    const refreshFailure = new Error("attachment refresh failed");
    const prepareAttachmentContext = vi.fn(async () => {
      throw refreshFailure;
    });
    const observation = {
      ...f.observation,
      feedbackIds: ["review:2"],
      requestedChanges: {
        headSha: "a".repeat(40),
        feedback: {
          reviews: [
            {
              id: 2,
              commitSha: "a".repeat(40),
              body: "Please fix the edge case.",
              author: "reviewer",
              submittedAt: "2026-10-24T09:01:00.000Z",
              inlineComments: [],
              source: "current-head" as const,
            },
          ],
        },
      },
    };

    await expect(
      runTaskSessionFeedbackCycle({
        ...f.common,
        observation: observation as never,
        prepareAttachmentContext,
      }),
    ).rejects.toBe(refreshFailure);

    expect(prepareAttachmentContext).toHaveBeenCalledOnce();
    expect(f.common.mutationQueue.getActive()?.status).toBe("failed");
  });
});
