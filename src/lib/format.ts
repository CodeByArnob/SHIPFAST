/** Converts internal status/action tokens (e.g. `awaiting_approval`, `project_open`) into clean display text with zero underscores. */
export function humanizeToken(raw: string | null | undefined): string {
  if (!raw) return "";
  const special: Record<string, string> = {
    openai: "OpenAI",
    openai_compatible: "OpenAI Compatible",
    anthropic: "Anthropic",
    gemini: "Google Gemini",
    ollama: "Ollama",
    qa: "QA",
    pre_release: "Pre Release",
    git_commit: "Git Commit",
    git_push: "Git Push",
    git_pull: "Git Pull",
    git_discard: "Git Discard",
    git_tag: "Git Tag",
    github_release_create: "GitHub Release Create",
    in_progress: "In Progress",
    awaiting_approval: "Awaiting Approval",
    autonomous_safe: "Autonomous Safe",
    tool_call: "Tool Call",
    tool_result: "Tool Result",
    file_write: "File Write",
    file_delete: "File Delete",
    file_rename: "File Rename",
    project_open: "Project Open",
    run_command: "Run Command",
    ai_provider_save: "AI Provider Save",
    version_bump: "Version Bump",
    checkpoint_rollback: "Checkpoint Rollback",
    workflow_approval: "Workflow Approval",
    workflow_command: "Workflow Command",
  };
  if (special[raw]) return special[raw];
  return raw
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
