# Security Policy & Trust Boundaries

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Security Architecture

SHIPFAST enforces security boundaries inside the Rust native backend (`src-tauri/src/security/`) rather than relying on UI conventions or AI prompt adherence alone:

1. **OS Credential Manager Storage**: Provider API keys are stored in the OS native keyring (`Windows Credential Manager`, `macOS Keychain`, `Linux Secret Service`) via `keyring`. Plaintext credentials are never written to SQLite (`shipfast.db`) or repository files.
2. **Project-Scoped Path Confinement**: All file reads, writes, creations, deletions, renames, and checkpoint rollbacks resolve through canonical project-root path confinement, rejecting `..` traversal, absolute/rooted escapes, `.git/` metadata writes, and symlink escapes outside the project root.
3. **Command Risk Classification & Approval Gates**:
   - Shell commands are segmented across chaining operators (`;`, `&&`, `||`, `|`) and classified conservatively into `Safe`, `Moderate`, `Dangerous`, or `Forbidden`.
   - `Forbidden` patterns (filesystem wipes, disk formatting, fork bombs, custom blocked patterns) are hard-denied.
   - `Dangerous` actions (recursive deletion, force-push, `git reset --hard`, registry/package/release publishing, pipe-to-shell) and Git pushes / external releases cannot be configured to bypass explicit human approval.
4. **Secret Redaction**: Compiled regex scrubbers and a runtime secret cache redact provider keys, Bearer headers, GitHub tokens, AWS keys, and PEM private keys before storing audit logs, agent traces, PTY transcripts, or verification outputs.
5. **Untrusted Content Framing**: Workspace source files, Git diffs, and command outputs are wrapped inside isolated untrusted-content boundaries before reaching AI models. Prompt injection detection/framing is treated strictly as defense-in-depth, never as a primary enforcement mechanism.
6. **Immutable Audit Ledger**: Every file write/delete/rename, command execution, Git commit/push/discard, approval decision, and release operation is logged in the persistent SQLite audit ledger.

## Reporting a Vulnerability

If you discover a security vulnerability in SHIPFAST, **please do not open a public GitHub issue** with exploit details.

Report vulnerabilities privately through [GitHub Security Advisories](https://github.com/CodeByArnob/SHIPFAST/security/advisories/new) with reproduction steps, impact assessment, and affected version details. We aim to acknowledge reports within 48 hours.
