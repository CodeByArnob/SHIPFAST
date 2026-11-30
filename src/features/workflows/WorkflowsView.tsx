import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  addEdge,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  CheckCircle2,
  GitFork,
  LayoutGrid,
  Link2,
  Play,
  Plus,
  Save,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  Workflow as WorkflowIcon,
  Zap,
} from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api, subscribeEvent, type WorkflowEvent } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type {
  Project,
  WorkflowDefinition,
  WorkflowGraphNode,
  WorkflowNodeData,
  WorkflowNodeKind,
} from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Input, Select, Textarea } from "../../components/ui/Input";

type FlowNodeData = WorkflowNodeData &
  Record<string, unknown> & {
    execStatus?: string;
  };

const NODE_META: Record<
  WorkflowNodeKind,
  { label: string; accent: string; ring: string; icon: typeof Zap }
> = {
  trigger: {
    label: "Trigger",
    accent: "border-indigo-400/55",
    ring: "text-indigo-400",
    icon: Zap,
  },
  agent: {
    label: "AI Agent",
    accent: "border-violet-400/55",
    ring: "text-violet-400",
    icon: Bot,
  },
  command: {
    label: "Command",
    accent: "border-sky-400/55",
    ring: "text-sky-400",
    icon: Terminal,
  },
  verification: {
    label: "Verification",
    accent: "border-emerald-400/55",
    ring: "text-emerald-400",
    icon: CheckCircle2,
  },
  condition: {
    label: "Condition",
    accent: "border-amber-400/55",
    ring: "text-amber-400",
    icon: GitFork,
  },
  approval: {
    label: "Human Approval",
    accent: "border-rose-400/55",
    ring: "text-rose-400",
    icon: ShieldAlert,
  },
};

function summarizeNodeConfig(data: FlowNodeData): string {
  const cfg = data.config ?? {};
  switch (data.kind) {
    case "trigger":
      return `Event: ${humanizeToken(String(cfg.triggerType ?? "manual"))}`;
    case "agent":
      return `${humanizeToken(String(cfg.role ?? "reviewer"))}: ${String(cfg.goal ?? "Review code")}`;
    case "command":
      return String(cfg.command ?? "No command set");
    case "verification": {
      const enabled = ["tests", "build", "lint", "typecheck", "security"].filter(
        (k) => cfg[k] !== false
      );
      return enabled.length > 0 ? enabled.map(humanizeToken).join(" • ") : "No checks enabled";
    }
    case "condition":
      return humanizeToken(String(cfg.expression ?? "all_previous_passed"));
    case "approval":
      return String(cfg.prompt ?? "Human confirmation required");
    default:
      return "";
  }
}

function edgeColor(condition?: string): string {
  switch (condition) {
    case "failure":
    case "false":
      return "#ef4444";
    case "always":
      return "#818cf8";
    default:
      return "#10b981";
  }
}

function buildStyledEdge(
  id: string,
  source: string,
  target: string,
  condition = "success"
): Edge {
  const color = edgeColor(condition);
  return {
    id,
    source,
    target,
    type: "smoothstep",
    animated: true,
    label: humanizeToken(condition),
    data: { condition },
    style: { stroke: color, strokeWidth: 2 },
    labelStyle: { fill: "var(--text-primary)", fontSize: 10, fontWeight: 600 },
    labelBgStyle: { fill: "var(--surface-solid)", fillOpacity: 0.92 },
    labelBgPadding: [6, 3],
    labelBgBorderRadius: 6,
    markerEnd: { type: MarkerType.ArrowClosed, color, width: 18, height: 18 },
  };
}

