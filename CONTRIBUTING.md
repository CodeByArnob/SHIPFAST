# Contributing to SHIPFAST

Thank you for your interest in contributing to **SHIPFAST**!

## Development Prerequisites

- **Node.js** >= 20 and **npm**
- **Rust** toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`)
- **Git** CLI on `PATH`
- Platform WebView dependencies for Tauri 2 (WebView2 on Windows, WebKitGTK 4.1 on Linux, Xcode Command Line Tools on macOS)

## Local Setup

```bash
git clone https://github.com/CodeByArnob/SHIPFAST.git
cd SHIPFAST
npm install
npm run tauri dev
```

## Engineering Standards

1. **Real Execution Only**: Never introduce fake data, mock execution results in production paths, placeholder controls, or silently swallowed errors.
2. **Enforce Security in Rust**: Keep path confinement, secret redaction, command classification, and approval gates inside `src-tauri/src/security/`.
3. **Clean Naming**: Keep application titles, UI status badges, and documentation clear and free of raw internal underscore tokens.
4. **Never Commit Secrets**: Never commit `.env` files, API keys, tokens, or personal database snapshots.

## Verification Checklist Before Opening a PR

All pull requests must pass the full local and CI verification suite:

```bash
npm run typecheck
npm run lint
npm test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

## Commit & Pull Request Guidelines

- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `security:`, `docs:`, `test:`, `refactor:`, `chore:`).
- Keep changes modular and focused.
- Update documentation (`README.md`, `CHANGELOG.md`, `docs/`) when adding user-facing features or architectural changes.
- Please adhere to our [Code of Conduct](CODE_OF_CONDUCT.md).
