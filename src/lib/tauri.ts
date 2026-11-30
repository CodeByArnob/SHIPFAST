import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AgentCheckpoint,
  AgentRole,
  AgentRun,
  AgentStep,
  AiProviderConfig,
  AppSettings,
  ApprovalRequest,
  AuditLogEntry,
  ChatMessage,
  ChatThread,
  FileContent,
  FileNode,
  GitBranchInfo,
  GitCommitInfo,
  GitRepoStatus,
  GitStashEntry,
  PlanDiffEntry,
  PlanRevision,
  Project,
  ProjectPlan,
  ProjectSearchResult,
  ProviderKind,
  ProviderTestResult,
  ReleaseRecord,
  SecurityPolicyConfig,
  VerificationRun,
  WorkflowDefinition,
  WorkflowRun,
} from "../types/domain";

export interface TauriStreamDeltaEvent {
  threadId: string;
  messageId: string;
  delta: string;
}

export interface TauriStreamDoneEvent {
  threadId: string;
  message: ChatMessage;
}

export interface TauriStreamErrorEvent {
  threadId: string;
  error: string;
}

export interface TerminalOutputEvent {
  sessionId: string;
  data: string;
}

export interface TerminalExitEvent {
  sessionId: string;
  exitCode: number | null;
}

export interface AgentEvent {
  run: AgentRun;
  step?: AgentStep;
  approval?: ApprovalRequest;
}

export interface VerificationEvent {
  run: VerificationRun;
}

export interface WorkflowEvent {
  run: WorkflowRun;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(
      `Desktop IPC command "${cmd}" requires the SHIPFAST Tauri desktop runtime.`
    );
  }
  return invoke<T>(cmd, args);
}

