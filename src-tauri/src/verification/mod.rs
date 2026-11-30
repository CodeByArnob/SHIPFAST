use crate::db::Database;
use crate::error::AppResult;
use crate::models::{
    DiagnosticItem, RiskLevel, SecurityFinding, VerificationCheck, VerificationRun,
};
use crate::projects::get_project_by_id;
use crate::security::audit::record_audit;
use crate::security::policy::{classify_command, evaluate_policy, PolicyDecision};
use crate::terminal::run_command_captured;
use chrono::Utc;
use ignore::WalkBuilder;
use regex::Regex;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::LazyLock;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunVerificationInput {
    pub project_id: String,
    pub include_tests: bool,
    pub include_build: bool,
    pub include_lint: bool,
    pub include_typecheck: bool,
    pub include_security: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VerificationEventPayload {
    run: VerificationRun,
}

static TS_DIAG_REGEX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([^\s(][^(]+)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$")
        .expect("valid tsc regex")
});

static RUST_LOC_REGEX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*-->\s+([^:]+):(\d+):(\d+)$").expect("valid rustc loc regex"));

static COLON_DIAG_REGEX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([^:\s][^:]+):(\d+):(\d+):\s+(error|warning):\s+(.+)$")
        .expect("valid colon diag regex")
});

pub fn list_verification_runs(db: &Database, project_id: &str) -> AppResult<Vec<VerificationRun>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, status, diagnostics_json, security_findings_json, report_markdown, created_at, completed_at
             FROM verification_runs WHERE project_id = ?1 ORDER BY created_at DESC LIMIT 20",
        )?;
        let rows = stmt
            .query_map(params![project_id], |r| {
                let id: String = r.get(0)?;
                let diag_json: String = r.get(3)?;
                let sec_json: String = r.get(4)?;
                Ok(VerificationRun {
                    id,
                    project_id: r.get(1)?,
                    status: r.get(2)?,
                    checks: vec![],
                    diagnostics: serde_json::from_str(&diag_json).unwrap_or_default(),
                    security_findings: serde_json::from_str(&sec_json).unwrap_or_default(),
                    report_markdown: r.get(5)?,
                    created_at: r.get(6)?,
                    completed_at: r.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut full_runs = Vec::with_capacity(rows.len());
        for mut run in rows {
            let mut c_stmt = conn.prepare(
                "SELECT id, run_id, kind, name, command, status, exit_code, duration_ms, stdout, stderr
                 FROM verification_checks WHERE run_id = ?1",
            )?;
            run.checks = c_stmt
                .query_map(params![run.id], |c| {
                    Ok(VerificationCheck {
                        id: c.get(0)?,
                        run_id: c.get(1)?,
                        kind: c.get(2)?,
                        name: c.get(3)?,
                        command: c.get(4)?,
                        status: c.get(5)?,
                        exit_code: c.get(6)?,
                        duration_ms: c.get(7)?,
                        stdout: c.get(8)?,
                        stderr: c.get(9)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            full_runs.push(run);
        }
        Ok(full_runs)
    })
}

pub async fn run_verification_suite(
    app: Option<&AppHandle>,
    db: &Database,
    input: RunVerificationInput,
) -> AppResult<VerificationRun> {
    let project = get_project_by_id(db, &input.project_id)?;
    let policy = db.get_security_policy(Some(&project.id))?;
    let root = Path::new(&project.path);

    let run_id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();

    let mut planned: Vec<(&str, &str, Option<String>)> = Vec::new();
    if input.include_typecheck {
        planned.push((
            "typecheck",
            "Type Checking",
            project.typecheck_command.clone(),
        ));
    }
    if input.include_lint {
        planned.push(("lint", "Linter", project.lint_command.clone()));
    }
    if input.include_tests {
        planned.push(("test", "Test Suite", project.test_command.clone()));
    }
    if input.include_build {
        planned.push(("build", "Production Build", project.build_command.clone()));
    }

    let mut run = VerificationRun {
        id: run_id.clone(),
        project_id: project.id.clone(),
        status: "running".to_string(),
        checks: vec![],
        diagnostics: vec![],
        security_findings: vec![],
        report_markdown: String::new(),
        created_at: created_at.clone(),
        completed_at: None,
    };

    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO verification_runs (id, project_id, status, diagnostics_json, security_findings_json, report_markdown, created_at)
             VALUES (?1, ?2, 'running', '[]', '[]', '', ?3)",
            params![run_id, project.id, created_at],
        )?;
        Ok(())
    })?;

    if let Some(a) = app {
        let _ = a.emit(
            "verification:update",
            VerificationEventPayload { run: run.clone() },
        );
    }

    let mut all_passed = true;

    for (kind, name, maybe_cmd) in planned {
        let check_id = Uuid::new_v4().to_string();
        let Some(cmd) = maybe_cmd.filter(|s| !s.trim().is_empty()) else {
            let skipped = VerificationCheck {
                id: check_id,
                run_id: run_id.clone(),
                kind: kind.to_string(),
                name: name.to_string(),
                command: "(not configured)".to_string(),
                status: "skipped".to_string(),
                exit_code: None,
                duration_ms: 0,
                stdout: String::new(),
                stderr: "No command configured for this check.".to_string(),
            };
            insert_check(db, &skipped)?;
            run.checks.push(skipped);
            continue;
        };

        let assessment = classify_command(&cmd, &policy.extra_blocked_patterns);
        if assessment.risk == RiskLevel::Forbidden
            || evaluate_policy(&policy, "verification", assessment.risk) == PolicyDecision::Deny
        {
            all_passed = false;
            let blocked = VerificationCheck {
                id: check_id,
                run_id: run_id.clone(),
                kind: kind.to_string(),
                name: name.to_string(),
                command: cmd.clone(),
                status: "failed".to_string(),
                exit_code: Some(126),
                duration_ms: 0,
                stdout: String::new(),
                stderr: format!("Blocked by security policy: {}", assessment.reason),
            };
            insert_check(db, &blocked)?;
            run.checks.push(blocked);
            continue;
        }

        let captured = run_command_captured(root, &cmd, 180).await?;
        let passed = !captured.timed_out && captured.exit_code == Some(0);
        if !passed {
            all_passed = false;
        }

        let mut parsed_diags = parse_diagnostics(kind, &captured.stdout);
        parsed_diags.extend(parse_diagnostics(kind, &captured.stderr));
        run.diagnostics.extend(parsed_diags);

        let check = VerificationCheck {
            id: check_id,
            run_id: run_id.clone(),
            kind: kind.to_string(),
            name: name.to_string(),
            command: cmd.clone(),
            status: if passed { "passed" } else { "failed" }.to_string(),
            exit_code: captured.exit_code,
            duration_ms: captured.duration_ms,
            stdout: truncate_output(&captured.stdout, 24_000),
            stderr: truncate_output(&captured.stderr, 24_000),
        };
        insert_check(db, &check)?;
        run.checks.push(check);

        db.with_conn(|conn| {
            record_audit(
                conn,
                Some(&project.id),
                "verification",
                "run_check",
                &cmd,
                assessment.risk,
                if passed { "allowed" } else { "error" },
                &format!("{name}: exit={:?}", captured.exit_code),
            )?;
            Ok(())
        })?;

        if let Some(a) = app {
            let _ = a.emit(
                "verification:update",
                VerificationEventPayload { run: run.clone() },
            );
        }
    }

    if input.include_security {
        let findings = scan_project_security(root);
        let has_critical_or_high = findings
            .iter()
            .any(|f| f.severity == "critical" || f.severity == "high");
        if has_critical_or_high {
            all_passed = false;
        }
        let sec_check = VerificationCheck {
            id: Uuid::new_v4().to_string(),
            run_id: run_id.clone(),
            kind: "security".to_string(),
            name: "Static Security Analysis".to_string(),
            command: "shipfast-static-security-scan".to_string(),
            status: if has_critical_or_high {
                "failed"
            } else {
                "passed"
            }
            .to_string(),
            exit_code: Some(if has_critical_or_high { 1 } else { 0 }),
            duration_ms: 15,
            stdout: format!(
                "Scanned repository; {} finding(s) reported.",
                findings.len()
            ),
            stderr: String::new(),
        };
        insert_check(db, &sec_check)?;
        run.checks.push(sec_check);
        run.security_findings = findings;
    }

    // Require at least one executed non-skipped check to mark verification passed
    let executed_count = run.checks.iter().filter(|c| c.status != "skipped").count();
    if executed_count == 0 {
        all_passed = false;
    }

    run.status = if all_passed { "passed" } else { "failed" }.to_string();
    run.completed_at = Some(Utc::now().to_rfc3339());
    run.report_markdown = build_verification_report(&project.name, &run);

    db.with_conn(|conn| {
        conn.execute(
            "UPDATE verification_runs SET status = ?1, diagnostics_json = ?2, security_findings_json = ?3, report_markdown = ?4, completed_at = ?5 WHERE id = ?6",
            params![
                run.status,
                serde_json::to_string(&run.diagnostics)?,
                serde_json::to_string(&run.security_findings)?,
                run.report_markdown,
                run.completed_at,
                run.id
            ],
        )?;
        Ok(())
    })?;

    if let Some(a) = app {
        let _ = a.emit(
            "verification:update",
            VerificationEventPayload { run: run.clone() },
        );
    }

    Ok(run)
}

fn insert_check(db: &Database, check: &VerificationCheck) -> AppResult<()> {
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO verification_checks (id, run_id, kind, name, command, status, exit_code, duration_ms, stdout, stderr)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                check.id,
                check.run_id,
                check.kind,
                check.name,
                check.command,
                check.status,
                check.exit_code,
                check.duration_ms,
                check.stdout,
                check.stderr
            ],
        )?;
        Ok(())
    })
}

