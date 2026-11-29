import fs from "node:fs";
import path from "node:path";
import type { GitClient } from "../git/git-client.js";
import { sanitizeControlledText } from "../security/redact-secrets.js";
import { ProjectRunAuthority } from "./project-run-authority.js";
import { getTaskSessionSourceSnapshotIdentity } from "./source-snapshot.js";
import {
  observeTaskComparisonBase,
  readOriginalTaskBaseline,
  type TaskComparisonGit,
} from "./task-baseline.js";

export type ReviewComparisonGit = TaskComparisonGit &
  Pick<
    GitClient,
    | "getWorktreePatch"
    | "getComparisonPaths"
    | "getIndexEntries"
    | "getUntrackedFiles"
    | "getHeadTrackedFiles"
  >;

const isComparisonGit = (git: Partial<ReviewComparisonGit>): git is ReviewComparisonGit =>
  git.getWorktreePatch !== undefined &&
  git.getComparisonPaths !== undefined &&
  git.getHeadSha !== undefined &&
  git.getCommitTreeSha !== undefined &&
  git.getRefSha !== undefined &&
  git.getMergeBases !== undefined &&
  git.isAncestor !== undefined &&
  git.getIndexEntries !== undefined &&
  git.getUntrackedFiles !== undefined &&
  git.getHeadTrackedFiles !== undefined;

function untrackedContent(
  worktree: string,
  file: string,
): { path: string; content?: string; omitted?: string } {
  const root = path.resolve(worktree);
  const absolute = path.resolve(root, file);
  const relative = path.relative(root, absolute);
  if (relative !== file || path.isAbsolute(file) || file.split(/[\\/]/u).includes(".."))
    throw new Error("Untracked review input escaped the worktree");
  if (fs.realpathSync(path.dirname(absolute)) !== path.dirname(absolute))
    throw new Error("Untracked review input traverses a symlink");
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink())
    return {
      path: file,
      content: sanitizeControlledText(`Symlink → ${fs.readlinkSync(absolute)}`),
    };
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024)
    return { path: file, omitted: "Not a regular text file within the evidence limit" };
  try {
    const bytes = fs.readFileSync(absolute);
    return {
      path: file,
      content: sanitizeControlledText(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { path: file, omitted: "Binary input; inspect the current repository file directly" };
  }
}

export async function collectReviewComparison(input: {
  git: Partial<ReviewComparisonGit>;
  projectId: string;
  cardId: string;
  worktree: string;
  contentIdentity: string;
  incorporatedTarget?: string;
}) {
  const { git, worktree } = input;
  const original = readOriginalTaskBaseline(input.projectId, input.cardId);
  if (!isComparisonGit(git) || original === null)
    return { status: "unavailable" as const, reason: "Original task comparison is unavailable" };
  const base = await observeTaskComparisonBase({ original, git, worktree });
  if (base.status === "unavailable") return base;
  const target = input.incorporatedTarget ?? base.incorporatedTarget;
  const verifiedTarget =
    target !== null &&
    (await git.isAncestor(worktree, original.commit, target)) &&
    (await git.isAncestor(worktree, target, base.candidateHead))
      ? target
      : null;
  const from = async (sha: string) => ({
    base: sha,
    patch: sanitizeControlledText(await git.getWorktreePatch(worktree, sha)),
    paths: (await git.getComparisonPaths(worktree, sha)).map(sanitizeControlledText),
  });
  const [cumulative, taskAttributed, inheritedPaths, untracked] = await Promise.all([
    from(original.commit),
    verifiedTarget === null || verifiedTarget === original.commit ? null : from(verifiedTarget),
    verifiedTarget === null || verifiedTarget === original.commit
      ? []
      : git.getComparisonPaths(worktree, original.commit, verifiedTarget),
    git.getUntrackedFiles(worktree),
  ]);
  const files = untracked.map((file) => ({
    ...untrackedContent(worktree, file),
    path: sanitizeControlledText(file),
  }));
  if (
    (await git.getHeadSha(worktree)) !== base.candidateHead ||
    (await getTaskSessionSourceSnapshotIdentity(git, worktree)) !== input.contentIdentity
  )
    throw new Error("Source or Git head changed during review comparison capture");
  return {
    status: "available" as const,
    contentIdentity: input.contentIdentity,
    original,
    candidateHead: base.candidateHead,
    currentTarget: base.currentTarget,
    incorporatedTarget: verifiedTarget,
    cumulative,
    taskAttributed:
      verifiedTarget === original.commit ? ("same as cumulative" as const) : taskAttributed,
    inheritedPaths: inheritedPaths.map(sanitizeControlledText),
    untracked: files,
    ...(verifiedTarget === null
      ? {
          attribution:
            "Target attribution uncertain; use cumulative evidence without excluding paths",
        }
      : {}),
  };
}

export function renderReviewComparison(
  projectId: string,
  comparison: Awaited<ReturnType<typeof collectReviewComparison>>,
): string {
  const content = JSON.stringify(comparison);
  if (Buffer.byteLength(content) <= 64 * 1024 || comparison.status !== "available") return content;
  const authority = ProjectRunAuthority.current(projectId);
  const artifact =
    authority && Buffer.byteLength(content) <= 16 * 1024 * 1024
      ? authority.store.writeArtifact(Buffer.from(content), "application/json")
      : null;
  return JSON.stringify({
    status: "bounded",
    contentIdentity: comparison.contentIdentity,
    candidateHead: comparison.candidateHead,
    original: comparison.original,
    incorporatedTarget: comparison.incorporatedTarget,
    currentTarget: comparison.currentTarget,
    pathSample: [
      ...comparison.cumulative.paths,
      ...comparison.untracked.map(({ path: file }) => file),
    ].slice(0, 100),
    ...(artifact
      ? {
          artifact,
          note: "Read the comparison artifact for the complete available patch and path inventory",
        }
      : {
          note: "Complete comparison exceeds the available evidence limit; only a path sample is supplied",
        }),
  });
}
