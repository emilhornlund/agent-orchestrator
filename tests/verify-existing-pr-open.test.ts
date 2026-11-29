import { expect, it, vi } from "vitest";
import type { ProjectConfig } from "../src/config/config.js";
import type { GitHubClient } from "../src/github/github-client.js";
import { verifyExistingPrOpen } from "../src/orchestrator/verify-existing-pr-open.js";

const project = {
  id: "project",
  repository: { github: "owner/repo", path: "/repo", defaultBranch: "main" },
} as ProjectConfig;
const url = "https://github.com/owner/repo/pull/9";
const branch = "agent/card";
const parent = "a".repeat(40);
const candidate = "b".repeat(40);
const view = (headRefOid: string) => ({
  url,
  state: "OPEN",
  headRefOid,
  headRefName: branch,
  baseRefName: "main",
  headRepository: { name: "repo" },
  headRepositoryOwner: { login: "owner" },
});

it("rechecks the known previous head once after an owned push and requires the exact new head", async () => {
  const findPullRequestState = vi
    .fn()
    .mockResolvedValueOnce(view(parent))
    .mockResolvedValueOnce(view(candidate));
  await verifyExistingPrOpen({
    project,
    github: { findPullRequestState } as unknown as GitHubClient,
    cardId: "card",
    branch,
    pullRequestUrl: url,
    expectedHeadSha: candidate,
    previousHeadForReadback: parent,
  });
  expect(findPullRequestState).toHaveBeenCalledTimes(2);
});

it("does not retry an unrelated head or altered repository while verifying the existing PR", async () => {
  const findPullRequestState = vi.fn().mockResolvedValue(view("c".repeat(40)));
  const options = {
    project,
    github: { findPullRequestState } as unknown as GitHubClient,
    cardId: "card",
    branch,
    pullRequestUrl: url,
    expectedHeadSha: candidate,
    previousHeadForReadback: parent,
  };
  await expect(verifyExistingPrOpen(options)).rejects.toThrow(/identity changed/);
  expect(findPullRequestState).toHaveBeenCalledOnce();
  findPullRequestState
    .mockClear()
    .mockResolvedValue({ ...view(parent), headRepositoryOwner: { login: "other" } });
  await expect(verifyExistingPrOpen(options)).rejects.toThrow(/identity changed/);
  expect(findPullRequestState).toHaveBeenCalledOnce();
});
