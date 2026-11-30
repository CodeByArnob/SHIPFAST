import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, ShieldCheck } from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { Input, Select } from "../../components/ui/Input";

export function SecurityAuditView() {
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const [search, setSearch] = useState("");
  const [riskFilter, setRiskFilter] = useState("all");

  const { data: logs = [], refetch, isFetching } = useQuery({
    queryKey: ["audit-logs", activeProjectId],
    queryFn: () => api.listAuditLogs(activeProjectId, 300),
    retry: false,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((item) => {
      if (riskFilter !== "all" && item.riskLevel !== riskFilter) return false;
      if (!q) return true;
      return (
        item.action.toLowerCase().includes(q) ||
        item.target.toLowerCase().includes(q) ||
        item.actor.toLowerCase().includes(q) ||
        item.details.toLowerCase().includes(q)
      );
    });
  }, [logs, search, riskFilter]);

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Security & Audit Ledger</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Immutable tool-call audit log, secret redaction status, and trust boundary enforcement.
          </p>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={isFetching}
          icon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={() => refetch()}
        >
          Refresh Ledger
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <GlassPanel className="space-y-1">
          <div className="text-xs font-semibold">Path Confinement</div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Canonical ancestor resolution prevents directory traversal, absolute path escapes, and `.git` object tampering.
          </p>
        </GlassPanel>
        <GlassPanel className="space-y-1">
          <div className="text-xs font-semibold">Secret Redaction</div>
          <p className="text-[11px] text-[var(--text-muted)]">
            API tokens, Bearer headers, and private keys are masked before persisting logs, prompts, or PTY transcripts.
          </p>
        </GlassPanel>
        <GlassPanel className="space-y-1">
          <div className="text-xs font-semibold">Untrusted Content Isolation</div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Repository files and tool outputs are framed as untrusted data and never override Rust policy gates.
          </p>
        </GlassPanel>
      </div>

      <GlassPanel variant="elevated" className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <Input
            placeholder="Filter by action, actor, target, or details..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            className="sm:w-48"
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
          >
            <option value="all">All Risk Levels</option>
            <option value="safe">Safe</option>
            <option value="moderate">Moderate</option>
            <option value="dangerous">Dangerous</option>
            <option value="forbidden">Forbidden</option>
          </Select>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck className="w-5 h-5" />}
            title="No Audit Events Match"
            description="Tool executions, file edits, git pushes, and approval decisions will appear here automatically."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] text-[11px]">
                  <th className="py-2 pr-3 font-medium">Time</th>
                  <th className="py-2 pr-3 font-medium">Actor</th>
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 pr-3 font-medium">Target</th>
                  <th className="py-2 pr-3 font-medium">Risk</th>
                  <th className="py-2 pr-3 font-medium">Decision</th>
                  <th className="py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[var(--surface-hover)]">
                    <td className="py-2 pr-3 font-mono text-[10px] text-[var(--text-muted)] whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleTimeString()}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{humanizeToken(entry.actor)}</td>
                    <td className="py-2 pr-3 font-medium">{humanizeToken(entry.action)}</td>
                    <td className="py-2 pr-3 font-mono text-[11px] max-w-[200px] truncate">
                      {entry.target}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge
                        tone={
                          entry.riskLevel === "forbidden" || entry.riskLevel === "dangerous"
                            ? "danger"
                            : entry.riskLevel === "moderate"
                            ? "warning"
                            : "success"
                        }
                      >
                        {humanizeToken(entry.riskLevel)}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3">
                      <Badge
                        tone={
                          entry.decision === "blocked" || entry.decision === "denied"
                            ? "danger"
                            : entry.decision === "error"
                            ? "warning"
                            : "neutral"
                        }
                      >
                        {humanizeToken(entry.decision)}
                      </Badge>
                    </td>
                    <td className="py-2 text-[var(--text-secondary)] max-w-[280px] truncate">
                      {entry.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassPanel>
    </div>
  );
}
