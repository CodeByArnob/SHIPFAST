import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  CheckSquare,
  Eye,
  GitCompare,
  Layers,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type {
  AgentRole,
  Milestone,
  PlanTask,
  Project,
  ProjectPlan,
} from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { Input, Select, Textarea } from "../../components/ui/Input";
import { MarkdownView } from "../../components/ui/MarkdownView";
import { Modal } from "../../components/ui/Modal";

export function PlanView({ project }: { project: Project | null }) {
  const qc = useQueryClient();
  const contextFiles = useAppStore((s) => s.contextFiles);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tab, setTab] = useState<"spec" | "tasks" | "revisions">("tasks");
  const [draft, setDraft] = useState<ProjectPlan | null>(null);
  const [revSummary, setRevSummary] = useState("");
  const [specPreview, setSpecPreview] = useState(false);
  const [aiModal, setAiModal] = useState<{ open: boolean; mode: "generate" | "revise" }>({
    open: false,
    mode: "generate",
  });
  const [aiGoal, setAiGoal] = useState("");
  const [aiProviderId, setAiProviderId] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [fromVer, setFromVer] = useState<number>(1);
  const [toVer, setToVer] = useState<number>(1);

  const { data: plan, isLoading } = useQuery({
    queryKey: ["project-plan", project?.id],
    queryFn: () => api.getProjectPlan(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  const { data: revisions = [] } = useQuery({
    queryKey: ["plan-revisions", plan?.id],
    queryFn: () => api.listPlanRevisions(plan!.id),
    enabled: Boolean(plan?.id),
    retry: false,
  });

  const { data: diffs = [] } = useQuery({
    queryKey: ["plan-diff", plan?.id, fromVer, toVer],
    queryFn: () => api.diffPlanRevisions(plan!.id, fromVer, toVer),
    enabled: Boolean(plan?.id && revisions.length >= 2 && fromVer !== toVer),
    retry: false,
  });

  const { data: providers = [] } = useQuery({
    queryKey: ["ai-providers"],
    queryFn: () => api.listAiProviders(),
    retry: false,
  });

  useEffect(() => {
    if (plan) {
      setDraft(plan);
      setToVer(plan.version);
      setFromVer(Math.max(1, plan.version - 1));
    }
  }, [plan]);

  useEffect(() => {
    if (!aiProviderId && providers.length > 0) {
      const def = providers.find((p) => p.isDefault) ?? providers[0]!;
      setAiProviderId(def.id);
      setAiModel(def.defaultModel);
    }
  }, [providers, aiProviderId]);

  const saveMut = useMutation({
    mutationFn: () =>
      api.saveProjectPlan({
        projectId: project!.id,
        title: draft!.title,
        specification: draft!.specification,
        architecture: draft!.architecture,
        milestones: draft!.milestones,
        tasks: draft!.tasks,
        revisionSummary: revSummary || `Manual update v${(draft?.version ?? 1) + 1}`,
      }),
    onSuccess: (updated) => {
      setDraft(updated);
      setRevSummary("");
      qc.invalidateQueries({ queryKey: ["project-plan", project?.id] });
      qc.invalidateQueries({ queryKey: ["plan-revisions", updated.id] });
      pushToast({ title: `Saved Plan Revision v${updated.version}`, tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Plan save failed", message: String(err), tone: "danger" }),
  });

  const generateMut = useMutation({
    mutationFn: () =>
      aiModal.mode === "revise"
        ? api.reviseAiPlan({
            projectId: project!.id,
            providerId: aiProviderId,
            model: aiModel,
            instructions: aiGoal,
            contextFiles,
          })
        : api.generateAiPlan({
            projectId: project!.id,
            providerId: aiProviderId,
            model: aiModel,
            goal: aiGoal,
            contextFiles,
          }),
    onSuccess: (updated) => {
      setDraft(updated);
      setAiModal({ open: false, mode: "generate" });
      setAiGoal("");
      qc.invalidateQueries({ queryKey: ["project-plan", project?.id] });
      qc.invalidateQueries({ queryKey: ["plan-revisions", updated.id] });
      pushToast({
        title:
          aiModal.mode === "revise"
            ? `AI Plan Revised (v${updated.version})`
            : `AI Plan Created (v${updated.version})`,
        tone: "success",
      });
    },
    onError: (err) =>
      pushToast({ title: "AI plan operation failed", message: String(err), tone: "danger" }),
  });

  const dispatchTaskToAgent = async (task: PlanTask) => {
    if (!project) return;
    const defProv = providers.find((p) => p.isDefault) ?? providers[0];
    if (!defProv) {
      pushToast({
        title: "No AI Provider Configured",
        message: "Configure an AI provider in Settings before launching an agent.",
        tone: "danger",
      });
      setActiveSection("settings");
      return;
    }
    try {
      await api.startAgentRun({
        projectId: project.id,
        role: task.assignedRole,
        goal: `${task.title}\n\n${task.description}\n\nAcceptance Criteria:\n- ${task.acceptanceCriteria.join("\n- ")}`,
        providerId: defProv.id,
        model: defProv.defaultModel,
        taskId: task.id,
        contextFiles,
      });
      qc.invalidateQueries({ queryKey: ["agent-runs", project.id] });
      pushToast({ title: `Dispatched ${humanizeToken(task.assignedRole)} Agent`, tone: "success" });
      setActiveSection("agents");
    } catch (err) {
      pushToast({ title: "Agent dispatch failed", message: String(err), tone: "danger" });
    }
  };

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<Layers className="w-5 h-5" />}
          title="No Active Project"
          description="Open or create a project first to author specifications, architecture plans, milestones, and revision diffs."
          action={
            <Button variant="primary" onClick={() => setActiveSection("dashboard")}>
              Go to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  const addMilestone = () => {
    if (!draft) return;
    const next: Milestone = {
      id: `m-${Date.now().toString(36)}`,
      title: `Milestone ${draft.milestones.length + 1}`,
      description: "Describe deliverables for this milestone",
      status: "planned",
      order: draft.milestones.length + 1,
    };
    setDraft({ ...draft, milestones: [...draft.milestones, next] });
  };

  const addTask = (milestoneId?: string) => {
    if (!draft) return;
    const msId = milestoneId ?? draft.milestones[0]?.id ?? "m-default";
    const next: PlanTask = {
      id: `t-${Date.now().toString(36)}`,
      milestoneId: msId,
      title: "New Engineering Task",
      description: "",
      status: "todo",
      priority: "medium",
      assignedRole: "developer",
      dependsOn: [],
      acceptanceCriteria: ["Passes unit tests and typecheck"],
    };
    setDraft({ ...draft, tasks: [...draft.tasks, next] });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Header Toolbar */}
      <div className="px-6 py-3.5 border-b border-[var(--border-subtle)] glass-surface flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold truncate">
                {draft?.title ?? `${project.name} Plan`}
              </h1>
              {draft && <Badge tone="accent">v{draft.version}</Badge>}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Versioned specification, architecture, dependency tasks, and revision diffs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex bg-[var(--surface-input)] p-0.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
            {(
              [
                { id: "tasks", label: "Milestones & Tasks" },
                { id: "spec", label: "Spec & Architecture" },
                { id: "revisions", label: `Revisions (${revisions.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1 text-xs font-medium rounded-[var(--radius-xs)] cursor-pointer ${
                  tab === t.id
                    ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <Button
            size="sm"
            variant="secondary"
            icon={<Sparkles className="w-3.5 h-3.5" />}
            onClick={() => setAiModal({ open: true, mode: "generate" })}
          >
            AI Generate
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<Wand2 className="w-3.5 h-3.5" />}
            onClick={() => setAiModal({ open: true, mode: "revise" })}
          >
            AI Revise
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={saveMut.isPending}
            disabled={!draft}
            icon={<Save className="w-3.5 h-3.5" />}
            onClick={() => saveMut.mutate()}
          >
            Save Revision
          </Button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {isLoading || !draft ? (
          <div className="text-xs text-[var(--text-muted)]">Loading project plan...</div>
        ) : tab === "spec" ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Plan Title
                </label>
                <Input
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Revision Note (for next save)
                </label>
                <Input
                  placeholder="e.g. Updated auth flow specification"
                  value={revSummary}
                  onChange={(e) => setRevSummary(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-end">
              <Button
                size="xs"
                variant="secondary"
                icon={<Eye className="w-3.5 h-3.5" />}
                onClick={() => setSpecPreview((v) => !v)}
              >
                {specPreview ? "Edit Markdown" : "Preview Markdown"}
              </Button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <GlassPanel variant="elevated" className="space-y-2">
                <div className="text-xs font-semibold">Project Specification (Markdown)</div>
                {specPreview ? (
                  <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface-input)] border border-[var(--border-subtle)] min-h-[300px]">
                    <MarkdownView content={draft.specification} />
                  </div>
                ) : (
                  <Textarea
                    rows={18}
                    mono
                    value={draft.specification}
                    onChange={(e) => setDraft({ ...draft, specification: e.target.value })}
                  />
                )}
              </GlassPanel>
              <GlassPanel variant="elevated" className="space-y-2">
                <div className="text-xs font-semibold">Architecture Plan (Markdown)</div>
                {specPreview ? (
                  <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface-input)] border border-[var(--border-subtle)] min-h-[300px]">
                    <MarkdownView content={draft.architecture} />
                  </div>
                ) : (
                  <Textarea
                    rows={18}
                    mono
                    value={draft.architecture}
                    onChange={(e) => setDraft({ ...draft, architecture: e.target.value })}
                  />
                )}
              </GlassPanel>
            </div>
          </div>
        ) : tab === "tasks" ? (
          <div className="space-y-5">
            {/* Milestones */}
            <GlassPanel variant="elevated" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">
                  Milestones ({draft.milestones.length})
                </h2>
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  onClick={addMilestone}
                >
                  Add Milestone
                </Button>
              </div>
              {draft.milestones.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-3">
                  No milestones yet. Add a milestone or use AI Generate Plan.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {draft.milestones.map((m, idx) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-[var(--radius-md)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Input
                          className="text-xs font-semibold py-1"
                          value={m.title}
                          onChange={(e) => {
                            const next = [...draft.milestones];
                            next[idx] = { ...m, title: e.target.value };
                            setDraft({ ...draft, milestones: next });
                          }}
                        />
                        <Select
                          className="w-28 py-1 text-[11px]"
                          value={m.status}
                          onChange={(e) => {
                            const next = [...draft.milestones];
                            next[idx] = {
                              ...m,
                              status: e.target.value as Milestone["status"],
                            };
                            setDraft({ ...draft, milestones: next });
                          }}
                        >
                          <option value="planned">Planned</option>
                          <option value="in_progress">Active</option>
                          <option value="completed">Done</option>
                        </Select>
                      </div>
                      <Textarea
                        rows={2}
                        className="text-xs"
                        value={m.description}
                        onChange={(e) => {
                          const next = [...draft.milestones];
                          next[idx] = { ...m, description: e.target.value };
                          setDraft({ ...draft, milestones: next });
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </GlassPanel>

            {/* Tasks */}
            <GlassPanel variant="elevated" className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckSquare className="w-4 h-4 text-[var(--accent-indigo)]" />
                  <h2 className="text-sm font-semibold">Tasks ({draft.tasks.length})</h2>
                </div>
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => addTask()}
                >
                  Add Task
                </Button>
              </div>

              {draft.tasks.length === 0 ? (
                <EmptyState
                  icon={<CheckSquare className="w-5 h-5" />}
                  title="No Engineering Tasks Defined"
                  description="Create structured tasks with dependencies, assigned agent roles, and verifiable acceptance criteria."
                  action={
                    <Button size="sm" variant="primary" onClick={() => addTask()}>
                      Add First Task
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-2.5">
                  {draft.tasks.map((task, idx) => (
                    <div
                      key={task.id}
                      className="p-3.5 rounded-[var(--radius-md)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">{task.id}</Badge>
                        <Input
                          className="flex-1 min-w-[200px] py-1 text-xs font-semibold"
                          value={task.title}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = { ...task, title: e.target.value };
                            setDraft({ ...draft, tasks: next });
                          }}
                        />
                        <Select
                          className="w-32 py-1 text-xs"
                          value={task.status}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = {
                              ...task,
                              status: e.target.value as PlanTask["status"],
                            };
                            setDraft({ ...draft, tasks: next });
                          }}
                        >
                          <option value="todo">To Do</option>
                          <option value="in_progress">In Progress</option>
                          <option value="blocked">Blocked</option>
                          <option value="done">Done</option>
                        </Select>
                        <Select
                          className="w-28 py-1 text-xs"
                          value={task.priority}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = {
                              ...task,
                              priority: e.target.value as PlanTask["priority"],
                            };
                            setDraft({ ...draft, tasks: next });
                          }}
                        >
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                          <option value="critical">Critical</option>
                        </Select>
                        <Select
                          className="w-36 py-1 text-xs"
                          value={task.assignedRole}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = {
                              ...task,
                              assignedRole: e.target.value as AgentRole,
                            };
                            setDraft({ ...draft, tasks: next });
                          }}
                        >
                          <option value="planner">Planner</option>
                          <option value="developer">Developer</option>
                          <option value="qa">QA</option>
                          <option value="reviewer">Reviewer</option>
                          <option value="security">Security</option>
                          <option value="documentation">Documentation</option>
                        </Select>
                        <button
                          type="button"
                          aria-label="Delete task"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              tasks: draft.tasks.filter((_, i) => i !== idx),
                            })
                          }
                          className="p-1.5 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <Input
                          className="text-xs py-1"
                          placeholder="Task description..."
                          value={task.description}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = { ...task, description: e.target.value };
                            setDraft({ ...draft, tasks: next });
                          }}
                        />
                        <Input
                          mono
                          className="text-xs py-1"
                          placeholder="Acceptance criteria (comma-separated)..."
                          value={task.acceptanceCriteria.join(", ")}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = {
                              ...task,
                              acceptanceCriteria: e.target.value
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean),
                            };
                            setDraft({ ...draft, tasks: next });
                          }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[var(--text-muted)]">
                          <span>Depends on:</span>
                          {task.dependsOn.map((d) => (
                            <Badge key={d} tone="warning" className="gap-1">
                              <span>{d}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = [...draft.tasks];
                                  next[idx] = {
                                    ...task,
                                    dependsOn: task.dependsOn.filter((id) => id !== d),
                                  };
                                  setDraft({ ...draft, tasks: next });
                                }}
                                className="hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                ×
                              </button>
                            </Badge>
                          ))}
                          {draft.tasks.length > 1 && (
                            <Select
                              className="w-36 py-0.5 text-[11px]"
                              value=""
                              onChange={(e) => {
                                const depId = e.target.value;
                                if (!depId || task.dependsOn.includes(depId)) return;
                                const next = [...draft.tasks];
                                next[idx] = {
                                  ...task,
                                  dependsOn: [...task.dependsOn, depId],
                                };
                                setDraft({ ...draft, tasks: next });
                              }}
                            >
                              <option value="">+ Add dependency</option>
                              {draft.tasks
                                .filter((other) => other.id !== task.id && !task.dependsOn.includes(other.id))
                                .map((other) => (
                                  <option key={other.id} value={other.id}>
                                    {other.id}: {other.title}
                                  </option>
                                ))}
                            </Select>
                          )}
                        </div>
                        <Button
                          size="xs"
                          variant="secondary"
                          icon={<Bot className="w-3 h-3" />}
                          onClick={() => dispatchTaskToAgent(task)}
                        >
                          Run with {humanizeToken(task.assignedRole)}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </GlassPanel>
          </div>
        ) : (
          /* Revisions & Diff */
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <GlassPanel variant="elevated" className="space-y-3">
              <h2 className="text-sm font-semibold">Revision History</h2>
              <div className="space-y-2">
                {revisions.map((rev) => (
                  <div
                    key={rev.id}
                    className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <Badge tone="accent">v{rev.version}</Badge>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {new Date(rev.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[var(--text-primary)]">{rev.summary}</p>
                  </div>
                ))}
              </div>
            </GlassPanel>

            <GlassPanel variant="elevated" className="lg:col-span-2 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitCompare className="w-4 h-4 text-[var(--accent-indigo)]" />
                  <h2 className="text-sm font-semibold">Structural Plan Diff</h2>
                </div>
                {revisions.length >= 2 && (
                  <div className="flex items-center gap-2 text-xs">
                    <Select
                      className="w-24 py-1 text-xs"
                      value={fromVer}
                      onChange={(e) => setFromVer(Number(e.target.value))}
                    >
                      {revisions.map((r) => (
                        <option key={r.id} value={r.version}>
                          v{r.version}
                        </option>
                      ))}
                    </Select>
                    <span className="text-[var(--text-muted)]">→</span>
                    <Select
                      className="w-24 py-1 text-xs"
                      value={toVer}
                      onChange={(e) => setToVer(Number(e.target.value))}
                    >
                      {revisions.map((r) => (
                        <option key={r.id} value={r.version}>
                          v{r.version}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
              </div>

              {revisions.length < 2 || fromVer === toVer ? (
                <EmptyState
                  icon={<GitCompare className="w-5 h-5" />}
                  title="Select Two Different Revisions"
                  description="Save at least two revisions and select different version numbers above to compare specification, milestone, and task changes."
                />
              ) : diffs.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-6 text-center">
                  No structural differences between v{fromVer} and v{toVer}.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {diffs.map((d, i) => (
                    <div
                      key={`${d.itemId}-${i}`}
                      className="p-3 rounded-[var(--radius-sm)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">{d.label}</span>
                        <div className="flex items-center gap-1.5">
                          <Badge tone="neutral">{d.section}</Badge>
                          <Badge
                            tone={
                              d.changeType === "added"
                                ? "success"
                                : d.changeType === "removed"
                                ? "danger"
                                : "warning"
                            }
                          >
                            {d.changeType}
                          </Badge>
                        </div>
                      </div>
                      {d.before && (
                        <pre className="p-2 rounded bg-[var(--status-danger-soft)] text-[11px] font-mono whitespace-pre-wrap">
                          - {d.before}
                        </pre>
                      )}
                      {d.after && (
                        <pre className="p-2 rounded bg-[var(--status-success-soft)] text-[11px] font-mono whitespace-pre-wrap">
                          + {d.after}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </GlassPanel>
          </div>
        )}
      </div>

      {/* AI Generate Plan Modal */}
      <Modal
        open={aiModal.open}
        onClose={() => setAiModal({ open: false, mode: "generate" })}
        title={
          aiModal.mode === "revise"
            ? "Revise Existing Plan with AI"
            : "Generate Project Plan with AI"
        }
        subtitle={
          aiModal.mode === "revise"
            ? "Refines current specification, milestones, and tasks while preserving IDs for accurate revision diffs"
            : "Creates structured specification, architecture, milestones, dependencies, and acceptance criteria"
        }
      >
        <div className="space-y-3.5">
          {providers.length === 0 ? (
            <div className="text-xs text-[var(--status-warning)]">
              Please configure an AI provider in Settings first.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Select
                  value={aiProviderId}
                  onChange={(e) => {
                    setAiProviderId(e.target.value);
                    const p = providers.find((x) => x.id === e.target.value);
                    if (p) setAiModel(p.defaultModel);
                  }}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <Input
                  mono
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  placeholder="Model ID"
                />
              </div>
              <Textarea
                rows={4}
                placeholder={
                  aiModal.mode === "revise"
                    ? "Describe what to add, split, reprioritize, or change in the current plan..."
                    : "Describe the engineering goal, feature set, or milestone scope..."
                }
                value={aiGoal}
                onChange={(e) => setAiGoal(e.target.value)}
              />
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => setAiModal({ open: false, mode: "generate" })}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={generateMut.isPending}
              disabled={!aiGoal.trim() || !aiProviderId}
              onClick={() => generateMut.mutate()}
            >
              {aiModal.mode === "revise" ? "Apply AI Revision" : "Generate Revision"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
