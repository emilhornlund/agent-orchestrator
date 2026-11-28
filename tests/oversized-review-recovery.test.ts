import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { findOversizedReviewLaunches } from "../src/task-session/oversized-review-recovery.js";
import type { RunRecord } from "../src/task-session/run-record.js";
import type { TaskExecutionRecord } from "../src/task-session/task-execution-record.js";
import type { TaskExecutionStore } from "../src/task-session/task-execution-store.js";
import type { ProjectRunAuthority } from "../src/task-session/project-run-authority.js";

let root: string | undefined;
afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

function setup() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "oversized-review-recovery-"));
  const inventory = path.join(root, "processes");
  const logPath = path.join(root, "orchestrator-logs", "orchestrator-2026-11-27.log");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const worktreePath = path.join(root, "worktree");
  const writer = randomUUID();
  const rows = new Map<string, Record<string, unknown>>();
  const addExecution = (id: string, metadata: Record<string, unknown>) => {
    const directory = path.join(inventory, "process-executions", id);
    fs.mkdirSync(directory, { recursive: true });
    const stdoutArtifact = path.join(directory, "stdout.txt");
    const stderrArtifact = path.join(directory, "stderr.txt");
    fs.writeFileSync(stdoutArtifact, "");
    fs.writeFileSync(stderrArtifact, "");
    rows.set(id, {
      executionId: id,
      cwd: worktreePath,
      stdoutArtifact,
      stderrArtifact,
      command: "opencode run",
      ...metadata,
    });
  };
  addExecution(writer, {
    status: "success",
    dispatchState: "dispatched",
    exitCode: 0,
    treeStopped: true,
  });
  for (const startedAt of ["2026-11-27T17:00:00.020Z", "2026-11-27T17:00:45.020Z"])
    addExecution(randomUUID(), { startedAt, status: "running", dispatchState: "dispatch-pending" });
  const task = {
    projectId: "books",
    cardId: "catalog",
    operationKey: "operation",
    revision: 12,
    phase: "attention-required",
    primarySessionId: "ses_original",
    sessionCreationStatus: "bound",
    lastEvent: { id: "operation:resume-failed:11", occurredAt: "2026-11-27T17:00:45.091Z" },
    retryCounters: { review: 0 },
    reviewRepair: { cycleId: "operation", status: "active" },
    validationRepair: { status: "exhausted", evidence: { completedAt: "2026-11-27T16:59:59Z" } },
    primaryOperations: {
      "operation:implementation": { processExecutionId: writer, status: "completed" },
    },
  } as unknown as TaskExecutionRecord;
  const run = {
    projectId: task.projectId,
    cardId: task.cardId,
    taskKind: "implementation",
    checkpoint: "review",
    lifecycle: "waiting",
    publicationState: "none",
    wait: { reason: "task-attention-required" },
    operation: { id: "operation", kind: "attention-required" },
    sessions: { primary: "ses_original" },
    pendingOperations: [],
    pinned: { storageRoot: root },
  } as unknown as RunRecord;
  const authority = {
    store: { read: () => run },
    read: () => null,
  } as unknown as ProjectRunAuthority;
  const store = {
    processExecutionDirectory: () => inventory,
    readProcessExecution: (_card: string, id: string) => rows.get(id),
  } as unknown as TaskExecutionStore;
  const log = [
    "2026-11-27T17:00:00.000Z INFO  [books] [card:catalog] Review started",
    "2026-11-27T17:00:00.030Z INFO  [books] [card:catalog] Review cycle (iteration 1) could not complete during execution; state preserved; 0/1 repair attempts used",
    "2026-11-27T17:00:00.040Z ERROR [books] Task failed. Category: Workflow; Reason: spawn E2BIG",
    "2026-11-27T17:00:45.000Z INFO  [books] [card:catalog] Review started",
    "2026-11-27T17:00:45.030Z INFO  [books] [card:catalog] Review cycle (iteration 1) could not complete during execution; state preserved; 0/1 repair attempts used",
  ].join("\n");
  fs.writeFileSync(logPath, log);
  return { args: { authority, task, store, worktreePath }, logPath, log, rows, writer };
}

describe("retained oversized read-only review launches", () => {
  it("recognizes only the two pre-exec refusals without modifying their execution records", () => {
    const { args, rows, writer } = setup();
    const result = findOversizedReviewLaunches(args);
    expect(Object.keys(result ?? {}).sort()).toEqual(
      [...rows.keys()].filter((id) => id !== writer).sort(),
    );
    expect(rows.get(writer)?.treeStopped).toBe(true);
  });

  it("does not infer non-dispatch from pending metadata without the recorded E2BIG", () => {
    const { args, log, logPath } = setup();
    fs.writeFileSync(logPath, log.replace("spawn E2BIG", "I/O error"));
    expect(findOversizedReviewLaunches(args)).toBeNull();
  });

  it("keeps the fence when the primary writer lacks stopped-process evidence", () => {
    const { args, rows, writer } = setup();
    delete rows.get(writer)!.treeStopped;
    expect(findOversizedReviewLaunches(args)).toBeNull();
  });

  it("accepts verified writer termination when separate process-result retention failed", () => {
    const { args, rows, writer } = setup();
    rows.get(writer)!.status = "evidence-failure";
    expect(findOversizedReviewLaunches(args)).not.toBeNull();
  });
});
