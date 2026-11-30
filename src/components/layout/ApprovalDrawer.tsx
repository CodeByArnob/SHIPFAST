import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { Check, ShieldAlert, X } from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";

export function ApprovalDrawer() {
  const qc = useQueryClient();
  const open = useAppStore((s) => s.approvalDrawerOpen);
  const setOpen = useAppStore((s) => s.setApprovalDrawerOpen);
  const pushToast = useAppStore((s) => s.pushToast);

  const { data: approvals = [] } = useQuery({
    queryKey: ["approvals", null],
    queryFn: () => api.listPendingApprovals(null),
    enabled: open,
    refetchInterval: 2500,
    retry: false,
  });

  const resolveMut = useMutation({
    mutationFn: ({ id, approved }: { id: string; approved: boolean }) =>
      api.resolveApproval(id, approved),
    onSuccess: (res) => {
      pushToast({
        title: res.status === "approved" ? "Action Approved" : "Action Denied",
        message: res.commandOrTarget,
        tone: res.status === "approved" ? "success" : "info",
      });
      qc.invalidateQueries({ queryKey: ["approvals"] });
      qc.invalidateQueries({ queryKey: ["agent-runs"] });
      qc.invalidateQueries({ queryKey: ["workflow-runs"] });
      qc.invalidateQueries({ queryKey: ["audit-logs"] });
    },
    onError: (err) => {
      pushToast({
        title: "Approval update failed",
        message: String(err),
        tone: "danger",
      });
    },
  });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex justify-end glass-backdrop backdrop-blur-[3px]"
          onClick={() => setOpen(false)}
        >
          <motion.aside
            initial={{ x: 380 }}
            animate={{ x: 0 }}
            exit={{ x: 380 }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md h-full glass-surface-modal border-l border-[var(--border-specular)] flex flex-col"
            aria-label="Security Approval Queue"
          >
            <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[var(--status-warning)]" />
                <div>
                  <h2 className="text-sm font-semibold">Pending Approvals</h2>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Explicit human authorization required before execution
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                aria-label="Close approvals drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {approvals.length === 0 ? (
                <EmptyState
                  icon={<Check className="w-5 h-5" />}
                  title="Approval Queue Clear"
                  description="No autonomous agent or workflow steps are currently waiting on your authorization."
                />
              ) : (
                approvals.map((req) => (
                  <div
                    key={req.id}
                    className="p-3.5 rounded-[var(--radius-md)] glass-surface border border-[var(--border-glass)] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        tone={
                          req.riskLevel === "dangerous" || req.riskLevel === "forbidden"
                            ? "danger"
                            : "warning"
                        }
                        dot
                      >
                        {req.riskLevel.toUpperCase()} RISK
                      </Badge>
                      <span className="text-[10px] text-[var(--text-muted)] font-mono">
                        {humanizeToken(req.actionType)}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-primary)] leading-relaxed">
                      {req.description}
                    </p>
                    <pre className="p-2 rounded-[var(--radius-xs)] bg-[var(--surface-code)] border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-secondary)] overflow-x-auto whitespace-pre-wrap break-all">
                      {req.commandOrTarget}
                    </pre>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <Button
                        size="xs"
                        variant="danger"
                        loading={resolveMut.isPending}
                        onClick={() => resolveMut.mutate({ id: req.id, approved: false })}
                      >
                        Deny
                      </Button>
                      <Button
                        size="xs"
                        variant="success"
                        loading={resolveMut.isPending}
                        onClick={() => resolveMut.mutate({ id: req.id, approved: true })}
                      >
                        Approve Execution
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
