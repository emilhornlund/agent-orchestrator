import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectRunAuthority } from "../src/task-session/project-run-authority.js";
import type { RunRecord } from "../src/task-session/run-record.js";
import { RunStore } from "../src/task-session/run-store.js";
import { readTaskScope, retainOriginalTaskScope } from "../src/task-session/task-scope.js";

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
});