pub fn parse_diagnostics(source: &str, text: &str) -> Vec<DiagnosticItem> {
    let mut out = Vec::new();
    let lines: Vec<&str> = text.lines().collect();

    for (idx, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if let Some(c) = TS_DIAG_REGEX.captures(trimmed) {
            out.push(DiagnosticItem {
                file: c[1].replace('\\', "/"),
                line: c[2].parse().unwrap_or(1),
                column: c[3].parse().ok(),
                severity: c[4].to_string(),
                code: Some(c[5].to_string()),
                message: c[6].to_string(),
                source: source.to_string(),
            });
        } else if let Some(c) = COLON_DIAG_REGEX.captures(trimmed) {
            out.push(DiagnosticItem {
                file: c[1].replace('\\', "/"),
                line: c[2].parse().unwrap_or(1),
                column: c[3].parse().ok(),
                severity: c[4].to_string(),
                code: None,
                message: c[5].to_string(),
                source: source.to_string(),
            });
        } else if let Some(c) = RUST_LOC_REGEX.captures(trimmed) {
            let prev_msg = idx
                .checked_sub(1)
                .and_then(|i| lines.get(i))
                .map(|s| s.trim())
                .unwrap_or("Compiler diagnostic");
            let severity = if prev_msg.starts_with("warning") {
                "warning"
            } else {
                "error"
            };
            out.push(DiagnosticItem {
                file: c[1].replace('\\', "/"),
                line: c[2].parse().unwrap_or(1),
                column: c[3].parse().ok(),
                severity: severity.to_string(),
                code: None,
                message: prev_msg.to_string(),
                source: source.to_string(),
            });
        }
        if out.len() >= 100 {
            break;
        }
    }

    out
}

