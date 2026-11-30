import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { open as openNativeDialog } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Layers,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api, isTauriRuntime } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { Project } from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { Input, Select } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Skeleton } from "../../components/ui/Skeleton";

interface DashboardViewProps {
  projects: Project[];
  activeProject: Project | null;
  loadingProjects: boolean;
}

export function DashboardView({
  projects,
  activeProject,
  loadingProjects,
}: DashboardViewProps) {
  const qc = useQueryClient();
  const setActiveProjectId = useAppStore((s) => s.setActiveProjectId);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [openPathModal, setOpenPathModal] = useState(false);
  const [manualPath, setManualPath] = useState("");
  const [createModal, setCreateModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newParent, setNewParent] = useState("");
  const [newTemplate, setNewTemplate] = useState<
    "vite-react-ts" | "rust-bin" | "node-ts" | "python-pkg" | "blank"
  >("vite-react-ts");
  const [initGit, setInitGit] = useState(true);

  const [cloneModal, setCloneModal] = useState(false);
  const [cloneUrl, setCloneUrl] = useState("");
  const [cloneParent, setCloneParent] = useState("");
  const [cloneFolder, setCloneFolder] = useState("");

  const { data: summary } = useQuery({
    queryKey: ["dashboard-summary"],
    queryFn: () => api.getDashboardSummary(),
    retry: false,
  });

  const activateProject = async (proj: Project) => {
    setActiveProjectId(proj.id);
    try {
      const s = await api.getSettings();
      await api.saveSettings({ ...s, lastProjectId: proj.id });
    } catch {
      // ignore outside tauri
    }
    await qc.invalidateQueries();
  };

  const openMut = useMutation({
    mutationFn: (path: string) => api.openExistingProject(path),
    onSuccess: async (proj) => {
      await activateProject(proj);
      setOpenPathModal(false);
      setManualPath("");
      pushToast({ title: "Project Opened", message: proj.path, tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Could not open project", message: String(err), tone: "danger" }),
  });

  const createMut = useMutation({
    mutationFn: () =>
      api.createNewProject({
        parentDir: newParent,
        name: newName,
        template: newTemplate,
        initGit,
      }),
    onSuccess: async (proj) => {
      await activateProject(proj);
      setCreateModal(false);
      setNewName("");
      pushToast({ title: "Project Created", message: proj.path, tone: "success" });
      setActiveSection("workspace");
    },
    onError: (err) =>
      pushToast({ title: "Project creation failed", message: String(err), tone: "danger" }),
  });

  const cloneMut = useMutation({
    mutationFn: () =>
      api.cloneGitProject({
        url: cloneUrl,
        parentDir: cloneParent,
        folderName: cloneFolder || undefined,
      }),
    onSuccess: async (proj) => {
      await activateProject(proj);
      setCloneModal(false);
      setCloneUrl("");
      setCloneFolder("");
      pushToast({ title: "Repository Cloned", message: proj.path, tone: "success" });
      setActiveSection("workspace");
    },
    onError: (err) =>
      pushToast({ title: "Clone failed", message: String(err), tone: "danger" }),
  });

  const indexProjectMut = useMutation({
    mutationFn: (id: string) => api.indexProjectFiles(id),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      pushToast({
        title: "Workspace Re-Indexed",
        message: `${updated.fileCount} files indexed`,
        tone: "success",
      });
    },
  });

  const removeMut = useMutation({
    mutationFn: (id: string) => api.removeProject(id),
    onSuccess: (_, id) => {
      if (activeProject?.id === id) setActiveProjectId(null);
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
    },
  });

  const resumeInterruptedMut = useMutation({
    mutationFn: (runId: string) => api.resumeAgentRun(runId),
    onSuccess: () => {
      pushToast({ title: "Agent Run Resumed", tone: "success" });
      qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
      setActiveSection("agents");
    },
    onError: (err) =>
      pushToast({ title: "Resume failed", message: String(err), tone: "danger" }),
  });

  const handleBrowseFolder = async (setter: (p: string) => void, openDirectly = false) => {
    if (!isTauriRuntime()) {
      setOpenPathModal(true);
      return;
    }
    const selected = await openNativeDialog({
      directory: true,
      multiple: false,
      title: "Select Project Directory",
    });
    if (typeof selected === "string" && selected) {
      if (openDirectly) {
        openMut.mutate(selected);
      } else {
        setter(selected);
      }
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      {/* Hero Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Engineering Command Center
            </h1>
            <Badge tone="accent">Local-First</Badge>
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Plan intelligently. Build autonomously. Verify everything. Ship confidently.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            icon={<FolderOpen className="w-3.5 h-3.5" />}
            loading={openMut.isPending}
            onClick={() => handleBrowseFolder(setManualPath, true)}
          >
            Open Folder
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<FolderPlus className="w-3.5 h-3.5" />}
            onClick={() => setCreateModal(true)}
          >
            New Project
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<FolderGit2 className="w-3.5 h-3.5" />}
            onClick={() => setCloneModal(true)}
          >
            Clone Repo
          </Button>
        </div>
      </div>

      {/* Crash Recovery Banner */}
      {summary && summary.interruptedRuns.length > 0 && (
        <GlassPanel
          variant="elevated"
          className="border-[var(--status-warning)]/45 bg-[var(--status-warning-soft)]"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[var(--status-warning)] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                  Crash Recovery: {summary.interruptedRuns.length} Interrupted Agent Run(s) Detected
                </h2>
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  Previous session ended while agents were active. Latest:{" "}
                  <span className="font-medium">{summary.interruptedRuns[0]?.goal}</span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="xs"
                variant="secondary"
                onClick={() => setActiveSection("agents")}
              >
                Inspect
              </Button>
              <Button
                size="xs"
                variant="primary"
                loading={resumeInterruptedMut.isPending}
                onClick={() => resumeInterruptedMut.mutate(summary.interruptedRuns[0]!.id)}
              >
                Retry Run
              </Button>
            </div>
          </div>
        </GlassPanel>
      )}

      {/* Telemetry Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricCard
          label="Registered Projects"
          value={summary?.projectCount ?? projects.length}
          icon={<Layers className="w-4 h-4 text-[var(--accent-indigo)]" />}
          hint={activeProject ? `Active: ${activeProject.name}` : "None selected"}
        />
        <MetricCard
          label="Active Agents"
          value={summary?.activeRuns ?? 0}
          icon={<Bot className="w-4 h-4 text-[var(--accent-violet)]" />}
          hint="Execution engine ready"
        />
        <MetricCard
          label="Pending Approvals"
          value={summary?.pendingApprovals ?? 0}
          icon={<ShieldCheck className="w-4 h-4 text-[var(--status-warning)]" />}
          hint="Policy gates enforced"
        />
        <MetricCard
          label="Audit Events"
          value={summary?.recentAuditCount ?? 0}
          icon={<Activity className="w-4 h-4 text-[var(--status-success)]" />}
          hint="Tool & git calls logged"
        />
      </div>

      {/* Main Grid: Projects + Active Project Quick Navigation */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <GlassPanel variant="elevated" className="xl:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold">Local Workspaces</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Real local directories indexed in SQLite with automatic framework discovery
              </p>
            </div>
            <Button
              size="xs"
              variant="ghost"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => qc.invalidateQueries({ queryKey: ["projects"] })}
            >
              Refresh
            </Button>
          </div>

          {loadingProjects ? (
            <div className="space-y-2.5">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : projects.length === 0 ? (
            <EmptyState
              icon={<FolderOpen className="w-5 h-5" />}
              title="No Local Projects Registered"
              description="Open an existing repository on your machine, scaffold a new starter project, or clone a Git repository to begin engineering with SHIPFAST."
              action={
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => handleBrowseFolder(setManualPath, true)}
                  >
                    Open Folder
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setCreateModal(true)}>
                    Create Project
                  </Button>
                </>
              }
            />
          ) : (
            <div className="space-y-2">
              {projects.map((p) => {
                const isActive = activeProject?.id === p.id;
                return (
                  <div
                    key={p.id}
                    className={`p-3.5 rounded-[var(--radius-md)] border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isActive
                        ? "bg-[var(--surface-active)] border-[var(--accent-indigo)]/45"
                        : "bg-[var(--surface-glass-1)] border-[var(--border-subtle)] hover:border-[var(--border-glass)]"
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {p.name}
                        </span>
                        {isActive && <Badge tone="success" dot>Active</Badge>}
                        {p.frameworks.slice(0, 3).map((fw) => (
                          <Badge key={fw} tone="accent">
                            {fw}
                          </Badge>
                        ))}
                        {p.languages.slice(0, 2).map((lang) => (
                          <Badge key={lang} tone="neutral">
                            {lang}
                          </Badge>
                        ))}
                      </div>
                      <p className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                        {p.path}
                      </p>
                      <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)] tabular-nums">
                        <span>{p.fileCount} files</span>
                        {p.defaultBranch && (
                          <span className="inline-flex items-center gap-1">
                            <GitBranch className="w-3 h-3" />
                            {p.defaultBranch}
                          </span>
                        )}
                        {p.packageManager && <span>pkg: {p.packageManager}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="xs"
                        variant="ghost"
                        title="Re-index project files"
                        loading={indexProjectMut.isPending}
                        onClick={() => indexProjectMut.mutate(p.id)}
                        icon={<RefreshCw className="w-3 h-3" />}
                      >
                        Index
                      </Button>
                      <Button
                        size="xs"
                        variant={isActive ? "primary" : "secondary"}
                        onClick={() => {
                          activateProject(p);
                          setActiveSection("workspace");
                        }}
                        icon={<ArrowRight className="w-3 h-3" />}
                      >
                        {isActive ? "Open IDE" : "Activate"}
                      </Button>
                      <button
                        type="button"
                        onClick={() => removeMut.mutate(p.id)}
                        title="Remove from SHIPFAST registry (keeps files on disk)"
                        aria-label={`Remove ${p.name} from registry`}
                        className="p-1.5 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>

        {/* Active Project Summary & Delivery Stages */}
        <GlassPanel variant="elevated" className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Delivery Pipeline</h2>
            <Rocket className="w-4 h-4 text-[var(--accent-indigo)]" />
          </div>

          {!activeProject ? (
            <EmptyState
              icon={<Rocket className="w-5 h-5" />}
              title="No Active Workspace"
              description="Activate a project on the left to inspect its detected build/test scripts and launch agents or verification."
            />
          ) : (
            <div className="space-y-3">
              <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface-input)] border border-[var(--border-subtle)] space-y-1.5 text-xs">
                <div className="font-semibold text-[var(--text-primary)]">
                  Detected Verification Scripts
                </div>
                <div className="grid grid-cols-1 gap-1 text-[11px] font-mono text-[var(--text-secondary)]">
                  <div>test: {activeProject.testCommand ?? "—"}</div>
                  <div>build: {activeProject.buildCommand ?? "—"}</div>
                  <div>lint: {activeProject.lintCommand ?? "—"}</div>
                  <div>typecheck: {activeProject.typecheckCommand ?? "—"}</div>
                </div>
              </div>

              <div className="space-y-1.5">
                {[
                  { label: "1. Edit Spec & Milestones", section: "planning" as const },
                  { label: "2. Collaborate in AI Studio", section: "ai" as const },
                  { label: "3. Launch Autonomous Agents", section: "agents" as const },
                  { label: "4. Run Verification & Security", section: "verification" as const },
                  { label: "5. Review Diff & Commit", section: "git" as const },
                  { label: "6. Prepare Release Draft", section: "releases" as const },
                ].map((step) => (
                  <button
                    key={step.section}
                    type="button"
                    onClick={() => setActiveSection(step.section)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-[var(--radius-sm)] bg-[var(--surface-glass-1)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    <span>{step.label}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  </button>
                ))}
              </div>

              {summary && summary.recentVerificationRuns.length > 0 && (
                <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                    Latest Verification Run
                  </div>
                  {summary.recentVerificationRuns.slice(0, 1).map((vr) => (
                    <div
                      key={vr.id}
                      className="flex items-center justify-between text-xs p-2 rounded-[var(--radius-xs)] bg-[var(--surface-glass-1)]"
                    >
                      <span className="flex items-center gap-1.5">
                        <CheckCircle2
                          className={`w-3.5 h-3.5 ${
                            vr.status === "passed"
                              ? "text-[var(--status-success)]"
                              : "text-[var(--status-danger)]"
                          }`}
                        />
                        <span>{vr.checks.length} checks</span>
                      </span>
                        <Badge tone={vr.status === "passed" ? "success" : "danger"}>
                          {humanizeToken(vr.status)}
                        </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Open Path Modal */}
      <Modal
        open={openPathModal}
        onClose={() => setOpenPathModal(false)}
        title="Open Local Project Directory"
        subtitle="Provide the absolute path to an existing software project"
      >
        <div className="space-y-4">
          <Input
            mono
            placeholder="C:\Users\Developer\Projects\my-app"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpenPathModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={openMut.isPending}
              disabled={!manualPath.trim()}
              onClick={() => openMut.mutate(manualPath)}
            >
              Open & Index
            </Button>
          </div>
        </div>
      </Modal>

      {/* Create Project Modal */}
      <Modal
        open={createModal}
        onClose={() => setCreateModal(false)}
        title="Create New Project"
        subtitle="Scaffold a real local workspace with template files and optional Git repo"
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Project Name
            </label>
            <Input
              placeholder="my-awesome-service"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Parent Directory
            </label>
            <div className="flex gap-2">
              <Input
                mono
                placeholder="C:\Users\Developer\Projects"
                value={newParent}
                onChange={(e) => setNewParent(e.target.value)}
              />
              <Button
                variant="secondary"
                onClick={() => handleBrowseFolder(setNewParent, false)}
              >
                Browse
              </Button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Template
            </label>
            <Select
              value={newTemplate}
              onChange={(e) => setNewTemplate(e.target.value as typeof newTemplate)}
            >
              <option value="vite-react-ts">Vite + React + TypeScript</option>
              <option value="rust-bin">Rust Binary + Unit Tests</option>
              <option value="node-ts">Node.js + TypeScript</option>
              <option value="python-pkg">Python Package + Pytest</option>
              <option value="blank">Blank Repository</option>
            </Select>
          </div>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={initGit}
              onChange={(e) => setInitGit(e.target.checked)}
              className="rounded accent-[var(--accent-indigo)]"
            />
            Initialize Git repository (`git init`)
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createMut.isPending}
              disabled={!newName.trim() || !newParent.trim()}
              onClick={() => createMut.mutate()}
            >
              Create & Open
            </Button>
          </div>
        </div>
      </Modal>

      {/* Clone Repo Modal */}
      <Modal
        open={cloneModal}
        onClose={() => setCloneModal(false)}
        title="Clone Git Repository"
        subtitle="Clone over HTTPS or SSH into a local workspace folder"
      >
        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Repository URL
            </label>
            <Input
              mono
              placeholder="https://github.com/org/repo.git"
              value={cloneUrl}
              onChange={(e) => setCloneUrl(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Destination Parent Directory
            </label>
            <div className="flex gap-2">
              <Input
                mono
                placeholder="C:\Users\Developer\Projects"
                value={cloneParent}
                onChange={(e) => setCloneParent(e.target.value)}
              />
              <Button
                variant="secondary"
                onClick={() => handleBrowseFolder(setCloneParent, false)}
              >
                Browse
              </Button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              Folder Name (optional)
            </label>
            <Input
              placeholder="Defaults to repository name"
              value={cloneFolder}
              onChange={(e) => setCloneFolder(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCloneModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={cloneMut.isPending}
              disabled={!cloneUrl.trim() || !cloneParent.trim()}
              onClick={() => cloneMut.mutate()}
            >
              Clone & Index
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function MetricCard({
  label,
  value,
  icon,
  hint,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  hint: string;
}) {
  return (
    <GlassPanel className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-[var(--text-muted)]">{label}</span>
        {icon}
      </div>
      <div className="text-2xl font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
        {value}
      </div>
      <div className="text-[11px] text-[var(--text-muted)] truncate">{hint}</div>
    </GlassPanel>
  );
}
