import { z } from "zod";
import type { GitClient } from "../git/git-client.js";
import { ProjectRunAuthority } from "./project-run-authority.js";

const key = "task-original-baseline-v1";
const gitObject = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u);
const schema = z.strictObject({
  version: z.literal(1),
  projectId: z.string().min(1),
  cardId: z.string().min(1),
  attemptId: z.string().min(1),
  commit: gitObject,
  tree: gitObject,
  targetBranch: z.string().min(1),
});

export type OriginalTaskBaseline = z.infer<typeof schema>;

function parseOwned(value: unknown, authority: ProjectRunAuthority, cardId: string) {
  const record = schema.parse(value);
  if (
    record.projectId !== authority.projectId ||
    record.cardId !== cardId ||
    record.attemptId !== authority.store.attemptId ||
    authority.store.read()?.cardId !== cardId
  )
    throw new Error("Original Git baseline belongs to another task attempt");
  return record;
}

export function readOriginalTaskBaseline(
  projectId: string,
  cardId: string,
): OriginalTaskBaseline | null {
  const authority = ProjectRunAuthority.current(projectId);
  if (!authority) return null;
  return authority.read(key, (value) => parseOwned(value, authority, cardId));
}

/** Called only when preparing a new implementation branch. Use the retained
 * commit as the actual worktree start, including across interrupted preparation. */
export async function retainOriginalTaskBaseline(input: {
  authority: ProjectRunAuthority;
  cardId: string;
  repositoryPath: string;
  targetBranch: string;
  git: Pick<GitClient, "resolveCommitSha" | "getCommitTreeSha">;
}): Promise<OriginalTaskBaseline> {
  const { authority, cardId, git, repositoryPath, targetBranch } = input;
  const run = authority.store.read();
  if (
    run?.taskKind !== "implementation" ||
    run.pinned.repositoryPath !== repositoryPath ||
    run.cardId !== cardId
  )
    throw new Error(
      "Capturing original Git baseline requires the owned implementation preparation",
    );
  const validate = (value: unknown) => parseOwned(value, authority, cardId);
  const retained = authority.read(key, validate);
  if (retained) {
    if (
      retained.targetBranch !== targetBranch ||
      (await git.getCommitTreeSha(repositoryPath, retained.commit)) !== retained.tree
    )
      throw new Error("Retained original Git baseline is no longer verified");
    return retained;
  }
  const commit = await git.resolveCommitSha(repositoryPath, `refs/remotes/origin/${targetBranch}`);
  const baseline = validate({
    version: 1,
    projectId: authority.projectId,
    cardId,
    attemptId: authority.store.attemptId,
    commit,
    tree: await git.getCommitTreeSha(repositoryPath, commit),
    targetBranch,
  });
  return authority.mutate(
    key,
    null,
    (current) => {
      const value = current === null ? baseline : validate(current);
      return { value, result: value };
    },
    validate,
  );
}

export type TaskComparisonGit = Pick<
  GitClient,
  "getHeadSha" | "getCommitTreeSha" | "getRefSha" | "getMergeBases" | "isAncestor"
>;

export async function observeTaskComparisonBase(input: {
  original: OriginalTaskBaseline | null;
  git: TaskComparisonGit;
  worktree: string;
}): Promise<
  | { status: "unavailable"; reason: string }
  | {
      status: "available";
      original: OriginalTaskBaseline;
      candidateHead: string;
      currentTarget: string | null;
      incorporatedTarget: string | null;
    }
> {
  const { original, git, worktree } = input;
  if (!original)
    return { status: "unavailable", reason: "No verified task-start baseline was retained" };
  try {
    if ((await git.getCommitTreeSha(worktree, original.commit)) !== original.tree)
      return {
        status: "unavailable",
        reason: "Retained original tree does not match the local commit",
      };
    const candidateHead = await git.getHeadSha(worktree);
    if (!(await git.isAncestor(worktree, original.commit, candidateHead)))
      return {
        status: "unavailable",
        reason: "Candidate ancestry does not contain the original task baseline",
      };
    const currentTarget = await git.getRefSha(
      worktree,
      `refs/remotes/origin/${original.targetBranch}`,
    );
    const shared =
      currentTarget === null ? [] : await git.getMergeBases(worktree, candidateHead, currentTarget);
    const first = shared.length === 1 ? shared[0] : undefined;
    const incorporatedTarget =
      first !== undefined && (await git.isAncestor(worktree, original.commit, first))
        ? first
        : null;
    return { status: "available", original, candidateHead, currentTarget, incorporatedTarget };
  } catch {
    return {
      status: "unavailable",
      reason: "Required local Git baseline objects could not be verified",
    };
  }
}
