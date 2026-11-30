# Changelog

All notable changes to **SHIPFAST** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-30

### Added
- **Desktop Foundation**: Tauri 2 + Rust native core + React 19 + TypeScript + Tailwind CSS v4 application shell with SQLite WAL persistence, startup crash recovery, and state restoration.
- **Liquid Glass Design System**: Deep `Midnight Glass` dark theme, high-contrast `Daylight Glass` light theme, WCAG AAA `High Contrast` mode, `Reduced Transparency`, and `Reduced Motion` settings.
- **Workspace & PTY Terminal**: Open local folders, scaffold starter templates (`vite-react-ts`, `rust-bin`, `node-ts`, `python-pkg`, `blank`), clone Git repositories, automatic framework/toolchain detection, `.gitignore`-aware file indexing, full-text search, file/folder creation, rename, and deletion, Monaco multi-tab editor with jump-to-line, and persistent multi-tab PTY terminal (`portable-pty` + `xterm.js`).
- **Modular BYO AI Studio**: Support for OpenAI, Anthropic, Google Gemini, Ollama (local), and OpenAI-compatible endpoints with OS keyring credential storage, live connection testing, model discovery, SSE/NDJSON streaming, Markdown/code rendering, and pinned workspace context.
- **Planning & Revisions**: Editable specification and architecture Markdown with preview, milestones, dependency-linked tasks, acceptance criteria, AI plan generation and revision, immutable revision history, and structural plan diffs.
- **Autonomous Multi-Agent Runtime**: `Planner`, `Developer`, `QA`, `Reviewer`, `Security`, and `Documentation` roles executing scoped workspace tools with pre-edit file checkpoints, 1-click rollback, pause/resume/cancel/retry, and explicit policy approval gates.
- **Verification & Static Security**: Real execution of tests, builds, linters, and typecheckers, compiler/linter diagnostic parsing, built-in static security scanner (secrets, private keys, dynamic code execution, tracked `.env` files, cleartext non-local HTTP URLs), and evidence-linked Markdown verification reports.
- **Native Git Control**: `porcelain=v2` status, staged/unstaged unified diffs, staging/unstaging, commits, branch management and safe deletion (`-d`), annotated tags, stashes, fast-forward pulls, safe pushes, authorized `--force-with-lease`, and conflict detection.
- **Visual Workflows**: Interactive React Flow DAG editor with drag-to-connect ports, conditional edge transitions, 3 built-in templates, topological auto-layout, per-node retries, approval gates, and live execution logs.
- **Release Engineering**: Semantic version management, Git log changelog generation, release readiness checks, SHA-256 artifact hashing, exportable release notes and checksums, and explicit approval-gated GitHub release drafting/publishing via `gh`.
- **Security & Audit**: Canonical project-root path confinement, chained command risk classification, secret redaction, untrusted-content framing, configurable approval policies, and persistent SQLite audit ledger.
