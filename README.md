<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="SHIPFAST Logo" width="88" height="88" />

# SHIPFAST

**Plan intelligently. Build autonomously. Verify everything. Ship confidently.**

An open-source, local-first, AI-native software engineering and delivery desktop workspace built with **Tauri 2**, **Rust**, **React 19**, **TypeScript**, and **SQLite**.

[![CI](https://github.com/CodeByArnob/SHIPFAST/actions/workflows/ci.yml/badge.svg)](https://github.com/CodeByArnob/SHIPFAST/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/CodeByArnob/SHIPFAST?display_name=tag&color=6366f1)](https://github.com/CodeByArnob/SHIPFAST/releases)
[![License: MIT](https://img.shields.io/github/license/CodeByArnob/SHIPFAST?color=10b981)](LICENSE)
![Tauri 2](https://img.shields.io/badge/Tauri-2.13-24c8db?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Native%20Core-f97316?logo=rust&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-3b82f6?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178c6?logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-Local%20Persistence-0f172a?logo=sqlite&logoColor=white)

[Project Website](https://codebyarnob.github.io/SHIPFAST/) • [Download Windows (.exe)](https://github.com/CodeByArnob/SHIPFAST/releases/latest/download/SHIPFAST-windows-x64-setup.exe) • [Features](#core-capabilities) • [Screenshots](#screenshots) • [Architecture](#architecture) • [Releases](https://github.com/CodeByArnob/SHIPFAST/releases) • [Contributing](CONTRIBUTING.md)

<br />

<img src="docs/media/shipfast-demo.gif" alt="SHIPFAST Desktop Walkthrough" width="920" />

</div>

---

## Overview

**SHIPFAST** unifies project planning, local code editing, PTY terminals, BYO-key AI collaboration, multi-agent execution, evidence-backed verification, native Git control, visual DAG automation, and approval-gated releases in one secure desktop application.

Unlike cloud-only sandboxes or prototype dashboards, every action in SHIPFAST executes against **real local repositories**, persists state in **local SQLite**, stores credentials in your **OS Credential Manager**, and enforces safety policies directly in the **Rust native core**.

---

## Core Capabilities

### 1. Project Workspace, Indexer & Native Terminal
- Open existing local repositories, scaffold starter templates (`vite-react-ts`, `rust-bin`, `node-ts`, `python-pkg`, `blank`), or clone Git repositories over HTTPS/SSH.
- Automatic framework, language, package manager, and build/test/lint/typecheck script detection.
- `.gitignore`-aware local indexing and full-text code search across workspace files.
- Multi-tab **Monaco Editor** (bundled locally for offline & strict-CSP execution) with dirty state tracking, jump-to-line diagnostics, word wrap, and file/folder create, rename, and delete.
- Persistent multi-tab **PTY Terminal** (`portable-pty` + `xterm.js`) that stays alive across navigation tabs.

### 2. Modular BYO AI Studio
- Connect **OpenAI**, **Anthropic**, **Google Gemini**, **Ollama (local)**, or **OpenAI-compatible** endpoints (OpenRouter, Groq, custom gateways).
- Zero hardcoded API keys: secrets live exclusively in your OS Credential Manager (`keyring`).
- Live provider connection testing with measured latency and model discovery, real SSE/NDJSON streaming, Markdown & syntax-highlighted code rendering, engineering mode presets, persistent chat threads, and pinned context files.

### 3. Specification, Planning & Revision Diffs
- Author project specifications and architecture documents in Markdown with live preview.
- Manage milestones and tasks with explicit dependencies (`Depends on`), assigned agent roles, priorities, and acceptance criteria.
- Generate new plans or revise existing plans with AI while preserving task IDs for structured revision diffs across versions.

### 4. Multi-Agent Execution Engine
- Six specialized roles: **Planner**, **Developer**, **QA**, **Reviewer**, **Security**, and **Documentation**.
- Real workspace tool execution with pre-edit **file checkpoints** and 1-click rollback.
- Full lifecycle controls (**Pause**, **Resume**, **Cancel**, **Retry**), startup crash recovery for interrupted runs, and explicit human approval gates before risky actions.

### 5. Evidence-Backed Verification & Security Analysis
- Executes actual configured **Typecheck**, **Lint**, **Test**, and **Build** commands, capturing exact exit codes, durations, stdout/stderr, and parsed compiler/linter diagnostics that jump directly to the failing line in Monaco.
- Built-in **Static Security Analyzer** scanning source files for exposed API keys/tokens, private keys, dynamic code evaluation, unsafe shell calls, Git-tracked `.env` files, and cleartext non-local HTTP URLs.
- Verification reports are strictly derived from observed execution evidence and exportable as Markdown.

### 6. Native Git Control
- Parses `git status --porcelain=v2 --branch` for staged, unstaged, untracked, and conflicted files.
- Unified diff inspection, stage/unstage, conventional commits, branch creation/checkout/safe deletion (`-d`), annotated tags, stashes, fast-forward pulls, safe pushes, authorized `--force-with-lease`, and explicit confirmation before discarding changes.

### 7. Visual Workflow Automation
- Interactive **React Flow** DAG canvas supporting **Trigger**, **AI Agent**, **Command**, **Verification**, **Condition**, and **Human Approval** nodes.
- Drag-and-drop glowing ports to connect steps, configure conditional edge routing (`On Success`, `On Failure`, `Always`, `True`, `False`), per-node retries, topological auto-layout, built-in presets, and live execution logs.

### 8. Release Engineering
- Semantic version bumping across `package.json`, `Cargo.toml`, `tauri.conf.json`, and `pyproject.toml`.
- Automatic changelog synthesis from `git log`, build artifact discovery with **SHA-256 checksums**, verification readiness gate, local `RELEASE-NOTES` & `SHA256SUMS` export, and explicit approval-gated GitHub release drafting/publishing via `gh`.

### 9. Security & Trust Boundaries
- Canonical project-root path confinement blocking traversal (`..`), absolute escapes, symlink escapes, and `.git/` object mutation.
- Conservative command risk classification (`Safe`, `Moderate`, `Dangerous`, `Forbidden`) across chained operators (`;`, `&&`, `||`, `|`).
- Real-time secret redaction across logs, prompts, and PTY transcripts.
- Untrusted-content boundary isolation for workspace files and command output (defense-in-depth telemetry alongside Rust policy enforcement).
- Persistent SQLite audit ledger recording tool invocations, Git actions, and approval decisions.

### 10. Liquid Glass Desktop Design System
- Crafted with translucent layered surfaces, specular glass edges, soft ambient indigo lighting, and tabular metrics across **Midnight Glass** (dark), **Daylight Glass** (light), **High Contrast (AAA)**, **Reduced Transparency**, and **Reduced Motion** accessibility modes.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>Dashboard — Midnight Glass</strong><br />
      <img src="docs/media/01-dashboard.png" alt="SHIPFAST Dashboard Midnight Glass" />
    </td>
    <td width="50%">
      <strong>Dashboard — Daylight Glass (Light Mode)</strong><br />
      <img src="docs/media/07-daylight-theme.png" alt="SHIPFAST Dashboard Daylight Glass" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Workspace IDE — Explorer, Monaco & PTY Terminal</strong><br />
      <img src="docs/media/02-workspace.png" alt="SHIPFAST Workspace IDE" />
    </td>
    <td width="50%">
      <strong>Visual Workflows — Drag-and-Drop DAG Pipeline</strong><br />
      <img src="docs/media/06-workflows.png" alt="SHIPFAST Visual Workflows DAG" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Verification & Quality Gates</strong><br />
      <img src="docs/media/04-verification.png" alt="SHIPFAST Verification Reports" />
    </td>
    <td width="50%">
      <strong>Plan, Milestones & Dependencies</strong><br />
      <img src="docs/media/03-planning.png" alt="SHIPFAST Planning Workspace" />
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>Native Git Control — Status, Diffs, Branches & Stashes</strong><br />
      <img src="docs/media/05-git.png" alt="SHIPFAST Git Source Control" width="760" />
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart TB
    UI["React 19 + TypeScript UI\n(Liquid Glass, Monaco, xterm.js, React Flow)\nZustand + TanStack Query"]
    IPC["Tauri 2 Typed IPC & Streaming Events"]
    SEC["Security & Policy Guard\nPath Confinement | Risk Classifier | Secret Redaction"]
    DB["SQLite WAL Store\nProjects, Plans, Runs, Workflows, Audit"]
    KEY["OS Credential Manager\n(Windows / macOS / Linux Keyring)"]
    ENG["Rust Native Engines\nProjects | Git CLI | PTY | AI Providers | Agents | Verification | Releases"]

    UI <--> IPC
    IPC <--> SEC
    IPC <--> ENG
    ENG <--> DB
    ENG <--> KEY
    SEC --> DB
```

Detailed documentation:
- [System Architecture](docs/ARCHITECTURE.md)
- [Product Specification](docs/SPECIFICATION.md)
- [Development Checklist](docs/CHECKLIST.md)
- [Engineering Progress Log](docs/PROGRESS.md)

---

## Quick Start

### Prerequisites

- **Node.js** >= 20 and **npm**
- **Rust** toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`)
- **Git** CLI on `PATH`
- **WebView2** (Windows) / **WebKitGTK 4.1 + libsecret** (Linux) / **Xcode Command Line Tools** (macOS)
- Optional: **GitHub CLI (`gh`)** for creating/publishing GitHub releases from inside the Releases view

### Installation & Local Development

```bash
# 1. Clone the repository
git clone https://github.com/CodeByArnob/SHIPFAST.git
cd SHIPFAST

# 2. Install frontend dependencies
npm install

# 3. Launch the Tauri desktop app in dev mode
npm run tauri dev
```

### Verification & Production Build

```bash
# Frontend strict typecheck, lint, unit/UI tests, and bundle
npm run typecheck
npm run lint
npm test
npm run build

# Rust formatting, strict Clippy, and unit/integration tests
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Build production desktop binary / installers
npx tauri build
```

> **Note for Linux (Ubuntu 24.04+)**: Install system libraries before building:
> `sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential pkg-config libssl-dev libdbus-1-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev patchelf libsecret-1-dev`

---

## Releases & Downloads

- **Official Download Page**: [https://codebyarnob.github.io/SHIPFAST/](https://codebyarnob.github.io/SHIPFAST/)
- **Direct Windows Installer (`.exe`)**: [Download Latest SHIPFAST Windows Setup](https://github.com/CodeByArnob/SHIPFAST/releases/latest/download/SHIPFAST-windows-x64-setup.exe)
- **All Platform Bundles & Checksums (`SHA256SUMS.txt`)**: [GitHub Releases](https://github.com/CodeByArnob/SHIPFAST/releases)

See [CHANGELOG.md](CHANGELOG.md) for release notes across versions.

---

## Roadmap

### Shipped in `v0.1.0`
- Tauri 2 + Rust + React 19 + SQLite desktop foundation with crash recovery
- Liquid Glass themes (`Midnight Glass`, `Daylight Glass`, `High Contrast`, `Reduced Transparency`, `Reduced Motion`)
- Local project explorer, code indexing/search, bundled Monaco editor, and persistent PTY terminal
- BYO AI providers (OpenAI, Anthropic, Gemini, Ollama, OpenAI-compatible) with OS keyring storage
- Editable specifications, milestones, dependencies, AI plan generation/revision, and plan diffs
- Multi-agent execution engine with checkpoints, rollback, and policy approval gates
- Real verification suite runner, diagnostic parsing, static security scanner, native Git control, React Flow DAG workflows, and release management

### Planned Post-`v0.1.0`
- Multi-root workspace comparison and side-by-side Monaco diff editor
- Workflow cron/webhook background daemon scheduler
- Signed macOS & Windows installer notarization in release CI
- Plugin & custom tool extension SDK for project-defined verification adapters

---

## Community & Governance

- [Contributing Guide](CONTRIBUTING.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security Policy](SECURITY.md)
- [Privacy Policy](PRIVACY.md)
- [MIT License](LICENSE)
