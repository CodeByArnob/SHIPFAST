import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import type {
  AiProviderConfig,
  AppSettings,
  ApprovalRequest,
  AuditLogEntry,
  Project,
  ProjectPlan,
  VerificationRun,
} from "../types/domain";

vi.mock("../lib/monacoSetup", () => ({
  ensureLocalMonaco: vi.fn(),
}));

vi.mock("@monaco-editor/react", () => ({
  default: ({ value }: { value: string }) => (
    <textarea data-testid="monaco-mock" readOnly value={value} />
  ),
}));

vi.mock("@xyflow/react", () => ({
  ReactFlow: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="react-flow-mock">{children}</div>
  ),
  Background: () => null,
  BackgroundVariant: { Dots: "dots" },
  ConnectionMode: { Strict: "strict", Loose: "loose" },
  Controls: () => null,
  MarkerType: { ArrowClosed: "arrowclosed" },
  MiniMap: () => null,
  Panel: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Handle: () => null,
  Position: { Left: "left", Right: "right" },
  addEdge: vi.fn((conn, eds) => [...eds, conn]),
}));

const sampleProject: Project = {
  id: "proj-1",
  name: "shipfast-demo",
  path: "C:\\Work\\shipfast-demo",
  description: "",
  frameworks: ["React", "Vite"],
  languages: ["TypeScript"],
  packageManager: "npm",
  gitRemote: "https://github.com/shipfast/demo.git",
  defaultBranch: "main",
  buildCommand: "npm run build",
  testCommand: "npm test",
  lintCommand: "npm run lint",
  typecheckCommand: "npx tsc --noEmit",
  fileCount: 42,
  indexedAt: "2026-11-30T10:00:00Z",
  createdAt: "2026-11-30T10:00:00Z",
  updatedAt: "2026-11-30T10:00:00Z",
  lastOpenedAt: "2026-11-30T10:00:00Z",
};

const sampleSettings: AppSettings = {
  theme: "midnight",
  reducedTransparency: false,
  reducedMotion: false,
  defaultApprovalMode: "balanced",
  autoIndexProjects: true,
  lastProjectId: "proj-1",
  lastActiveTab: "dashboard",
  sidebarCollapsed: false,
};

const sampleApproval: ApprovalRequest = {
  id: "appr-1",
  runId: "run-1",
  workflowRunId: null,
  projectId: "proj-1",
  actionType: "run_command",
  description: "Agent wants to run dangerous command",
  commandOrTarget: "git push --force",
  riskLevel: "dangerous",
  status: "pending",
  createdAt: "2026-11-30T10:00:00Z",
  resolvedAt: null,
};

const samplePlan: ProjectPlan = {
  id: "plan-1",
  projectId: "proj-1",
  title: "SHIPFAST Plan",
  specification: "# Spec\nBuild cleanly.",
  architecture: "# Architecture\nTauri + Rust + React.",
  milestones: [
    {
      id: "m1",
      title: "Foundation",
      description: "Core shell",
      status: "in_progress",
      order: 1,
    },
  ],
  tasks: [
    {
      id: "t1",
      milestoneId: "m1",
      title: "Verify build pipeline",
      description: "Run tests and typecheck",
      status: "todo",
      priority: "high",
      assignedRole: "qa",
      dependsOn: [],
      acceptanceCriteria: ["Exit code 0"],
    },
  ],
  version: 1,
  updatedAt: "2026-11-30T10:00:00Z",
};

const sampleVerification: VerificationRun = {
  id: "ver-1",
  projectId: "proj-1",
  status: "passed",
  checks: [
    {
      id: "c1",
      runId: "ver-1",
      kind: "test",
      name: "Test Suite",
      command: "npm test",
      status: "passed",
      exitCode: 0,
      durationMs: 420,
      stdout: "All tests passed",
      stderr: "",
    },
  ],
  diagnostics: [],
  securityFindings: [],
  reportMarkdown: "# Verification Report",
  createdAt: "2026-11-30T10:00:00Z",
  completedAt: "2026-11-30T10:00:01Z",
};

const sampleAudit: AuditLogEntry[] = [
  {
    id: "aud-1",
    projectId: "proj-1",
    actor: "user",
    action: "project_open",
    target: "C:\\Work\\shipfast-demo",
    riskLevel: "safe",
    decision: "allowed",
    details: "Opened workspace",
    createdAt: "2026-11-30T10:00:00Z",
  },
];

const sampleProvider: AiProviderConfig = {
  id: "prov-1",
  name: "Local Ollama",
  kind: "ollama",
  baseUrl: "http://localhost:11434",
  defaultModel: "qwen2.5-coder:14b",
  hasApiKey: false,
  isDefault: true,
  enabled: true,
  lastTestedAt: null,
  lastTestStatus: "connected",
  createdAt: "2026-11-30T10:00:00Z",
};

