import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  History,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  Undo2,
} from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api, subscribeEvent, type AgentEvent } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { AgentRole, Project } from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { Input, Select, Textarea } from "../../components/ui/Input";

const AGENT_ROLES: { id: AgentRole; label: string; desc: string }[] = [
  { id: "planner", label: "Planner", desc: "Breaks goals into milestones and tasks" },
  { id: "developer", label: "Developer", desc: "Implements features & fixes safely" },
  { id: "qa", label: "QA Engineer", desc: "Authors tests & runs verification suites" },
  { id: "reviewer", label: "Code Reviewer", desc: "Audits diffs, logic, and edge cases" },
  { id: "security", label: "Security Auditor", desc: "Finds secrets, unsafe shells & flaws" },
  { id: "documentation", label: "Documentation", desc: "Maintains specs & README accuracy" },
];

export function AgentsView({ project }: { project: Project | null }) {
  const qc = useQueryClient();
  const contextFiles = useAppStore((s) => s.contextFiles);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [role, setRole] = useState<AgentRole>("developer");
  const [goal, setGoal] = useState("");
  const [taskId, setTaskId] = useState<string>("");
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const { data: providers = [] } = useQuery({
    queryKey: ["ai-providers"],
    queryFn: () => api.listAiProviders(),
    retry: false,
  });

  const { data: plan } = useQuery({
    queryKey: ["project-plan", project?.id],
    queryFn: () => api.getProjectPlan(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  const { data: runs = [] } = useQuery({
    queryKey: ["agent-runs", project?.id],
    queryFn: () => api.listAgentRuns(project!.id),
    enabled: Boolean(project?.id),
    refetchInterval: 3000,
    retry: false,
  });

  const { data: details } = useQuery({
    queryKey: ["agent-run-details", selectedRunId],
    queryFn: () => api.getAgentRunDetails(selectedRunId!),
    enabled: Boolean(selectedRunId),
    refetchInterval: 2000,
    retry: false,
  });

  const { data: approvals = [] } = useQuery({
    queryKey: ["approvals", project?.id ?? null],
    queryFn: () => api.listPendingApprovals(project?.id ?? null),
    enabled: Boolean(project?.id),
    refetchInterval: 2000,
    retry: false,
  });

  useEffect(() => {
    if (!providerId && providers.length > 0) {
      const def = providers.find((p) => p.isDefault) ?? providers[0]!;
      setProviderId(def.id);
      setModel(def.defaultModel);
    }
  }, [providers, providerId]);

  useEffect(() => {
    if (runs.length > 0 && !runs.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(runs[0]!.id);
    }
  }, [runs, selectedRunId]);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      unsub = await subscribeEvent<AgentEvent>("agent:update", (ev) => {
        qc.invalidateQueries({ queryKey: ["agent-runs", ev.run.projectId] });
        qc.invalidateQueries({ queryKey: ["agent-run-details", ev.run.id] });
        qc.invalidateQueries({ queryKey: ["approvals"] });
      });
    })();
    return () => unsub?.();
  }, [qc]);

  const startMut = useMutation({
    mutationFn: () =>
      api.startAgentRun({
        projectId: project!.id,
        role,
        goal,
        providerId,
        model,
        taskId: taskId || null,
        contextFiles,
      }),
    onSuccess: (run) => {
      setGoal("");
      setTaskId("");
      setSelectedRunId(run.id);
      qc.invalidateQueries({ queryKey: ["agent-runs", project?.id] });
      pushToast({ title: `Launched ${humanizeToken(run.role)} Agent`, tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Agent launch failed", message: String(err), tone: "danger" }),
  });

  const controlMut = useMutation({
    mutationFn: async ({
      action,
      runId,
    }: {
      action: "pause" | "resume" | "cancel" | "retry";
      runId: string;
    }) => {
      if (action === "pause") return api.pauseAgentRun(runId);
      if (action === "resume") return api.resumeAgentRun(runId);
      if (action === "cancel") return api.cancelAgentRun(runId);
      return api.retryAgentRun(runId);
    },
    onSuccess: (run) => {
      setSelectedRunId(run.id);
      qc.invalidateQueries({ queryKey: ["agent-runs", project?.id] });
      qc.invalidateQueries({ queryKey: ["agent-run-details", run.id] });
    },
  });

  const rollbackMut = useMutation({
    mutationFn: (checkpointId: string) => api.rollbackCheckpoint(checkpointId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["file-tree", project?.id] });
      pushToast({ title: "Checkpoint Restored", tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Rollback failed", message: String(err), tone: "danger" }),
  });

  const resolveApprovalMut = useMutation({
    mutationFn: ({ id, approved }: { id: string; approved: boolean }) =>
      api.resolveApproval(id, approved),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["approvals"] });
      qc.invalidateQueries({ queryKey: ["agent-run-details", selectedRunId] });
    },
  });

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<Bot className="w-5 h-5" />}
          title="No Active Project"
          description="Select a workspace project to orchestrate Planner, Developer, QA, Reviewer, Security, and Documentation agents."
          action={
            <Button variant="primary" onClick={() => setActiveSection("dashboard")}>
              Go to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  const activeRun = details?.run ?? runs.find((r) => r.id === selectedRunId) ?? null;
  const runApprovals = approvals.filter((a) => a.runId === activeRun?.id);

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Launcher Bar */}
      <div className="p-4 border-b border-[var(--border-subtle)] glass-surface space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-base font-semibold">Autonomous Multi-Agent Runtime</h1>
            <p className="text-[11px] text-[var(--text-muted)]">
              Tool-calling execution engine with checkpoints, pause/resume, and policy approval gates
            </p>
          </div>
          {providers.length === 0 && (
            <Button size="xs" variant="primary" onClick={() => setActiveSection("settings")}>
              Configure AI Provider
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
          <div className="lg:col-span-2">
            <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
              Agent Role
            </label>
            <Select value={role} onChange={(e) => setRole(e.target.value as AgentRole)}>
              {AGENT_ROLES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="lg:col-span-3 flex gap-1.5">
            <div className="flex-1">
              <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                Provider
              </label>
              <Select
                value={providerId}
                onChange={(e) => {
                  setProviderId(e.target.value);
                  const p = providers.find((x) => x.id === e.target.value);
                  if (p) setModel(p.defaultModel);
                }}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex-1">
              <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                Model
              </label>
              <Input mono value={model} onChange={(e) => setModel(e.target.value)} />
            </div>
          </div>
          <div className="lg:col-span-5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[10px] font-medium text-[var(--text-muted)]">
                Engineering Objective {contextFiles.length > 0 ? `(${contextFiles.length} context files pinned)` : ""}
              </label>
              {plan && plan.tasks.length > 0 && (
                <select
                  className="bg-transparent text-[10px] text-[var(--accent-indigo)] cursor-pointer focus:outline-none"
                  value={taskId}
                  onChange={(e) => {
                    const tid = e.target.value;
                    setTaskId(tid);
                    const found = plan.tasks.find((t) => t.id === tid);
                    if (found) {
                      setRole(found.assignedRole);
                      setGoal(
                        `${found.title}: ${found.description}\nAcceptance criteria: ${found.acceptanceCriteria.join("; ")}`
                      );
                    }
                  }}
                >
                  <option value="">Link Plan Task (optional)...</option>
                  {plan.tasks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.id}: {t.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <Textarea
              rows={1}
              placeholder="e.g. Inspect auth module, add unit tests, and run verification..."
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
            />
          </div>
          <div className="lg:col-span-2">
            <Button
              variant="primary"
              className="w-full"
              loading={startMut.isPending}
              disabled={!goal.trim() || !providerId}
              icon={<Play className="w-3.5 h-3.5" />}
              onClick={() => startMut.mutate()}
            >
              Launch Agent
            </Button>
          </div>
        </div>
      </div>

      {/* Runs + Execution Timeline */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Runs History */}
        <aside className="w-72 shrink-0 border-r border-[var(--border-subtle)] glass-surface overflow-y-auto p-3 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold px-1">
            <History className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
            <span>Execution Runs ({runs.length})</span>
          </div>
          {runs.length === 0 ? (
            <div className="text-[11px] text-[var(--text-muted)] px-1 py-6 text-center">
              No agent runs recorded yet.
            </div>
          ) : (
            runs.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelectedRunId(r.id)}
                className={`w-full text-left p-2.5 rounded-[var(--radius-sm)] border space-y-1 cursor-pointer transition-colors ${
                  r.id === selectedRunId
                    ? "bg-[var(--surface-active)] border-[var(--accent-indigo)]/40"
                    : "bg-[var(--surface-glass-1)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold tracking-wide">
                        {humanizeToken(r.role)}
                      </span>
                      <Badge
                        tone={
                          r.status === "completed"
                            ? "success"
                            : r.status === "failed" || r.status === "cancelled"
                            ? "danger"
                            : r.status === "awaiting_approval" || r.status === "interrupted"
                            ? "warning"
                            : "accent"
                        }
                        dot
                      >
                        {humanizeToken(r.status)}
                      </Badge>
                    </div>
                <p className="text-xs text-[var(--text-primary)] line-clamp-2">{r.goal}</p>
                <div className="text-[10px] text-[var(--text-muted)] tabular-nums">
                  Iter {r.iteration}/{r.maxIterations} • {new Date(r.createdAt).toLocaleTimeString()}
                </div>
              </button>
            ))
          )}
        </aside>

        {/* Active Run Inspector */}
        <section className="flex-1 overflow-y-auto p-5 space-y-4">
          {!activeRun ? (
            <EmptyState
              icon={<Bot className="w-5 h-5" />}
              title="Select or Launch an Agent Run"
              description="Agents execute real file tools, project search, git status/diff, verification commands, and checkpoints inside your workspace."
            />
          ) : (
            <>
              <GlassPanel variant="elevated" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">{humanizeToken(activeRun.role)}</Badge>
                      <Badge
                        tone={
                          activeRun.status === "completed"
                            ? "success"
                            : activeRun.status === "failed" || activeRun.status === "cancelled"
                            ? "danger"
                            : activeRun.status === "awaiting_approval"
                            ? "warning"
                            : "info"
                        }
                        dot
                      >
                        {humanizeToken(activeRun.status)}
                      </Badge>
                      <span className="text-xs font-mono text-[var(--text-muted)]">
                        {activeRun.model}
                      </span>
                    </div>
                    <h2 className="text-sm font-semibold">{activeRun.goal}</h2>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {activeRun.status === "running" && (
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<Pause className="w-3 h-3" />}
                        onClick={() =>
                          controlMut.mutate({ action: "pause", runId: activeRun.id })
                        }
                      >
                        Pause
                      </Button>
                    )}
                    {(activeRun.status === "paused" || activeRun.status === "interrupted") && (
                      <Button
                        size="xs"
                        variant="primary"
                        icon={<Play className="w-3 h-3" />}
                        onClick={() =>
                          controlMut.mutate({ action: "resume", runId: activeRun.id })
                        }
                      >
                        Resume
                      </Button>
                    )}
                    {(activeRun.status === "running" ||
                      activeRun.status === "paused" ||
                      activeRun.status === "awaiting_approval") && (
                      <Button
                        size="xs"
                        variant="danger"
                        icon={<Square className="w-3 h-3" />}
                        onClick={() =>
                          controlMut.mutate({ action: "cancel", runId: activeRun.id })
                        }
                      >
                        Cancel
                      </Button>
                    )}
                    {(activeRun.status === "failed" ||
                      activeRun.status === "cancelled" ||
                      activeRun.status === "completed") && (
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={<RotateCcw className="w-3 h-3" />}
                        onClick={() =>
                          controlMut.mutate({ action: "retry", runId: activeRun.id })
                        }
                      >
                        Retry
                      </Button>
                    )}
                  </div>
                </div>

                {activeRun.summary && (
                  <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--status-success-soft)] border border-[var(--status-success)]/30 text-xs whitespace-pre-wrap">
                    {activeRun.summary}
                  </div>
                )}
                {activeRun.errorMessage && (
                  <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--status-danger-soft)] border border-[var(--status-danger)]/30 text-xs">
                    {activeRun.errorMessage}
                  </div>
                )}
              </GlassPanel>

              {/* Inline Approval Gate */}
              {runApprovals.map((req) => (
                <GlassPanel
                  key={req.id}
                  variant="elevated"
                  className="border-[var(--status-warning)]/50 bg-[var(--status-warning-soft)] space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-semibold">
                      <ShieldAlert className="w-4 h-4 text-[var(--status-warning)]" />
                      Action Requires Explicit Authorization ({req.riskLevel.toUpperCase()})
                    </span>
                    <div className="flex gap-2">
                      <Button
                        size="xs"
                        variant="danger"
                        onClick={() =>
                          resolveApprovalMut.mutate({ id: req.id, approved: false })
                        }
                      >
                        Deny
                      </Button>
                      <Button
                        size="xs"
                        variant="success"
                        onClick={() =>
                          resolveApprovalMut.mutate({ id: req.id, approved: true })
                        }
                      >
                        Approve
                      </Button>
                    </div>
                  </div>
                  <p className="text-xs">{req.description}</p>
                  <pre className="p-2 rounded bg-[var(--surface-code)] text-[11px] font-mono overflow-x-auto">
                    {req.commandOrTarget}
                  </pre>
                </GlassPanel>
              ))}

              {/* Checkpoints */}
              {details && details.checkpoints.length > 0 && (
                <GlassPanel className="space-y-2">
                  <div className="text-xs font-semibold">
                    File Checkpoints ({details.checkpoints.length})
                  </div>
                  <div className="space-y-1.5">
                    {details.checkpoints.map((cp) => (
                      <div
                        key={cp.id}
                        className="flex items-center justify-between px-3 py-1.5 rounded-[var(--radius-xs)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] text-xs"
                      >
                        <span className="font-mono text-[11px]">
                          Step {cp.stepNumber}: {cp.relativePath}{" "}
                          <span className="text-[var(--text-muted)]">
                            ({cp.existedBefore ? "modified" : "created"})
                          </span>
                        </span>
                        <Button
                          size="xs"
                          variant="ghost"
                          loading={rollbackMut.isPending}
                          icon={<Undo2 className="w-3 h-3" />}
                          onClick={() => rollbackMut.mutate(cp.id)}
                        >
                          Rollback
                        </Button>
                      </div>
                    ))}
                  </div>
                </GlassPanel>
              )}

              {/* Execution Steps Trace */}
              <div className="space-y-2">
                <div className="text-xs font-semibold">Execution Trace</div>
                {(details?.steps ?? []).map((step) => (
                  <GlassPanel key={step.id} padding="sm" className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-2">
                        <Badge tone="neutral">#{step.stepNumber}</Badge>
                        <Badge
                          tone={
                            step.status === "error" || step.status === "denied"
                              ? "danger"
                              : step.kind === "tool_call"
                              ? "accent"
                              : "success"
                          }
                        >
                          {humanizeToken(step.kind)}
                        </Badge>
                        {step.toolName && (
                          <span className="font-mono font-semibold text-[var(--text-primary)]">
                            {step.toolName}
                          </span>
                        )}
                      </div>
                      {step.durationMs !== null && (
                        <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                          {step.durationMs}ms
                        </span>
                      )}
                    </div>
                    {step.inputJson && (
                      <pre className="p-2 rounded bg-[var(--surface-code)] text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto whitespace-pre-wrap">
                        {step.inputJson}
                      </pre>
                    )}
                    {step.outputText && (
                      <pre className="p-2 rounded bg-[var(--surface-input)] text-[11px] font-mono text-[var(--text-primary)] max-h-60 overflow-auto whitespace-pre-wrap">
                        {step.outputText}
                      </pre>
                    )}
                  </GlassPanel>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
