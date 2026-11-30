import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  FileWarning,
  Play,
  ShieldAlert,
} from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api, subscribeEvent, type VerificationEvent } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { Project, VerificationRun } from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { MarkdownView } from "../../components/ui/MarkdownView";

export function VerificationView({ project }: { project: Project | null }) {
  const qc = useQueryClient();
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const openEditorTab = useAppStore((s) => s.openEditorTab);
  const pushToast = useAppStore((s) => s.pushToast);

  const [opts, setOpts] = useState({
    includeTests: true,
    includeBuild: true,
    includeLint: true,
    includeTypecheck: true,
    includeSecurity: true,
  });
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"details" | "report">("details");

  const { data: runs = [] } = useQuery({
    queryKey: ["verification-runs", project?.id],
    queryFn: () => api.listVerificationRuns(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  useEffect(() => {
    if (runs.length > 0 && !runs.some((r) => r.id === selectedRunId)) {
      setSelectedRunId(runs[0]!.id);
    }
  }, [runs, selectedRunId]);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      unsub = await subscribeEvent<VerificationEvent>("verification:update", (ev) => {
        qc.invalidateQueries({ queryKey: ["verification-runs", ev.run.projectId] });
      });
    })();
    return () => unsub?.();
  }, [qc]);

  const runMut = useMutation({
    mutationFn: () =>
      api.runVerificationSuite({
        projectId: project!.id,
        ...opts,
      }),
    onSuccess: (res) => {
      setSelectedRunId(res.id);
      qc.invalidateQueries({ queryKey: ["verification-runs", project?.id] });
      qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
      pushToast({
        title: `Verification ${res.status.toUpperCase()}`,
        message: `${res.checks.length} checks executed`,
        tone: res.status === "passed" ? "success" : "danger",
      });
    },
    onError: (err) =>
      pushToast({ title: "Verification failed to run", message: String(err), tone: "danger" }),
  });

  const jumpToDiagnostic = async (file: string, line: number) => {
    if (!project) return;
    try {
      const fc = await api.readProjectFile(project.id, file);
      openEditorTab({
        relativePath: fc.relativePath,
        name: fc.relativePath.split("/").pop() ?? fc.relativePath,
        language: fc.language,
        content: fc.content,
        revealLine: line,
      });
      setActiveSection("workspace");
    } catch (err) {
      pushToast({ title: "Could not open diagnostic file", message: String(err), tone: "danger" });
    }
  };

  const exportMarkdownReport = (run: VerificationRun) => {
    const blob = new Blob([run.reportMarkdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project?.name ?? "shipfast"}-verification-${run.id.slice(0, 8)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<CheckCircle2 className="w-5 h-5" />}
          title="No Active Project"
          description="Select a project to run real tests, builds, linters, type checking, static security analysis, and inspect evidence-backed reports."
          action={
            <Button variant="primary" onClick={() => setActiveSection("dashboard")}>
              Go to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  const activeRun: VerificationRun | null =
    runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">
            Verification & Quality Gates
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Executes real local commands and static security checks. Reports never pass without concrete command exit-code evidence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {(
            [
              ["includeTypecheck", "Typecheck"],
              ["includeLint", "Lint"],
              ["includeTests", "Tests"],
              ["includeBuild", "Build"],
              ["includeSecurity", "Security Scan"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={opts[key]}
                onChange={(e) => setOpts({ ...opts, [key]: e.target.checked })}
                className="accent-[var(--accent-indigo)]"
              />
              {label}
            </label>
          ))}
          <Button
            variant="primary"
            size="sm"
            loading={runMut.isPending}
            icon={<Play className="w-3.5 h-3.5" />}
            onClick={() => runMut.mutate()}
          >
            Run Verification Suite
          </Button>
        </div>
      </div>

      {!activeRun ? (
        <EmptyState
          icon={<CheckCircle2 className="w-5 h-5" />}
          title="No Verification Runs Executed Yet"
          description="Click Run Verification Suite above to execute your project's configured test, build, lint, typecheck, and security scans."
        />
      ) : (
        <div className="space-y-4">
          {/* Summary & Run Selector */}
          <GlassPanel variant="elevated" className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Badge
                tone={
                  activeRun.status === "passed"
                    ? "success"
                    : activeRun.status === "failed"
                    ? "danger"
                    : "info"
                }
                dot
              >
                {activeRun.status.toUpperCase()}
              </Badge>
              <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                {activeRun.checks.length} checks • {activeRun.diagnostics.length} diagnostics •{" "}
                {activeRun.securityFindings.length} security findings
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {runs.slice(0, 5).map((r, idx) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRunId(r.id)}
                  className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                    r.id === activeRun.id
                      ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
                  }`}
                >
                  Run #{runs.length - idx}
                </button>
              ))}
              <Button
                size="xs"
                variant="secondary"
                icon={<FileText className="w-3 h-3" />}
                onClick={() => setViewMode((m) => (m === "details" ? "report" : "details"))}
              >
                {viewMode === "details" ? "Report Preview" : "Checks & Diagnostics"}
              </Button>
              <Button
                size="xs"
                variant="secondary"
                icon={<Copy className="w-3 h-3" />}
                onClick={() => {
                  navigator.clipboard?.writeText(activeRun.reportMarkdown);
                  pushToast({ title: "Verification Report Copied", tone: "success" });
                }}
              >
                Copy Report
              </Button>
              <Button
                size="xs"
                variant="secondary"
                icon={<Download className="w-3 h-3" />}
                onClick={() => exportMarkdownReport(activeRun)}
              >
                Export MD
              </Button>
            </div>
          </GlassPanel>

          {viewMode === "report" ? (
            <GlassPanel variant="elevated">
              <MarkdownView content={activeRun.reportMarkdown} />
            </GlassPanel>
          ) : (
          <>
          {/* Executed Checks */}
          <div className="space-y-2.5">
            {activeRun.checks.map((chk) => (
              <GlassPanel key={chk.id} className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold">{chk.name}</span>
                    <code className="text-[11px] px-2 py-0.5 rounded bg-[var(--surface-code)] text-[var(--text-secondary)]">
                      {chk.command}
                    </code>
                  </div>
                  <div className="flex items-center gap-2 tabular-nums">
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {chk.durationMs}ms
                    </span>
                    {chk.exitCode !== null && (
                      <Badge tone="neutral">exit {chk.exitCode}</Badge>
                    )}
                    <Badge
                      tone={
                        chk.status === "passed"
                          ? "success"
                          : chk.status === "skipped"
                          ? "neutral"
                          : "danger"
                      }
                    >
                      {humanizeToken(chk.status)}
                    </Badge>
                  </div>
                </div>
                {(chk.stdout || chk.stderr) && (
                  <pre className="p-2.5 rounded-[var(--radius-xs)] bg-[var(--surface-code)] text-[11px] font-mono max-h-48 overflow-auto whitespace-pre-wrap text-[var(--text-secondary)]">
                    {[chk.stdout, chk.stderr].filter(Boolean).join("\n")}
                  </pre>
                )}
              </GlassPanel>
            ))}
          </div>

          {/* Diagnostics & Static Security Findings */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <GlassPanel variant="elevated" className="space-y-3">
              <div className="flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-[var(--status-warning)]" />
                <h2 className="text-sm font-semibold">
                  Parsed Diagnostics ({activeRun.diagnostics.length})
                </h2>
              </div>
              {activeRun.diagnostics.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-4">
                  No compiler or linter diagnostics recorded.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {activeRun.diagnostics.map((d, i) => (
                    <button
                      key={`${d.file}-${d.line}-${i}`}
                      type="button"
                      onClick={() => jumpToDiagnostic(d.file, d.line)}
                      className="w-full text-left p-2 rounded-[var(--radius-xs)] bg-[var(--surface-glass-1)] hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-xs space-y-0.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span className="text-[var(--accent-indigo)]">
                          {d.file}:{d.line}
                        </span>
                        <Badge tone={d.severity === "error" ? "danger" : "warning"}>
                          {d.code ?? d.severity}
                        </Badge>
                      </div>
                      <p className="text-[var(--text-primary)]">{d.message}</p>
                    </button>
                  ))}
                </div>
              )}
            </GlassPanel>

            <GlassPanel variant="elevated" className="space-y-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[var(--status-danger)]" />
                <h2 className="text-sm font-semibold">
                  Static Security Findings ({activeRun.securityFindings.length})
                </h2>
              </div>
              {activeRun.securityFindings.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-[var(--status-success)] py-4">
                  <CheckCircle2 className="w-4 h-4" />
                  Zero static security issues matched in scanned source files.
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {activeRun.securityFindings.map((f) => (
                    <div
                      key={f.id}
                      className="p-2.5 rounded-[var(--radius-xs)] bg-[var(--surface-glass-1)] border border-[var(--status-danger)]/30 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 text-[var(--status-danger)]" />
                          {f.title}
                        </span>
                        <Badge tone={f.severity === "critical" || f.severity === "high" ? "danger" : "warning"}>
                          {f.severity}
                        </Badge>
                      </div>
                      <div className="font-mono text-[11px] text-[var(--accent-indigo)]">
                        {f.file}:{f.line}
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)]">{f.remediation}</p>
                    </div>
                  ))}
                </div>
              )}
            </GlassPanel>
          </div>
          </>
          )}
        </div>
      )}
    </div>
  );
}
