import { create } from "zustand";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "../lib/tauri";
import type { NavSection, ThemeMode } from "../types/domain";

export interface EditorTab {
  relativePath: string;
  name: string;
  language: string;
  content: string;
  savedContent: string;
  dirty: boolean;
  revealLine?: number;
}

export interface ToastItem {
  id: string;
  title: string;
  message?: string;
  tone: "success" | "danger" | "info";
}

interface AppStoreState {
  activeSection: NavSection;
  activeProjectId: string | null;
  sidebarCollapsed: boolean;
  commandPaletteOpen: boolean;
  approvalDrawerOpen: boolean;

  theme: ThemeMode;
  reducedTransparency: boolean;
  reducedMotion: boolean;

  openTabs: EditorTab[];
  activeTabPath: string | null;
  terminalOpen: boolean;

  contextFiles: string[];
  streamingByThread: Record<string, string>;
  toasts: ToastItem[];

  setActiveSection: (section: NavSection) => void;
  setActiveProjectId: (projectId: string | null) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setApprovalDrawerOpen: (open: boolean) => void;

  setTheme: (theme: ThemeMode) => void;
  setReducedTransparency: (enabled: boolean) => void;
  setReducedMotion: (enabled: boolean) => void;

  openEditorTab: (tab: Omit<EditorTab, "savedContent" | "dirty">) => void;
  updateTabContent: (relativePath: string, content: string) => void;
  markTabSaved: (relativePath: string, savedContent: string) => void;
  closeEditorTab: (relativePath: string) => void;
  setActiveTabPath: (relativePath: string | null) => void;
  setTerminalOpen: (open: boolean) => void;
  resetProjectWorkspaceState: () => void;

  toggleContextFile: (relativePath: string) => void;
  setContextFiles: (files: string[]) => void;

  appendStreamDelta: (threadId: string, delta: string) => void;
  clearStreamBuffer: (threadId: string) => void;

  pushToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: string) => void;
}

export function applyThemeAttributes(
  theme: ThemeMode,
  reducedTransparency: boolean,
  reducedMotion: boolean
) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.setAttribute("data-reduced-transparency", String(reducedTransparency));
  root.setAttribute("data-reduced-motion", String(reducedMotion));

  if (isTauriRuntime()) {
    try {
      const win = getCurrentWindow();
      void win.setTheme(theme === "daylight" ? "light" : "dark").catch(() => {});
    } catch {
      // Ignore outside full Tauri window context (e.g. mocked test runtimes)
    }
  }
}

export const useAppStore = create<AppStoreState>((set) => ({
  activeSection: "dashboard",
  activeProjectId: null,
  sidebarCollapsed: false,
  commandPaletteOpen: false,
  approvalDrawerOpen: false,

  theme: "midnight",
  reducedTransparency: false,
  reducedMotion: false,

  openTabs: [],
  activeTabPath: null,
  terminalOpen: true,

  contextFiles: [],
  streamingByThread: {},
  toasts: [],

  setActiveSection: (activeSection) => set({ activeSection }),
  setActiveProjectId: (activeProjectId) =>
    set((state) =>
      state.activeProjectId === activeProjectId
        ? state
        : {
            activeProjectId,
            openTabs: [],
            activeTabPath: null,
            contextFiles: [],
          }
    ),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setApprovalDrawerOpen: (approvalDrawerOpen) => set({ approvalDrawerOpen }),

  setTheme: (theme) =>
    set((s) => {
      applyThemeAttributes(theme, s.reducedTransparency, s.reducedMotion);
      return { theme };
    }),
  setReducedTransparency: (reducedTransparency) =>
    set((s) => {
      applyThemeAttributes(s.theme, reducedTransparency, s.reducedMotion);
      return { reducedTransparency };
    }),
  setReducedMotion: (reducedMotion) =>
    set((s) => {
      applyThemeAttributes(s.theme, s.reducedTransparency, reducedMotion);
      return { reducedMotion };
    }),

  openEditorTab: (tab) =>
    set((state) => {
      const existing = state.openTabs.find((t) => t.relativePath === tab.relativePath);
      if (existing) {
        return {
          activeTabPath: tab.relativePath,
          openTabs: state.openTabs.map((t) =>
            t.relativePath === tab.relativePath
              ? { ...t, revealLine: tab.revealLine }
              : t
          ),
        };
      }
      return {
        openTabs: [
          ...state.openTabs,
          {
            ...tab,
            savedContent: tab.content,
            dirty: false,
          },
        ],
        activeTabPath: tab.relativePath,
      };
    }),

  updateTabContent: (relativePath, content) =>
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.relativePath === relativePath
          ? { ...t, content, dirty: content !== t.savedContent }
          : t
      ),
    })),

  markTabSaved: (relativePath, savedContent) =>
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.relativePath === relativePath
          ? { ...t, content: savedContent, savedContent, dirty: false }
          : t
      ),
    })),

  closeEditorTab: (relativePath) =>
    set((state) => {
      const filtered = state.openTabs.filter((t) => t.relativePath !== relativePath);
      const nextActive =
        state.activeTabPath === relativePath
          ? filtered[filtered.length - 1]?.relativePath ?? null
          : state.activeTabPath;
      return { openTabs: filtered, activeTabPath: nextActive };
    }),

  setActiveTabPath: (activeTabPath) => set({ activeTabPath }),
  setTerminalOpen: (terminalOpen) => set({ terminalOpen }),
  resetProjectWorkspaceState: () =>
    set({ openTabs: [], activeTabPath: null, contextFiles: [] }),

  toggleContextFile: (relativePath) =>
    set((state) => ({
      contextFiles: state.contextFiles.includes(relativePath)
        ? state.contextFiles.filter((p) => p !== relativePath)
        : [...state.contextFiles, relativePath],
    })),

  setContextFiles: (contextFiles) => set({ contextFiles }),

  appendStreamDelta: (threadId, delta) =>
    set((state) => ({
      streamingByThread: {
        ...state.streamingByThread,
        [threadId]: (state.streamingByThread[threadId] ?? "") + delta,
      },
    })),

  clearStreamBuffer: (threadId) =>
    set((state) => {
      const next = { ...state.streamingByThread };
      delete next[threadId];
      return { streamingByThread: next };
    }),

  pushToast: (toast) =>
    set((state) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setTimeout(() => {
        useAppStore.getState().dismissToast(id);
      }, 4500);
      return { toasts: [...state.toasts.slice(-3), { ...toast, id }] };
    }),

  dismissToast: (id) =>
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    })),
}));
