export const taskSessionRepositoryGuidance = [
  "Before planning or changing source, read the repository-root AGENTS.md and any more-specific AGENTS.md files that apply to the task.",
  "Inspect the repository-native OpenCode skills under .opencode/skills/ and load relevant skills using OpenCode's native skill mechanism before proceeding.",
  "Do not download or install skills or use external/global skills. Do not access the network to discover or obtain skills.",
  "If no relevant repository-local skill is available, continue using repository instructions. For task work unrelated to skills, follow existing repository and execution permissions, including for any required dependency installation from the project's package registry.",
] as const;
