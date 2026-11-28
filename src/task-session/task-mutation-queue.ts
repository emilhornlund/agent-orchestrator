import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { ProjectConfig } from "../config/config.js";
import { ProjectRunAuthority } from "./project-run-authority.js";
import { readTerminalPrFence, otherTaskWriterIsActive } from "./terminal-pr-fence.js";

const eventSchema = z.strictObject({
  eventId: z
    .string()
    .min(1)
    .refine((value) => value.trim() === value),
  projectId: z.string().min(1),
  cardId: z.string().min(1),
  kind: z.enum([
    "implementation",
    "refinement",
    "terminal-pr",
    "external-pr-head",
    "ci-repair",
    "feedback",
    "pr-maintenance",
  ]),
  operationKey: z.string().min(1),
  enqueuedAt: z.string().datetime(),
  prerequisites: z.array(z.string().min(1)).optional(),
  dispatchReady: z.boolean().optional(),
  observationArtifactId: z.string().min(1).optional(),
  status: z.enum(["queued", "active", "failed", "completed", "retired"]),
  ownerToken: z.string().uuid().optional(),
  ownerPid: z.number().int().positive().optional(),
  retiredAt: z.string().datetime().optional(),
  retirementReason: z
    .enum([
      "card-left-ready",
      "operator-confirmed-never-started",
      "superseded-observation",
      "human-pr-terminal",
    ])
    .optional(),
});
const queueSchema = z
  .strictObject({
    version: z.literal(1),
    projectId: z.string().min(1),
    revision: z.number().int().positive().safe(),
    activeEventId: z.string().nullable(),
    events: z.array(eventSchema).max(10_000),
  })
  .superRefine((queue, ctx) => {
    const ids = new Set<string>();
    const activeIds: string[] = [];
    for (const [index, event] of queue.events.entries()) {
      if (event.projectId !== queue.projectId) {
        ctx.addIssue({
          code: "custom",
          path: ["events", index, "projectId"],
          message: "Mutation event belongs to another project",
        });
      }
      if (
        (event.status === "retired") !==
        (event.retiredAt !== undefined && event.retirementReason !== undefined)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["events", index],
          message: "Retired mutations require a durable retirement time and reason",
        });
      }
      if (ids.has(event.eventId)) {
        ctx.addIssue({
          code: "custom",
          path: ["events", index, "eventId"],
          message: "Mutation event IDs must be unique",
        });
      }
      ids.add(event.eventId);
      if (event.dispatchReady === false && ["active", "failed", "completed"].includes(event.status))
        ctx.addIssue({
          code: "custom",
          path: ["events", index, "dispatchReady"],
          message: "Unclassified observations cannot own or complete a writer operation",
        });
      if (
        (event.prerequisites ?? []).some((id) => id === event.eventId) ||
        new Set(event.prerequisites ?? []).size !== (event.prerequisites ?? []).length
      )
        ctx.addIssue({
          code: "custom",
          path: ["events", index, "prerequisites"],
          message: "Mutation prerequisites must be distinct and cannot include itself",
        });
      if (event.status === "active" || event.status === "failed") {
        activeIds.push(event.eventId);
      }
    }
    for (const event of queue.events) {
      const visit = (id: string, ancestors: ReadonlySet<string>): boolean => {
        if (ancestors.has(id)) return false;
        const prerequisite = queue.events.find((item) => item.eventId === id);
        return (
          prerequisite !== undefined &&
          (prerequisite.prerequisites ?? []).every((next) =>
            visit(next, new Set([...ancestors, id])),
          )
        );
      };
      if (!(event.prerequisites ?? []).every((id) => visit(id, new Set([event.eventId]))))
        ctx.addIssue({
          code: "custom",
          path: ["events", event.eventId, "prerequisites"],
          message: "Mutation prerequisite is absent or cyclic",
        });
    }
    if (
      activeIds.length > 1 ||
      (queue.activeEventId === null && activeIds.length !== 0) ||
      (queue.activeEventId !== null &&
        (activeIds.length !== 1 || activeIds[0] !== queue.activeEventId))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["activeEventId"],
        message: "Queue must preserve exactly one active mutation owner",
      });
    }
  });
