import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Plus, TerminalSquare, Trash2, X } from "lucide-react";
import { api, isTauriRuntime, subscribeEvent, type TerminalExitEvent, type TerminalOutputEvent } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import { Button } from "../../components/ui/Button";

interface TerminalTab {
  sessionId: string;
  title: string;
  exited: boolean;
}

export function TerminalDock({ projectId }: { projectId: string }) {
  const theme = useAppStore((s) => s.theme);
  const setTerminalOpen = useAppStore((s) => s.setTerminalOpen);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instancesRef = useRef<
    Map<string, { term: Terminal; fit: FitAddon; el: HTMLDivElement }>
  >(new Map());

  const spawnSession = async () => {
    if (!isTauriRuntime()) {
      pushToast({
        title: "Desktop Runtime Required",
        message: "PTY terminals run inside the native Tauri desktop shell.",
        tone: "info",
      });
      return;
    }
    try {
      const spawned = await api.spawnTerminal(projectId, 100, 24);
      const tab: TerminalTab = {
        sessionId: spawned.sessionId,
        title: spawned.shell.replace(".exe", ""),
        exited: false,
      };
      setTabs((prev) => [...prev, tab]);
      setActiveId(spawned.sessionId);
    } catch (err) {
      pushToast({ title: "Terminal failed to spawn", message: String(err), tone: "danger" });
    }
  };

  useEffect(() => {
    let unsubOut: (() => void) | undefined;
    let unsubExit: (() => void) | undefined;

    (async () => {
      unsubOut = await subscribeEvent<TerminalOutputEvent>("terminal:output", (ev) => {
        const inst = instancesRef.current.get(ev.sessionId);
        if (inst) {
          inst.term.write(ev.data);
        }
      });
      unsubExit = await subscribeEvent<TerminalExitEvent>("terminal:exit", (ev) => {
        setTabs((prev) =>
          prev.map((t) => (t.sessionId === ev.sessionId ? { ...t, exited: true } : t))
        );
        const inst = instancesRef.current.get(ev.sessionId);
        if (inst) {
          inst.term.writeln(`\r\n[Process exited with code ${ev.exitCode ?? 0}]`);
        }
      });
    })();

    return () => {
      unsubOut?.();
      unsubExit?.();
    };
  }, []);

  const xtermTheme = (mode: string) =>
    mode === "daylight"
      ? {
          background: "#ffffff",
          foreground: "#0b1120",
          cursor: "#4f46e5",
          selectionBackground: "rgba(79, 70, 229, 0.16)",
        }
      : {
          background: "#060913",
          foreground: "#e2e8f0",
          cursor: "#818cf8",
        };

  useEffect(() => {
    const nextTheme = xtermTheme(theme);
    for (const inst of instancesRef.current.values()) {
      inst.term.options.theme = nextTheme;
    }
  }, [theme]);

  // Mount xterm instances when activeId changes
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !activeId) return;

    // Hide all mounted terminal divs
    for (const [sid, inst] of instancesRef.current.entries()) {
      inst.el.style.display = sid === activeId ? "block" : "none";
    }

    let inst = instancesRef.current.get(activeId);
    if (!inst) {
      const el = document.createElement("div");
      el.style.width = "100%";
      el.style.height = "100%";
      container.appendChild(el);

      const term = new Terminal({
        fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
        fontSize: 12,
        cursorBlink: true,
        theme: xtermTheme(theme),
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(el);
      fit.fit();

      const sid = activeId;
      term.onData((data) => {
        api.writeTerminal(sid, data).catch(() => {});
      });

      inst = { term, fit, el };
      instancesRef.current.set(activeId, inst);
    } else {
      inst.fit.fit();
    }

    const activeInst = inst;
    const obs = new ResizeObserver(() => {
      activeInst.fit.fit();
      api
        .resizeTerminal(activeId, activeInst.term.cols, activeInst.term.rows)
        .catch(() => {});
    });
    obs.observe(container);
    return () => obs.disconnect();
  }, [activeId, theme]);

  // Dispose terminals on project switch or unmount
  useEffect(() => {
    return () => {
      for (const [sid, inst] of instancesRef.current.entries()) {
        api.killTerminal(sid).catch(() => {});
        inst.term.dispose();
        inst.el.remove();
      }
      instancesRef.current.clear();
      setTabs([]);
      setActiveId(null);
    };
  }, [projectId]);

  const closeTab = async (sessionId: string) => {
    await api.killTerminal(sessionId).catch(() => {});
    const inst = instancesRef.current.get(sessionId);
    if (inst) {
      inst.term.dispose();
      inst.el.remove();
      instancesRef.current.delete(sessionId);
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.sessionId !== sessionId);
      if (activeId === sessionId) {
        setActiveId(next[next.length - 1]?.sessionId ?? null);
      }
      return next;
    });
  };

  return (
    <div className="h-56 shrink-0 border-t border-[var(--border-subtle)] glass-surface flex flex-col">
      <div className="h-8 px-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          <TerminalSquare className="w-3.5 h-3.5 text-[var(--accent-indigo)] shrink-0" />
          <span className="text-[11px] font-semibold mr-2">Terminal</span>
          {tabs.map((t, idx) => (
            <div
              key={t.sessionId}
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-xs)] text-[11px] cursor-pointer ${
                t.sessionId === activeId
                  ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
              }`}
              onClick={() => setActiveId(t.sessionId)}
            >
              <span className="font-mono">
                {t.title} #{idx + 1}
              </span>
              <button
                type="button"
                aria-label="Kill terminal session"
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(t.sessionId);
                }}
                className="hover:text-[var(--status-danger)]"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            icon={<Plus className="w-3 h-3" />}
            onClick={spawnSession}
          >
            New Shell
          </Button>
          <button
            type="button"
            onClick={() => setTerminalOpen(false)}
            aria-label="Hide terminal panel"
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 relative bg-[var(--surface-code)]">
        {tabs.length === 0 ? (
          <div className="h-full flex items-center justify-center gap-3 text-xs text-[var(--text-muted)]">
            <span>Integrated native PTY shell ready.</span>
            <Button size="xs" variant="secondary" onClick={spawnSession}>
              Launch Shell
            </Button>
          </div>
        ) : (
          <div ref={containerRef} className="w-full h-full p-1.5" />
        )}
      </div>
    </div>
  );
}