describe("SHIPFAST UI Integration", () => {
  let invokeSpy: ReturnType<typeof vi.fn>;
  let approvalsState: ApprovalRequest[];

  beforeEach(() => {
    approvalsState = [sampleApproval];
    invokeSpy = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case "get_settings":
          return sampleSettings;
        case "save_settings":
          return args?.settings ?? sampleSettings;
        case "list_projects":
          return [sampleProject];
        case "get_dashboard_summary":
          return {
            projectCount: 1,
            activeRuns: 0,
            pendingApprovals: approvalsState.length,
            recentVerificationRuns: [sampleVerification],
            recentAuditCount: 1,
            interruptedRuns: [],
          };
        case "list_pending_approvals":
          return approvalsState;
        case "resolve_approval":
          approvalsState = [];
          return { ...sampleApproval, status: args?.approved ? "approved" : "denied" };
        case "get_git_status":
          return {
            isRepo: true,
            branch: "main",
            headOid: "abc1234",
            upstream: "origin/main",
            ahead: 0,
            behind: 0,
            files: [],
            hasConflicts: false,
            clean: true,
          };
        case "list_ai_providers":
          return [sampleProvider];
        case "list_chat_threads":
          return [];
        case "get_project_plan":
          return samplePlan;
        case "list_plan_revisions":
          return [];
        case "list_agent_runs":
          return [];
        case "list_verification_runs":
          return [sampleVerification];
        case "list_git_branches":
          return [{ name: "main", isCurrent: true, isRemote: false, upstream: null, ahead: 0, behind: 0 }];
        case "list_git_stashes":
          return [];
        case "list_git_commits":
          return [];
        case "get_git_diff":
          return "";
        case "list_workflows":
          return [];
        case "list_workflow_runs":
          return [];
        case "get_project_version":
          return { version: "0.1.0", sourceFile: "package.json" };
        case "list_releases":
          return [];
        case "list_audit_logs":
          return sampleAudit;
        case "get_security_policy":
          return {
            id: "global",
            projectId: null,
            allowFileWrite: "ask",
            allowSafeCommands: "auto",
            allowModerateCommands: "ask",
            allowDangerousCommands: "ask",
            allowGitPush: "ask",
            allowReleasePublish: "ask",
            extraBlockedPatterns: [],
          };
        default:
          return [];
      }
    });

    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: invokeSpy,
      transformCallback: () => 0,
      unregisterCallback: () => {},
    };
  });

  it("renders dashboard, switches screens, resolves approvals, and switches themes", async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Engineering Command Center")).toBeInTheDocument();
    });
    expect((await screen.findAllByText("shipfast-demo")).length).toBeGreaterThan(0);

    // Open Approval Queue drawer and approve the pending command
    await user.click(screen.getByLabelText("Open approval queue"));
    expect(await screen.findByText("git push --force")).toBeInTheDocument();
    await user.click(screen.getByText("Approve Execution"));
    await waitFor(() => {
      expect(
        invokeSpy.mock.calls.some(
          ([cmd, args]) =>
            cmd === "resolve_approval" &&
            (args as Record<string, unknown>)?.approvalId === "appr-1" &&
            (args as Record<string, unknown>)?.approved === true
        )
      ).toBe(true);
    });
    await user.click(screen.getByLabelText("Close approvals drawer"));

    // Navigate to Workspace
    await user.click(screen.getByText("Workspace"));
    expect(await screen.findByText("Select a File to Edit")).toBeInTheDocument();

    // Navigate to Plan & Spec
    await user.click(screen.getByText("Plan & Spec"));
    expect(await screen.findByDisplayValue("Verify build pipeline")).toBeInTheDocument();

    // Navigate to Verification
    await user.click(screen.getByText("Verification"));
    expect(await screen.findByText("Verification & Quality Gates")).toBeInTheDocument();
    expect(screen.getByText("npm test")).toBeInTheDocument();

    // Navigate to Git Control
    await user.click(screen.getByText("Git Control"));
    expect(await screen.findByText("Pull (FF-Only)")).toBeInTheDocument();

    // Navigate to Workflows (React Flow)
    await user.click(screen.getByText("Workflows"));
    expect(await screen.findByTestId("react-flow-mock")).toBeInTheDocument();

    // Navigate to Releases
    await user.click(screen.getByText("Releases"));
    expect(await screen.findByText("Release Engineering")).toBeInTheDocument();

    // Navigate to Security & Audit and ensure humanized action without underscores
    await user.click(screen.getByText("Security & Audit"));
    expect(await screen.findByText("Security & Audit Ledger")).toBeInTheDocument();
    expect(screen.getByText("Project Open")).toBeInTheDocument();

    // Navigate to Settings and switch theme to Daylight Glass
    await user.click(screen.getByText("Settings"));
    await user.click(await screen.findByText("Daylight Glass"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("daylight");
  });
});
