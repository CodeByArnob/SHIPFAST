export type ThemeMode = "midnight" | "daylight" | "high-contrast";

export type NavSection =
  | "dashboard"
  | "workspace"
  | "ai"
  | "planning"
  | "agents"
  | "verification"
  | "git"
  | "workflows"
  | "releases"
  | "security"
  | "settings";

export interface AppSettings {
  theme: ThemeMode;
  reducedTransparency: boolean;
  reducedMotion: boolean;
  defaultApprovalMode: "strict" | "balanced" | "autonomous_safe";
  autoIndexProjects: boolean;
  lastProjectId: string | null;
  lastActiveTab: NavSection;
  sidebarCollapsed: boolean;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  description: string;
  frameworks: string[];
  languages: string[];
  packageManager: string | null;
  gitRemote: string | null;
  defaultBranch: string | null;
  buildCommand: string | null;
  testCommand: string | null;
  lintCommand: string | null;
  typecheckCommand: string | null;
  fileCount: number;
  indexedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string;
}

export interface FileNode {
  name: string;
  path: string;
  relativePath: string;
  isDir: boolean;
  size: number;
  children?: FileNode[];
}

export interface FileContent {
  relativePath: string;
  content: string;
  language: string;
  size: number;
  lineCount: number;
}

export interface ProjectSearchResult {
  relativePath: string;
  lineNumber: number;
  lineText: string;
  matchStart: number;
  matchEnd: number;
}

export type ProviderKind = "openai" | "anthropic" | "gemini" | "ollama" | "openai_compatible";

export interface AiProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  defaultModel: string;
  hasApiKey: boolean;
  isDefault: boolean;
  enabled: boolean;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  createdAt: string;
}

export interface ProviderTestResult {
  ok: boolean;
  latencyMs: number;
  models: string[];
  message: string;
}

export interface ChatThread {
  id: string;
  projectId: string | null;
  title: string;
  providerId: string | null;
  model: string | null;
  contextFiles: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  role: "user" | "assistant" | "system";
  content: string;
  contextFiles: string[];
  providerId: string | null;
  model: string | null;
  createdAt: string;
}

export interface Milestone {
  id: string;
  title: string;
  description: string;
  status: "planned" | "in_progress" | "completed";
  order: number;
}

export interface PlanTask {
  id: string;
  milestoneId: string;
  title: string;
  description: string;
  status: "todo" | "in_progress" | "blocked" | "done";
  priority: "low" | "medium" | "high" | "critical";
  assignedRole: AgentRole;
  dependsOn: string[];
  acceptanceCriteria: string[];
}

export interface ProjectPlan {
  id: string;
  projectId: string;
  title: string;
  specification: string;
  architecture: string;
  milestones: Milestone[];
  tasks: PlanTask[];
  version: number;
  updatedAt: string;
}

export interface PlanRevision {
  id: string;
  planId: string;
  version: number;
  summary: string;
  snapshotJson: string;
  createdAt: string;
}

export interface PlanDiffEntry {
  section: "specification" | "architecture" | "milestone" | "task";
  changeType: "added" | "removed" | "modified";
  itemId: string;
  label: string;
  before: string | null;
  after: string | null;
}

export type AgentRole =
  | "planner"
  | "developer"
  | "qa"
  | "reviewer"
  | "security"
  | "documentation";