function ShipfastWorkflowNode({ data, selected }: NodeProps<Node<FlowNodeData>>) {
  const meta = NODE_META[data.kind] ?? NODE_META.command;
  const Icon = meta.icon;
  const exec = data.execStatus;

  const execRing =
    exec === "running"
      ? "ring-2 ring-indigo-400 shadow-[0_0_24px_rgba(99,102,241,0.4)]"
      : exec === "passed"
      ? "ring-2 ring-emerald-400/80"
      : exec === "failed"
      ? "ring-2 ring-rose-500/80"
      : exec === "awaiting_approval"
      ? "ring-2 ring-amber-400"
      : "";

  return (
    <div
      className={`group relative w-60 rounded-[var(--radius-md)] glass-surface-elevated border px-3.5 py-3 text-xs transition-all ${
        selected ? "ring-2 ring-[var(--accent-indigo)]" : ""
      } ${execRing} ${meta.accent}`}
    >
      {/* Left Input Handle */}
      {data.kind !== "trigger" && (
        <Handle
          type="target"
          position={Position.Left}
          title="Drop connection here"
          className="!w-3.5 !h-3.5 !-left-2 !bg-[var(--surface-solid)] !border-2 !border-[var(--accent-indigo)] hover:!scale-125 transition-transform"
        />
      )}

      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)] truncate">
          <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.ring}`} />
          <span className="truncate">{data.label}</span>
        </span>
        <Badge tone={exec === "passed" ? "success" : exec === "failed" ? "danger" : "neutral"}>
          {exec ? humanizeToken(exec) : meta.label}
        </Badge>
      </div>

      <p className="text-[11px] font-mono text-[var(--text-secondary)] line-clamp-2 break-words leading-snug">
        {summarizeNodeConfig(data)}
      </p>

      {data.maxRetries > 0 && (
        <div className="mt-1.5 text-[10px] text-[var(--text-muted)] tabular-nums">
          Retries: {data.maxRetries} ({data.retryDelayMs}ms)
        </div>
      )}

      {/* Right Output Handle */}
      <Handle
        type="source"
        position={Position.Right}
        title="Drag from here to connect to next step"
        className="!w-3.5 !h-3.5 !-right-2 !bg-[var(--accent-indigo)] !border-2 !border-white/80 hover:!scale-125 transition-transform shadow-[0_0_10px_rgba(99,102,241,0.65)]"
      />
    </div>
  );
}

const nodeTypes = {
  trigger: ShipfastWorkflowNode,
  agent: ShipfastWorkflowNode,
  command: ShipfastWorkflowNode,
  verification: ShipfastWorkflowNode,
  condition: ShipfastWorkflowNode,
  approval: ShipfastWorkflowNode,
};

export function WorkflowsView({ project }: { project: Project | null }) {
  const qc = useQueryClient();
  const theme = useAppStore((s) => s.theme);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [selectedWfId, setSelectedWfId] = useState<string | null>(null);
  const [wfName, setWfName] = useState("Release Verification Pipeline");
  const [triggerType, setTriggerType] = useState<"manual" | "pre_release" | "git_commit" | "schedule">("manual");
  const [nodes, setNodes] = useState<Node<FlowNodeData>[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"inspector" | "logs">("inspector");

  const { data: workflows = [] } = useQuery({
    queryKey: ["workflows", project?.id],
    queryFn: () => api.listWorkflows(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  const { data: runs = [] } = useQuery({
    queryKey: ["workflow-runs", project?.id],
    queryFn: () => api.listWorkflowRuns(project!.id),
    enabled: Boolean(project?.id),
    refetchInterval: 2000,
    retry: false,
  });

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      unsub = await subscribeEvent<WorkflowEvent>("workflow:update", (ev) => {
        qc.invalidateQueries({ queryKey: ["workflow-runs", ev.run.projectId] });
      });
    })();
    return () => unsub?.();
  }, [qc]);

  const latestRunForSelected = useMemo(() => {
    if (!selectedWfId) return runs[0] ?? null;
    return runs.find((r) => r.workflowId === selectedWfId) ?? null;
  }, [runs, selectedWfId]);

  const loadWorkflow = useCallback((wf: WorkflowDefinition) => {
    setSelectedWfId(wf.id);
    setWfName(wf.name);
    setTriggerType((wf.triggerType as typeof triggerType) || "manual");
    setNodes(
      wf.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        data: { ...n.data },
      }))
    );
    setEdges(
      wf.edges.map((e) =>
        buildStyledEdge(e.id, e.source, e.target, e.condition ?? "success")
      )
    );
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, []);

  useEffect(() => {
    if (workflows.length > 0 && !selectedWfId && nodes.length === 0) {
      loadWorkflow(workflows[0]!);
    }
  }, [workflows, selectedWfId, nodes.length, loadWorkflow]);

  const applyPreset = (preset: "ci-gate" | "ai-qa" | "security-fix") => {
    setSelectedWfId(null);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    if (preset === "ci-gate") {
      setWfName("CI Verification & Release Gate");
      setTriggerType("pre_release");
      setNodes([
        {
          id: "n-trigger",
          type: "trigger",
          position: { x: 40, y: 140 },
          data: {
            label: "Pre Release Trigger",
            kind: "trigger",
            config: { triggerType: "pre_release" },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
        {
          id: "n-verify",
          type: "verification",
          position: { x: 340, y: 140 },
          data: {
            label: "Full Verification Suite",
            kind: "verification",
            config: { tests: true, build: true, lint: true, typecheck: true, security: true },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
        {
          id: "n-approve",
          type: "approval",
          position: { x: 650, y: 140 },
          data: {
            label: "Release Sign Off",
            kind: "approval",
            config: { prompt: "Verification passed. Approve release packaging?" },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
      ]);
      setEdges([
        buildStyledEdge("e1", "n-trigger", "n-verify", "success"),
        buildStyledEdge("e2", "n-verify", "n-approve", "success"),
      ]);
    } else if (preset === "ai-qa") {
      setWfName("AI Review & QA Loop");
      setTriggerType("manual");
      setNodes([
        {
          id: "n-trigger",
          type: "trigger",
          position: { x: 40, y: 140 },
          data: {
            label: "Manual Start",
            kind: "trigger",
            config: { triggerType: "manual" },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
        {
          id: "n-agent",
          type: "agent",
          position: { x: 340, y: 140 },
          data: {
            label: "Code Reviewer",
            kind: "agent",
            config: { role: "reviewer", goal: "Review recent uncommitted changes for bugs" },
            maxRetries: 1,
            retryDelayMs: 1000,
          },
        },
        {
          id: "n-qa",
          type: "verification",
          position: { x: 650, y: 140 },
          data: {
            label: "Run Tests & Lint",
            kind: "verification",
            config: { tests: true, build: false, lint: true, typecheck: true, security: false },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
      ]);
      setEdges([
        buildStyledEdge("e1", "n-trigger", "n-agent", "success"),
        buildStyledEdge("e2", "n-agent", "n-qa", "success"),
      ]);
    } else {
      setWfName("Security Audit & Gate");
      setTriggerType("git_commit");
      setNodes([
        {
          id: "n-trigger",
          type: "trigger",
          position: { x: 40, y: 140 },
          data: {
            label: "Commit Trigger",
            kind: "trigger",
            config: { triggerType: "git_commit" },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
        {
          id: "n-sec",
          type: "verification",
          position: { x: 340, y: 140 },
          data: {
            label: "Static Security Scan",
            kind: "verification",
            config: { tests: false, build: false, lint: false, typecheck: false, security: true },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
        {
          id: "n-cond",
          type: "condition",
          position: { x: 650, y: 140 },
          data: {
            label: "Check Scan Outcome",
            kind: "condition",
            config: { expression: "all_previous_passed" },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
        {
          id: "n-remediate",
          type: "agent",
          position: { x: 960, y: 220 },
          data: {
            label: "Security Agent Report",
            kind: "agent",
            config: { role: "security", goal: "Analyze flagged security issues and propose fixes" },
            maxRetries: 0,
            retryDelayMs: 0,
          },
        },
      ]);
      setEdges([
        buildStyledEdge("e1", "n-trigger", "n-sec", "success"),
        buildStyledEdge("e2", "n-sec", "n-cond", "always"),
        buildStyledEdge("e3", "n-cond", "n-remediate", "false"),
      ]);
    }
  };

  const addNode = (kind: WorkflowNodeKind) => {
    const id = `n-${Date.now().toString(36)}`;
    const defaults: Record<WorkflowNodeKind, Record<string, string | number | boolean | string[]>> = {
      trigger: { triggerType: "manual" },
      agent: { role: "reviewer", goal: "Review recent workspace changes" },
      command: { command: "git status" },
      verification: { tests: true, build: true, lint: true, typecheck: true, security: true },
      condition: { expression: "all_previous_passed" },
      approval: { prompt: "Confirm proceeding to next step" },
    };
    const count = nodes.length;
    setNodes((prev) => [
      ...prev,
      {
        id,
        type: kind,
        position: { x: 80 + (count % 4) * 290, y: 90 + Math.floor(count / 4) * 160 },
        data: {
          label: NODE_META[kind].label,
          kind,
          config: defaults[kind],
          maxRetries: 0,
          retryDelayMs: 1000,
        },
      },
    ]);
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    setInspectorTab("inspector");
  };

  const autoLayout = () => {
    const inDeg: Record<string, number> = {};
    const adj: Record<string, string[]> = {};
    for (const n of nodes) {
      inDeg[n.id] = 0;
      adj[n.id] = [];
    }
    for (const e of edges) {
      if (inDeg[e.target] !== undefined) inDeg[e.target]! += 1;
      adj[e.source]?.push(e.target);
    }
    const level: Record<string, number> = {};
    const queue = nodes.filter((n) => (inDeg[n.id] ?? 0) === 0).map((n) => n.id);
    for (const q of queue) level[q] = 0;
    while (queue.length > 0) {
      const u = queue.shift()!;
      for (const v of adj[u] ?? []) {
        level[v] = Math.max(level[v] ?? 0, (level[u] ?? 0) + 1);
        inDeg[v]! -= 1;
        if (inDeg[v] === 0) queue.push(v);
      }
    }
    const rowCounter: Record<number, number> = {};
    setNodes((prev) =>
      prev.map((n) => {
        const col = level[n.id] ?? 0;
        const row = rowCounter[col] ?? 0;
        rowCounter[col] = row + 1;
        return { ...n, position: { x: 40 + col * 300, y: 70 + row * 155 } };
      })
    );
  };

  const isValidConnection = useCallback(
    (conn: Edge | Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return false;
      const exists = edges.some(
        (e) => e.source === conn.source && e.target === conn.target
      );
      return !exists;
    },
    [edges]
  );

  const handleConnect = useCallback((conn: Connection) => {
    if (!conn.source || !conn.target || conn.source === conn.target) return;
    const edgeId = `e-${conn.source}-${conn.target}-${Date.now().toString(36)}`;
    setEdges((eds) => addEdge(buildStyledEdge(edgeId, conn.source!, conn.target!, "success"), eds));
    setSelectedEdgeId(edgeId);
    setSelectedNodeId(null);
    setInspectorTab("inspector");
  }, []);

  const saveMut = useMutation({
    mutationFn: () =>
      api.saveWorkflow({
        id: selectedWfId ?? "",
        projectId: project!.id,
        name: wfName,
        description: "Visual automation pipeline",
        triggerType,
        nodes: nodes.map(
          (n): WorkflowGraphNode => ({
            id: n.id,
            type: n.data.kind,
            position: n.position,
            data: {
              label: n.data.label,
              kind: n.data.kind,
              config: n.data.config,
              maxRetries: Math.min(5, Math.max(0, n.data.maxRetries)),
              retryDelayMs: n.data.retryDelayMs,
            },
          })
        ),
        edges: edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          label: typeof e.label === "string" ? e.label : undefined,
          condition: ((e.data as { condition?: string } | undefined)?.condition ?? "success") as
            | "always"
            | "success"
            | "failure"
            | "true"
            | "false",
        })),
        createdAt: "",
        updatedAt: "",
      }),
    onSuccess: (saved) => {
      setSelectedWfId(saved.id);
      qc.invalidateQueries({ queryKey: ["workflows", project?.id] });
      pushToast({ title: "Workflow Saved", message: saved.name, tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Save workflow failed", message: String(err), tone: "danger" }),
  });

  const runMut = useMutation({
    mutationFn: () => api.executeWorkflow(selectedWfId!),
    onSuccess: () => {
      setInspectorTab("logs");
      qc.invalidateQueries({ queryKey: ["workflow-runs", project?.id] });
      pushToast({ title: "Workflow Execution Started", tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Workflow launch failed", message: String(err), tone: "danger" }),
  });

  const cancelRunMut = useMutation({
    mutationFn: (runId: string) => api.cancelWorkflowRun(runId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workflow-runs", project?.id] });
      pushToast({ title: "Workflow Cancelled", tone: "info" });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteWorkflow(id),
    onSuccess: () => {
      setSelectedWfId(null);
      setNodes([]);
      setEdges([]);
      qc.invalidateQueries({ queryKey: ["workflows", project?.id] });
    },
  });

  // Merge live run node statuses onto canvas nodes
  const renderedNodes = useMemo(() => {
    if (!latestRunForSelected) return nodes;
    const statusMap = new Map(
      latestRunForSelected.nodeRuns.map((nr) => [nr.nodeId, nr.status])
    );
    return nodes.map((n) => ({
      ...n,
      data: {
        ...n.data,
        execStatus: statusMap.get(n.id),
      },
    }));
  }, [nodes, latestRunForSelected]);

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<WorkflowIcon className="w-5 h-5" />}
          title="No Active Project"
          description="Select a project to visually connect triggers, AI agents, verification gates, commands, and human approvals."
          action={
            <Button variant="primary" onClick={() => setActiveSection("dashboard")}>
              Go to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null;
  const isRunning =
    latestRunForSelected?.status === "running" ||
    latestRunForSelected?.status === "awaiting_approval";

  const updateSelectedNodeConfig = (patch: Record<string, string | number | boolean | string[]>) => {
    if (!selectedNode) return;
    setNodes((nds) =>
      nds.map((n) =>
        n.id === selectedNode.id
          ? { ...n, data: { ...n.data, config: { ...n.data.config, ...patch } } }
          : n
      )
    );
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Crisp Single-Row Top Toolbar */}
      <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] glass-surface flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Select
            className="w-48 py-1 text-xs"
            value={selectedWfId ?? ""}
            onChange={(e) => {
              const found = workflows.find((w) => w.id === e.target.value);
              if (found) loadWorkflow(found);
            }}
          >
            <option value="">New Unsaved Graph</option>
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>

          <Input
            className="w-52 py-1 text-xs font-medium"
            value={wfName}
            onChange={(e) => setWfName(e.target.value)}
            placeholder="Workflow Name"
          />

          <Select
            className="w-44 py-1 text-xs"
            value=""
            onChange={(e) => {
              if (e.target.value) {
                applyPreset(e.target.value as "ci-gate" | "ai-qa" | "security-fix");
              }
            }}
          >
            <option value="">+ Load Preset...</option>
            <option value="ci-gate">CI Verification & Release Gate</option>
            <option value="ai-qa">AI Review & QA Loop</option>
            <option value="security-fix">Security Audit & Branch</option>
          </Select>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <Button
            size="xs"
            variant="ghost"
            icon={<LayoutGrid className="w-3.5 h-3.5" />}
            onClick={autoLayout}
            disabled={nodes.length === 0}
          >
            Auto Layout
          </Button>
          <Button
            size="xs"
            variant="secondary"
            loading={saveMut.isPending}
            disabled={nodes.length === 0}
            icon={<Save className="w-3.5 h-3.5" />}
            onClick={() => saveMut.mutate()}
          >
            Save DAG
          </Button>
          {isRunning && latestRunForSelected ? (
            <Button
              size="xs"
              variant="danger"
              icon={<Square className="w-3.5 h-3.5" />}
              onClick={() => cancelRunMut.mutate(latestRunForSelected.id)}
            >
              Cancel Run
            </Button>
          ) : (
            <Button
              size="xs"
              variant="primary"
              disabled={!selectedWfId}
              loading={runMut.isPending}
              icon={<Play className="w-3.5 h-3.5" />}
              onClick={() => runMut.mutate()}
            >
              Run Workflow
            </Button>
          )}
          {selectedWfId && (
            <Button
              size="xs"
              variant="ghost"
              aria-label="Delete workflow"
              onClick={() => deleteMut.mutate(selectedWfId)}
            >
              <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" />
            </Button>
          )}
        </div>
      </div>

      {/* Node Palette Bar */}
      <div className="px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-glass-1)] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mr-1">
            Add Node:
          </span>
          {(Object.keys(NODE_META) as WorkflowNodeKind[]).map((k) => {
            const Icon = NODE_META[k].icon;
            return (
              <Button
                key={k}
                size="xs"
                variant="ghost"
                icon={<Icon className={`w-3.5 h-3.5 ${NODE_META[k].ring}`} />}
                onClick={() => addNode(k)}
              >
                <Plus className="w-2.5 h-2.5 -mr-0.5 opacity-70" />
                {NODE_META[k].label}
              </Button>
            );
          })}
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">
          Drag from a node&apos;s right port to another node&apos;s left port to connect
        </span>
      </div>

      {/* Canvas + Inspector */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 min-w-0 min-h-0 relative">
          <ReactFlow
            nodes={renderedNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            connectionMode={ConnectionMode.Strict}
            isValidConnection={isValidConnection}
            connectionLineStyle={{
              stroke: theme === "daylight" ? "#4f46e5" : "#818cf8",
              strokeWidth: 2.5,
            }}
            snapToGrid
            snapGrid={[16, 16]}
            onNodesChange={((changes) =>
              setNodes((nds) => changes.applyTo(nds))
            ) as OnNodesChange<Node<FlowNodeData>>}
            onEdgesChange={((changes) =>
              setEdges((eds) => changes.applyTo(eds))
            ) as OnEdgesChange<Edge>}
            onConnect={handleConnect}
            onNodeClick={(_, node) => {
              setSelectedNodeId(node.id);
              setSelectedEdgeId(null);
              setInspectorTab("inspector");
            }}
            onEdgeClick={(_, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeId(null);
              setInspectorTab("inspector");
            }}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
            }}
            fitView
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1.25}
              color={theme === "daylight" ? "rgba(79, 70, 229, 0.22)" : "rgba(148, 163, 184, 0.25)"}
            />
            <Controls />
            <MiniMap
              nodeColor={theme === "daylight" ? "#6366f1" : "#818cf8"}
              maskColor={
                theme === "daylight" ? "rgba(248, 250, 255, 0.65)" : "rgba(6, 9, 19, 0.68)"
              }
            />
            {nodes.length === 0 && (
              <Panel position="top-center" className="mt-16">
                <div className="glass-surface-modal rounded-[var(--radius-lg)] p-6 text-center max-w-md space-y-3">
                  <WorkflowIcon className="w-7 h-7 text-[var(--accent-indigo)] mx-auto" />
                  <h3 className="text-sm font-semibold">Build Your Visual Pipeline</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Add nodes from the palette above or load a preset pipeline, then drag from any node&apos;s glowing right port to connect steps.
                  </p>
                  <div className="flex justify-center gap-2">
                    <Button size="xs" variant="primary" onClick={() => applyPreset("ci-gate")}>
                      Load CI Verification Gate
                    </Button>
                    <Button size="xs" variant="secondary" onClick={() => applyPreset("ai-qa")}>
                      Load AI Review Loop
                    </Button>
                  </div>
                </div>
              </Panel>
            )}
          </ReactFlow>
        </div>

        {/* Right Node/Edge Inspector & Live Execution Logs */}
        <aside className="w-84 shrink-0 border-l border-[var(--border-subtle)] glass-surface flex flex-col min-h-0">
          <div className="p-2 border-b border-[var(--border-subtle)] flex gap-1">
            <button
              type="button"
              onClick={() => setInspectorTab("inspector")}
              className={`flex-1 py-1.5 rounded-[var(--radius-xs)] text-xs font-medium cursor-pointer ${
                inspectorTab === "inspector"
                  ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              Inspector
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab("logs")}
              className={`flex-1 py-1.5 rounded-[var(--radius-xs)] text-xs font-medium cursor-pointer flex items-center justify-center gap-1.5 ${
                inspectorTab === "logs"
                  ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>Run Logs</span>
              {latestRunForSelected && (
                <Badge
                  tone={
                    latestRunForSelected.status === "passed"
                      ? "success"
                      : latestRunForSelected.status === "failed"
                      ? "danger"
                      : "warning"
                  }
                >
                  {humanizeToken(latestRunForSelected.status)}
                </Badge>
              )}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
            {inspectorTab === "inspector" ? (
              selectedNode ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Badge tone="accent">{NODE_META[selectedNode.data.kind].label}</Badge>
                    <Button
                      size="xs"
                      variant="danger"
                      icon={<Trash2 className="w-3 h-3" />}
                      onClick={() => {
                        setNodes((nds) => nds.filter((n) => n.id !== selectedNode.id));
                        setEdges((eds) =>
                          eds.filter(
                            (e) => e.source !== selectedNode.id && e.target !== selectedNode.id
                          )
                        );
                        setSelectedNodeId(null);
                      }}
                    >
                      Remove
                    </Button>
                  </div>

                  <div>
                    <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                      Step Label
                    </label>
                    <Input
                      className="py-1.5 text-xs"
                      value={selectedNode.data.label}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNodes((nds) =>
                          nds.map((n) =>
                            n.id === selectedNode.id
                              ? { ...n, data: { ...n.data, label: val } }
                              : n
                          )
                        );
                      }}
                    />
                  </div>

                  {selectedNode.data.kind === "trigger" && (
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                        Trigger Mode
                      </label>
                      <Select
                        className="py-1.5 text-xs"
                        value={String(selectedNode.data.config.triggerType ?? "manual")}
                        onChange={(e) => {
                          const v = e.target.value as typeof triggerType;
                          setTriggerType(v);
                          updateSelectedNodeConfig({ triggerType: v });
                        }}
                      >
                        <option value="manual">Manual Launch</option>
                        <option value="pre_release">Pre Release Gate</option>
                        <option value="git_commit">On Git Commit</option>
                        <option value="schedule">Scheduled Run</option>
                      </Select>
                    </div>
                  )}

                  {selectedNode.data.kind === "agent" && (
                    <>
                      <div>
                        <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                          Agent Role
                        </label>
                        <Select
                          className="py-1.5 text-xs"
                          value={String(selectedNode.data.config.role ?? "reviewer")}
                          onChange={(e) => updateSelectedNodeConfig({ role: e.target.value })}
                        >
                          <option value="planner">Planner</option>
                          <option value="developer">Developer</option>
                          <option value="qa">QA Engineer</option>
                          <option value="reviewer">Code Reviewer</option>
                          <option value="security">Security Auditor</option>
                          <option value="documentation">Documentation</option>
                        </Select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                          Agent Goal
                        </label>
                        <Textarea
                          rows={3}
                          className="text-xs"
                          value={String(selectedNode.data.config.goal ?? "")}
                          onChange={(e) => updateSelectedNodeConfig({ goal: e.target.value })}
                        />
                      </div>
                    </>
                  )}

                  {selectedNode.data.kind === "command" && (
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                        Shell Command
                      </label>
                      <Textarea
                        rows={2}
                        mono
                        className="text-xs"
                        value={String(selectedNode.data.config.command ?? "")}
                        onChange={(e) => updateSelectedNodeConfig({ command: e.target.value })}
                      />
                    </div>
                  )}

                  {selectedNode.data.kind === "verification" && (
                    <div className="space-y-1.5 p-2.5 rounded-[var(--radius-sm)] bg-[var(--surface-input)] border border-[var(--border-subtle)]">
                      <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                        Included Verification Gates
                      </div>
                      {(["tests", "build", "lint", "typecheck", "security"] as const).map((k) => (
                        <label
                          key={k}
                          className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selectedNode.data.config[k] !== false}
                            onChange={(e) => updateSelectedNodeConfig({ [k]: e.target.checked })}
                            className="accent-[var(--accent-indigo)]"
                          />
                          <span>{humanizeToken(k)}</span>
                        </label>
                      ))}
                    </div>
                  )}

                  {selectedNode.data.kind === "condition" && (
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                        Condition Rule
                      </label>
                      <Select
                        className="py-1.5 text-xs"
                        value={String(selectedNode.data.config.expression ?? "all_previous_passed")}
                        onChange={(e) => updateSelectedNodeConfig({ expression: e.target.value })}
                      >
                        <option value="all_previous_passed">All Previous Steps Passed</option>
                        <option value="any_failed">Any Previous Step Failed</option>
                      </Select>
                    </div>
                  )}

                  {selectedNode.data.kind === "approval" && (
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                        Human Approval Prompt
                      </label>
                      <Textarea
                        rows={3}
                        className="text-xs"
                        value={String(selectedNode.data.config.prompt ?? "")}
                        onChange={(e) => updateSelectedNodeConfig({ prompt: e.target.value })}
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                        Max Retries (0-5)
                      </label>
                      <Input
                        type="number"
                        min={0}
                        max={5}
                        className="py-1 text-xs"
                        value={selectedNode.data.maxRetries}
                        onChange={(e) => {
                          const r = Math.min(5, Math.max(0, Number(e.target.value) || 0));
                          setNodes((nds) =>
                            nds.map((n) =>
                              n.id === selectedNode.id
                                ? { ...n, data: { ...n.data, maxRetries: r } }
                                : n
                            )
                          );
                        }}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                        Retry Delay (ms)
                      </label>
                      <Input
                        type="number"
                        min={0}
                        max={10000}
                        step={250}
                        className="py-1 text-xs"
                        value={selectedNode.data.retryDelayMs}
                        onChange={(e) => {
                          const d = Math.min(10000, Math.max(0, Number(e.target.value) || 0));
                          setNodes((nds) =>
                            nds.map((n) =>
                              n.id === selectedNode.id
                                ? { ...n, data: { ...n.data, retryDelayMs: d } }
                                : n
                            )
                          );
                        }}
                      />
                    </div>
                  </div>

                  {/* Quick Connect Dropdown */}
                  {nodes.length > 1 && (
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
                      <label className="flex items-center gap-1.5 text-[10px] font-semibold uppercase text-[var(--text-muted)]">
                        <Link2 className="w-3 h-3" />
                        Quick Connect To Step
                      </label>
                      <Select
                        className="py-1 text-xs"
                        value=""
                        onChange={(e) => {
                          const targetId = e.target.value;
                          if (!targetId) return;
                          handleConnect({
                            source: selectedNode.id,
                            target: targetId,
                            sourceHandle: null,
                            targetHandle: null,
                          });
                        }}
                      >
                        <option value="">Select target node to connect...</option>
                        {nodes
                          .filter(
                            (n) =>
                              n.id !== selectedNode.id &&
                              !edges.some(
                                (ed) => ed.source === selectedNode.id && ed.target === n.id
                              )
                          )
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              → {n.data.label}
                            </option>
                          ))}
                      </Select>
                    </div>
                  )}
                </div>
              ) : selectedEdge ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Badge tone="accent">Edge Transition</Badge>
                    <Button
                      size="xs"
                      variant="danger"
                      icon={<Trash2 className="w-3 h-3" />}
                      onClick={() => {
                        setEdges((eds) => eds.filter((e) => e.id !== selectedEdge.id));
                        setSelectedEdgeId(null);
                      }}
                    >
                      Remove Edge
                    </Button>
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-[var(--text-muted)] mb-1">
                      Branch Condition
                    </label>
                    <Select
                      className="py-1.5 text-xs"
                      value={String(
                        (selectedEdge.data as { condition?: string } | undefined)?.condition ??
                          "success"
                      )}
                      onChange={(e) => {
                        const cond = e.target.value;
                        setEdges((eds) =>
                          eds.map((ed) =>
                            ed.id === selectedEdge.id
                              ? buildStyledEdge(ed.id, ed.source, ed.target, cond)
                              : ed
                          )
                        );
                      }}
                    >
                      <option value="success">On Success</option>
                      <option value="failure">On Failure</option>
                      <option value="always">Always Continue</option>
                      <option value="true">Condition True</option>
                      <option value="false">Condition False</option>
                    </Select>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-[var(--text-muted)] space-y-2 py-4">
                  <p className="font-medium text-[var(--text-primary)]">Canvas Inspector</p>
                  <p>
                    Click any node to configure its command, agent role, verification gates, retries, or connections.
                  </p>
                  <p>
                    Click any connecting arrow to configure conditional branching (On Success, On Failure, Always, True, False).
                  </p>
                </div>
              )
            ) : !latestRunForSelected ? (
              <div className="text-xs text-[var(--text-muted)] py-4">
                Save your DAG and click Run Workflow to watch live step execution and outputs.
              </div>
            ) : (
              <div className="space-y-2">
                {latestRunForSelected.nodeRuns.map((nr) => (
                  <div
                    key={nr.nodeId}
                    className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] text-[11px] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold truncate">{nr.label}</span>
                      <Badge
                        tone={
                          nr.status === "passed"
                            ? "success"
                            : nr.status === "failed"
                            ? "danger"
                            : nr.status === "awaiting_approval"
                            ? "warning"
                            : "neutral"
                        }
                      >
                        {humanizeToken(nr.status)}
                      </Badge>
                    </div>
                    {nr.output && (
                      <pre className="p-1.5 rounded bg-[var(--surface-code)] text-[10px] font-mono text-[var(--text-secondary)] whitespace-pre-wrap max-h-28 overflow-y-auto">
                        {nr.output}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
