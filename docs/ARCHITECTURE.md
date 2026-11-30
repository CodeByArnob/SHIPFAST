# SHIPFAST — System Architecture

## 1. High-Level Topology

```
+-------------------------------------------------------------------+
|                     React 19 + TypeScript UI                      |
|  Liquid Glass Design System | Monaco | xterm.js | React Flow      |
|  Zustand (UI/Streaming State) + TanStack Query (IPC Data Cache)   |
+-------------------------------------------------------------------+
                                  |
                      Tauri 2 Typed IPC & Events
                                  |
+-------------------------------------------------------------------+
|                        Rust Native Core                           |
|  +--------------+  +--------------+  +-------------------------+  |
|  | Security &   |  | SQLite Store |  | OS Keyring (Secrets)    |  |
|  | Policy Guard |  | (WAL + FTS)  |  | Windows/macOS/Linux     |  |
|  +--------------+  +--------------+  +-------------------------+  |
|  +--------------+  +--------------+  +-------------------------+  |
|  | Project &    |  | Native Git   |  | PTY & Process Runner    |  |
|  | Indexer      |  | Integration  |  | (portable-pty + Tokio)  |  |
|  +--------------+  +--------------+  +-------------------------+  |
|  +--------------+  +--------------+  +-------------------------+  |
|  | Modular AI   |  | Multi-Agent  |  | Verification, Workflows |  |
|  | Providers    |  | Engine       |  | & Release Engine        |  |
|  +--------------+  +--------------+  +-------------------------+  |
+-------------------------------------------------------------------+
```

## 2. Backend Module Layout (`src-tauri/src/`)
- `lib.rs` / `main.rs`: Tauri builder, managed `AppState`, command registration, crash-recovery initialization.
- `error.rs`: `AppError` enum serializing cleanly to `{ code, message, details }`.
- `db/`: SQLite connection pool/mutex, idempotent versioned schema migrations, and domain repositories (`projects`, `settings`, `plans`, `chat`, `agents`, `verification`, `workflows`, `releases`, `audit`).
- `security/`:
  - `secrets.rs`: OS keyring abstraction + secret redaction engine.
  - `policy.rs`: Command & tool risk classifier, path confinement (`canonicalize` + prefix check), approval policy evaluation.
  - `audit.rs`: Structured audit event writer.
- `projects/`: Directory opener, project scaffolding, framework/toolchain detector, `.gitignore`-respecting tree & search indexer, safe file read/write/create/delete/rename.
- `terminal/`: `portable-pty` session registry, streaming reader tasks emitting `terminal:output` and `terminal:exit`, resize and kill handlers.
- `git/`: Native `git` CLI executor with argument-array invocation (no shell interpolation), porcelain v2 parser, unified diff parser, branch/stash/commit/pull/push/conflict operations.
- `ai/`: `AiProvider` trait + implementations (`openai_compat`, `anthropic`, `gemini`, `ollama`), SSE/NDJSON stream parser, context builder with untrusted-content markers & secret redaction.
- `plans/`: Specification/architecture/milestone/task CRUD, revision snapshots, and structural JSON diff engine.
- `agents/`: Role definitions (Planner, Developer, QA, Reviewer, Security, Documentation), tool registry, async execution runtime, approval channel synchronization, file checkpoints, pause/resume/cancel/retry, crash recovery.
- `verification/`: Command auto-discovery, process runner with timeout & output capture, diagnostic parser (TS, ESLint, Cargo, Vitest, Pytest), static security analyzer, evidence-verified report generator.
- `workflows/`: DAG validator, conditional graph traversal engine, node runners (Trigger, Agent, Command, Verification, Condition, Approval), retry backoff, execution persistence.
- `releases/`: Version bump engine, Git log changelog synthesizer, release readiness checks, SHA-256 artifact hashing, GitHub draft integration (`gh` / GitHub REST API with explicit approval).

## 3. Frontend Module Layout (`src/`)
- `styles/`: `tokens.css`, `liquid-glass.css`, `index.css` (theme variables & utility surfaces).
- `types/`: Strict TypeScript interfaces mirroring all Rust IPC payloads and events.
- `lib/`: `tauri.ts` (typed invoke/listen wrapper), formatting & diagnostic utilities.
- `stores/`: Zustand stores (`appStore.ts`, `workspaceStore.ts`, `agentStore.ts`, `settingsStore.ts`).
- `components/ui/`: Liquid Glass primitives (`GlassPanel`, `Button`, `Badge`, `Input`, `Select`, `Modal`, `EmptyState`, `Skeleton`, `Tabs`, `Toast`, `CommandPalette`).
- `components/layout/`: App shell, titlebar, sidebar navigation, approval drawer, status bar.
- `features/`:
  - `dashboard/`: Overview, recent projects, health metrics, quick actions.
  - `workspace/`: File explorer, Monaco multi-tab editor, integrated xterm.js PTY terminal, project indexer search.
  - `ai/`: Provider configurator, connection tester, streaming chat, file context picker.
  - `planning/`: Spec & architecture editor, milestone/task dependency manager, plan revision history & diff viewer.
  - `agents/`: Multi-agent launcher, live execution timeline, tool call stream, checkpoint browser, approval modal.
  - `verification/`: Auto-detected & custom checks, live output, diagnostic jump-to-file, static security findings, evidence report.
  - `git/`: Status, staged/unstaged unified diff viewer, branch switcher, commit/push/pull/stash, conflict inspector.
  - `workflows/`: React Flow visual canvas, node palette, node inspector, run history & live log viewer.
  - `releases/`: Version manager, changelog editor, verification gate, artifact SHA-256 table, approval-gated GitHub draft publisher.
  - `security/`: Audit trail viewer, approval policy rules, active redaction coverage.
  - `settings/`: Theme (`Midnight Glass`, `Daylight Glass`, `High Contrast`), reduced transparency, reduced motion, AI providers, security defaults.

## 4. Security Architecture Notes
- **Untrusted Input Isolation**: Files, Git diffs, terminal output, and repository instructions (`AGENTS.md`, `README.md`, comments) are wrapped in explicit `<untrusted_workspace_content>` boundaries before being passed to AI models. Prompt injection detection is treated strictly as defense-in-depth telemetry, **never** as a security guarantee; enforcement rests exclusively on Rust-side path confinement, command risk classification, and human approval gates.
- **No Shell Interpolation for Core Ops**: Git commands, verification checks, and file operations invoke binaries directly with `Command::arg` arrays or pure Rust std/crate APIs, eliminating shell injection vectors.
- **Zero Plaintext Secrets in DB**: API keys and tokens live in the OS Credential Manager (`keyring`). SQLite stores only provider metadata and credential key references.
