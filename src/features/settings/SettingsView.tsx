import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, KeyRound, Plus, Shield, Sparkles, Trash2, Wifi } from "lucide-react";
import { humanizeToken } from "../../lib/format";
import { api } from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type {
  AiProviderConfig,
  ProviderKind,
  ProviderTestResult,
  SecurityPolicyConfig,
  ThemeMode,
} from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { GlassPanel } from "../../components/ui/GlassPanel";
import { Input, Select } from "../../components/ui/Input";

const DEFAULT_URLS: Record<ProviderKind, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  gemini: "https://generativelanguage.googleapis.com",
  ollama: "http://localhost:11434",
  openai_compatible: "https://openrouter.ai/api/v1",
};

const DEFAULT_MODELS: Record<ProviderKind, string> = {
  openai: "gpt-4.1",
  anthropic: "claude-sonnet-4-20250514",
  gemini: "gemini-2.5-flash",
  ollama: "qwen2.5-coder:14b",
  openai_compatible: "openai/gpt-4.1",
};

export function SettingsView() {
  const qc = useQueryClient();
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const reducedTransparency = useAppStore((s) => s.reducedTransparency);
  const setReducedTransparency = useAppStore((s) => s.setReducedTransparency);
  const reducedMotion = useAppStore((s) => s.reducedMotion);
  const setReducedMotion = useAppStore((s) => s.setReducedMotion);
  const pushToast = useAppStore((s) => s.pushToast);

  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [provName, setProvName] = useState("OpenAI");
  const [provKind, setProvKind] = useState<ProviderKind>("openai");
  const [provUrl, setProvUrl] = useState(DEFAULT_URLS.openai);
  const [provModel, setProvModel] = useState(DEFAULT_MODELS.openai);
  const [provKey, setProvKey] = useState("");
  const [provDefault, setProvDefault] = useState(true);
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});

  const { data: providers = [] } = useQuery({
    queryKey: ["ai-providers"],
    queryFn: () => api.listAiProviders(),
    retry: false,
  });

  const { data: policy } = useQuery({
    queryKey: ["security-policy", activeProjectId],
    queryFn: () => api.getSecurityPolicy(activeProjectId),
    retry: false,
  });

  const [policyDraft, setPolicyDraft] = useState<SecurityPolicyConfig | null>(null);
  useEffect(() => {
    if (policy) setPolicyDraft(policy);
  }, [policy]);

  const persistAppearance = async (
    nextTheme: ThemeMode,
    nextReducedTrans: boolean,
    nextReducedMotion: boolean
  ) => {
    setTheme(nextTheme);
    setReducedTransparency(nextReducedTrans);
    setReducedMotion(nextReducedMotion);
    try {
      const current = await api.getSettings();
      await api.saveSettings({
        ...current,
        theme: nextTheme,
        reducedTransparency: nextReducedTrans,
        reducedMotion: nextReducedMotion,
      });
    } catch {
      // ignore outside Tauri
    }
  };

  const saveProviderMut = useMutation({
    mutationFn: () =>
      api.saveAiProvider({
        id: editingId,
        name: provName,
        kind: provKind,
        baseUrl: provUrl,
        defaultModel: provModel,
        apiKey: provKey || undefined,
        isDefault: provDefault,
        enabled: true,
      }),
    onSuccess: (saved) => {
      setEditingId(undefined);
      setProvKey("");
      qc.invalidateQueries({ queryKey: ["ai-providers"] });
      pushToast({
        title: "AI Provider Saved",
        message: `${saved.name} (${saved.kind}) stored securely`,
        tone: "success",
      });
    },
    onError: (err) =>
      pushToast({ title: "Failed to save provider", message: String(err), tone: "danger" }),
  });

  const testProviderMut = useMutation({
    mutationFn: (id: string) => api.testAiProvider(id),
    onSuccess: (res, id) => {
      setTestResults((prev) => ({ ...prev, [id]: res }));
      qc.invalidateQueries({ queryKey: ["ai-providers"] });
      pushToast({
        title: res.ok ? "Connection Verified" : "Connection Failed",
        message: `${res.message} (${res.latencyMs}ms)`,
        tone: res.ok ? "success" : "danger",
      });
    },
    onError: (err) =>
      pushToast({ title: "Provider test failed", message: String(err), tone: "danger" }),
  });

  const deleteProviderMut = useMutation({
    mutationFn: (id: string) => api.deleteAiProvider(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ai-providers"] }),
  });

  const savePolicyMut = useMutation({
    mutationFn: (cfg: SecurityPolicyConfig) => api.saveSecurityPolicy(cfg),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["security-policy"] });
      pushToast({ title: "Security Policy Updated", tone: "success" });
    },
    onError: (err) =>
      pushToast({ title: "Policy update failed", message: String(err), tone: "danger" }),
  });

  const loadForEdit = (p: AiProviderConfig) => {
    setEditingId(p.id);
    setProvName(p.name);
    setProvKind(p.kind);
    setProvUrl(p.baseUrl);
    setProvModel(p.defaultModel);
    setProvDefault(p.isDefault);
    setProvKey("");
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Settings & Providers</h1>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Configure Liquid Glass themes, accessibility preferences, BYO AI providers in OS Keyring, and execution policies.
        </p>
      </div>

      {/* Appearance & Accessibility */}
      <GlassPanel variant="elevated" className="space-y-4">
        <h2 className="text-sm font-semibold">Appearance & Accessibility</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(
            [
              {
                id: "midnight",
                name: "Midnight Glass",
                desc: "Deep dark obsidian canvas with soft indigo ambient glass",
              },
              {
                id: "daylight",
                name: "Daylight Glass",
                desc: "High-contrast frosted alabaster surfaces for bright spaces",
              },
              {
                id: "high-contrast",
                name: "High Contrast (AAA)",
                desc: "Crisp opaque surfaces, sharp borders, and high-visibility focus rings",
              },
            ] as const
          ).map((t) => {
            const active = theme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => persistAppearance(t.id, reducedTransparency, reducedMotion)}
                className={`p-3.5 rounded-[var(--radius-md)] border text-left transition-all cursor-pointer focus-ring ${
                  active
                    ? "bg-[var(--surface-active)] border-[var(--accent-indigo)]"
                    : "bg-[var(--surface-glass-1)] border-[var(--border-subtle)] hover:border-[var(--border-glass)]"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">{t.name}</span>
                  {active && <Badge tone="accent">Active</Badge>}
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-1">{t.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-6 pt-2">
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={reducedTransparency}
              onChange={(e) => persistAppearance(theme, e.target.checked, reducedMotion)}
              className="accent-[var(--accent-indigo)]"
            />
            Reduced Transparency (solid layered surfaces, disable backdrop blur)
          </label>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={reducedMotion}
              onChange={(e) => persistAppearance(theme, reducedTransparency, e.target.checked)}
              className="accent-[var(--accent-indigo)]"
            />
            Reduced Motion (disable spring transitions)
          </label>
        </div>
      </GlassPanel>

      {/* AI Providers */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <GlassPanel variant="elevated" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--accent-indigo)]" />
              <h2 className="text-sm font-semibold">
                {editingId ? "Edit AI Provider" : "Add AI Provider"}
              </h2>
            </div>
            <Badge tone="success" dot>
              OS Keyring Storage
            </Badge>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            API keys are stored directly in your operating system credential vault — never in SQLite or project files. Use Ollama for local zero-key inference.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Provider Type
              </label>
              <Select
                value={provKind}
                onChange={(e) => {
                  const k = e.target.value as ProviderKind;
                  setProvKind(k);
                  setProvUrl(DEFAULT_URLS[k]);
                  setProvModel(DEFAULT_MODELS[k]);
                  if (!editingId) {
                    setProvName(
                      k === "openai"
                        ? "OpenAI"
                        : k === "anthropic"
                        ? "Anthropic Claude"
                        : k === "gemini"
                        ? "Google Gemini"
                        : k === "ollama"
                        ? "Local Ollama"
                        : "OpenAI-Compatible"
                    );
                  }
                }}
              >
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="gemini">Google Gemini</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="openai_compatible">OpenAI-Compatible (OpenRouter/Groq/Custom)</option>
              </Select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Display Name
              </label>
              <Input value={provName} onChange={(e) => setProvName(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Base URL
              </label>
              <Input mono value={provUrl} onChange={(e) => setProvUrl(e.target.value)} />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Default Model ID
              </label>
              <Input mono value={provModel} onChange={(e) => setProvModel(e.target.value)} />
            </div>
          </div>

          {provKind !== "ollama" && (
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                API Key {editingId ? "(leave blank to keep existing keyring secret)" : ""}
              </label>
              <Input
                type="password"
                mono
                placeholder="Paste your provider API key..."
                value={provKey}
                onChange={(e) => setProvKey(e.target.value)}
              />
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={provDefault}
                onChange={(e) => setProvDefault(e.target.checked)}
                className="accent-[var(--accent-indigo)]"
              />
              Set as default provider
            </label>
            <div className="flex gap-2">
              {editingId && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEditingId(undefined);
                    setProvKey("");
                  }}
                >
                  Cancel Edit
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                loading={saveProviderMut.isPending}
                icon={<Plus className="w-3.5 h-3.5" />}
                onClick={() => saveProviderMut.mutate()}
              >
                {editingId ? "Update Provider" : "Save Provider"}
              </Button>
            </div>
          </div>
        </GlassPanel>

        <GlassPanel variant="elevated" className="space-y-4">
          <h2 className="text-sm font-semibold">Configured Providers ({providers.length})</h2>
          {providers.length === 0 ? (
            <div className="p-6 rounded-[var(--radius-md)] border border-dashed border-[var(--border-subtle)] text-center text-xs text-[var(--text-muted)]">
              No providers configured yet. Add OpenAI, Anthropic, Gemini, or local Ollama on the left.
            </div>
          ) : (
            <div className="space-y-2.5">
              {providers.map((p) => {
                const testRes = testResults[p.id];
                return (
                  <div
                    key={p.id}
                    className="p-3 rounded-[var(--radius-md)] bg-[var(--surface-glass-1)] border border-[var(--border-subtle)] space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold">{p.name}</span>
                        <Badge tone="accent">{humanizeToken(p.kind)}</Badge>
                        {p.isDefault && <Badge tone="success">Default</Badge>}
                        {p.kind !== "ollama" && (
                          <Badge tone={p.hasApiKey ? "success" : "warning"}>
                            <KeyRound className="w-2.5 h-2.5" />
                            {p.hasApiKey ? "Key Stored" : "Missing Key"}
                          </Badge>
                        )}
                        {p.lastTestStatus === "connected" && (
                          <Badge tone="success" dot>
                            Connected
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          size="xs"
                          variant="secondary"
                          loading={testProviderMut.isPending}
                          icon={<Wifi className="w-3 h-3" />}
                          onClick={() => testProviderMut.mutate(p.id)}
                        >
                          Test
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => loadForEdit(p)}>
                          Edit
                        </Button>
                        <button
                          type="button"
                          onClick={() => deleteProviderMut.mutate(p.id)}
                          aria-label={`Delete provider ${p.name}`}
                          className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="text-[11px] font-mono text-[var(--text-muted)] flex flex-wrap gap-3">
                      <span>model: {p.defaultModel}</span>
                      <span>url: {p.baseUrl}</span>
                    </div>

                    {testRes && (
                      <div
                        className={`p-2 rounded-[var(--radius-xs)] text-[11px] ${
                          testRes.ok
                            ? "bg-[var(--status-success-soft)] text-[var(--status-success)]"
                            : "bg-[var(--status-danger-soft)] text-[var(--status-danger)]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1 font-medium">
                            <CheckCircle2 className="w-3 h-3" />
                            {testRes.message}
                          </span>
                          <span className="tabular-nums">{testRes.latencyMs}ms</span>
                        </div>
                        {testRes.models.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {testRes.models.slice(0, 8).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => {
                                  loadForEdit(p);
                                  setProvModel(m);
                                }}
                                className="px-1.5 py-0.5 rounded bg-[var(--surface-code)] border border-[var(--border-subtle)] font-mono text-[10px] hover:underline cursor-pointer"
                              >
                                {m}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Security Policy Controls */}
      {policyDraft && (
        <GlassPanel variant="elevated" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[var(--accent-indigo)]" />
              <div>
                <h2 className="text-sm font-semibold">
                  Execution Approval Policy ({activeProjectId ? "Project Scoped" : "Global Default"})
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Dangerous commands, force-push, and public release publishing always enforce human approval or denial.
                </p>
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              loading={savePolicyMut.isPending}
              onClick={() => savePolicyMut.mutate(policyDraft)}
            >
              Save Policy
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {(
              [
                { key: "allowFileWrite", label: "Agent File Writes", allowAuto: true },
                { key: "allowSafeCommands", label: "Safe Read/Test Commands", allowAuto: true },
                { key: "allowModerateCommands", label: "Moderate Commands", allowAuto: true },
                { key: "allowDangerousCommands", label: "Dangerous Commands", allowAuto: false },
                { key: "allowGitPush", label: "Git Push Operations", allowAuto: false },
                { key: "allowReleasePublish", label: "GitHub Release Publish", allowAuto: false },
              ] as const
            ).map((field) => (
              <div key={field.key}>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  {field.label}
                </label>
                <Select
                  value={policyDraft[field.key]}
                  onChange={(e) =>
                    setPolicyDraft({
                      ...policyDraft,
                      [field.key]: e.target.value,
                    })
                  }
                >
                  {field.allowAuto && <option value="auto">Auto Allow (Scoped)</option>}
                  <option value="ask">Ask for Explicit Approval</option>
                  <option value="deny">Always Deny</option>
                </Select>
              </div>
            ))}
          </div>
        </GlassPanel>
      )}
    </div>
  );
}