export const api = {
  // System & Settings
  healthCheck: () => call<string>("health_check"),
  getSettings: () => call<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) => call<AppSettings>("save_settings", { settings }),
  getDashboardSummary: () =>
    call<{
      projectCount: number;
      activeRuns: number;
      pendingApprovals: number;
      recentVerificationRuns: VerificationRun[];
      recentAuditCount: number;
      interruptedRuns: AgentRun[];
    }>("get_dashboard_summary"),

  // Projects
  listProjects: () => call<Project[]>("list_projects"),
  openExistingProject: (path: string) => call<Project>("open_existing_project", { path }),
  createNewProject: (input: {
    parentDir: string;
    name: string;
    template: "vite-react-ts" | "rust-bin" | "node-ts" | "python-pkg" | "blank";
    initGit: boolean;
  }) => call<Project>("create_new_project", { input }),
  cloneGitProject: (input: { url: string; parentDir: string; folderName?: string }) =>
    call<Project>("clone_git_project", { input }),
  updateProjectConfig: (input: {
    projectId: string;
    name: string;
    description: string;
    buildCommand: string | null;
    testCommand: string | null;
    lintCommand: string | null;
    typecheckCommand: string | null;
  }) => call<Project>("update_project_config", { input }),
  removeProject: (projectId: string) => call<void>("remove_project", { projectId }),
  indexProjectFiles: (projectId: string) => call<Project>("index_project_files", { projectId }),
  getFileTree: (projectId: string) => call<FileNode[]>("get_file_tree", { projectId }),
  readProjectFile: (projectId: string, relativePath: string) =>
    call<FileContent>("read_project_file", { projectId, relativePath }),
  writeProjectFile: (projectId: string, relativePath: string, content: string) =>
    call<FileContent>("write_project_file", { projectId, relativePath, content }),
  createProjectEntry: (projectId: string, relativePath: string, isDir: boolean) =>
    call<void>("create_project_entry", { projectId, relativePath, isDir }),
  deleteProjectEntry: (projectId: string, relativePath: string) =>
    call<void>("delete_project_entry", { projectId, relativePath }),
  renameProjectEntry: (projectId: string, oldRelativePath: string, newRelativePath: string) =>
    call<void>("rename_project_entry", { projectId, oldRelativePath, newRelativePath }),
  searchProjectFiles: (projectId: string, query: string, maxResults?: number) =>
    call<ProjectSearchResult[]>("search_project_files", { projectId, query, maxResults }),

  // Terminal (PTY)
  spawnTerminal: (projectId: string, cols: number, rows: number) =>
    call<{ sessionId: string; shell: string }>("spawn_terminal", { projectId, cols, rows }),
  writeTerminal: (sessionId: string, data: string) =>
    call<void>("write_terminal", { sessionId, data }),
  resizeTerminal: (sessionId: string, cols: number, rows: number) =>
    call<void>("resize_terminal", { sessionId, cols, rows }),
  killTerminal: (sessionId: string) => call<void>("kill_terminal", { sessionId }),

  // AI Providers & Chat
  listAiProviders: () => call<AiProviderConfig[]>("list_ai_providers"),
  saveAiProvider: (input: {
    id?: string;
    name: string;
    kind: ProviderKind;
    baseUrl: string;
    defaultModel: string;
    apiKey?: string;
    isDefault: boolean;
    enabled: boolean;
  }) => call<AiProviderConfig>("save_ai_provider", { input }),
  deleteAiProvider: (providerId: string) => call<void>("delete_ai_provider", { providerId }),
  testAiProvider: (providerId: string) =>
    call<ProviderTestResult>("test_ai_provider", { providerId }),
  listChatThreads: (projectId: string | null) =>
    call<ChatThread[]>("list_chat_threads", { projectId }),
  createChatThread: (input: {
    projectId: string | null;
    title: string;
    providerId: string | null;
    model: string | null;
    contextFiles: string[];
  }) => call<ChatThread>("create_chat_thread", { input }),
  updateThreadContext: (threadId: string, contextFiles: string[], providerId?: string | null, model?: string | null) =>
    call<ChatThread>("update_thread_context", { threadId, contextFiles, providerId, model }),
  deleteChatThread: (threadId: string) => call<void>("delete_chat_thread", { threadId }),
  listChatMessages: (threadId: string) => call<ChatMessage[]>("list_chat_messages", { threadId }),
  sendChatMessage: (input: {
    threadId: string;
    content: string;
    providerId: string;
    model: string;
    contextFiles: string[];
  }) => call<ChatMessage>("send_chat_message", { input }),

  // Planning
  getProjectPlan: (projectId: string) => call<ProjectPlan>("get_project_plan", { projectId }),
  saveProjectPlan: (input: {
    projectId: string;
    title: string;
    specification: string;
    architecture: string;
    milestones: ProjectPlan["milestones"];
    tasks: ProjectPlan["tasks"];
    revisionSummary: string;
  }) => call<ProjectPlan>("save_project_plan", { input }),
  generateAiPlan: (input: {
    projectId: string;
    providerId: string;
    model: string;
    goal: string;
    contextFiles: string[];
  }) => call<ProjectPlan>("generate_ai_plan", { input }),
  reviseAiPlan: (input: {
    projectId: string;
    providerId: string;
    model: string;
    instructions: string;
    contextFiles: string[];
  }) => call<ProjectPlan>("revise_ai_plan", { input }),
  listPlanRevisions: (planId: string) => call<PlanRevision[]>("list_plan_revisions", { planId }),
  diffPlanRevisions: (planId: string, fromVersion: number, toVersion: number) =>
    call<PlanDiffEntry[]>("diff_plan_revisions", { planId, fromVersion, toVersion }),

  // Multi-Agent Execution Engine
  listAgentRuns: (projectId: string) => call<AgentRun[]>("list_agent_runs", { projectId }),
  getAgentRunDetails: (runId: string) =>
    call<{ run: AgentRun; steps: AgentStep[]; checkpoints: AgentCheckpoint[] }>(
      "get_agent_run_details",
      { runId }
    ),
  startAgentRun: (input: {
    projectId: string;
    role: AgentRole;
    goal: string;
    providerId: string;
    model: string;
    taskId?: string | null;
    maxIterations?: number;
    contextFiles?: string[];
  }) => call<AgentRun>("start_agent_run", { input }),
  pauseAgentRun: (runId: string) => call<AgentRun>("pause_agent_run", { runId }),
  resumeAgentRun: (runId: string) => call<AgentRun>("resume_agent_run", { runId }),
  cancelAgentRun: (runId: string) => call<AgentRun>("cancel_agent_run", { runId }),
  retryAgentRun: (runId: string) => call<AgentRun>("retry_agent_run", { runId }),
  rollbackCheckpoint: (checkpointId: string) =>
    call<void>("rollback_checkpoint", { checkpointId }),

  // Security, Approvals & Audit
  listPendingApprovals: (projectId?: string | null) =>
    call<ApprovalRequest[]>("list_pending_approvals", { projectId: projectId ?? null }),
  resolveApproval: (approvalId: string, approved: boolean, note?: string) =>
    call<ApprovalRequest>("resolve_approval", { approvalId, approved, note }),
  getSecurityPolicy: (projectId: string | null) =>
    call<SecurityPolicyConfig>("get_security_policy", { projectId }),
  saveSecurityPolicy: (policy: SecurityPolicyConfig) =>
    call<SecurityPolicyConfig>("save_security_policy", { policy }),
  listAuditLogs: (projectId?: string | null, limit?: number) =>
    call<AuditLogEntry[]>("list_audit_logs", { projectId: projectId ?? null, limit: limit ?? 200 }),

  // Verification
  listVerificationRuns: (projectId: string) =>
    call<VerificationRun[]>("list_verification_runs", { projectId }),
  runVerificationSuite: (input: {
    projectId: string;
    includeTests: boolean;
    includeBuild: boolean;
    includeLint: boolean;
    includeTypecheck: boolean;
    includeSecurity: boolean;
  }) => call<VerificationRun>("run_verification_suite", { input }),

  // Git
  getGitStatus: (projectId: string) => call<GitRepoStatus>("get_git_status", { projectId }),
  getGitDiff: (projectId: string, filePath?: string | null, staged?: boolean) =>
    call<string>("get_git_diff", { projectId, filePath: filePath ?? null, staged: staged ?? false }),
  listGitBranches: (projectId: string) => call<GitBranchInfo[]>("list_git_branches", { projectId }),
  listGitStashes: (projectId: string) => call<GitStashEntry[]>("list_git_stashes", { projectId }),
  listGitCommits: (projectId: string, limit?: number) =>
    call<GitCommitInfo[]>("list_git_commits", { projectId, limit: limit ?? 30 }),
  gitStageFiles: (projectId: string, paths: string[]) =>
    call<GitRepoStatus>("git_stage_files", { projectId, paths }),
  gitUnstageFiles: (projectId: string, paths: string[]) =>
    call<GitRepoStatus>("git_unstage_files", { projectId, paths }),
  gitCommit: (projectId: string, message: string) =>
    call<GitCommitInfo>("git_commit", { projectId, message }),
  gitCreateBranch: (projectId: string, name: string, checkout: boolean) =>
    call<GitBranchInfo[]>("git_create_branch", { projectId, name, checkout }),
  gitCheckoutBranch: (projectId: string, name: string) =>
    call<GitRepoStatus>("git_checkout_branch", { projectId, name }),
  gitPull: (projectId: string) => call<string>("git_pull", { projectId }),
  gitPush: (projectId: string, forceApproved: boolean) =>
    call<string>("git_push", { projectId, forceApproved }),
  gitStashPush: (projectId: string, message: string) =>
    call<GitStashEntry[]>("git_stash_push", { projectId, message }),
  gitStashApply: (projectId: string, index: number, pop: boolean) =>
    call<GitRepoStatus>("git_stash_apply", { projectId, index, pop }),
  gitDiscardChanges: (projectId: string, relativePath: string, explicitConfirm: boolean) =>
    call<GitRepoStatus>("git_discard_changes", { projectId, relativePath, explicitConfirm }),
  gitDeleteBranch: (projectId: string, name: string) =>
    call<GitBranchInfo[]>("git_delete_branch", { projectId, name }),
  gitCreateTag: (projectId: string, tagName: string, message: string) =>
    call<void>("git_create_tag", { projectId, tagName, message }),

  // Workflows
  listWorkflows: (projectId: string) => call<WorkflowDefinition[]>("list_workflows", { projectId }),
  saveWorkflow: (workflow: WorkflowDefinition) =>
    call<WorkflowDefinition>("save_workflow", { workflow }),
  deleteWorkflow: (workflowId: string) => call<void>("delete_workflow", { workflowId }),
  listWorkflowRuns: (projectId: string) => call<WorkflowRun[]>("list_workflow_runs", { projectId }),
  executeWorkflow: (workflowId: string) => call<WorkflowRun>("execute_workflow", { workflowId }),
  cancelWorkflowRun: (runId: string) => call<WorkflowRun>("cancel_workflow_run", { runId }),

  // Releases
  getProjectVersion: (projectId: string) =>
    call<{ version: string; sourceFile: string | null }>("get_project_version", { projectId }),
  bumpProjectVersion: (projectId: string, newVersion: string) =>
    call<{ version: string; updatedFiles: string[] }>("bump_project_version", {
      projectId,
      newVersion,
    }),
  listReleases: (projectId: string) => call<ReleaseRecord[]>("list_releases", { projectId }),
  prepareReleaseDraft: (input: {
    projectId: string;
    version: string;
    title: string;
    sinceTag?: string | null;
  }) => call<ReleaseRecord>("prepare_release_draft", { input }),
  updateReleaseDraft: (releaseId: string, title: string, changelog: string) =>
    call<ReleaseRecord>("update_release_draft", { releaseId, title, changelog }),
  publishGithubRelease: (releaseId: string, draftOnly: boolean, explicitApproval: boolean) =>
    call<ReleaseRecord>("publish_github_release", {
      releaseId,
      draftOnly,
      explicitApproval,
    }),
};

export async function subscribeEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const unlisten = await listen<T>(eventName, (ev) => handler(ev.payload));
  return () => {
    try {
      const maybePromise = unlisten() as unknown;
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === "function") {
        (maybePromise as Promise<unknown>).catch(() => {});
      }
    } catch {
      // Ignore cleanup errors during window/test teardown
    }
  };
}
