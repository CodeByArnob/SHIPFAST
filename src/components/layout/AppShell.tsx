import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import {
  BellRing,
  Bot,
  CheckCircle2,
  Code2,
  Command,
  FolderOpen,
  GitBranch,
  Layers,
  LayoutDashboard,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Workflow,
  Contrast,
} from "lucide-react";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { NavSection, Project, ThemeMode } from "../../types/domain";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { CommandPalette } from "../ui/CommandPalette";
import { ToastStack } from "../ui/Toast";
import { ApprovalDrawer } from "./ApprovalDrawer";

interface AppShellProps {
  children: React.ReactNode;
  activeProject: Project | null;
  projects: Project[];
}

interface NavItem {
  id: NavSection;
  label: string;
  icon: typeof LayoutDashboard;
  group: "workspace" | "delivery" | "system";
  shortcut?: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, group: "workspace", shortcut: "1" },
  { id: "workspace", label: "Workspace", icon: Code2, group: "workspace", shortcut: "2" },
  { id: "ai", label: "AI Studio", icon: Sparkles, group: "workspace", shortcut: "3" },
  { id: "planning", label: "Plan & Spec", icon: Layers, group: "delivery", shortcut: "4" },
  { id: "agents", label: "Agents", icon: Bot, group: "delivery", shortcut: "5" },
  { id: "verification", label: "Verification", icon: CheckCircle2, group: "delivery", shortcut: "6" },
  { id: "git", label: "Git Control", icon: GitBranch, group: "delivery", shortcut: "7" },
  { id: "workflows", label: "Workflows", icon: Workflow, group: "system", shortcut: "8" },
  { id: "releases", label: "Releases", icon: Rocket, group: "system", shortcut: "9" },
  { id: "security", label: "Security & Audit", icon: ShieldCheck, group: "system" },
  { id: "settings", label: "Settings", icon: Settings, group: "system" },
];

