import type { CardAttachmentPromptContext } from "../context/card-attachment-prompt.js";
import {
  OpenCodeClient,
  extractOpenCodeTextOutput,
  type OpenCodeRunOptions,
  type OpenCodeRunResult,
} from "../opencode/opencode-client.js";
import { buildTaskPlanningPrompt } from "../opencode/build-task-planning-prompt.js";
import type { TrelloAttachment, TrelloCard } from "../trello/trello-client.js";
import { runWithPrimaryTaskSession } from "./primary-task-session.js";
import type { PendingPrimaryInspection } from "./run-primary-operation.js";
import { TaskExecutionStore } from "./task-execution-store.js";
import { TaskPlanStore, type StoredTaskPlan } from "./task-plan-store.js";
import { cardWithOriginalTaskScope, readTaskScope } from "./task-scope.js";
import {
  parseTaskPlanningResult,
  type TaskClarificationResult,
  type TaskPlan,
} from "./task-plan.js";

export class TaskPlanningOperationError extends Error {
  constructor(
    message: string,
    public readonly runResult?: OpenCodeRunResult,
    public readonly advisoryFailure = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "TaskPlanningOperationError";
  }
}

export class TaskClarificationRequiredError extends Error {
  constructor(public readonly clarification: TaskClarificationResult) {
    super(
      `Essential task information is missing: ${clarification.reason}. Questions: ${clarification.questions.join("; ")}`,
    );
    this.name = "TaskClarificationRequiredError";
  }
}

export interface RunTaskPlanningOptions {
  taskRecordStore: TaskExecutionStore;
  planStore: TaskPlanStore;
  openCode: OpenCodeClient;
  projectId: string;
  card: TrelloCard;
  attachments?: readonly TrelloAttachment[];
  attachmentContext?: CardAttachmentPromptContext;
  runOptions: Omit<OpenCodeRunOptions, "prompt" | "sessionId" | "captureSessionId">;
  inspectSessionCreation?: () => Promise<"absent" | "present" | "unknown">;
  /** Durable advisory operation identity and trusted evidence location. */
  primaryOperation?: {
    operationId: string;
    trustedRoot: string;
    cwd: string;
    activity?: string;
    inspectPending?: (
      entry: NonNullable<
        import("./task-execution-record.js").TaskExecutionRecord["primaryOperations"]
      >[string],
    ) => Promise<PendingPrimaryInspection>;
  };
}

export interface TaskPlanningOperationResult {
  plan: TaskPlan;
  storedPlan: StoredTaskPlan;
  runResult: OpenCodeRunResult;
}

function parsePlanArtifact(output: string): ReturnType<typeof parseTaskPlanningResult> {
  const assistantText = extractOpenCodeTextOutput(output);
  let value: unknown;

  try {
    value = JSON.parse(assistantText) as unknown;
  } catch (error) {
    if (error instanceof TaskClarificationRequiredError) throw error;
    throw new TaskPlanningOperationError(
      "OpenCode planning response was not a JSON plan artifact",
      undefined,
      true,
      { cause: error },
    );
  }

  return parseTaskPlanningResult(value);
}

export async function runTaskPlanningOperation(
  options: RunTaskPlanningOptions,
): Promise<TaskPlanningOperationResult> {
  const {
    taskRecordStore,
    planStore,
    openCode,
    projectId,
    card,
    attachments = [],
    attachmentContext,
    runOptions,
  } = options;

  if (planStore.read(card.id) !== null) {
    throw new TaskPlanningOperationError(
      `A plan already exists for ${projectId}/${card.id}; refusing to replace it`,
    );
  }

  const scope = readTaskScope(projectId, card.id);
  const prompt = buildTaskPlanningPrompt(
    projectId,
    cardWithOriginalTaskScope(card, scope),
    attachments,
    attachmentContext,
  );
  const runResult = await runWithPrimaryTaskSession(
    taskRecordStore,
    openCode,
    projectId,
    card.id,
    { ...runOptions, prompt, structuredOutput: true },
    options.inspectSessionCreation === undefined
      ? {}
      : { inspectCreation: options.inspectSessionCreation },
    {
      role: "advisory",
      operationId:
        options.primaryOperation?.operationId ??
        `${taskRecordStore.read(card.id)?.operationKey ?? card.id}:planning`,
      activity: options.primaryOperation?.activity ?? "planning",
      ...(options.primaryOperation?.inspectPending === undefined
        ? {}
        : { inspectPending: options.primaryOperation.inspectPending }),
    },
  );

  if (runResult.exitCode !== 0) {
    throw new TaskPlanningOperationError(
      `OpenCode planning exited with code ${runResult.exitCode}`,
      runResult,
      true,
    );
  }

  let plan: TaskPlan;

  try {
    const result = parsePlanArtifact(runResult.output);
    if ("outcome" in result) {
      if (result.projectId !== projectId || result.cardId !== card.id)
        throw new TaskPlanningOperationError(
          `OpenCode clarification identity does not match ${projectId}/${card.id}`,
          runResult,
          true,
        );
      throw new TaskClarificationRequiredError(result);
    }
    plan = result;
  } catch (error) {
    if (error instanceof TaskClarificationRequiredError) throw error;
    throw new TaskPlanningOperationError(
      "Could not parse and validate the OpenCode task plan",
      runResult,
      true,
      { cause: error },
    );
  }

  if (plan.projectId !== projectId || plan.cardId !== card.id) {
    throw new TaskPlanningOperationError(
      `OpenCode task plan identity does not match ${projectId}/${card.id}`,
      runResult,
      true,
    );
  }

  const taskRecord = taskRecordStore.read(card.id);

  if (
    taskRecord === null ||
    taskRecord.projectId !== projectId ||
    taskRecord.cardId !== card.id ||
    taskRecord.phase !== "planning" ||
    taskRecord.primarySessionId === undefined ||
    taskRecord.sessionCreationStatus !== "bound"
  ) {
    throw new TaskPlanningOperationError(
      `Task ownership or planning phase changed before the plan could be saved for ${projectId}/${card.id}`,
      runResult,
    );
  }

  const storedPlan = planStore.create(plan, taskRecord.revision, taskRecord.operationKey);

  return { plan, storedPlan, runResult };
}