pub fn scan_project_security(root: &Path) -> Vec<SecurityFinding> {
    let rules: Vec<(&str, &str, &str, Regex, &str)> = vec![
        (
            "critical",
            "Exposed Credential",
            "Hardcoded API key or token pattern detected",
            Regex::new(r"(sk-ant-[A-Za-z0-9_\-]{12,}|sk-(?:proj-)?[A-Za-z0-9_\-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z\-_]{24,})").unwrap(),
            "Move credentials to OS keyring or untracked environment variables.",
        ),
        (
            "critical",
            "Private Key",
            "PEM Private Key block committed in repository",
            Regex::new(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----").unwrap(),
            "Remove private key from source tree immediately and rotate the key.",
        ),
        (
            "high",
            "Code Injection",
            "Dynamic eval() or Function constructor usage",
            Regex::new(r"\beval\s*\(|new\s+Function\s*\(").unwrap(),
            "Avoid dynamic code evaluation; use strict parsers or explicit dispatch.",
        ),
        (
            "medium",
            "XSS Risk",
            "Direct HTML injection via dangerouslySetInnerHTML",
            Regex::new(r"dangerouslySetInnerHTML").unwrap(),
            "Render sanitized text or safe React elements instead of raw HTML.",
        ),
        (
            "medium",
            "Shell Risk",
            "Potential unescaped shell execution call",
            Regex::new(r"(?:child_process\.exec\s*\(|shell\s*:\s*true)").unwrap(),
            "Prefer execFile / spawn with argument arrays and shell: false.",
        ),
    ];

    let http_rx = Regex::new(r"http://([a-zA-Z0-9\.-]+)").unwrap();

    let mut findings = Vec::new();
    // Flag tracked .env files in Git
    if let Ok(out) = std::process::Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["ls-files", ".env", ".env.*"])
        .output()
    {
        if out.status.success() {
            for tracked in String::from_utf8_lossy(&out.stdout).lines() {
                let t = tracked.trim();
                if !t.is_empty() && !t.ends_with(".example") && !t.ends_with(".sample") {
                    findings.push(SecurityFinding {
                        id: Uuid::new_v4().to_string(),
                        severity: "high".to_string(),
                        category: "Tracked Secret File".to_string(),
                        file: t.to_string(),
                        line: 1,
                        title: "Environment file is tracked by Git".to_string(),
                        evidence: format!("git ls-files includes '{t}'"),
                        remediation:
                            "Untrack with `git rm --cached` and add `.env*` to `.gitignore`."
                                .to_string(),
                    });
                }
            }
        }
    }
    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            !matches!(
                name.as_ref(),
                ".git" | "node_modules" | "target" | ".venv" | "__pycache__" | "dist"
            )
        })
        .build();

    for res in walker.flatten() {
        if findings.len() >= 100 {
            break;
        }
        if !res.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let path = res.path();
        if res.metadata().map(|m| m.len() > 512_000).unwrap_or(true) {
            continue;
        }
        let rel = path
            .strip_prefix(root)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");

        if let Ok(content) = std::fs::read_to_string(path) {
            for (idx, line) in content.lines().enumerate() {
                let mut matched_rule = false;
                for (severity, category, title, rx, remediation) in &rules {
                    if rx.is_match(line) {
                        findings.push(SecurityFinding {
                            id: Uuid::new_v4().to_string(),
                            severity: (*severity).to_string(),
                            category: (*category).to_string(),
                            file: rel.clone(),
                            line: idx + 1,
                            title: (*title).to_string(),
                            evidence: format!("Matched rule '{}' on line {}", category, idx + 1),
                            remediation: (*remediation).to_string(),
                        });
                        matched_rule = true;
                        break;
                    }
                }
                if !matched_rule {
                    if let Some(cap) = http_rx.captures(line) {
                        let host = cap[1].to_lowercase();
                        let safe_local = host == "localhost"
                            || host == "127.0.0.1"
                            || host == "0.0.0.0"
                            || host == "www.w3.org"
                            || host == "ipc.localhost"
                            || host.starts_with("schemas.");
                        if !safe_local && host.contains('.') {
                            findings.push(SecurityFinding {
                                id: Uuid::new_v4().to_string(),
                                severity: "low".to_string(),
                                category: "Transport Security".to_string(),
                                file: rel.clone(),
                                line: idx + 1,
                                title: "Cleartext HTTP endpoint detected outside localhost"
                                    .to_string(),
                                evidence: format!(
                                    "Cleartext URL host '{host}' on line {}",
                                    idx + 1
                                ),
                                remediation: "Use HTTPS for non-local remote endpoints."
                                    .to_string(),
                            });
                        }
                    }
                }
                if findings.len() >= 100 {
                    break;
                }
            }
        }
    }

    findings
}

