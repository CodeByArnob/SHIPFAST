# Privacy Policy

**SHIPFAST** is engineered as a local-first desktop application. Your code, plans, credentials, and execution records remain on your machine.

## Data Storage

- **Local Workspace State**: Projects, file indexes, chat threads, plans, agent runs, verification reports, workflows, releases, and audit logs are stored strictly on your device in a local SQLite database inside your OS application data directory.
- **API Credentials**: API keys for AI providers (OpenAI, Anthropic, Google Gemini, or custom endpoints) are stored in your operating system credential vault (Windows Credential Manager, macOS Keychain, or Linux Secret Service) via the `keyring` crate. Credentials are never written in plaintext to SQLite or repository files.

## Telemetry & Analytics

- SHIPFAST collects **zero telemetry**, **zero crash analytics**, and **zero usage tracking**.

## Outbound Network Connections

SHIPFAST only initiates outbound network requests when explicitly triggered by the user:

1. **AI Provider Requests**: Prompts and pinned context files are transmitted directly from your machine to the AI provider endpoint you configured (for example, OpenAI, Anthropic, Google Gemini, or a local Ollama server at `http://localhost:11434`). Sensitive tokens matched by the secret redaction engine are scrubbed before inclusion in prompts or logs.
2. **Git & GitHub Operations**: `git clone`, `git pull`, `git push`, and approval-gated `gh release create` actions communicate directly with the Git remote or GitHub CLI configured on your system.
