import { useEffect } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { MotionConfig } from "motion/react";
import { AppShell } from "./components/layout/AppShell";
import { AiStudioView } from "./features/ai/AiStudioView";
import { AgentsView } from "./features/agents/AgentsView";
import { DashboardView } from "./features/dashboard/DashboardView";
import { GitView } from "./features/git/GitView";
import { PlanView } from "./features/planning/PlanView";
import { ReleasesView } from "./features/releases/ReleasesView";
import { SecurityAuditView } from "./features/security/SecurityAuditView";
import { SettingsView } from "./features/settings/SettingsView";
import { VerificationView } from "./features/verification/VerificationView";
import { WorkflowsView } from "./features/workflows/WorkflowsView";
import { WorkspaceView } from "./features/workspace/WorkspaceView";
import { api } from "./lib/tauri";
import { applyThemeAttributes, useAppStore } from "./stores/appStore";
import type { NavSection, ThemeMode } from "./types/domain";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 3000,
      refetchOnWindowFocus: false,
    },
  },
});

function ShipfastAppInner() {
  const activeSection = useAppStore((s) => s.activeSection);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const setActiveProjectId = useAppStore((s) => s.setActiveProjectId);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const setTheme = useAppStore((s) => s.setTheme);
  const setReducedTransparency = useAppStore((s) => s.setReducedTransparency);
  const setReducedMotion = useAppStore((s) => s.setReducedMotion);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const reducedMotion = useAppStore((s) => s.reducedMotion);

  const { data: settings } = useQuery({
    queryKey: ["app-settings"],
    queryFn: () => api.getSettings(),
    retry: false,
  });

  const { data: projects = [], isLoading: loadingProjects } = useQuery({
    queryKey: ["projects"],
    queryFn: () => api.listProjects(),
    retry: false,
  });

  // Restore saved state on startup
  useEffect(() => {
    if (!settings) return;
    const t = (settings.theme as ThemeMode) || "midnight";
    setTheme(t);
    setReducedTransparency(settings.reducedTransparency);
    setReducedMotion(settings.reducedMotion);
    setSidebarCollapsed(settings.sidebarCollapsed);
    applyThemeAttributes(t, settings.reducedTransparency, settings.reducedMotion);
    if (settings.lastProjectId && !activeProjectId) {
      setActiveProjectId(settings.lastProjectId);
    }
    if (settings.lastActiveTab) {
      setActiveSection(settings.lastActiveTab as NavSection);
    }
  }, [settings]);

  // Persist active tab & sidebar state back to SQLite when changed
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  useEffect(() => {
    if (!settings) return;
    if (
      settings.lastActiveTab === activeSection &&
      settings.sidebarCollapsed === sidebarCollapsed
    ) {
      return;
    }
    api
      .saveSettings({
        ...settings,
        lastActiveTab: activeSection,
        sidebarCollapsed,
      })
      .catch(() => {});
  }, [activeSection, sidebarCollapsed, settings]);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  useEffect(() => {
    if (!activeProjectId && projects[0]) {
      setActiveProjectId(projects[0].id);
    }
  }, [activeProjectId, projects, setActiveProjectId]);

  useEffect(() => {
    if (settings?.autoIndexProjects && activeProject && activeProject.fileCount === 0 && !activeProject.indexedAt) {
      api
        .indexProjectFiles(activeProject.id)
        .then(() => queryClient.invalidateQueries({ queryKey: ["projects"] }))
        .catch(() => {});
    }
  }, [settings?.autoIndexProjects, activeProject]);

  const renderNonWorkspaceSection = () => {
    switch (activeSection) {
      case "dashboard":
        return (
          <DashboardView
            projects={projects}
            activeProject={activeProject}
            loadingProjects={loadingProjects}
          />
        );
      case "ai":
        return <AiStudioView project={activeProject} />;
      case "planning":
        return <PlanView project={activeProject} />;
      case "agents":
        return <AgentsView project={activeProject} />;
      case "verification":
        return <VerificationView project={activeProject} />;
      case "git":
        return <GitView project={activeProject} />;
      case "workflows":
        return <WorkflowsView project={activeProject} />;
      case "releases":
        return <ReleasesView project={activeProject} />;
      case "security":
        return <SecurityAuditView />;
      case "settings":
        return <SettingsView />;
      default:
        return (
          <DashboardView
            projects={projects}
            activeProject={activeProject}
            loadingProjects={loadingProjects}
          />
        );
    }
  };

  return (
    <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
      <AppShell activeProject={activeProject} projects={projects}>
        {/* Keep WorkspaceView mounted so PTY shells & Monaco editor state persist across tab switches */}
        <div
          className={
            activeSection === "workspace"
              ? "flex-1 flex flex-col min-h-0 overflow-hidden"
              : "hidden"
          }
        >
          <WorkspaceView project={activeProject} />
        </div>
        {activeSection !== "workspace" && renderNonWorkspaceSection()}
      </AppShell>
    </MotionConfig>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ShipfastAppInner />
    </QueryClientProvider>
  );
}

export default App;