fn build_verification_report(project_name: &str, run: &VerificationRun) -> String {
    let mut md = format!(
        "# Verification Report — {project_name}\n\n\
         - **Run ID**: `{}`\n\
         - **Overall Status**: `{}`\n\
         - **Completed At**: `{}`\n\n\
         ## Executed Checks\n\n\
         | Check | Command | Status | Exit Code | Duration |\n\
         | --- | --- | --- | --- | --- |\n",
        run.id,
        run.status.to_uppercase(),
        run.completed_at.as_deref().unwrap_or("in-progress")
    );

    for c in &run.checks {
        md.push_str(&format!(
            "| {} | `{}` | {} | {} | {}ms |\n",
            c.name,
            c.command.replace('|', "\\|"),
            c.status,
            c.exit_code
                .map(|e| e.to_string())
                .unwrap_or_else(|| "-".into()),
            c.duration_ms
        ));
    }

    md.push_str(&format!("\n## Diagnostics ({})\n\n", run.diagnostics.len()));
    for d in run.diagnostics.iter().take(20) {
        md.push_str(&format!(
            "- `{}:{}` [{}] {}\n",
            d.file, d.line, d.severity, d.message
        ));
    }

    md.push_str(&format!(
        "\n## Static Security Findings ({})\n\n",
        run.security_findings.len()
    ));
    for f in run.security_findings.iter().take(20) {
        md.push_str(&format!(
            "- **[{}]** `{}:{}` — {} ({})\n",
            f.severity.to_uppercase(),
            f.file,
            f.line,
            f.title,
            f.remediation
        ));
    }

    md
}