export function parseTaskMutationQueue(value: unknown): ReturnType<typeof queueSchema.parse> {
  return queueSchema.parse(value);
}
export type TaskMutationEvent = z.infer<typeof eventSchema>;
type QueueRecord = z.infer<typeof queueSchema>;
const mutationPriority: Record<TaskMutationEvent["kind"], number> = {
  "terminal-pr": 0,
  "external-pr-head": 0,
  feedback: 1,
  "ci-repair": 2,
  "pr-maintenance": 3,
  implementation: 4,
  refinement: 4,
};

function nextQueued(queue: QueueRecord): TaskMutationEvent | undefined {
  const next = [...queue.events]
    .filter((event) => event.status === "queued" && event.dispatchReady !== false)
    .sort(
      (left, right) =>
        mutationPriority[left.kind] - mutationPriority[right.kind] ||
        Number(right.kind === "terminal-pr") - Number(left.kind === "terminal-pr") ||
        left.enqueuedAt.localeCompare(right.enqueuedAt) ||
        left.cardId.localeCompare(right.cardId) ||
        left.eventId.localeCompare(right.eventId),
    )[0];
  const ready = (event: TaskMutationEvent): TaskMutationEvent | undefined => {
    if (event.dispatchReady === false) return undefined;
    for (const id of event.prerequisites ?? []) {
      const prerequisite = queue.events.find((item) => item.eventId === id)!;
      if (prerequisite.status === "completed") continue;
      if (prerequisite.status !== "queued") return undefined;
      return ready(prerequisite);
    }
    return event;
  };
  return next === undefined ? undefined : ready(next);
}
const liveMutationOwners = new Set<string>();

function isProcessAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  // A PID is only unique within the current process namespace lifetime. In
  // containers, a restarted Node process commonly reuses PID 1. If the owner
  // PID is ours but its token is not in liveMutationOwners, it belongs to an
  // earlier process instance and is stale. Same-process competing queue
  // instances are still protected by the token check in claimForRecovery.
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH") {
      return false;
    }
    return true;
  }
}

export class TaskMutationQueueConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaskMutationQueueConflictError";
  }
}

function assertComponent(value: string, label: string): void {
  if (
    !value ||
    value.trim() !== value ||
    value === "." ||
    value === ".." ||
    value.includes("/") ||
    value.includes("\\")
  ) {
    throw new Error(`Invalid ${label} for task mutation queue: ${value}`);
  }
}

