import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  FileArchive,
  GitCommit,
  PackageCheck,
  Rocket,
  ShieldAlert,
  Tag,
} from "lucide-react";
import { formatBytes, humanizeToken } from "../../lib/format";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { Project, ReleaseRecord } from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { Input, Textarea } from "../../components/ui/Input";

export function ReleasesView({ project }: { project: Project | null }) {
  const qc = useQueryClient();
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [bumpInput, setBumpInput] = useState("");
  const [releaseTitle, setReleaseTitle] = useState("");
  const [sinceTag, setSinceTag] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editChangelog, setEditChangelog] = useState("");
  const [explicitApprove, setExplicitApprove] = useState(false);

  const { data: versionInfo } = useQuery({
    queryKey: ["project-version", project?.id],
    queryFn: () => api.getProjectVersion(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  const { data: releases = [] } = useQuery({
    queryKey: ["releases", project?.id],
    queryFn: () => api.listReleases(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  const { data: gitStatus } = useQuery({
    queryKey: ["git-status", project?.id],
    queryFn: () => api.getGitStatus(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  useEffect(() => {
    if (versionInfo && !bumpInput) {
      setBumpInput(versionInfo.version);
      setReleaseTitle(`${project?.name ?? "Release"} v${versionInfo.version}`);
    }
  }, [versionInfo, project?.name, bumpInput]);

  useEffect(() => {
    if (releases.length > 0 && !releases.some((r) => r.id === selectedId)) {
      const first = releases[0]!;
      setSelectedId(first.id);
      setEditTitle(first.title);
      setEditChangelog(first.changelog);
    }
  }, [releases, selectedId]);

  const bumpMut = useMutation({
    mutationFn: () => api.bumpProjectVersion(project!.id, bumpInput),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["project-version", project?.id] });
      pushToast({
        title: `Version Bumped to ${res.version}`,
        message: res.updatedFiles.join(", ") || "No manifest files modified",
        tone: "success",
      });
    },
    onError: (err) =>
      pushToast({ title: "Version bump failed", message: String(err), tone: "danger" }),
  });

  const prepareMut = useMutation({
    mutationFn: () =>
      api.prepareReleaseDraft({
        projectId: project!.id,
        version: bumpInput || versionInfo?.version || "0.1.0",
        title: releaseTitle,
        sinceTag: sinceTag || null,
      }),
    onSuccess: (rec) => {
      setSelectedId(rec.id);
      setEditTitle(rec.title);
      setEditChangelog(rec.changelog);
      qc.invalidateQueries({ queryKey: ["releases", project?.id] });
      pushToast({ title: `Prepared Release ${rec.tagName}`, tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Release preparation failed", message: String(err), tone: "danger" }),
  });

  const updateDraftMut = useMutation({
    mutationFn: () => api.updateReleaseDraft(selectedId!, editTitle, editChangelog),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["releases", project?.id] });
      pushToast({ title: "Release Draft Saved", tone: "success" });
    },
  });

  const publishMut = useMutation({
    mutationFn: ({ draftOnly }: { draftOnly: boolean }) =>
      api.publishGithubRelease(selectedId!, draftOnly, explicitApprove),
    onSuccess: (rec) => {
      setExplicitApprove(false);
      qc.invalidateQueries({ queryKey: ["releases", project?.id] });
      pushToast({
        title: rec.status === "published" ? "Release Published" : "GitHub Draft Created",
        message: rec.githubReleaseUrl ?? rec.tagName,
        tone: "success",
      });
    },
    onError: (err) =>
      pushToast({ title: "GitHub release failed", message: String(err), tone: "danger" }),
  });

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<Rocket className="w-5 h-5" />}
          title="No Active Project"
          description="Select a project to bump versions, generate changelogs from Git history, hash build artifacts, and draft approval-gated releases."
          action={
            <Button variant="primary" onClick={() => setActiveSection("dashboard")}>
              Go to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  const activeRelease: ReleaseRecord | null =
    releases.find((r) => r.id === selectedId) ?? releases[0] ?? null;

  const downloadReleaseBundleFiles = (rel: ReleaseRecord) => {
    const notesBlob = new Blob([editChangelog || rel.changelog], {
      type: "text/markdown;charset=utf-8",
    });
    const notesUrl = URL.createObjectURL(notesBlob);
    const a = document.createElement("a");
    a.href = notesUrl;
    a.download = `RELEASE-NOTES-${rel.tagName}.md`;
    a.click();
    URL.revokeObjectURL(notesUrl);

    if (rel.artifacts.length > 0) {
      const sums = rel.artifacts
        .map((art) => `${art.sha256}  ${art.relativePath}`)
        .join("\n");
      const sumsBlob = new Blob([sums + "\n"], { type: "text/plain;charset=utf-8" });
      const sumsUrl = URL.createObjectURL(sumsBlob);
      const b = document.createElement("a");
      b.href = sumsUrl;
      b.download = `SHA256SUMS-${rel.tagName}.txt`;
      b.click();
      URL.revokeObjectURL(sumsUrl);
    }
    pushToast({ title: "Exported Release Notes & Checksums", tone: "success" });
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Release Engineering</h1>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Semantic versioning, Git commit changelogs, SHA-256 artifact checksums, verification gates, and explicit approval-based publishing.
        </p>
      </div>

      {/* Top Cards: Version Manager & Prepare Draft */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassPanel variant="elevated" className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <Tag className="w-4 h-4 text-[var(--accent-indigo)]" />
              Version Management
            </span>
            <Badge tone="accent">
              Current: {versionInfo?.version ?? "0.1.0"}
            </Badge>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Detected from `{versionInfo?.sourceFile ?? "default"}`. Updates `package.json`, `Cargo.toml`, and `tauri.conf.json` atomically.
          </p>
          <div className="flex gap-2">
            <Input
              mono
              placeholder="0.2.0"
              value={bumpInput}
              onChange={(e) => setBumpInput(e.target.value)}
            />
            <Button
              variant="secondary"
              loading={bumpMut.isPending}
              disabled={!bumpInput.trim()}
              onClick={() => bumpMut.mutate()}
            >
              Bump Version
            </Button>
          </div>
        </GlassPanel>

        <GlassPanel variant="elevated" className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <GitCommit className="w-4 h-4 text-[var(--accent-indigo)]" />
            Prepare Release Candidate
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Input
              placeholder="Release title (e.g. v0.2.0)"
              value={releaseTitle}
              onChange={(e) => setReleaseTitle(e.target.value)}
            />
            <Input
              mono
              placeholder="Since git tag (optional)"
              value={sinceTag}
              onChange={(e) => setSinceTag(e.target.value)}
            />
          </div>
          <Button
            variant="primary"
            size="sm"
            loading={prepareMut.isPending}
            icon={<PackageCheck className="w-3.5 h-3.5" />}
            onClick={() => prepareMut.mutate()}
          >
            Generate Changelog & Collect Artifacts
          </Button>
        </GlassPanel>
      </div>

      {/* Selected Release Draft */}
      {!activeRelease ? (
        <EmptyState
          icon={<Rocket className="w-5 h-5" />}
          title="No Release Candidates Prepared"
          description="Click Generate Changelog & Collect Artifacts above to assemble a verified release candidate."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <GlassPanel variant="elevated" className="xl:col-span-2 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                {releases.length > 1 && (
                  <select
                    className="bg-[var(--surface-input)] border border-[var(--border-glass)] rounded-[var(--radius-xs)] px-2 py-1 text-xs"
                    value={activeRelease.id}
                    onChange={(e) => {
                      const next = releases.find((r) => r.id === e.target.value);
                      if (next) {
                        setSelectedId(next.id);
                        setEditTitle(next.title);
                        setEditChangelog(next.changelog);
                      }
                    }}
                  >
                    {releases.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.tagName} ({humanizeToken(r.status)})
                      </option>
                    ))}
                  </select>
                )}
                <Badge tone="accent">{activeRelease.tagName}</Badge>
                <Badge
                  tone={activeRelease.verificationPassed ? "success" : "warning"}
                  dot
                >
                  {activeRelease.verificationPassed
                    ? "Verification Gate Passed"
                    : "Unverified — Run Verification First"}
                </Badge>
                <Badge tone="neutral">{humanizeToken(activeRelease.status)}</Badge>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<Download className="w-3 h-3" />}
                  onClick={() => downloadReleaseBundleFiles(activeRelease)}
                >
                  Export Notes & SHA256
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  loading={updateDraftMut.isPending}
                  onClick={() => updateDraftMut.mutate()}
                >
                  Save Draft Edits
                </Button>
              </div>
            </div>

            <Input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="Release title"
            />
            <Textarea
              rows={12}
              mono
              value={editChangelog}
              onChange={(e) => setEditChangelog(e.target.value)}
            />
          </GlassPanel>

          <GlassPanel variant="elevated" className="space-y-4">
            <div className="space-y-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="text-xs font-semibold">Release Readiness Gate</div>
              <div className="space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between">
                  <span>Verification Suite Passed</span>
                  <Badge tone={activeRelease.verificationPassed ? "success" : "warning"}>
                    {activeRelease.verificationPassed ? "Passed" : "Required"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span>Git Working Tree Clean</span>
                  <Badge tone={gitStatus?.clean ? "success" : "warning"}>
                    {gitStatus?.clean ? "Clean" : `${gitStatus?.files.length ?? 0} Uncommitted`}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span>Changelog Prepared</span>
                  <Badge tone="success">Ready</Badge>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FileArchive className="w-4 h-4 text-[var(--accent-indigo)]" />
                Artifacts ({activeRelease.artifacts.length})
              </div>
              {activeRelease.artifacts.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)]">
                  No bundle outputs found in `dist/` or `target/release/bundle/`. Run a production build first to collect SHA-256 checksums.
                </div>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {activeRelease.artifacts.map((art) => (
                    <div
                      key={art.relativePath}
                      className="p-2 rounded bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] text-[11px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold truncate">{art.relativePath}</span>
                        <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                          {formatBytes(art.sizeBytes)}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                        sha256: {art.sha256}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-3 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <ShieldAlert className="w-4 h-4 text-[var(--status-warning)]" />
                Approval-Gated GitHub Release (`gh`)
              </div>
              <label className="flex items-start gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={explicitApprove}
                  onChange={(e) => setExplicitApprove(e.target.checked)}
                  className="mt-0.5 accent-[var(--accent-indigo)]"
                />
                <span>
                  I explicitly authorize creating or publishing this GitHub release via `gh release create`.
                </span>
              </label>

              <div className="flex flex-col gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!explicitApprove}
                  loading={publishMut.isPending}
                  onClick={() => publishMut.mutate({ draftOnly: true })}
                >
                  Create GitHub Draft
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!explicitApprove || !activeRelease.verificationPassed}
                  loading={publishMut.isPending}
                  icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                  onClick={() => publishMut.mutate({ draftOnly: false })}
                >
                  Publish Verified Release
                </Button>
              </div>
              {activeRelease.githubReleaseUrl && (
                <div className="text-[11px] font-mono text-[var(--status-success)] break-all">
                  {activeRelease.githubReleaseUrl}
                </div>
              )}
            </div>
          </GlassPanel>
        </div>
      )}
    </div>
  );
}
