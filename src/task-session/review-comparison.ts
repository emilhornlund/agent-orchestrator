import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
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

const snapshotLimit = 16 * 1024 * 1024;
const previousKey = "last-reviewed-comparison-v1";
const snapshot = z.object({
  status: z.literal("available"),
  contentIdentity: z.string(),
  candidateHead: z.string(),
  original: z.object({ commit: z.string(), attemptId: z.string() }),
  incorporatedTarget: z.string().nullable(),
  cumulative: z.object({ patch: z.string() }),
  untracked: z.array(
    z.object({ path: z.string(), content: z.string().optional(), omitted: z.string().optional() }),
  ),
});
const checkpoint = z.strictObject({
  cardId: z.string(),
  contentIdentity: z.string(),
  artifact: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
});
type ReviewComparison = Awaited<ReturnType<typeof collectReviewComparison>>;

export function retainReviewedComparison(
  projectId: string,
  cardId: string,
  comparison: ReviewComparison,
): void {
  const authority = ProjectRunAuthority.current(projectId);
  if (!authority || comparison.status !== "available") return;
  const bytes = Buffer.from(JSON.stringify(comparison));
  if (bytes.length > snapshotLimit) return;
  const artifact = authority.store.writeArtifact(bytes, "application/json");
  const value = { cardId, contentIdentity: comparison.contentIdentity, artifact: artifact.id };
  authority.mutate(previousKey, null, () => ({ value, result: null }), checkpoint.parse);
}

function comparisonEntries(
  patch: string,
  untracked: z.infer<typeof snapshot>["untracked"],
): Map<string, string> {
  const values = new Map<string, string>();
  for (const group of patch.split(/(?=^diff --git )/mu).filter(Boolean)) {
    values.set(group.split("\n", 1)[0]!, group);
  }
  for (const file of untracked) values.set(`untracked ${file.path}`, JSON.stringify(file));
  return values;
}

export async function renderCorrectionComparison(input: {
  git: Partial<ReviewComparisonGit>;
  worktree: string;
  projectId: string;
  cardId: string;
  comparison: ReviewComparison;
  previousIdentity?: string;
  parentHead?: string;
}): Promise<string> {
  const authority = ProjectRunAuthority.current(input.projectId);
  const current = input.comparison;
  const unavailable = (reason: string) => JSON.stringify({ status: "unavailable", reason });
  if (current.status !== "available" || !isComparisonGit(input.git))
    return unavailable("No verified current comparison");
  const { git, worktree } = input;
  const from = input.previousIdentity;
  let evidence: unknown;
  if (from !== undefined) {
    const previous = authority?.read(previousKey, checkpoint.parse);
    if (!previous || previous.cardId !== input.cardId || previous.contentIdentity !== from)
      return unavailable("The exact previous dirty review snapshot was not retained");
    let parsed: z.infer<typeof snapshot>;
    try {
      parsed = snapshot.parse(
        JSON.parse(
          authority!.store.readArtifact(previous.artifact, snapshotLimit).toString("utf8"),
        ),
      );
    } catch {
      return unavailable("Previous comparison artifact cannot be verified");
    }
    if (
      parsed.contentIdentity !== from ||
      parsed.original.commit !== current.original.commit ||
      parsed.original.attemptId !== current.original.attemptId
    )
      return unavailable("Previous comparison identity does not match this attempt");
    const before = comparisonEntries(parsed.cumulative.patch, parsed.untracked);
    const after = comparisonEntries(current.cumulative.patch, current.untracked);
    evidence = {
      status: from === current.contentIdentity ? "unchanged" : "available",
      from: { head: parsed.candidateHead, content: from, target: parsed.incorporatedTarget },
      to: {
        head: current.candidateHead,
        content: current.contentIdentity,
        target: current.incorporatedTarget,
      },
      upstreamAttribution:
        parsed.incorporatedTarget === current.incorporatedTarget
          ? "unchanged target basis"
          : "target basis changed; use attributed cumulative comparison before attributing regressions",
      note: "These are the changed original-relative patch entries before and after the correction, including deletions; the previous dirty snapshot is not approximated with HEAD.",
      entries:
        from === current.contentIdentity
          ? []
          : [...new Set([...before.keys(), ...after.keys()])].flatMap((path) =>
              before.get(path) === after.get(path)
                ? []
                : [{ path, before: before.get(path) ?? null, after: after.get(path) ?? null }],
            ),
    };
  } else if (input.parentHead !== undefined) {
    if (!(await git.isAncestor(worktree, input.parentHead, current.candidateHead)))
      return unavailable("The observed previous PR head is not verified candidate ancestry");
    const inherited =
      current.incorporatedTarget === null
        ? null
        : !(await git.isAncestor(worktree, current.incorporatedTarget, input.parentHead));
    const patch = sanitizeControlledText(await git.getWorktreePatch(worktree, input.parentHead));
    evidence = {
      status: patch.length === 0 && current.untracked.length === 0 ? "unchanged" : "available",
      from: { head: input.parentHead },
      to: { head: current.candidateHead, content: current.contentIdentity },
      includesIncorporatedTargetChanges: inherited,
      note: "A correction containing upstream changes is not wholly task-authored; use the task-attributed comparison for that distinction.",
      paths: (await git.getComparisonPaths(worktree, input.parentHead)).map(sanitizeControlledText),
      patch,
      untracked: current.untracked,
    };
  } else return unavailable("No prior correction or reviewed snapshot is available");

  if (
    (await git.getHeadSha(worktree)) !== current.candidateHead ||
    (await getTaskSessionSourceSnapshotIdentity(git, worktree)) !== current.contentIdentity
  )
    throw new Error("Source or Git head changed during correction comparison capture");
  const text = JSON.stringify(evidence);
  if (Buffer.byteLength(text) <= 64 * 1024) return text;
  return authority && Buffer.byteLength(text) <= snapshotLimit
    ? JSON.stringify({
        status: "bounded",
        artifact: authority.store.writeArtifact(Buffer.from(text), "application/json"),
        contentIdentity: current.contentIdentity,
      })
    : unavailable("Correction comparison exceeds the readable evidence limit");
}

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
