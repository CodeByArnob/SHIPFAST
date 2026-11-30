# SHIPFAST — Product Specification

## 1. Mission & Philosophy
**Plan intelligently. Build autonomously. Verify everything. Ship confidently.**

SHIPFAST is an open-source, local-first, AI-native software engineering and delivery desktop application built on **Tauri 2**, **Rust**, **React 19**, **TypeScript**, and **SQLite**. It enables software engineers to manage real local repositories from initial architecture and specification through multi-agent implementation, evidence-backed verification, safe Git operations, visual workflow automation, and approval-gated releases.

## 2. Core Principles
1. **Real Execution Only**: No mocked verification passes, no fabricated diffs, and no hardcoded developer API keys.
2. **User Sovereignty & Safety**: Dangerous shell commands, force pushes, and external releases require explicit approval according to configurable project risk policies.
3. **Local-First Persistence**: All workspace state, specifications, plan revisions, chat histories, agent checkpoints, verification reports, workflows, and security audit logs reside in local SQLite (`shipfast.db`) alongside OS-native credential storage.
4. **Liquid Glass Productivity UI**: Apple iOS 26 Liquid Glass aesthetics adapted for high-density desktop engineering — deep midnight dark, readable daylight light, accessible high-contrast, and reduced-transparency modes.

## 3. Functional Scope (Phases 1–9)
- **Phase 1 — Foundation**: Desktop shell, Liquid Glass design system, themes & accessibility settings, SQLite persistence, crash/state restoration.
- **Phase 2 — Projects**: Open local folder, scaffold new project, clone Git repository, automatic framework/toolchain detection, file explorer, Monaco code editor, integrated PTY terminal (`xterm.js` + `portable-pty`), `.gitignore`-aware local file & symbol indexing.
- **Phase 3 — AI Providers**: Modular provider abstraction (OpenAI, Anthropic, Google Gemini, Ollama local, custom OpenAI-compatible endpoints), OS keyring credential storage, live connection testing, model discovery/selection, SSE streaming chat, project/file context attachment, persistent threads.
- **Phase 4 — Planning**: Project specification, architecture plan, milestones, tasks with dependency graph, acceptance criteria, editable UI, AI-assisted plan generation, immutable revision snapshots, and structured revision diff viewer.
- **Phase 5 — Multi-Agent Engine**: Specialized agents (`Planner`, `Developer`, `QA`, `Reviewer`, `Security`, `Documentation`) powered by an async Rust execution loop, tool registry (`list_files`, `search_code`, `read_file`, `write_file`, `edit_file`, `run_command`, `git_status`, `git_diff`, `run_verification`, `update_plan_task`), approval gates, file-level checkpoints, pause/resume/cancel/retry, and startup crash recovery.
- **Phase 6 — Verification**: Real execution of test suites, builds, linters, typecheckers, static security analyzer, structured diagnostics parsing, and evidence-linked verification reports.
- **Phase 7 — Git Integration**: Native Git status (`porcelain=v2`), staged/unstaged/file unified diffs, branch listing/create/checkout, staging/unstaging, commit, pull, push (force-push protected), stash management, and merge conflict detection.
- **Phase 8 — Visual Workflows**: React Flow DAG editor supporting `Trigger`, `Agent`, `Command`, `Verification`, `Condition`, and `Approval` nodes, per-node retry policies, branching edges, live execution engine, and persisted logs.
- **Phase 9 — Releases**: Version management (`package.json`, `Cargo.toml`, `tauri.conf.json`, `pyproject.toml`), Git commit-based changelog generation, release verification gate, SHA-256 artifact collection, GitHub release draft creation, and explicit approval-gated publishing.

## 4. Security & Trust Boundaries
- Project-root canonical path confinement preventing directory traversal and symlink escapes.
- Configurable approval policies (`Safe`, `Moderate`, `Dangerous`, `Forbidden`) across tools and shell commands.
- OS Credential Manager storage via `keyring` (never storing raw secrets in SQLite or project files).
- Real-time secret redaction across logs, prompts, terminal transcripts, and verification reports.
- Explicit untrusted-content boundary markers separating system policy from repository files, web content, and command output.
- Immutable `audit_logs` ledger capturing every tool invocation, approval decision, and release action.
