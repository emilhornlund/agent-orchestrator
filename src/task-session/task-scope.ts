import { z } from "zod";
import { sanitizeControlledText } from "../security/redact-secrets.js";
import type { TrelloCard } from "../trello/trello-client.js";
import { ProjectRunAuthority } from "./project-run-authority.js";

const key = "task-scope-v1";
const identity = z.string().min(1);
const cardScope = z.strictObject({ name: z.string(), desc: z.string(), url: z.string() });
const taskScopeSchema = z
  .strictObject({
    version: z.literal(1),
    revision: z.literal(1),
    projectId: identity,
    cardId: identity,
    attemptId: identity,
    originalCard: cardScope,
    criterion: z.strictObject({
      id: z.literal("CARD"),
      provenance: z.strictObject({
        kind: z.literal("trello-card"),
        passage: z.enum(["name", "desc"]),
      }),
    }),
  })
  .refine(
    (scope) =>
      scope.criterion.provenance.passage === (scope.originalCard.desc.trim() ? "desc" : "name"),
    "The card criterion must point to the original description, or the title on a terse card",
  );

export type TaskScope = z.infer<typeof taskScopeSchema>;

function expectedOwner(authority: ProjectRunAuthority, cardId: string) {
  const record = authority.store.read();
  if (
    record?.taskKind !== "implementation" ||
    record.projectId !== authority.projectId ||
    record.cardId !== cardId ||
    record.attemptId !== authority.store.attemptId
  )
    throw new Error("Task scope requires the canonical implementation attempt for this card");
  return { projectId: record.projectId, cardId, attemptId: record.attemptId };
}

function parseOwnedScope(
  value: unknown,
  owner: ReturnType<typeof expectedOwner>,
  expectedRevision?: number,
): TaskScope {
  const scope = taskScopeSchema.parse(value);
  if (
    scope.projectId !== owner.projectId ||
    scope.cardId !== owner.cardId ||
    scope.attemptId !== owner.attemptId ||
    (expectedRevision !== undefined && scope.revision !== expectedRevision)
  )
    throw new Error("Task scope belongs to another attempt or revision");
  return scope;
}

/** Retain the literal card, not an AI decomposition of its requirements. */
export function retainOriginalTaskScope(
  authority: ProjectRunAuthority,
  card: TrelloCard,
): TaskScope {
  const owner = expectedOwner(authority, card.id);
  const validate = (value: unknown) => parseOwnedScope(value, owner);
  const existing = authority.read(key, validate);
  if (existing !== null) return existing;

  const originalCard = {
    name: sanitizeControlledText(card.name),
    desc: sanitizeControlledText(card.desc),
    url: sanitizeControlledText(card.url),
  };
  const scope = validate({
    version: 1,
    revision: 1,
    ...owner,
    originalCard,
    criterion: {
      id: "CARD",
      provenance: { kind: "trello-card", passage: originalCard.desc.trim() ? "desc" : "name" },
    },
  });
  return authority.mutate(
    key,
    null,
    (current) => {
      const retained = current === null ? scope : validate(current);
      return { value: retained, result: retained };
    },
    validate,
  );
}

/** Legacy attempts do not acquire a new original task from an observed card edit. */
export function readTaskScope(
  projectId: string,
  cardId: string,
  expectedRevision?: number,
): TaskScope | null {
  const authority = ProjectRunAuthority.current(projectId);
  if (!authority) return null;
  const owner = expectedOwner(authority, cardId);
  return authority.read(key, (value) => parseOwnedScope(value, owner, expectedRevision));
}