export function AppShell({ children, activeProject, projects }: AppShellProps) {
  const qc = useQueryClient();
  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const setActiveProjectId = useAppStore((s) => s.setActiveProjectId);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setApprovalDrawerOpen = useAppStore((s) => s.setApprovalDrawerOpen);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const reducedTransparency = useAppStore((s) => s.reducedTransparency);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  const { data: approvals = [] } = useQuery({
    queryKey: ["approvals", activeProject?.id ?? null],
    queryFn: () => api.listPendingApprovals(null),
    refetchInterval: 4000,
    retry: false,
  });

  const { data: gitStatus } = useQuery({
    queryKey: ["git-status", activeProject?.id],
    queryFn: () => api.getGitStatus(activeProject!.id),
    enabled: Boolean(activeProject?.id),
    refetchInterval: 8000,
    retry: false,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const match = NAV_ITEMS.find((n) => n.shortcut === e.key);
        if (match) {
          e.preventDefault();
          setActiveSection(match.id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setActiveSection]);

  const cycleTheme = async () => {
    const order: ThemeMode[] = ["midnight", "daylight", "high-contrast"];
    const next = order[(order.indexOf(theme) + 1) % order.length] ?? "midnight";
    setTheme(next);
    try {
      const current = await api.getSettings();
      await api.saveSettings({
        ...current,
        theme: next,
        reducedTransparency,
        reducedMotion,
      });
    } catch {
      // Settings persistence unavailable in browser-only test mode
    }
  };

  const handleSelectProject = async (proj: Project) => {
    setActiveProjectId(proj.id);
    setProjectMenuOpen(false);
    try {
      const current = await api.getSettings();
      await api.saveSettings({ ...current, lastProjectId: proj.id });
      await qc.invalidateQueries();
    } catch {
      // ignore outside tauri
    }
  };

  const ThemeIcon = theme === "daylight" ? Sun : theme === "high-contrast" ? Contrast : Moon;

  return (
    <div className="h-screen w-screen flex flex-col ambient-backdrop text-[var(--text-primary)] select-none overflow-hidden">
      {/* Top Glass Header */}
      <header className="h-12 shrink-0 px-3 flex items-center justify-between border-b border-[var(--border-subtle)] glass-surface z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="p-1.5 rounded-[var(--radius-xs)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] focus-ring cursor-pointer"
            aria-label={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>

          <div className="flex items-center gap-2 pr-2">
            <div className="w-7 h-7 rounded-[var(--radius-sm)] bg-gradient-to-br from-[var(--accent-indigo)] to-[var(--accent-violet)] flex items-center justify-center shadow-[0_2px_12px_rgba(99,102,241,0.45)] border border-white/20">
              <Rocket className="w-3.5 h-3.5 text-white" />
            </div>
            <div className="leading-none">
              <span className="text-xs font-bold tracking-wider uppercase text-[var(--text-primary)]">
                SHIPFAST
              </span>
              <span className="hidden sm:inline-block ml-2 text-[10px] text-[var(--text-muted)] font-medium">
                AI Engineering Studio
              </span>
            </div>
          </div>

          <div className="h-4 w-px bg-[var(--border-subtle)] mx-1" />

          {/* Project Switcher */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="flex items-center gap-2 px-2.5 py-1 rounded-[var(--radius-sm)] bg-[var(--surface-glass-2)] border border-[var(--border-glass)] hover:bg-[var(--surface-glass-3)] text-xs transition-colors cursor-pointer focus-ring"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
              <span className="font-medium max-w-[180px] truncate">
                {activeProject ? activeProject.name : "Select Project"}
              </span>
              {gitStatus?.isRepo && gitStatus.branch && (
                <Badge tone="accent" dot>
                  {gitStatus.branch}
                </Badge>
              )}
            </button>

            <AnimatePresence>
              {projectMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.98 }}
                  className="absolute left-0 mt-1.5 w-72 glass-surface-modal rounded-[var(--radius-md)] p-1.5 z-50"
                >
                  <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Registered Workspaces ({projects.length})
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-0.5">
                    {projects.length === 0 ? (
                      <div className="px-2.5 py-4 text-xs text-[var(--text-muted)] text-center">
                        No local projects opened yet
                      </div>
                    ) : (
                      projects.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectProject(p)}
                          className={`w-full text-left px-2.5 py-2 rounded-[var(--radius-xs)] text-xs flex flex-col gap-0.5 cursor-pointer transition-colors ${
                            p.id === activeProject?.id
                              ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                              : "hover:bg-[var(--surface-hover)] text-[var(--text-secondary)]"
                          }`}
                        >
                          <span className="font-medium truncate">{p.name}</span>
                          <span className="text-[10px] text-[var(--text-muted)] font-mono truncate">
                            {p.path}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                  <div className="border-t border-[var(--border-subtle)] mt-1 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setProjectMenuOpen(false);
                        setActiveSection("dashboard");
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[var(--radius-xs)] text-xs text-[var(--accent-indigo)] hover:bg-[var(--surface-hover)] font-medium cursor-pointer"
                    >
                      + Open, Create, or Clone Project...
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Right Header Controls */}
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setCommandPaletteOpen(true)}
            icon={<Command className="w-3.5 h-3.5" />}
            className="hidden md:inline-flex border border-[var(--border-subtle)] bg-[var(--surface-glass-1)]"
          >
            <span>Command Palette</span>
            <kbd className="ml-1 text-[10px] font-mono opacity-75">Ctrl+K</kbd>
          </Button>

          <button
            type="button"
            onClick={() => setApprovalDrawerOpen(true)}
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-sm)] border text-xs font-medium cursor-pointer transition-all focus-ring ${
              approvals.length > 0
                ? "bg-[var(--status-warning-soft)] text-[var(--status-warning)] border-[var(--status-warning)]/40"
                : "bg-[var(--surface-glass-1)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--surface-hover)]"
            }`}
            aria-label="Open approval queue"
          >
            {approvals.length > 0 ? (
              <ShieldAlert className="w-3.5 h-3.5 animate-pulse" />
            ) : (
              <BellRing className="w-3.5 h-3.5" />
            )}
            <span className="tabular-nums">{approvals.length}</span>
            <span className="hidden sm:inline">Approvals</span>
          </button>

          <button
            type="button"
            onClick={cycleTheme}
            title={`Theme: ${theme} (click to switch)`}
            aria-label={`Switch theme (current: ${theme})`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-sm)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] hover:bg-[var(--surface-hover)] text-xs text-[var(--text-secondary)] cursor-pointer focus-ring"
          >
            <ThemeIcon className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
            <span className="hidden lg:inline capitalize">{theme.replace("-", " ")}</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Navigation Rail */}
        <aside
          aria-label="Primary navigation"
          className={`shrink-0 border-r border-[var(--border-subtle)] glass-surface flex flex-col justify-between transition-[width] duration-200 ${
            sidebarCollapsed ? "w-14" : "w-52"
          }`}
        >
          <nav className="p-2 space-y-4 overflow-y-auto">
            {(["workspace", "delivery", "system"] as const).map((group) => {
              const items = NAV_ITEMS.filter((i) => i.group === group);
              return (
                <div key={group} className="space-y-0.5">
                  {!sidebarCollapsed && (
                    <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      {group === "workspace"
                        ? "Develop"
                        : group === "delivery"
                        ? "Verify & Ship"
                        : "Automation"}
                    </div>
                  )}
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveSection(item.id)}
                        title={sidebarCollapsed ? item.label : undefined}
                        className={`relative w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--radius-sm)] text-xs font-medium transition-all cursor-pointer focus-ring ${
                          active
                            ? "text-[var(--text-primary)] bg-[var(--surface-active)] border border-[var(--accent-indigo)]/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-hover)] border border-transparent"
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            active ? "text-[var(--accent-indigo)]" : "text-[var(--text-muted)]"
                          }`}
                        />
                        {!sidebarCollapsed && (
                          <span className="flex-1 text-left truncate">{item.label}</span>
                        )}
                        {!sidebarCollapsed && item.shortcut && (
                          <span className="text-[10px] font-mono text-[var(--text-muted)] opacity-60">
                            ⌥{item.shortcut}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          {!sidebarCollapsed && (
            <div className="p-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1">
              <div className="flex items-center justify-between">
                <span>Security Guard</span>
                <Badge tone="success" dot>
                  Enforced
                </Badge>
              </div>
              <p className="text-[10px] leading-snug opacity-80">
                Project-scoped path confinement & key redaction active.
              </p>
            </div>
          )}
        </aside>

        {/* Active View Content */}
        <main className="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col select-text">
          {children}
        </main>
      </div>

      {/* Bottom Status Bar */}
      <footer className="h-7 shrink-0 px-3 border-t border-[var(--border-subtle)] glass-surface flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
        <div className="flex items-center gap-3 min-w-0">
          {activeProject ? (
            <>
              <span className="font-mono truncate max-w-[340px]" title={activeProject.path}>
                {activeProject.path}
              </span>
              <span>•</span>
              <span>{activeProject.fileCount} indexed files</span>
              {activeProject.frameworks.length > 0 && (
                <>
                  <span>•</span>
                  <span className="truncate">{activeProject.frameworks.join(", ")}</span>
                </>
              )}
            </>
          ) : (
            <span>No active project selected — open or create a workspace to begin</span>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {gitStatus?.isRepo && (
            <span className="flex items-center gap-1">
              <GitBranch className="w-3 h-3" />
              {gitStatus.branch ?? "HEAD"}
              {gitStatus.files.length > 0 ? ` (${gitStatus.files.length} changed)` : " (clean)"}
            </span>
          )}
          <span className="hidden sm:inline">SHIPFAST v0.1.0</span>
        </div>
      </footer>

      <ApprovalDrawer />
      <CommandPalette />
      <ToastStack />
    </div>
  );
}