function within(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function ensureDirectory(directory: string): void {
  const parsed = path.parse(directory);
  let current = parsed.root;
  for (const component of path.relative(parsed.root, directory).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    let stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (stat === undefined) {
      try {
        fs.mkdirSync(current);
      } catch (error) {
        if (!(
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "EEXIST"
        )) {
          throw error;
        }
      }
      stat = fs.lstatSync(current);
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Unsafe task mutation queue directory: ${current}`);
    }
  }
}

export class TaskMutationQueue {
  private readonly filePath: string;
  private readonly archiveRoot: string;
  private readonly projectId: string;
  private readonly ownerToken = randomUUID();
  private readonly authority: ProjectRunAuthority | undefined;

  constructor(rootDirectory: string, project: ProjectConfig, authority?: ProjectRunAuthority) {
    if (!path.isAbsolute(rootDirectory))
      throw new Error("Task mutation queue root must be absolute");
    assertComponent(project.id, "project ID");
    const root = path.resolve(rootDirectory);
    if (
      within(root, path.resolve(project.repository.path)) ||
      within(path.resolve(project.repository.path), root) ||
      within(root, path.resolve(project.repository.worktreeRoot)) ||
      within(path.resolve(project.repository.worktreeRoot), root)
    )
      throw new Error("Task mutation queue root must not overlap source or worktree roots");
    this.projectId = project.id;
    this.authority = authority ?? ProjectRunAuthority.current(project.id);
    if (authority && authority.projectId !== project.id)
      throw new Error("Task mutation queue authority project mismatch");
    this.filePath = path.join(root, "task-mutation-queues", `${project.id}.json`);
    this.archiveRoot = path.join(
      this.authority?.store.storageRoot ?? root,
      "task-mutation-history",
      project.id,
      this.authority?.store.attemptId ?? "legacy",
    );
  }

  enqueue(input: Omit<TaskMutationEvent, "status" | "ownerToken" | "ownerPid">): TaskMutationEvent {
    const event = eventSchema.parse({ ...input, status: "queued" });
    if (event.projectId !== this.projectId)
      throw new Error("Mutation event belongs to another project");
    return this.update((queue) => {
      const existing =
        queue.events.find((item) => item.eventId === event.eventId) ??
        this.readArchived(event.eventId);
      if (existing !== undefined) {
        const comparable = (value: TaskMutationEvent) => ({
          ...value,
          enqueuedAt: undefined,
          status: undefined,
          ownerToken: undefined,
          ownerPid: undefined,
          retiredAt: undefined,
          retirementReason: undefined,
        });
        if (JSON.stringify(comparable(existing)) !== JSON.stringify(comparable(event))) {
          throw new TaskMutationQueueConflictError(
            `Mutation event ID was reused: ${event.eventId}`,
          );
        }
        return { queue, result: existing };
      }
      const prerequisites: TaskMutationEvent[] = [];
      const include = (id: string): void => {
        if (
          queue.events.some((item) => item.eventId === id) ||
          prerequisites.some((item) => item.eventId === id)
        )
          return;
        const archived = this.readArchived(id);
        if (!archived) return; // Schema validation reports absent prerequisites.
        prerequisites.push(archived);
        for (const dependency of archived.prerequisites ?? []) include(dependency);
      };
      for (const id of event.prerequisites ?? []) include(id);
      const next = { ...queue, events: [...queue.events, ...prerequisites, event] };
      return { queue: next, result: event };
    });
  }

  /** A background observation only proposes maintenance. The scheduler can park
   * the same head until its base comparison confirms work is still due. */
  observePrMaintenance({
    cardId,
    headSha,
    enqueuedAt,
    eligible,
  }: {
    cardId: string;
    headSha: string;
    enqueuedAt: string;
    eligible?: boolean;
  }): TaskMutationEvent | null {
    const originalId = `pr-maintenance:${cardId}:${headSha}`;
    const original = this.get(originalId);
    const matches = (entry: TaskMutationEvent, id: string) =>
      entry.projectId === this.projectId &&
      entry.cardId === cardId &&
      entry.kind === "pr-maintenance" &&
      entry.operationKey === id;
    // An older scheduler could retire a never-started descriptor on a stale
    // same-head comparison. Preserve that receipt; use one stable successor.
    const reobserved =
      original?.status === "retired" &&
      original.retirementReason === "superseded-observation" &&
      original.ownerToken === undefined &&
      original.ownerPid === undefined &&
      matches(original, originalId);
    const eventId = reobserved ? `${originalId}:reobserved` : originalId;
    const current = reobserved ? this.get(eventId) : original;
    if (!current) {
      if (eligible === false) return null;
      return this.enqueue({
        projectId: this.projectId,
        cardId,
        eventId,
        operationKey: eventId,
        kind: "pr-maintenance",
        enqueuedAt,
        ...(eligible === true ? {} : { dispatchReady: false }),
      });
    }
    if (!matches(current, eventId))
      throw new TaskMutationQueueConflictError(`Mutation event ID was reused: ${eventId}`);
    if (
      eligible === undefined ||
      current.status !== "queued" ||
      (current.dispatchReady !== false) === eligible
    )
      return current;
    return this.update((queue) => {
      const result = { ...current, dispatchReady: eligible ? undefined : false };
      return {
        queue: {
          ...queue,
          events: queue.events.map((entry) => (entry.eventId === eventId ? result : entry)),
        },
        result,
      };
    });
  }

  /** A stopped CI observation may wait without occupying the writer or blocking maintenance. */
  setQueuedCiEligibility(eventId: string, eligible: boolean): void {
    this.update((queue) => {
      const current = queue.events.find((event) => event.eventId === eventId);
      if (!current || current.kind !== "ci-repair" || current.status !== "queued")
        throw new TaskMutationQueueConflictError(
          "Only a queued CI observation can change dispatch eligibility",
        );
      return {
        queue: {
          ...queue,
          events: queue.events.map((event) =>
            event.eventId === eventId
              ? { ...event, dispatchReady: eligible ? undefined : false }
              : event,
          ),
        },
        result: current,
      };
    });
  }

  list(): TaskMutationEvent[] {
    return this.readQueue().events;
  }

  /** Includes compacted history without loading the task's lifetime into memory. */
  get(eventId: string): TaskMutationEvent | null {
    return (
      this.readQueue().events.find((event) => event.eventId === eventId) ??
      this.readArchived(eventId) ??
      null
    );
  }

  private archivePath(eventId: string): string {
    return path.join(
      this.archiveRoot,
      `${createHash("sha256").update(eventId).digest("hex")}.json`,
    );
  }

  private readArchived(eventId: string): TaskMutationEvent | undefined {
    ensureDirectory(this.archiveRoot);
    const file = this.archivePath(eventId);
    let fd: number;
    try {
      fd = fs.openSync(
        file,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile() || stat.size > 1_048_576) throw new Error("Unsafe mutation history file");
      const event = eventSchema.parse(JSON.parse(fs.readFileSync(fd, "utf8")) as unknown);
      if (
        event.eventId !== eventId ||
        event.projectId !== this.projectId ||
        !["completed", "retired"].includes(event.status)
      )
        throw new Error("Mutation history identity or outcome mismatch");
      return event;
    } finally {
      fs.closeSync(fd);
    }
  }

  private compact(queue: QueueRecord): QueueRecord {
    if (queue.events.length <= 256) return queue;
    const terminal = (event: TaskMutationEvent) => ["completed", "retired"].includes(event.status);
    // Retain recent outcomes and the complete prerequisite closure of all retained work.
    const keep = new Set(
      queue.events
        .filter(
          (event) => !terminal(event) || ["implementation", "refinement"].includes(event.kind),
        )
        .map((event) => event.eventId),
    );
    for (const event of queue.events.filter(terminal).slice(-128)) keep.add(event.eventId);
    const byId = new Map(queue.events.map((event) => [event.eventId, event]));
    const visit = (id: string): void => {
      for (const prerequisite of byId.get(id)?.prerequisites ?? []) {
        if (keep.has(prerequisite)) continue;
        keep.add(prerequisite);
        visit(prerequisite);
      }
    };
    for (const id of keep) visit(id);
    ensureDirectory(this.archiveRoot);
    for (const event of queue.events) {
      if (keep.has(event.eventId)) continue;
      const file = this.archivePath(event.eventId);
      const previous = this.readArchived(event.eventId);
      if (previous) {
        if (JSON.stringify(previous) !== JSON.stringify(event))
          throw new Error("Conflicting mutation history preserved");
        continue;
      }
      // Archive before removing from the atomic queue snapshot. A crash may leave
      // duplicate evidence, never a missing deduplication identity.
      const temporary = `${file}.${randomUUID()}.tmp`;
      const fd = fs.openSync(temporary, "wx", 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(event));
        fs.fsyncSync(fd);
      } catch (error) {
        fs.unlinkSync(temporary);
        throw error;
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temporary, file);
    }
    const directory = fs.openSync(this.archiveRoot, fs.constants.O_RDONLY);
    try {
      fs.fsyncSync(directory);
    } finally {
      fs.closeSync(directory);
    }
    return { ...queue, events: queue.events.filter((event) => keep.has(event.eventId)) };
  }

  getActive(): TaskMutationEvent | null {
    const queue = this.readQueue();
    return queue.activeEventId === null
      ? null
      : (queue.events.find((event) => event.eventId === queue.activeEventId) ?? null);
  }

  ownsActive(eventId: string): boolean {
    const active = this.getActive();
    return (
      active?.eventId === eventId &&
      active.ownerToken === this.ownerToken &&
      liveMutationOwners.has(this.ownerToken)
    );
  }

  claimNext(): TaskMutationEvent | null {
    return this.update((queue) => {
      if (queue.activeEventId !== null) return { queue, result: null };
      const next = nextQueued(queue);
      if (next === undefined) return { queue, result: null };
      const claimed = {
        ...next,
        status: "active" as const,
        ownerToken: this.ownerToken,
        ownerPid: process.pid,
      };
      liveMutationOwners.add(this.ownerToken);
      return {
        queue: {
          ...queue,
          activeEventId: next.eventId,
          events: queue.events.map((event) => (event.eventId === next.eventId ? claimed : event)),
        },
        result: claimed,
      };
    });
  }

  /** Reclaim a verified interrupted task before starting any queued work. */
  claimForRecovery(eventId: string): TaskMutationEvent | null {
    return this.update((queue) => {
      const target = queue.events.find((event) => event.eventId === eventId);
      if (target === undefined) return { queue, result: null };
      if (queue.activeEventId !== null) {
        if (queue.activeEventId !== eventId) return { queue, result: null };
        if (target.status === "active") {
          if (target.ownerToken === this.ownerToken) return { queue, result: target };
          if (
            (target.ownerToken !== undefined && liveMutationOwners.has(target.ownerToken)) ||
            isProcessAlive(target.ownerPid)
          ) {
            return { queue, result: null };
          }
          const reclaimed = {
            ...target,
            ownerToken: this.ownerToken,
            ownerPid: process.pid,
          };
          liveMutationOwners.add(this.ownerToken);
          return {
            queue: {
              ...queue,
              events: queue.events.map((event) => (event.eventId === eventId ? reclaimed : event)),
            },
            result: reclaimed,
          };
        }
        if (target.status !== "failed")
          throw new TaskMutationQueueConflictError("Recovery event does not own the project queue");
        const active = {
          ...target,
          status: "active" as const,
          ownerToken: this.ownerToken,
          ownerPid: process.pid,
        };
        liveMutationOwners.add(this.ownerToken);
        return {
          queue: {
            ...queue,
            events: queue.events.map((event) => (event.eventId === eventId ? active : event)),
          },
          result: active,
        };
      }
      if (target.status !== "queued") return { queue, result: null };
      // Recovery of an active/failed owner above is not preempted. New active-PR
      // work, including callers asking for a specific descriptor, obeys priority.
      // Ready claims use current Trello order instead of historical timestamps.
      if (
        !["implementation", "refinement"].includes(target.kind) &&
        nextQueued(queue)?.eventId !== eventId
      )
        return { queue, result: null };
      const active = {
        ...target,
        status: "active" as const,
        ownerToken: this.ownerToken,
        ownerPid: process.pid,
      };
      liveMutationOwners.add(this.ownerToken);
      return {
        queue: {
          ...queue,
          activeEventId: eventId,
          events: queue.events.map((event) => (event.eventId === eventId ? active : event)),
        },
        result: active,
      };
    });
  }

  /**
   * Retire an orphaned Ready claim only after the caller has verified that the
   * card has no task record and is absent from both Ready and Working.
   * Never displace a different live process owner or a failed recovery event.
   */
  retireOrphanedReadyEvent(eventId: string): TaskMutationEvent {
    return this.update((queue) => {
      const current = queue.events.find((event) => event.eventId === eventId);
      if (
        current === undefined ||
        !["implementation", "refinement"].includes(current.kind) ||
        !["queued", "active"].includes(current.status)
      )
        throw new TaskMutationQueueConflictError("Orphaned Ready event is not safely retireable");
      if (current.status === "active") {
        if (queue.activeEventId !== eventId)
          throw new TaskMutationQueueConflictError(
            "Orphaned Ready event does not own the project queue",
          );
        if (
          current.ownerToken !== this.ownerToken &&
          ((current.ownerToken !== undefined && liveMutationOwners.has(current.ownerToken)) ||
            isProcessAlive(current.ownerPid))
        )
          throw new TaskMutationQueueConflictError(
            "Orphaned Ready event has a live competing owner",
          );
      }
      if (current.status === "queued" && queue.activeEventId === eventId)
        throw new TaskMutationQueueConflictError(
          "Queued orphan unexpectedly owns the project queue",
        );
      if (current.ownerToken !== undefined) liveMutationOwners.delete(current.ownerToken);
      const retired = {
        ...current,
        status: "retired" as const,
        retiredAt: new Date().toISOString(),
        retirementReason: "card-left-ready" as const,
        ownerToken: undefined,
        ownerPid: undefined,
      };
      return {
        queue: {
          ...queue,
          activeEventId: queue.activeEventId === eventId ? null : queue.activeEventId,
          events: queue.events.map((event) => (event.eventId === eventId ? retired : event)),
        },
        result: retired,
      };
    });
  }

  /**
   * Narrow recovery for legacy PR #205 events, whose completed status cannot
   * distinguish retirement from successful execution. The caller must verify
   * task/Trello ownership and explicitly attest that execution never began.
   */
  retireLegacyCompletedEvent(eventId: string, confirmedNeverStarted: boolean): TaskMutationEvent {
    if (!confirmedNeverStarted)
      throw new TaskMutationQueueConflictError(
        "Legacy mutation recovery requires explicit never-started confirmation",
      );
    return this.update((queue) => {
      const current = queue.events.find((event) => event.eventId === eventId);
      if (
        current === undefined ||
        !["implementation", "refinement"].includes(current.kind) ||
        current.status !== "completed" ||
        queue.activeEventId !== null
      )
        throw new TaskMutationQueueConflictError("Legacy mutation is not safely recoverable");
      const retired = {
        ...current,
        status: "retired" as const,
        retiredAt: new Date().toISOString(),
        retirementReason: "operator-confirmed-never-started" as const,
      };
      return {
        queue: {
          ...queue,
          events: queue.events.map((event) => (event.eventId === eventId ? retired : event)),
        },
        result: retired,
      };
    });
  }

  complete(eventId: string): TaskMutationEvent {
    return this.finish(eventId, "completed");
  }

  retireSupersededObservation(eventId: string): void {
    this.update((queue) => {
      const target = queue.events.find((event) => event.eventId === eventId);
      if (
        !target ||
        target.status !== "queued" ||
        !["feedback", "ci-repair", "pr-maintenance"].includes(target.kind)
      )
        throw new TaskMutationQueueConflictError(
          "Only a never-started active-PR observation may be superseded",
        );
      return {
        queue: {
          ...queue,
          events: queue.events.map((event) =>
            event.eventId === eventId
              ? {
                  ...event,
                  status: "retired" as const,
                  retiredAt: new Date().toISOString(),
                  retirementReason: "superseded-observation" as const,
                }
              : event,
          ),
        },
        result: undefined,
      };
    });
  }

  cancelAfterTerminal(cardId: string): void {
    const fence = readTerminalPrFence(this.authority);
    if (
      !this.authority ||
      !fence?.stoppedAt ||
      !fence.proofArtifact ||
      fence.cardId !== cardId ||
      otherTaskWriterIsActive(this.authority)
    )
      throw new TaskMutationQueueConflictError(
        "Terminal queue cancellation requires verified stopped writers",
      );
    this.update((queue) => {
      const terminalId = `terminal-pr:${cardId}:${fence.state}:${fence.headSha}`;
      const cancelled = new Set(
        queue.events
          .filter(
            (event) =>
              event.cardId === cardId &&
              event.eventId !== terminalId &&
              ["queued", "active", "failed"].includes(event.status),
          )
          .map((event) => event.eventId),
      );
      const events = queue.events.map((event) => {
        if (!cancelled.has(event.eventId)) return event;
        if (event.ownerToken) liveMutationOwners.delete(event.ownerToken);
        return {
          ...event,
          status: "retired" as const,
          ownerToken: undefined,
          ownerPid: undefined,
          retiredAt: new Date().toISOString(),
          retirementReason: "human-pr-terminal" as const,
        };
      });
      return {
        queue: {
          ...queue,
          events,
          activeEventId:
            queue.activeEventId && cancelled.has(queue.activeEventId) ? null : queue.activeEventId,
        },
        result: undefined,
      };
    });
  }

  claimTerminalForReconciliation(eventId: string): TaskMutationEvent | null {
    const fence = readTerminalPrFence(this.authority);
    if (
      !this.authority ||
      !fence?.stoppedAt ||
      !fence.proofArtifact ||
      otherTaskWriterIsActive(this.authority)
    )
      return this.claimForRecovery(eventId);
    if (eventId !== `terminal-pr:${fence.cardId}:${fence.state}:${fence.headSha}`)
      throw new TaskMutationQueueConflictError(
        "Terminal event differs from the authoritative outcome",
      );
    return this.update((queue) => {
      if (queue.activeEventId !== null && queue.activeEventId !== eventId)
        return { queue, result: null };
      const target = queue.events.find((event) => event.eventId === eventId);
      if (
        !target ||
        target.kind !== "terminal-pr" ||
        !["queued", "active", "failed"].includes(target.status)
      )
        return { queue, result: null };
      if (target.ownerToken) liveMutationOwners.delete(target.ownerToken);
      const claimed = {
        ...target,
        status: "active" as const,
        ownerToken: this.ownerToken,
        ownerPid: process.pid,
      };
      liveMutationOwners.add(this.ownerToken);
      return {
        queue: {
          ...queue,
          activeEventId: eventId,
          events: queue.events.map((event) => (event.eventId === eventId ? claimed : event)),
        },
        result: claimed,
      };
    });
  }

  fail(eventId: string): TaskMutationEvent {
    return this.finish(eventId, "failed");
  }

  /** Relinquish ownership while retaining the active event for restart recovery. */
  releaseForRecovery(eventId: string): TaskMutationEvent {
    return this.update((queue) => {
      if (queue.activeEventId !== eventId)
        throw new TaskMutationQueueConflictError("Mutation event does not own the project queue");
      const current = queue.events.find((event) => event.eventId === eventId);
      if (current?.status !== "active" || current.ownerToken !== this.ownerToken) {
        throw new TaskMutationQueueConflictError(
          "Mutation event is not owned by this recovery worker",
        );
      }
      liveMutationOwners.delete(this.ownerToken);
      const released = {
        ...current,
        ownerToken: undefined,
        ownerPid: undefined,
      };
      return {
        queue: {
          ...queue,
          events: queue.events.map((event) => (event.eventId === eventId ? released : event)),
        },
        result: released,
      };
    });
  }

  requeueAfterVerifiedRecovery(eventId: string): TaskMutationEvent {
    return this.finish(eventId, "queued");
  }

  private finish(eventId: string, status: "completed" | "failed" | "queued"): TaskMutationEvent {
    return this.update((queue) => {
      if (queue.activeEventId !== eventId)
        throw new TaskMutationQueueConflictError("Mutation event does not own the project queue");
      const current = queue.events.find((event) => event.eventId === eventId);
      if (
        current === undefined ||
        (current.status !== "active" && !(status === "queued" && current.status === "failed"))
      )
        throw new TaskMutationQueueConflictError("Active mutation event disappeared");
      if (current.status === "active" && current.ownerToken !== this.ownerToken) {
        throw new TaskMutationQueueConflictError(
          "Mutation event is owned by another polling worker",
        );
      }
      if (current.ownerToken !== undefined) liveMutationOwners.delete(current.ownerToken);
      const next = {
        ...current,
        status,
        ownerToken: undefined,
        ownerPid: undefined,
      };
      return {
        queue: {
          ...queue,
          activeEventId: status === "failed" ? eventId : null,
          events: queue.events.map((event) => (event.eventId === eventId ? next : event)),
        },
        result: next,
      };
    });
  }

  private readQueue(): QueueRecord {
    if (this.authority !== undefined)
      return (
        this.authority.read(
          ProjectRunAuthority.queueKey(this.projectId),
          parseTaskMutationQueue,
        ) ?? {
          version: 1,
          projectId: this.projectId,
          revision: 1,
          activeEventId: null,
          events: [],
        }
      );
    const stat = fs.lstatSync(this.filePath, { throwIfNoEntry: false });
    if (stat === undefined)
      return {
        version: 1,
        projectId: this.projectId,
        revision: 1,
        activeEventId: null,
        events: [],
      };
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("Unsafe task mutation queue file");
    const queue = queueSchema.parse(JSON.parse(fs.readFileSync(this.filePath, "utf8")) as unknown);
    if (queue.projectId !== this.projectId) throw new Error("Task mutation queue owner mismatch");
    return queue;
  }

  private update<T>(operation: (queue: QueueRecord) => { queue: QueueRecord; result: T }): T {
    if (this.authority !== undefined) {
      const initial: QueueRecord = {
        version: 1,
        projectId: this.projectId,
        revision: 1,
        activeEventId: null,
        events: [],
      };
      return this.authority.mutate(
        ProjectRunAuthority.queueKey(this.projectId),
        initial,
        (stored) => {
          const current = parseTaskMutationQueue(stored);
          const output = operation(current);
          if (output.queue === current) return { value: current, result: output.result };
          const next = parseTaskMutationQueue({
            ...this.compact(output.queue),
            revision: current.revision + 1,
          });
          return { value: next, result: output.result };
        },
        parseTaskMutationQueue,
      );
    }
    ensureDirectory(path.dirname(this.filePath));
    return this.withLock(() => {
      const current = this.readQueue();
      const output = operation(current);
      if (output.queue === current) return output.result;
      this.write({ ...this.compact(output.queue), revision: current.revision + 1 });
      return output.result;
    });
  }

  private write(queueInput: QueueRecord): void {
    const queue = queueSchema.parse(queueInput);
    const temporary = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    const fd = fs.openSync(temporary, "wx", 0o600);
    try {
      fs.writeFileSync(fd, `${JSON.stringify(queue, null, 2)}\n`, "utf8");
      fs.fsyncSync(fd);
    } catch (error) {
      fs.closeSync(fd);
      fs.unlinkSync(temporary);
      throw error;
    }
    fs.closeSync(fd);
    try {
      fs.renameSync(temporary, this.filePath);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }

  private withLock<T>(operation: () => T): T {
    const lockPath = `${this.filePath}.lock`;
    let fd: number;
    try {
      fd = fs.openSync(lockPath, "wx", 0o600);
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "EEXIST"
      ) {
        throw new TaskMutationQueueConflictError("Another task mutation owns the project queue");
      }
      throw error;
    }
    try {
      return operation();
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lockPath);
    }
  }
}