export type AgentRunStatus =
  | "queued"
  | "running"
  | "paused"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface AgentRun {
  id: string;
  projectId: string;
  role: AgentRole;
  goal: string;
  status: AgentRunStatus;
  providerId: string;
  model: string;
  taskId: string | null;
  iteration: number;
  maxIterations: number;
  summary: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface AgentStep {
  id: string;
  runId: string;
  stepNumber: number;
  kind: "thought" | "tool_call" | "tool_result" | "approval" | "error" | "message";
  toolName: string | null;
  inputJson: string | null;
  outputText: string | null;
  riskLevel: RiskLevel | null;
  status: "running" | "ok" | "denied" | "error";
  durationMs: number | null;
  createdAt: string;
}

export interface AgentCheckpoint {
  id: string;
  runId: string;
  stepNumber: number;
  relativePath: string;
  previousContent: string | null;
  existedBefore: boolean;
  createdAt: string;
}

export type RiskLevel = "safe" | "moderate" | "dangerous" | "forbidden";

export interface ApprovalRequest {
  id: string;
  runId: string | null;
  workflowRunId: string | null;
  projectId: string;
  actionType: string;
  description: string;
  commandOrTarget: string;
  riskLevel: RiskLevel;
  status: "pending" | "approved" | "denied";
  createdAt: string;
  resolvedAt: string | null;
}

export interface VerificationCheck {
  id: string;
  runId: string;
  kind: "test" | "build" | "lint" | "typecheck" | "security";
  name: string;
  command: string;
  status: "running" | "passed" | "failed" | "skipped";
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
}

export interface DiagnosticItem {
  file: string;
  line: number;
  column: number | null;
  severity: "error" | "warning" | "info";
  code: string | null;
  message: string;
  source: string;
}

export interface SecurityFinding {
  id: string;
  severity: "critical" | "high" | "medium" | "low";
  category: string;
  file: string;
  line: number;
  title: string;
  evidence: string;
  remediation: string;
}

export interface VerificationRun {
  id: string;
  projectId: string;
  status: "running" | "passed" | "failed";
  checks: VerificationCheck[];
  diagnostics: DiagnosticItem[];
  securityFindings: SecurityFinding[];
  reportMarkdown: string;
  createdAt: string;
  completedAt: string | null;
}

export interface GitFileStatus {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface GitBranchInfo {
  name: string;
  isCurrent: boolean;
  isRemote: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface GitStashEntry {
  index: number;
  refName: string;
  message: string;
}

export interface GitCommitInfo {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  subject: string;
}

export interface GitRepoStatus {
  isRepo: boolean;
  branch: string | null;
  headOid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFileStatus[];
  hasConflicts: boolean;
  clean: boolean;
}

export type WorkflowNodeKind =
  | "trigger"
  | "agent"
  | "command"
  | "verification"
  | "condition"
  | "approval";

export interface WorkflowNodeData {
  label: string;
  kind: WorkflowNodeKind;
  config: Record<string, string | number | boolean | string[]>;
  maxRetries: number;
  retryDelayMs: number;
}

export interface WorkflowGraphNode {
  id: string;
  type: WorkflowNodeKind;
  position: { x: number; y: number };
  data: WorkflowNodeData;
}

export interface WorkflowGraphEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  condition?: "always" | "success" | "failure" | "true" | "false";
}

export interface WorkflowDefinition {
  id: string;
  projectId: string;
  name: string;
  description: string;
  triggerType: "manual" | "pre_release" | "git_commit" | "schedule";
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowNodeExecution {
  nodeId: string;
  label: string;
  kind: WorkflowNodeKind;
  status: "pending" | "running" | "awaiting_approval" | "passed" | "failed" | "skipped";
  attempt: number;
  output: string;
  durationMs: number | null;
}

export interface WorkflowRun {
  id: string;
  workflowId: string;
  projectId: string;
  status: "running" | "awaiting_approval" | "passed" | "failed" | "cancelled";
  nodeRuns: WorkflowNodeExecution[];
  logs: string[];
  createdAt: string;
  completedAt: string | null;
}

export interface ReleaseArtifact {
  name: string;
  relativePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface ReleaseRecord {
  id: string;
  projectId: string;
  version: string;
  tagName: string;
  title: string;
  changelog: string;
  verificationRunId: string | null;
  verificationPassed: boolean;
  artifacts: ReleaseArtifact[];
  status: "draft" | "approved" | "published";
  githubReleaseUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  projectId: string | null;
  actor: string;
  action: string;
  target: string;
  riskLevel: RiskLevel;
  decision: "allowed" | "approved" | "denied" | "blocked" | "error";
  details: string;
  createdAt: string;
}

export interface SecurityPolicyConfig {
  id: string;
  projectId: string | null;
  allowFileWrite: "auto" | "ask" | "deny";
  allowSafeCommands: "auto" | "ask" | "deny";
  allowModerateCommands: "auto" | "ask" | "deny";
  allowDangerousCommands: "ask" | "deny";
  allowGitPush: "ask" | "deny";
  allowReleasePublish: "ask" | "deny";
  extraBlockedPatterns: string[];
}
