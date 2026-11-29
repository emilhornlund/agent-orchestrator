import { describe, expect, it } from "vitest";

import { buildTaskPlanningPrompt } from "../src/opencode/build-task-planning-prompt.js";
import { buildTaskSessionImplementationPrompt } from "../src/opencode/build-task-session-implementation-prompt.js";
import type { TaskPlan } from "../src/task-session/task-plan.js";
import type { TrelloCard } from "../src/trello/trello-client.js";

const projectId = "project-one";
const card: TrelloCard = {
  id: "card-one",
  name: "Implement the requested feature",
  desc: "Implement the behavior described by the task.",
  idList: "ready-list",
  idLabels: [],
  url: "https://trello.example/card-one",
};
const approvedPlan: TaskPlan = {
  version: 1,
  projectId,
  cardId: card.id,
  requirements: [
    {
      id: "REQ-1",
      text: "Implement the requested behavior.",
      verification: "Add and run a focused test.",
    },
  ],
  steps: [
    {
      id: "STEP-1",
      description: "Implement the behavior and its test.",
      requirementIds: ["REQ-1"],
      verification: "Run the focused test suite.",
    },
  ],
  assumptions: [],
  blockers: [],
};

const dependencyTask: TrelloCard = {
  ...card,
  desc: "Add a compatible development dependency using this repository's package manager.",
};
const prompts = [
  ["planning", buildTaskPlanningPrompt(projectId, dependencyTask)],
  [
    "planned implementation",
    buildTaskSessionImplementationPrompt({ projectId, card: dependencyTask, approvedPlan }),
  ],
  [
    "implementation without a plan",
    buildTaskSessionImplementationPrompt({ projectId, card: dependencyTask }),
  ],
] as const;

describe("task-session repository prompt guidance", () => {
  it.each(prompts)(
    "requires repository instructions and native skill discovery in %s",
    (_, prompt) => {
      expect(prompt).toContain("repository-root AGENTS.md");
      expect(prompt).toContain("more-specific AGENTS.md");
      expect(prompt).toContain(".opencode/skills/");
      expect(prompt).toContain("native skill mechanism");
    },
  );

  it.each(prompts)(
    "keeps skill discovery offline without blocking dependency work in %s",
    (_, prompt) => {
      expect(prompt).toContain("If no relevant repository-local skill is available");
      expect(prompt).toMatch(/do not download or install skills/i);
      expect(prompt).toContain("or use external/global skills");
      expect(prompt).toContain("Do not access the network to discover or obtain skills.");
      expect(prompt).not.toMatch(/access the network[,;.]/i);
      expect(prompt).toContain("the project's package registry");
      expect(prompt).toContain("existing repository and execution permissions");
    },
  );

  it("keeps the original task as scope while treating the plan as advisory", () => {
    const prompt = buildTaskSessionImplementationPrompt({
      projectId,
      card,
      approvedPlan,
    });

    expect(prompt).toContain('"id": "REQ-1"');
    expect(prompt).toContain(
      "Treat the plan as advisory. Adopt, adapt, or disregard it while preserving the original task scope",
    );
    expect(prompt).toContain(card.desc);
    expect(prompt).toContain("They are not approval requirements.");
    expect(prompt).toContain("do not silently broaden scope");
  });

  it("rejects plan/task identity mismatches before prompt construction", () => {
    expect(() =>
      buildTaskSessionImplementationPrompt({
        projectId,
        card,
        approvedPlan: { ...approvedPlan, cardId: "another-card" },
      }),
    ).toThrow("does not match the implementation task identity");
  });
});
