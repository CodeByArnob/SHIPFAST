import { useEffect, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import { ensureLocalMonaco } from "../../lib/monacoSetup";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode2,
  FilePlus,
  Folder,
  FolderPlus,
  Pencil,
  Pin,
  RefreshCw,
  Save,
  Search,
  Settings2,
  TerminalSquare,
  Trash2,
  WrapText,
  X,
} from "lucide-react";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { FileNode, Project } from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Skeleton } from "../../components/ui/Skeleton";
import { TerminalDock } from "./TerminalDock";

interface WorkspaceViewProps {
  project: Project | null;
}

export function WorkspaceView({ project }: WorkspaceViewProps) {
  useEffect(() => {
    ensureLocalMonaco();
  }, []);
  const qc = useQueryClient();
  const theme = useAppStore((s) => s.theme);
  const openTabs = useAppStore((s) => s.openTabs);
  const activeTabPath = useAppStore((s) => s.activeTabPath);
  const setActiveTabPath = useAppStore((s) => s.setActiveTabPath);
  const openEditorTab = useAppStore((s) => s.openEditorTab);
  const updateTabContent = useAppStore((s) => s.updateTabContent);
  const markTabSaved = useAppStore((s) => s.markTabSaved);
  const closeEditorTab = useAppStore((s) => s.closeEditorTab);
  const contextFiles = useAppStore((s) => s.contextFiles);
  const toggleContextFile = useAppStore((s) => s.toggleContextFile);
  const terminalOpen = useAppStore((s) => s.terminalOpen);
  const setTerminalOpen = useAppStore((s) => s.setTerminalOpen);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [explorerMode, setExplorerMode] = useState<"files" | "search">("files");
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [newEntryModal, setNewEntryModal] = useState<{ open: boolean; isDir: boolean }>({
    open: false,
    isDir: false,
  });
  const [newEntryPath, setNewEntryPath] = useState("");
  const [renameModal, setRenameModal] = useState<{ open: boolean; oldPath: string }>({
    open: false,
    oldPath: "",
  });
  const [renameTarget, setRenameTarget] = useState("");
  const [wordWrap, setWordWrap] = useState(false);
  const [configModal, setConfigModal] = useState(false);
  const [cfgForm, setCfgForm] = useState({
    name: "",
    description: "",
    buildCommand: "",
    testCommand: "",
    lintCommand: "",
    typecheckCommand: "",
  });

  useEffect(() => {
    if (project) {
      setCfgForm({
        name: project.name,
        description: project.description,
        buildCommand: project.buildCommand ?? "",
        testCommand: project.testCommand ?? "",
        lintCommand: project.lintCommand ?? "",
        typecheckCommand: project.typecheckCommand ?? "",
      });
    }
  }, [project]);

  const { data: tree = [], isFetching: loadingTree } = useQuery({
    queryKey: ["file-tree", project?.id],
    queryFn: () => api.getFileTree(project!.id),
    enabled: Boolean(project?.id),
    retry: false,
  });

  // Auto-open README.md or first root file when entering an empty editor workspace
  const autoOpenedProjectRef = useRef<string | null>(null);
  useEffect(() => {
    if (!project || tree.length === 0 || openTabs.length > 0) return;
    if (autoOpenedProjectRef.current === project.id) return;
    const preferred =
      tree.find((n) => !n.isDir && n.name.toLowerCase() === "readme.md") ??
      tree.find((n) => !n.isDir && n.name.toLowerCase() === "package.json") ??
      tree.find((n) => !n.isDir);
    if (preferred) {
      autoOpenedProjectRef.current = project.id;
      api
        .readProjectFile(project.id, preferred.relativePath)
        .then((fc) =>
          openEditorTab({
            relativePath: fc.relativePath,
            name: fc.relativePath.split("/").pop() ?? fc.relativePath,
            language: fc.language,
            content: fc.content,
          })
        )
        .catch(() => {});
    }
  }, [project, tree, openTabs.length, openEditorTab]);

  const { data: searchHits = [], isFetching: searching } = useQuery({
    queryKey: ["project-search", project?.id, searchQuery],
    queryFn: () => api.searchProjectFiles(project!.id, searchQuery, 120),
    enabled: Boolean(project?.id && explorerMode === "search" && searchQuery.trim().length >= 2),
    retry: false,
  });

  const activeTab = openTabs.find((t) => t.relativePath === activeTabPath) ?? null;
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

  useEffect(() => {
    if (editorRef.current && activeTab?.revealLine) {
      editorRef.current.revealLineInCenter(activeTab.revealLine);
      editorRef.current.setPosition({ lineNumber: activeTab.revealLine, column: 1 });
      editorRef.current.focus();
    }
  }, [activeTab?.relativePath, activeTab?.revealLine]);

  const handleOpenFile = async (relativePath: string, revealLine?: number) => {
    if (!project) return;
    try {
      const fc = await api.readProjectFile(project.id, relativePath);
      openEditorTab({
        relativePath: fc.relativePath,
        name: fc.relativePath.split("/").pop() ?? fc.relativePath,
        language: fc.language,
        content: fc.content,
        revealLine,
      });
    } catch (err) {
      pushToast({ title: "Cannot open file", message: String(err), tone: "danger" });
    }
  };

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!project || !activeTab) return;
      return api.writeProjectFile(project.id, activeTab.relativePath, activeTab.content);
    },
    onSuccess: (res) => {
      if (res) {
        markTabSaved(res.relativePath, res.content);
        pushToast({ title: "File Saved", message: res.relativePath, tone: "success" });
      }
    },
    onError: (err) =>
      pushToast({ title: "Save failed", message: String(err), tone: "danger" }),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (activeTab?.dirty) saveMut.mutate();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeTab, saveMut]);

  const indexMut = useMutation({
    mutationFn: () => api.indexProjectFiles(project!.id),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["file-tree", project?.id] });
      pushToast({
        title: "Workspace Indexed",
        message: `${updated.fileCount} files indexed`,
        tone: "success",
      });
    },
  });

  const createEntryMut = useMutation({
    mutationFn: () =>
      api.createProjectEntry(project!.id, newEntryPath.trim(), newEntryModal.isDir),
    onSuccess: async () => {
      const path = newEntryPath.trim();
      const wasDir = newEntryModal.isDir;
      setNewEntryModal({ open: false, isDir: false });
      setNewEntryPath("");
      await qc.invalidateQueries({ queryKey: ["file-tree", project?.id] });
      if (!wasDir) handleOpenFile(path);
    },
    onError: (err) =>
      pushToast({ title: "Create failed", message: String(err), tone: "danger" }),
  });

  const deleteEntryMut = useMutation({
    mutationFn: (relPath: string) => api.deleteProjectEntry(project!.id, relPath),
    onSuccess: (_, relPath) => {
      closeEditorTab(relPath);
      qc.invalidateQueries({ queryKey: ["file-tree", project?.id] });
      pushToast({ title: "Deleted Entry", message: relPath, tone: "info" });
    },
    onError: (err) =>
      pushToast({ title: "Delete failed", message: String(err), tone: "danger" }),
  });

  const renameEntryMut = useMutation({
    mutationFn: () =>
      api.renameProjectEntry(project!.id, renameModal.oldPath, renameTarget.trim()),
    onSuccess: async () => {
      const oldP = renameModal.oldPath;
      const newP = renameTarget.trim();
      closeEditorTab(oldP);
      setRenameModal({ open: false, oldPath: "" });
      setRenameTarget("");
      await qc.invalidateQueries({ queryKey: ["file-tree", project?.id] });
      pushToast({ title: "Renamed Entry", message: `${oldP} → ${newP}`, tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Rename failed", message: String(err), tone: "danger" }),
  });

  const saveConfigMut = useMutation({
    mutationFn: () =>
      api.updateProjectConfig({
        projectId: project!.id,
        name: cfgForm.name,
        description: cfgForm.description,
        buildCommand: cfgForm.buildCommand || null,
        testCommand: cfgForm.testCommand || null,
        lintCommand: cfgForm.lintCommand || null,
        typecheckCommand: cfgForm.typecheckCommand || null,
      }),
    onSuccess: () => {
      setConfigModal(false);
      qc.invalidateQueries({ queryKey: ["projects"] });
      pushToast({ title: "Project Configuration Saved", tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Config update failed", message: String(err), tone: "danger" }),
  });

  if (!project) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <EmptyState
          icon={<Code2 className="w-5 h-5" />}
          title="No Project Open in Workspace"
          description="Open or create a local software project from the Dashboard to browse files, edit code in Monaco, and use the integrated PTY terminal."
          action={
            <Button variant="primary" onClick={() => setActiveSection("dashboard")}>
              Go to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* File Explorer & Index Search Pane */}
        <aside className="w-72 shrink-0 border-r border-[var(--border-subtle)] glass-surface flex flex-col min-h-0">
          <div className="p-2.5 border-b border-[var(--border-subtle)] space-y-2">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1 bg-[var(--surface-input)] p-0.5 rounded-[var(--radius-xs)] border border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setExplorerMode("files")}
                  className={`px-2 py-1 text-[11px] font-medium rounded-[4px] cursor-pointer ${
                    explorerMode === "files"
                      ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  Explorer
                </button>
                <button
                  type="button"
                  onClick={() => setExplorerMode("search")}
                  className={`px-2 py-1 text-[11px] font-medium rounded-[4px] cursor-pointer ${
                    explorerMode === "search"
                      ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  Search
                </button>
              </div>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="New File"
                  onClick={() => setNewEntryModal({ open: true, isDir: false })}
                  className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <FilePlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="New Folder"
                  onClick={() => setNewEntryModal({ open: true, isDir: true })}
                  className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="Re-index Project"
                  onClick={() => indexMut.mutate()}
                  className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingTree || indexMut.isPending ? "animate-spin" : ""}`} />
                </button>
                <button
                  type="button"
                  title="Project Configuration"
                  onClick={() => setConfigModal(true)}
                  className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {explorerMode === "search" && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-[var(--text-muted)]" />
                <Input
                  className="pl-8 py-1.5 text-xs"
                  placeholder="Search across indexed files..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5">
            {explorerMode === "files" ? (
              loadingTree && tree.length === 0 ? (
                <div className="space-y-1.5 p-2">
                  <Skeleton className="h-5 w-4/5" />
                  <Skeleton className="h-5 w-3/5" />
                  <Skeleton className="h-5 w-5/6" />
                </div>
              ) : (
                <FileTreeList
                  nodes={tree}
                  depth={0}
                  expandedDirs={expandedDirs}
                  onToggleDir={(rel) =>
                    setExpandedDirs((prev) => ({ ...prev, [rel]: !prev[rel] }))
                  }
                  activePath={activeTabPath}
                  contextFiles={contextFiles}
                  onOpenFile={(rel) => handleOpenFile(rel)}
                  onToggleContext={toggleContextFile}
                  onRename={(rel) => {
                    setRenameModal({ open: true, oldPath: rel });
                    setRenameTarget(rel);
                  }}
                  onDelete={(rel) => deleteEntryMut.mutate(rel)}
                />
              )
            ) : (
              <div className="space-y-1 p-1">
                {searching && (
                  <div className="text-[11px] text-[var(--text-muted)] px-2 py-1">Searching...</div>
                )}
                {!searching && searchQuery.trim().length >= 2 && searchHits.length === 0 && (
                  <div className="text-[11px] text-[var(--text-muted)] px-2 py-4 text-center">
                    No matches found
                  </div>
                )}
                {searchHits.map((hit, i) => (
                  <button
                    key={`${hit.relativePath}:${hit.lineNumber}:${i}`}
                    type="button"
                    onClick={() => handleOpenFile(hit.relativePath, hit.lineNumber)}
                    className="w-full text-left p-2 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] space-y-0.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[11px] font-mono text-[var(--accent-indigo)]">
                      <span className="truncate">{hit.relativePath}</span>
                      <span className="shrink-0 ml-2">:{hit.lineNumber}</span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-secondary)] truncate">
                      {hit.lineText.trim()}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {contextFiles.length > 0 && (
            <div className="p-2 border-t border-[var(--border-subtle)] bg-[var(--surface-glass-1)] flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-secondary)]">
                {contextFiles.length} AI context file(s) pinned
              </span>
              <button
                type="button"
                onClick={() => setActiveSection("ai")}
                className="text-[var(--accent-indigo)] hover:underline font-medium cursor-pointer"
              >
                Open AI
              </button>
            </div>
          )}
        </aside>

        {/* Monaco Editor Area */}
        <section className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Editor Tabs & Toolbar */}
          <div className="h-9 shrink-0 border-b border-[var(--border-subtle)] glass-surface flex items-center justify-between px-2 gap-2">
            <div className="flex items-center gap-1 overflow-x-auto min-w-0">
              {openTabs.map((tab) => {
                const isActive = tab.relativePath === activeTabPath;
                return (
                  <div
                    key={tab.relativePath}
                    onClick={() => setActiveTabPath(tab.relativePath)}
                    className={`group inline-flex items-center gap-2 px-2.5 py-1 rounded-[var(--radius-xs)] text-xs cursor-pointer shrink-0 border ${
                      isActive
                        ? "bg-[var(--surface-active)] text-[var(--text-primary)] border-[var(--accent-indigo)]/35"
                        : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)] border-transparent"
                    }`}
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
                    <span className="font-mono text-[11px]">{tab.name}</span>
                    {tab.dirty && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-warning)]" />
                    )}
                    <button
                      type="button"
                      aria-label={`Close ${tab.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        closeEditorTab(tab.relativePath);
                      }}
                      className="opacity-60 hover:opacity-100"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeTab && (
                <>
                  <Badge tone="neutral">{activeTab.language}</Badge>
                  <button
                    type="button"
                    title="Toggle Word Wrap"
                    onClick={() => setWordWrap((w) => !w)}
                    className={`p-1 rounded cursor-pointer ${
                      wordWrap
                        ? "bg-[var(--surface-active)] text-[var(--accent-indigo)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <WrapText className="w-3.5 h-3.5" />
                  </button>
                  <Button
                    size="xs"
                    variant={activeTab.dirty ? "primary" : "ghost"}
                    disabled={!activeTab.dirty}
                    loading={saveMut.isPending}
                    icon={<Save className="w-3 h-3" />}
                    onClick={() => saveMut.mutate()}
                  >
                    Save
                  </Button>
                </>
              )}
              {!terminalOpen && (
                <Button
                  size="xs"
                  variant="secondary"
                  icon={<TerminalSquare className="w-3 h-3" />}
                  onClick={() => setTerminalOpen(true)}
                >
                  Terminal
                </Button>
              )}
            </div>
          </div>

          {/* Editor Canvas */}
          <div className="flex-1 min-h-0 bg-[var(--surface-code)]">
            {activeTab ? (
              <Editor
                height="100%"
                path={activeTab.relativePath}
                language={activeTab.language}
                value={activeTab.content}
                theme={theme === "daylight" ? "vs" : "vs-dark"}
                onMount={(editor) => {
                  editorRef.current = editor;
                  if (activeTab.revealLine) {
                    editor.revealLineInCenter(activeTab.revealLine);
                    editor.setPosition({ lineNumber: activeTab.revealLine, column: 1 });
                  }
                }}
                onChange={(val) => updateTabContent(activeTab.relativePath, val ?? "")}
                options={{
                  fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
                  fontSize: 13,
                  wordWrap: wordWrap ? "on" : "off",
                  minimap: { enabled: true },
                  smoothScrolling: true,
                  scrollBeyondLastLine: false,
                  padding: { top: 12 },
                  automaticLayout: true,
                }}
              />
            ) : (
              <div className="h-full flex items-center justify-center p-8">
                <EmptyState
                  icon={<FileCode2 className="w-5 h-5" />}
                  title="Select a File to Edit"
                  description="Choose any file in the Explorer or Search panel. Pin files with the Pin icon to attach them directly to AI Studio context."
                />
              </div>
            )}
          </div>
        </section>
      </div>

      {terminalOpen && <TerminalDock projectId={project.id} />}

      {/* New File / Folder Modal */}
      <Modal
        open={newEntryModal.open}
        onClose={() => setNewEntryModal({ open: false, isDir: false })}
        title={newEntryModal.isDir ? "Create Folder" : "Create File"}
        subtitle="Relative path inside the active project root"
      >
        <div className="space-y-4">
          <Input
            mono
            autoFocus
            placeholder={newEntryModal.isDir ? "src/features/billing" : "src/utils/format.ts"}
            value={newEntryPath}
            onChange={(e) => setNewEntryPath(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => setNewEntryModal({ open: false, isDir: false })}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={createEntryMut.isPending}
              disabled={!newEntryPath.trim()}
              onClick={() => createEntryMut.mutate()}
            >
              Create
            </Button>
          </div>
        </div>
      </Modal>

      {/* Rename Entry Modal */}
      <Modal
        open={renameModal.open}
        onClose={() => setRenameModal({ open: false, oldPath: "" })}
        title="Rename File or Folder"
        subtitle={renameModal.oldPath}
      >
        <div className="space-y-4">
          <Input
            mono
            autoFocus
            value={renameTarget}
            onChange={(e) => setRenameTarget(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => setRenameModal({ open: false, oldPath: "" })}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={renameEntryMut.isPending}
              disabled={!renameTarget.trim() || renameTarget.trim() === renameModal.oldPath}
              onClick={() => renameEntryMut.mutate()}
            >
              Rename
            </Button>
          </div>
        </div>
      </Modal>

      {/* Project Config Modal */}
      <Modal
        open={configModal}
        onClose={() => setConfigModal(false)}
        title="Project Verification & Build Configuration"
        subtitle={project.path}
      >
        <div className="space-y-3">
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Display Name
            </label>
            <Input
              value={cfgForm.name}
              onChange={(e) => setCfgForm({ ...cfgForm, name: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Test Command
            </label>
            <Input
              mono
              value={cfgForm.testCommand}
              onChange={(e) => setCfgForm({ ...cfgForm, testCommand: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Build Command
            </label>
            <Input
              mono
              value={cfgForm.buildCommand}
              onChange={(e) => setCfgForm({ ...cfgForm, buildCommand: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Lint Command
            </label>
            <Input
              mono
              value={cfgForm.lintCommand}
              onChange={(e) => setCfgForm({ ...cfgForm, lintCommand: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Typecheck Command
            </label>
            <Input
              mono
              value={cfgForm.typecheckCommand}
              onChange={(e) => setCfgForm({ ...cfgForm, typecheckCommand: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setConfigModal(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={saveConfigMut.isPending}
              onClick={() => saveConfigMut.mutate()}
            >
              Save Configuration
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function FileTreeList({
  nodes,
  depth,
  expandedDirs,
  onToggleDir,
  activePath,
  contextFiles,
  onOpenFile,
  onToggleContext,
  onRename,
  onDelete,
}: {
  nodes: FileNode[];
  depth: number;
  expandedDirs: Record<string, boolean>;
  onToggleDir: (rel: string) => void;
  activePath: string | null;
  contextFiles: string[];
  onOpenFile: (rel: string) => void;
  onToggleContext: (rel: string) => void;
  onRename: (rel: string) => void;
  onDelete: (rel: string) => void;
}) {
  return (
    <div className="space-y-0.5">
      {nodes.map((node) => {
        const expanded = Boolean(expandedDirs[node.relativePath]);
        const isOpen = activePath === node.relativePath;
        const isPinned = contextFiles.includes(node.relativePath);
        return (
          <div key={node.relativePath}>
            <div
              className={`group flex items-center justify-between gap-1 pr-1 py-1 rounded-[var(--radius-xs)] text-xs cursor-pointer transition-colors ${
                isOpen
                  ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
              }`}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              onClick={() =>
                node.isDir ? onToggleDir(node.relativePath) : onOpenFile(node.relativePath)
              }
            >
              <span className="flex items-center gap-1.5 min-w-0">
                {node.isDir ? (
                  <>
                    {expanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                    )}
                    <Folder className="w-3.5 h-3.5 text-[var(--accent-indigo)] shrink-0" />
                  </>
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0 ml-4" />
                )}
                <span className="truncate font-mono text-[11px]">{node.name}</span>
              </span>

              <span className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                {!node.isDir && (
                  <button
                    type="button"
                    title={isPinned ? "Unpin from AI context" : "Pin to AI context"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleContext(node.relativePath);
                    }}
                    className={`p-0.5 rounded cursor-pointer ${
                      isPinned ? "text-[var(--accent-indigo)]" : "text-[var(--text-muted)]"
                    }`}
                  >
                    <Pin className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  title="Rename"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRename(node.relativePath);
                  }}
                  className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="Delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(node.relativePath);
                  }}
                  className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            </div>

            {node.isDir && expanded && node.children && (
              <FileTreeList
                nodes={node.children}
                depth={depth + 1}
                expandedDirs={expandedDirs}
                onToggleDir={onToggleDir}
                activePath={activePath}
                contextFiles={contextFiles}
                onOpenFile={onOpenFile}
                onToggleContext={onToggleContext}
                onRename={onRename}
                onDelete={onDelete}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
