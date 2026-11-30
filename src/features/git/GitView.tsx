import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ExternalLink,
  GitBranch,
  GitCommit,
  History,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Tag,
  Trash2,
} from "lucide-react";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { Project } from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { Input, Textarea } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";

export function GitView({ project }: { project: Project | null }) {
  const qc = useQueryClient();
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const openEditorTab = useAppStore((s) => s.openEditorTab);
  const pushToast = useAppStore((s) => s.pushToast);

  const [selectedFile, setSelectedFile] = useState<{ path: string; staged: boolean } | null>(
    null
  );
  const [commitMsg, setCommitMsg] = useState("");
  const [newBranch, setNewBranch] = useState("");
  const [stashMsg, setStashMsg] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [discardTarget, setDiscardTarget] = useState<string | null>(null);
  const [forceModal, setForceModal] = useState(false);
  const [rightTab, setRightTab] = useState<"branches" | "stashes" | "commits">("branches");

  const { data: status, refetch: refetchStatus } = useQuery({
    queryKey: ["git-status", project?.id],
    queryFn: () => api.getGitStatus(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  const { data: diff = "" } = useQuery({
    queryKey: ["git-diff", project?.id, selectedFile?.path ?? null, selectedFile?.staged ?? false],
    queryFn: () =>
      api.getGitDiff(project!.id, selectedFile?.path ?? null, selectedFile?.staged ?? false),
    enabled: Boolean(project?.id && status?.isRepo),
    retry: false,
  });

  const { data: branches = [] } = useQuery({
    queryKey: ["git-branches", project?.id],
    queryFn: () => api.listGitBranches(project!.id),
    enabled: Boolean(project?.id && status?.isRepo),
    retry: false,
  });

  const { data: stashes = [] } = useQuery({
    queryKey: ["git-stashes", project?.id],
    queryFn: () => api.listGitStashes(project!.id),
    enabled: Boolean(project?.id && status?.isRepo),
    retry: false,
  });

  const { data: commits = [] } = useQuery({
    queryKey: ["git-commits", project?.id],
    queryFn: () => api.listGitCommits(project!.id, 25),
    enabled: Boolean(project?.id && status?.isRepo),
    retry: false,
  });

  const refreshGit = () => {
    qc.invalidateQueries({ queryKey: ["git-status", project?.id] });
    qc.invalidateQueries({ queryKey: ["git-diff", project?.id] });
    qc.invalidateQueries({ queryKey: ["git-branches", project?.id] });
    qc.invalidateQueries({ queryKey: ["git-stashes", project?.id] });
    qc.invalidateQueries({ queryKey: ["git-commits", project?.id] });
  };

  const stageMut = useMutation({
    mutationFn: (paths: string[]) => api.gitStageFiles(project!.id, paths),
    onSuccess: refreshGit,
    onError: (err) => pushToast({ title: "Stage failed", message: String(err), tone: "danger" }),
  });

  const unstageMut = useMutation({
    mutationFn: (paths: string[]) => api.gitUnstageFiles(project!.id, paths),
    onSuccess: refreshGit,
    onError: (err) => pushToast({ title: "Unstage failed", message: String(err), tone: "danger" }),
  });

  const commitMut = useMutation({
    mutationFn: () => api.gitCommit(project!.id, commitMsg),
    onSuccess: (c) => {
      setCommitMsg("");
      refreshGit();
      pushToast({ title: `Committed ${c.shortHash}`, message: c.subject, tone: "success" });
    },
    onError: (err) => pushToast({ title: "Commit failed", message: String(err), tone: "danger" }),
  });

  const pullMut = useMutation({
    mutationFn: () => api.gitPull(project!.id),
    onSuccess: (msg) => {
      refreshGit();
      pushToast({ title: "Git Pull", message: msg, tone: "success" });
    },
    onError: (err) => pushToast({ title: "Pull failed", message: String(err), tone: "danger" }),
  });

  const pushMut = useMutation({
    mutationFn: (forceApproved: boolean) => api.gitPush(project!.id, forceApproved),
    onSuccess: (msg) => {
      setForceModal(false);
      refreshGit();
      pushToast({ title: "Git Push", message: msg, tone: "success" });
    },
    onError: (err) => pushToast({ title: "Push failed", message: String(err), tone: "danger" }),
  });

  const discardMut = useMutation({
    mutationFn: (relPath: string) => api.gitDiscardChanges(project!.id, relPath, true),
    onSuccess: () => {
      setDiscardTarget(null);
      refreshGit();
      pushToast({ title: "Changes Discarded", tone: "info" });
    },
    onError: (err) => pushToast({ title: "Discard failed", message: String(err), tone: "danger" }),
  });

  const deleteBranchMut = useMutation({
    mutationFn: (name: string) => api.gitDeleteBranch(project!.id, name),
    onSuccess: () => {
      refreshGit();
      pushToast({ title: "Branch Deleted", tone: "info" });
    },
    onError: (err) =>
      pushToast({ title: "Delete branch failed", message: String(err), tone: "danger" }),
  });

  const createTagMut = useMutation({
    mutationFn: () => api.gitCreateTag(project!.id, tagInput, `Tag ${tagInput}`),
    onSuccess: () => {
      setTagInput("");
      pushToast({ title: "Annotated Git Tag Created", tone: "success" });
    },
    onError: (err) => pushToast({ title: "Tag failed", message: String(err), tone: "danger" }),
  });

  const openFileInWorkspace = async (relPath: string) => {
    if (!project) return;
    try {
      const fc = await api.readProjectFile(project.id, relPath);
      openEditorTab({
        relativePath: fc.relativePath,
        name: fc.relativePath.split("/").pop() ?? fc.relativePath,
        language: fc.language,
        content: fc.content,
      });
      setActiveSection("workspace");
    } catch (err) {
      pushToast({ title: "Cannot open file", message: String(err), tone: "danger" });
    }
  };

  const createBranchMut = useMutation({
    mutationFn: () => api.gitCreateBranch(project!.id, newBranch, true),
    onSuccess: () => {
      setNewBranch("");
      refreshGit();
      pushToast({ title: "Created & Checked Out Branch", tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Branch creation failed", message: String(err), tone: "danger" }),
  });

  const checkoutMut = useMutation({
    mutationFn: (name: string) => api.gitCheckoutBranch(project!.id, name),
    onSuccess: () => {
      refreshGit();
      pushToast({ title: "Switched Branch", tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Checkout failed", message: String(err), tone: "danger" }),
  });

  const stashPushMut = useMutation({
    mutationFn: () => api.gitStashPush(project!.id, stashMsg),
    onSuccess: () => {
      setStashMsg("");
      refreshGit();
      pushToast({ title: "Stashed Changes", tone: "success" });
    },
    onError: (err) => pushToast({ title: "Stash failed", message: String(err), tone: "danger" }),
  });

  const stashApplyMut = useMutation({
    mutationFn: ({ idx, pop }: { idx: number; pop: boolean }) =>
      api.gitStashApply(project!.id, idx, pop),
    onSuccess: () => {
      refreshGit();
      pushToast({ title: "Stash Applied", tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Stash apply failed", message: String(err), tone: "danger" }),
  });

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<GitBranch className="w-5 h-5" />}
          title="No Active Project"
          description="Open a Git repository project to inspect status, unified diffs, stage files, commit, stash, and sync safely."
          action={
            <Button variant="primary" onClick={() => setActiveSection("dashboard")}>
              Go to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  if (status && !status.isRepo) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<GitBranch className="w-5 h-5" />}
          title="Not a Git Repository"
          description={`The directory ${project.path} does not contain a Git repository. Initialize one in the Terminal or create a Git-enabled project.`}
        />
      </div>
    );
  }

  const stagedFiles = status?.files.filter((f) => f.staged) ?? [];
  const unstagedFiles = status?.files.filter((f) => f.unstaged || f.untracked) ?? [];

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Top Git Bar */}
      <div className="px-6 py-3 border-b border-[var(--border-subtle)] glass-surface flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <GitBranch className="w-4 h-4 text-[var(--accent-indigo)]" />
          <span className="text-sm font-semibold">{status?.branch ?? "HEAD"}</span>
          {status?.upstream && (
            <Badge tone="neutral">
              {status.upstream} (+{status.ahead} / -{status.behind})
            </Badge>
          )}
          {status?.hasConflicts && (
            <Badge tone="danger" dot>
              Merge Conflicts Detected
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="xs"
            variant="secondary"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => refetchStatus()}
          >
            Refresh
          </Button>
          <Button
            size="xs"
            variant="secondary"
            loading={pullMut.isPending}
            icon={<ArrowDown className="w-3.5 h-3.5" />}
            onClick={() => pullMut.mutate()}
          >
            Pull (FF-Only)
          </Button>
          <Button
            size="xs"
            variant="primary"
            loading={pushMut.isPending}
            icon={<ArrowUp className="w-3.5 h-3.5" />}
            onClick={() => pushMut.mutate(false)}
          >
            Push Safe
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setForceModal(true)}
            title="Push using --force-with-lease with explicit confirmation"
          >
            Force Lease
          </Button>
        </div>
      </div>

      {status?.hasConflicts && (
        <div className="px-6 py-2.5 bg-[var(--status-danger-soft)] border-b border-[var(--status-danger)]/35 flex items-center gap-2 text-xs text-[var(--status-danger)]">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Unresolved merge conflicts exist. Resolve conflict markers before committing, switching branches, or pushing.
          </span>
        </div>
      )}

      {/* Main Split */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left: Stage / Commit / Working Tree */}
        <aside className="w-80 shrink-0 border-r border-[var(--border-subtle)] glass-surface flex flex-col min-h-0 p-3 space-y-3 overflow-y-auto">
          {/* Commit Form */}
          <div className="space-y-2">
            <Textarea
              rows={2}
              placeholder="Conventional commit message (e.g. feat: add keyring vault)..."
              value={commitMsg}
              onChange={(e) => setCommitMsg(e.target.value)}
            />
            <Button
              size="sm"
              variant="primary"
              className="w-full"
              loading={commitMut.isPending}
              disabled={!commitMsg.trim() || stagedFiles.length === 0}
              icon={<GitCommit className="w-3.5 h-3.5" />}
              onClick={() => commitMut.mutate()}
            >
              Commit Staged ({stagedFiles.length})
            </Button>
          </div>

          {/* Staged Files */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
              <span>STAGED ({stagedFiles.length})</span>
              {stagedFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => unstageMut.mutate([])}
                  className="text-[var(--accent-indigo)] hover:underline cursor-pointer"
                >
                  Unstage All
                </button>
              )}
            </div>
            {stagedFiles.map((f) => (
              <div
                key={`st-${f.path}`}
                onClick={() => setSelectedFile({ path: f.path, staged: true })}
                className="flex items-center justify-between gap-2 px-2 py-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer"
              >
                <span className="font-mono text-[11px] truncate">{f.path}</span>
                <span className="flex items-center gap-1 shrink-0">
                  <Badge tone="success">{f.indexStatus}</Badge>
                  <button
                    type="button"
                    aria-label={`Unstage ${f.path}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      unstageMut.mutate([f.path]);
                    }}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                </span>
              </div>
            ))}
          </div>

          {/* Unstaged / Untracked */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)]">
              <span>CHANGES ({unstagedFiles.length})</span>
              {unstagedFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => stageMut.mutate([])}
                  className="text-[var(--accent-indigo)] hover:underline cursor-pointer"
                >
                  Stage All
                </button>
              )}
            </div>
            {unstagedFiles.map((f) => (
              <div
                key={`un-${f.path}`}
                onClick={() => setSelectedFile({ path: f.path, staged: false })}
                className="flex items-center justify-between gap-2 px-2 py-1 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-xs cursor-pointer"
              >
                <span className="font-mono text-[11px] truncate">{f.path}</span>
                <span className="flex items-center gap-1 shrink-0">
                  <Badge tone={f.conflicted ? "danger" : f.untracked ? "info" : "warning"}>
                    {f.conflicted ? "UU" : f.untracked ? "U" : f.worktreeStatus}
                  </Badge>
                  {f.conflicted && (
                    <button
                      type="button"
                      title="Resolve conflict in Monaco Editor"
                      onClick={(e) => {
                        e.stopPropagation();
                        openFileInWorkspace(f.path);
                      }}
                      className="p-0.5 text-[var(--status-danger)] hover:text-[var(--text-primary)]"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Discard local changes"
                    aria-label={`Discard ${f.path}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setDiscardTarget(f.path);
                    }}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Stage ${f.path}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      stageMut.mutate([f.path]);
                    }}
                    className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </aside>

        {/* Center/Right: Diff Viewer + Branches/Stashes/Log */}
        <section className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Unified Diff Viewer */}
          <div className="flex-1 min-h-0 flex flex-col border-b border-[var(--border-subtle)]">
            <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-glass-1)] flex items-center justify-between text-xs">
              <span className="font-mono">
                {selectedFile
                  ? `${selectedFile.path} (${selectedFile.staged ? "staged" : "working tree"})`
                  : "All Unstaged Changes"}
              </span>
              {selectedFile && (
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="text-[11px] text-[var(--accent-indigo)] hover:underline cursor-pointer"
                >
                  Show All Diff
                </button>
              )}
            </div>
            <div className="flex-1 overflow-auto p-3 bg-[var(--surface-code)] font-mono text-[11px] leading-relaxed">
              {!diff.trim() ? (
                <div className="text-[var(--text-muted)] py-8 text-center">
                  No diff lines to display for this selection.
                </div>
              ) : (
                diff.split("\n").map((line, i) => {
                  const cls = line.startsWith("+") && !line.startsWith("+++")
                    ? "bg-emerald-500/15 text-emerald-300"
                    : line.startsWith("-") && !line.startsWith("---")
                    ? "bg-rose-500/15 text-rose-300"
                    : line.startsWith("@@")
                    ? "text-indigo-400 font-semibold"
                    : "text-[var(--text-secondary)]";
                  return (
                    <div key={i} className={`px-2 whitespace-pre ${cls}`}>
                      {line}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Bottom Panels: Branches / Stashes / History */}
          <div className="h-60 shrink-0 flex flex-col min-h-0 glass-surface">
            <div className="px-4 py-1.5 border-b border-[var(--border-subtle)] flex items-center gap-2">
              {(
                [
                  { id: "branches", label: `Branches (${branches.length})`, icon: GitBranch },
                  { id: "stashes", label: `Stashes (${stashes.length})`, icon: Archive },
                  { id: "commits", label: `Commits (${commits.length})`, icon: History },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setRightTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-xs)] text-xs cursor-pointer ${
                      rightTab === t.id
                        ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {rightTab === "branches" && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-3">
                    <div className="flex gap-2">
                      <Input
                        mono
                        className="py-1 text-xs w-48"
                        placeholder="feat/new-branch"
                        value={newBranch}
                        onChange={(e) => setNewBranch(e.target.value)}
                      />
                      <Button
                        size="xs"
                        variant="primary"
                        loading={createBranchMut.isPending}
                        disabled={!newBranch.trim()}
                        onClick={() => createBranchMut.mutate()}
                      >
                        Create & Checkout
                      </Button>
                    </div>
                    <div className="flex gap-2">
                      <Input
                        mono
                        className="py-1 text-xs w-36"
                        placeholder="v0.2.0"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                      />
                      <Button
                        size="xs"
                        variant="secondary"
                        loading={createTagMut.isPending}
                        disabled={!tagInput.trim()}
                        icon={<Tag className="w-3 h-3" />}
                        onClick={() => createTagMut.mutate()}
                      >
                        Create Tag
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                    {branches
                      .filter((b) => !b.isRemote)
                      .map((b) => (
                        <GlassPanel
                          key={b.name}
                          padding="sm"
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="font-mono text-xs truncate">{b.name}</span>
                          {b.isCurrent ? (
                            <Badge tone="success" dot>
                              Current
                            </Badge>
                          ) : (
                            <div className="flex items-center gap-1">
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => checkoutMut.mutate(b.name)}
                              >
                                Checkout
                              </Button>
                              <button
                                type="button"
                                title="Safe delete merged branch (-d)"
                                onClick={() => deleteBranchMut.mutate(b.name)}
                                className="p-1 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </GlassPanel>
                      ))}
                  </div>
                </div>
              )}

              {rightTab === "stashes" && (
                <div className="space-y-2.5">
                  <div className="flex gap-2 max-w-md">
                    <Input
                      className="py-1 text-xs"
                      placeholder="WIP stash description..."
                      value={stashMsg}
                      onChange={(e) => setStashMsg(e.target.value)}
                    />
                    <Button
                      size="xs"
                      variant="secondary"
                      loading={stashPushMut.isPending}
                      onClick={() => stashPushMut.mutate()}
                    >
                      Stash Working Tree
                    </Button>
                  </div>
                  {stashes.length === 0 ? (
                    <div className="text-xs text-[var(--text-muted)]">No git stashes saved.</div>
                  ) : (
                    stashes.map((s) => (
                      <div
                        key={s.refName}
                        className="flex items-center justify-between p-2 rounded bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] text-xs"
                      >
                        <span className="font-mono">{s.message}</span>
                        <div className="flex gap-1.5">
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => stashApplyMut.mutate({ idx: s.index, pop: false })}
                          >
                            Apply
                          </Button>
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => stashApplyMut.mutate({ idx: s.index, pop: true })}
                          >
                            Pop
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {rightTab === "commits" && (
                <div className="space-y-1.5">
                  {commits.map((c) => (
                    <div
                      key={c.hash}
                      className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded bg-[var(--surface-glass-1)] text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Badge tone="accent">{c.shortHash}</Badge>
                        <span className="truncate font-medium">{c.subject}</span>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                        {c.author}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Explicit Discard Confirmation Modal */}
      <Modal
        open={Boolean(discardTarget)}
        onClose={() => setDiscardTarget(null)}
        title="Discard Working Tree Changes"
        subtitle="This permanently reverts local edits or removes an untracked file"
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            Are you sure you want to discard all local changes in{" "}
            <code className="font-mono text-[var(--text-primary)]">{discardTarget}</code>?
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDiscardTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={discardMut.isPending}
              onClick={() => discardTarget && discardMut.mutate(discardTarget)}
            >
              Confirm Discard
            </Button>
          </div>
        </div>
      </Modal>

      {/* Explicit Force-With-Lease Confirmation Modal */}
      <Modal
        open={forceModal}
        onClose={() => setForceModal(false)}
        title="Authorized Push (--force-with-lease)"
        subtitle="Protects against overwriting unseen remote commits while updating rebased history"
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            Confirm executing <code className="font-mono">git push --force-with-lease</code> on{" "}
            <code className="font-mono">{status?.branch ?? "HEAD"}</code>. This action is recorded in the Security Audit Ledger.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setForceModal(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={pushMut.isPending}
              onClick={() => pushMut.mutate(true)}
            >
              Authorize & Push
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