fn truncate_output(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let head: String = s.chars().take(max_chars).collect();
        format!("{head}\n... [truncated]")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects::{create_new_project, CreateProjectInput};
    use tempfile::TempDir;

    #[test]
    fn parses_tsc_and_rust_diagnostics() {
        let tsc =
            "src/app.tsx(14,7): error TS2322: Type 'number' is not assignable to type 'string'.";
        let diags = parse_diagnostics("typecheck", tsc);
        assert_eq!(diags.len(), 1);
        assert_eq!(diags[0].file, "src/app.tsx");
        assert_eq!(diags[0].line, 14);
        assert_eq!(diags[0].code.as_deref(), Some("TS2322"));

        let rustc = "error[E0308]: mismatched types\n  --> src/main.rs:8:12\n";
        let r_diags = parse_diagnostics("typecheck", rustc);
        assert_eq!(r_diags.len(), 1);
        assert_eq!(r_diags[0].file, "src/main.rs");
        assert_eq!(r_diags[0].line, 8);
    }

    #[tokio::test]
    async fn runs_real_verification_and_security_scan_on_project() {
        let db = Database::open_in_memory().unwrap();
        let tmp = TempDir::new().unwrap();
        let proj = create_new_project(
            &db,
            CreateProjectInput {
                parent_dir: tmp.path().to_string_lossy().to_string(),
                name: "ver-rust".into(),
                template: "rust-bin".into(),
                init_git: false,
            },
        )
        .unwrap();

        // Inject a suspicious eval() call in a JS file to confirm security scanner catches it
        std::fs::write(
            Path::new(&proj.path).join("unsafe.js"),
            "export const bad = (x) => eval(x);\n",
        )
        .unwrap();

        let run = run_verification_suite(
            None,
            &db,
            RunVerificationInput {
                project_id: proj.id.clone(),
                include_tests: false,
                include_build: false,
                include_lint: false,
                include_typecheck: true,
                include_security: true,
            },
        )
        .await
        .unwrap();

        assert!(!run.security_findings.is_empty());
        assert_eq!(run.status, "failed"); // high severity finding triggers failed security gate
        assert!(run.report_markdown.contains("Verification Report"));
    }
}
