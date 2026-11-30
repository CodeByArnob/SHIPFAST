import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  FileText,
  MessageSquarePlus,
  Send,
  Settings,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { humanizeToken } from "../../lib/format";
import {
  api,
  subscribeEvent,
  type TauriStreamDeltaEvent,
  type TauriStreamDoneEvent,
  type TauriStreamErrorEvent,
} from "../../lib/tauri";
import { useAppStore } from "../../stores/appStore";
import type { FileNode, Project } from "../../types/domain";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Input, Select, Textarea } from "../../components/ui/Input";
import { MarkdownView } from "../../components/ui/MarkdownView";
import { Modal } from "../../components/ui/Modal";

export function AiStudioView({ project }: { project: Project | null }) {
  const qc = useQueryClient();
  const contextFiles = useAppStore((s) => s.contextFiles);
  const toggleContextFile = useAppStore((s) => s.toggleContextFile);
  const setContextFiles = useAppStore((s) => s.setContextFiles);
  const streamingByThread = useAppStore((s) => s.streamingByThread);
  const appendStreamDelta = useAppStore((s) => s.appendStreamDelta);
  const clearStreamBuffer = useAppStore((s) => s.clearStreamBuffer);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [prompt, setPrompt] = useState("");
  const [modePreset, setModePreset] = useState("architect");
  const [contextModal, setContextModal] = useState(false);
  const [contextFilter, setContextFilter] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const { data: providers = [] } = useQuery({
    queryKey: ["ai-providers"],
    queryFn: () => api.listAiProviders(),
    retry: false,
  });

  const { data: threads = [] } = useQuery({
    queryKey: ["chat-threads", project?.id ?? null],
    queryFn: () => api.listChatThreads(project?.id ?? null),
    retry: false,
  });

  const { data: messages = [] } = useQuery({
    queryKey: ["chat-messages", activeThreadId],
    queryFn: () => api.listChatMessages(activeThreadId!),
    enabled: Boolean(activeThreadId),
    retry: false,
  });

  const { data: tree = [] } = useQuery({
    queryKey: ["file-tree", project?.id],
    queryFn: () => api.getFileTree(project!.id),
    enabled: Boolean(project?.id && contextModal),
    retry: false,
  });

  useEffect(() => {
    if (!selectedProviderId && providers.length > 0) {
      const def = providers.find((p) => p.isDefault) ?? providers[0]!;
      setSelectedProviderId(def.id);
      setSelectedModel(def.defaultModel);
    }
  }, [providers, selectedProviderId]);

  useEffect(() => {
    if (threads.length > 0 && !threads.some((t) => t.id === activeThreadId)) {
      setActiveThreadId(threads[0]!.id);
    }
  }, [threads, activeThreadId]);

  useEffect(() => {
    let unsubDelta: (() => void) | undefined;
    let unsubDone: (() => void) | undefined;
    let unsubErr: (() => void) | undefined;

    (async () => {
      unsubDelta = await subscribeEvent<TauriStreamDeltaEvent>("ai:stream-delta", (ev) => {
        appendStreamDelta(ev.threadId, ev.delta);
      });
      unsubDone = await subscribeEvent<TauriStreamDoneEvent>("ai:stream-done", (ev) => {
        clearStreamBuffer(ev.threadId);
        qc.invalidateQueries({ queryKey: ["chat-messages", ev.threadId] });
      });
      unsubErr = await subscribeEvent<TauriStreamErrorEvent>("ai:stream-error", (ev) => {
        clearStreamBuffer(ev.threadId);
        pushToast({ title: "AI Stream Error", message: ev.error, tone: "danger" });
      });
    })();

    return () => {
      unsubDelta?.();
      unsubDone?.();
      unsubErr?.();
    };
  }, [appendStreamDelta, clearStreamBuffer, pushToast, qc]);

  const streamingContent = activeThreadId ? streamingByThread[activeThreadId] ?? "" : "";

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, streamingContent]);

  const createThreadMut = useMutation({
    mutationFn: () =>
      api.createChatThread({
        projectId: project?.id ?? null,
        title: project ? `${project.name} Session` : "Architecture Discussion",
        providerId: selectedProviderId || null,
        model: selectedModel || null,
        contextFiles,
      }),
    onSuccess: (thread) => {
      qc.invalidateQueries({ queryKey: ["chat-threads", project?.id ?? null] });
      setActiveThreadId(thread.id);
    },
  });

  const deleteThreadMut = useMutation({
    mutationFn: (id: string) => api.deleteChatThread(id),
    onSuccess: () => {
      setActiveThreadId(null);
      qc.invalidateQueries({ queryKey: ["chat-threads", project?.id ?? null] });
    },
  });

  const sendMut = useMutation({
    mutationFn: async (text: string) => {
      let tid = activeThreadId;
      if (!tid) {
        const created = await api.createChatThread({
          projectId: project?.id ?? null,
          title: text.slice(0, 42),
          providerId: selectedProviderId || null,
          model: selectedModel || null,
          contextFiles,
        });
        tid = created.id;
        setActiveThreadId(tid);
        qc.invalidateQueries({ queryKey: ["chat-threads", project?.id ?? null] });
      }
      const modePrefix =
        modePreset === "debugger"
          ? "[Debugger Mode: Identify root causes, verify edge cases, and cite exact lines]\n\n"
          : modePreset === "review"
          ? "[Code Review Mode: Check correctness, security, maintainability, and missing tests]\n\n"
          : modePreset === "refactor"
          ? "[Refactor Mode: Eliminate duplication and simplify abstractions while preserving behavior]\n\n"
          : modePreset === "security"
          ? "[Security Audit Mode: Inspect trust boundaries, secrets handling, and command safety]\n\n"
          : "";
      return api.sendChatMessage({
        threadId: tid,
        content: `${modePrefix}${text}`,
        providerId: selectedProviderId,
        model: selectedModel,
        contextFiles,
      });
    },
    onSuccess: () => {
      setPrompt("");
      qc.invalidateQueries({ queryKey: ["chat-messages", activeThreadId] });
      qc.invalidateQueries({ queryKey: ["chat-threads", project?.id ?? null] });
    },
    onError: (err) =>
      pushToast({ title: "AI request failed", message: String(err), tone: "danger" }),
  });

  const flatFiles = flattenFileNodes(tree).slice(0, 200);

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Threads Sidebar */}
      <aside className="w-64 shrink-0 border-r border-[var(--border-subtle)] glass-surface flex flex-col min-h-0">
        <div className="p-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <span className="text-xs font-semibold">Chat Threads</span>
          <Button
            size="xs"
            variant="secondary"
            icon={<MessageSquarePlus className="w-3.5 h-3.5" />}
            onClick={() => createThreadMut.mutate()}
          >
            New
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {threads.length === 0 ? (
            <div className="px-2 py-6 text-center text-[11px] text-[var(--text-muted)]">
              Start a conversation below to persist history in SQLite.
            </div>
          ) : (
            threads.map((t) => (
              <div
                key={t.id}
                onClick={() => {
                  setActiveThreadId(t.id);
                  if (t.contextFiles.length > 0) setContextFiles(t.contextFiles);
                }}
                className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-[var(--radius-sm)] text-xs cursor-pointer ${
                  t.id === activeThreadId
                    ? "bg-[var(--surface-active)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                }`}
              >
                <span className="truncate">{t.title}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteThreadMut.mutate(t.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 text-[var(--text-muted)] hover:text-[var(--status-danger)]"
                  aria-label="Delete thread"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Chat Pane */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Provider & Context Toolbar */}
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] glass-surface flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            {providers.length === 0 ? (
              <Button
                size="xs"
                variant="primary"
                icon={<Settings className="w-3.5 h-3.5" />}
                onClick={() => setActiveSection("settings")}
              >
                Configure AI Provider
              </Button>
            ) : (
              <>
                <Select
                  className="w-48 py-1 text-xs"
                  value={selectedProviderId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedProviderId(id);
                    const p = providers.find((item) => item.id === id);
                    if (p) setSelectedModel(p.defaultModel);
                  }}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({humanizeToken(p.kind)})
                    </option>
                  ))}
                </Select>
                <Input
                  mono
                  className="w-48 py-1 text-xs"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  placeholder="Model ID"
                />
                <Select
                  className="w-36 py-1 text-xs"
                  value={modePreset}
                  onChange={(e) => setModePreset(e.target.value)}
                >
                  <option value="architect">Architect</option>
                  <option value="debugger">Debugger</option>
                  <option value="review">Code Review</option>
                  <option value="refactor">Refactor</option>
                  <option value="security">Security</option>
                </Select>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {project && (
              <Button
                size="xs"
                variant="secondary"
                icon={<FileText className="w-3.5 h-3.5" />}
                onClick={() => setContextModal(true)}
              >
                Context Files ({contextFiles.length})
              </Button>
            )}
          </div>
        </div>

        {/* Pinned Context Chips */}
        {contextFiles.length > 0 && (
          <div className="px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--surface-glass-1)] flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mr-1">
              Context:
            </span>
            {contextFiles.map((f) => (
              <Badge key={f} tone="accent" className="gap-1">
                <span className="font-mono">{f}</span>
                <button
                  type="button"
                  onClick={() => toggleContextFile(f)}
                  className="hover:text-[var(--text-primary)] cursor-pointer"
                  aria-label={`Remove ${f} from context`}
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </Badge>
            ))}
          </div>
        )}

        {/* Messages Stream */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.length === 0 && !streamingContent ? (
            <EmptyState
              icon={<Sparkles className="w-5 h-5" />}
              title="SHIPFAST AI Engineering Studio"
              description={
                providers.length === 0
                  ? "Add an OpenAI, Anthropic, Google Gemini, or local Ollama provider in Settings to begin streaming conversations with real project context."
                  : "Ask architectural questions, analyze modules, or attach workspace files for grounded engineering assistance."
              }
            />
          ) : (
            <>
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-3xl rounded-[var(--radius-md)] px-4 py-3 text-xs leading-relaxed ${
                      m.role === "user"
                        ? "bg-[var(--surface-active)] border border-[var(--accent-indigo)]/35 text-[var(--text-primary)] whitespace-pre-wrap"
                        : "glass-surface text-[var(--text-primary)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 mb-1.5 text-[10px] text-[var(--text-muted)]">
                      <span className="font-semibold uppercase">
                        {m.role === "user" ? "You" : `Assistant (${m.model ?? "AI"})`}
                      </span>
                      <span>{new Date(m.createdAt).toLocaleTimeString()}</span>
                    </div>
                    {m.role === "user" ? m.content : <MarkdownView content={m.content} />}
                  </div>
                </div>
              ))}
              {streamingContent && (
                <div className="flex justify-start">
                  <div className="max-w-3xl glass-surface rounded-[var(--radius-md)] px-4 py-3 text-xs leading-relaxed border border-[var(--accent-indigo)]/40">
                    <div className="text-[10px] font-semibold text-[var(--accent-indigo)] mb-1.5">
                      Streaming ({selectedModel})...
                    </div>
                    <MarkdownView content={streamingContent} />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Prompt Input */}
        <div className="p-4 border-t border-[var(--border-subtle)] glass-surface">
          <div className="flex gap-2 items-end">
            <Textarea
              rows={2}
              placeholder={
                providers.length === 0
                  ? "Configure a provider in Settings first..."
                  : "Ask SHIPFAST AI about your architecture, bugs, tests, or refactoring..."
              }
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (prompt.trim() && selectedProviderId && !sendMut.isPending) {
                    sendMut.mutate(prompt);
                  }
                }
              }}
            />
            <Button
              variant="primary"
              size="lg"
              loading={sendMut.isPending}
              disabled={!prompt.trim() || !selectedProviderId}
              icon={<Send className="w-4 h-4" />}
              onClick={() => sendMut.mutate(prompt)}
            >
              Send
            </Button>
          </div>
        </div>
      </section>

      {/* Context Files Picker Modal */}
      <Modal
        open={contextModal}
        onClose={() => setContextModal(false)}
        title="Select Project Context Files"
        subtitle="Files attached here are secret-redacted and isolated inside untrusted-content boundaries"
      >
        <div className="space-y-2.5">
          <Input
            placeholder="Filter file paths..."
            value={contextFilter}
            onChange={(e) => setContextFilter(e.target.value)}
          />
          <div className="max-h-72 overflow-y-auto space-y-1">
            {flatFiles
              .filter(
                (rel) =>
                  !contextFilter.trim() ||
                  rel.toLowerCase().includes(contextFilter.trim().toLowerCase())
              )
              .map((rel) => {
                const checked = contextFiles.includes(rel);
                return (
                  <label
                    key={rel}
                    className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-[var(--radius-xs)] hover:bg-[var(--surface-hover)] text-xs font-mono cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleContextFile(rel)}
                      className="accent-[var(--accent-indigo)]"
                    />
                    <span className="truncate">{rel}</span>
                  </label>
                );
              })}
          </div>
        </div>
      </Modal>
    </div>
  );
}

function flattenFileNodes(nodes: FileNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    if (n.isDir && n.children) {
      out.push(...flattenFileNodes(n.children));
    } else if (!n.isDir) {
      out.push(n.relativePath);
    }
  }
  return out;
}
