import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Bot,
  CheckCircle2,
  Code2,
  FolderGit2,
  GitBranch,
  Layers,
  LayoutDashboard,
  Moon,
  Rocket,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Workflow,
} from "lucide-react";
import { useAppStore } from "../../stores/appStore";
import type { NavSection } from "../../types/domain";

interface CommandAction {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  icon: typeof LayoutDashboard;
  run: () => void;
}

export function CommandPalette() {
  const open = useAppStore((s) => s.commandPaletteOpen);
  const setOpen = useAppStore((s) => s.setCommandPaletteOpen);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const setTheme = useAppStore((s) => s.setTheme);
  const setTerminalOpen = useAppStore((s) => s.setTerminalOpen);
  const terminalOpen = useAppStore((s) => s.terminalOpen);

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!open);
      }
      if (e.key === "Escape" && open) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, setOpen]);

  const actions = useMemo<CommandAction[]>(() => {
    const go = (section: NavSection, label: string, icon: typeof LayoutDashboard, shortcut?: string): CommandAction => ({
      id: `nav-${section}`,
      label: `Go to ${label}`,
      category: "Navigation",
      shortcut,
      icon,
      run: () => {
        setActiveSection(section);
        setOpen(false);
      },
    });

    return [
      go("dashboard", "Dashboard", LayoutDashboard, "Alt+1"),
      go("workspace", "Code Workspace & Terminal", Code2, "Alt+2"),
      go("ai", "AI Studio & Chat", Sparkles, "Alt+3"),
      go("planning", "Specification & Plan", Layers, "Alt+4"),
      go("agents", "Autonomous Agents", Bot, "Alt+5"),
      go("verification", "Verification & Quality", CheckCircle2, "Alt+6"),
      go("git", "Git Source Control", GitBranch, "Alt+7"),
      go("workflows", "Visual Workflows", Workflow, "Alt+8"),
      go("releases", "Releases & Artifacts", Rocket, "Alt+9"),
      go("security", "Security & Audit Log", ShieldCheck),
      go("settings", "Settings & Providers", Settings),
      {
        id: "toggle-terminal",
        label: terminalOpen ? "Hide Integrated Terminal" : "Show Integrated Terminal",
        category: "Workspace",
        icon: FolderGit2,
        run: () => {
          setActiveSection("workspace");
          setTerminalOpen(!terminalOpen);
          setOpen(false);
        },
      },
      {
        id: "theme-midnight",
        label: "Switch Theme: Midnight Glass (Dark)",
        category: "Appearance",
        icon: Moon,
        run: () => {
          setTheme("midnight");
          setOpen(false);
        },
      },
      {
        id: "theme-daylight",
        label: "Switch Theme: Daylight Glass (Light)",
        category: "Appearance",
        icon: Sun,
        run: () => {
          setTheme("daylight");
          setOpen(false);
        },
      },
      {
        id: "theme-high-contrast",
        label: "Switch Theme: Accessible High Contrast",
        category: "Appearance",
        icon: ShieldCheck,
        run: () => {
          setTheme("high-contrast");
          setOpen(false);
        },
      },
    ];
  }, [setActiveSection, setOpen, setTerminalOpen, setTheme, terminalOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) || a.category.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query, open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 glass-backdrop backdrop-blur-sm"
          onClick={() => setOpen(false)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg glass-surface-modal glass-edge-top rounded-[var(--radius-lg)] overflow-hidden"
            role="dialog"
            aria-label="Command palette"
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)]">
              <Search className="w-4 h-4 text-[var(--text-muted)]" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSelectedIdx((i) => Math.min(i + 1, Math.max(filtered.length - 1, 0)));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSelectedIdx((i) => Math.max(i - 1, 0));
                  } else if (e.key === "Enter" && filtered[selectedIdx]) {
                    e.preventDefault();
                    filtered[selectedIdx].run();
                  }
                }}
                placeholder="Type a command, screen, or theme..."
                className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-[var(--surface-hover)] text-[var(--text-muted)] border border-[var(--border-subtle)]">
                ESC
              </kbd>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-0.5">
              {filtered.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  No matching commands
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === selectedIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.run}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-[var(--radius-sm)] text-left text-xs transition-colors cursor-pointer ${
                        active
                          ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="w-4 h-4 text-[var(--accent-indigo)]" />
                        <span className="font-medium">{item.label}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-[10px] text-[var(--text-muted)]">{item.category}</span>
                        {item.shortcut && (
                          <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-[var(--surface-hover)] text-[var(--text-muted)]">
                            {item.shortcut}
                          </kbd>
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
