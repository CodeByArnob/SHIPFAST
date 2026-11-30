pub mod schema;

use crate::error::{AppError, AppResult};
use crate::models::{
    AgentRun, AppSettings, AuditLogEntry, DashboardSummary, RiskLevel, SecurityPolicyConfig,
    VerificationCheck, VerificationRun,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open_at(db_path: &Path) -> AppResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(db_path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.migrate()?;
        db.recover_interrupted_runs()?;
        Ok(db)
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.migrate()?;
        Ok(db)
    }

    pub fn with_conn<F, T>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&Connection) -> AppResult<T>,
    {
        let guard = self
            .conn
            .lock()
            .map_err(|_| AppError::Internal("Database mutex poisoned".to_string()))?;
        f(&guard)
    }

    fn migrate(&self) -> AppResult<()> {
        self.with_conn(|conn| {
            conn.execute_batch(schema::SCHEMA_V1)?;
            let exists: Option<i64> = conn
                .query_row(
                    "SELECT version FROM schema_migrations WHERE version = 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_none() {
                conn.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?1)",
                    params![Utc::now().to_rfc3339()],
                )?;
            }
            // Ensure default global security policy exists
            let policy_exists: Option<String> = conn
                .query_row(
                    "SELECT id FROM security_policies WHERE id = 'global'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if policy_exists.is_none() {
                let d = SecurityPolicyConfig::default();
                conn.execute(
                    "INSERT INTO security_policies (id, project_id, allow_file_write, allow_safe_commands, allow_moderate_commands, allow_dangerous_commands, allow_git_push, allow_release_publish, extra_blocked_patterns_json)
                     VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, '[]')",
                    params![
                        d.id,
                        d.allow_file_write,
                        d.allow_safe_commands,
                        d.allow_moderate_commands,
                        d.allow_dangerous_commands,
                        d.allow_git_push,
                        d.allow_release_publish
                    ],
                )?;
            }
            Ok(())
        })
    }

    /// Crash recovery: transitions in-flight agent/verification/workflow runs left behind by
    /// an unclean shutdown so state restoration is transparent and recoverable.
    pub fn recover_interrupted_runs(&self) -> AppResult<usize> {
        self.with_conn(|conn| {
            let now = Utc::now().to_rfc3339();
            let mut stmt = conn.prepare(
                "SELECT id, iteration FROM agent_runs WHERE status IN ('running', 'awaiting_approval', 'queued')",
            )?;
            let rows: Vec<(String, i32)> = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;

            let count = rows.len();
            for (run_id, iter) in rows {
                conn.execute(
                    "UPDATE agent_runs SET status = 'interrupted', error_message = 'Interrupted by application shutdown. You can resume or retry.', updated_at = ?1 WHERE id = ?2",
                    params![now, run_id],
                )?;
                conn.execute(
                    "INSERT INTO agent_steps (id, run_id, step_number, kind, tool_name, input_json, output_text, risk_level, status, duration_ms, created_at)
                     VALUES (?1, ?2, ?3, 'error', NULL, NULL, 'Application shut down while agent run was active. Run marked interrupted for safe recovery.', NULL, 'error', 0, ?4)",
                    params![Uuid::new_v4().to_string(), run_id, iter + 1, now],
                )?;
            }

            conn.execute(
                "UPDATE approval_requests SET status = 'denied', resolved_at = ?1 WHERE status = 'pending'",
                params![now],
            )?;
            conn.execute(
                "UPDATE verification_runs SET status = 'failed', completed_at = ?1 WHERE status = 'running'",
                params![now],
            )?;
            conn.execute(
                "UPDATE workflow_runs SET status = 'failed', completed_at = ?1 WHERE status IN ('running', 'awaiting_approval')",
                params![now],
            )?;
            Ok(count)
        })
    }

    pub fn get_settings(&self) -> AppResult<AppSettings> {
        self.with_conn(|conn| {
            let val: Option<String> = conn
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'app_settings'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            match val {
                Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
                None => Ok(AppSettings::default()),
            }
        })
    }

    pub fn save_settings(&self, settings: &AppSettings) -> AppResult<AppSettings> {
        self.with_conn(|conn| {
            let json = serde_json::to_string(settings)?;
            conn.execute(
                "INSERT INTO settings (key, value_json, updated_at) VALUES ('app_settings', ?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                params![json, Utc::now().to_rfc3339()],
            )?;
            Ok(settings.clone())
        })
    }

    pub fn get_security_policy(&self, project_id: Option<&str>) -> AppResult<SecurityPolicyConfig> {
        self.with_conn(|conn| {
            if let Some(pid) = project_id {
                if let Some(p) = query_policy(conn, "SELECT id, project_id, allow_file_write, allow_safe_commands, allow_moderate_commands, allow_dangerous_commands, allow_git_push, allow_release_publish, extra_blocked_patterns_json FROM security_policies WHERE project_id = ?1", params![pid])? {
                    return Ok(p);
                }
            }
            Ok(
                query_policy(
                    conn,
                    "SELECT id, project_id, allow_file_write, allow_safe_commands, allow_moderate_commands, allow_dangerous_commands, allow_git_push, allow_release_publish, extra_blocked_patterns_json FROM security_policies WHERE id = 'global'",
                    [],
                )?
                .unwrap_or_default(),
            )
        })
    }

    pub fn save_security_policy(
        &self,
        policy: &SecurityPolicyConfig,
    ) -> AppResult<SecurityPolicyConfig> {
        self.with_conn(|conn| {
            let id = if policy.project_id.is_some() && policy.id == "global" {
                Uuid::new_v4().to_string()
            } else {
                policy.id.clone()
            };
            let patterns_json = serde_json::to_string(&policy.extra_blocked_patterns)?;
            let dangerous = if policy.allow_dangerous_commands == "deny" {
                "deny"
            } else {
                "ask"
            };
            let git_push = if policy.allow_git_push == "deny" {
                "deny"
            } else {
                "ask"
            };
            let release_pub = if policy.allow_release_publish == "deny" {
                "deny"
            } else {
                "ask"
            };

            if let Some(ref pid) = policy.project_id {
                conn.execute(
                    "INSERT INTO security_policies (id, project_id, allow_file_write, allow_safe_commands, allow_moderate_commands, allow_dangerous_commands, allow_git_push, allow_release_publish, extra_blocked_patterns_json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                     ON CONFLICT(project_id) DO UPDATE SET
                        allow_file_write = excluded.allow_file_write,
                        allow_safe_commands = excluded.allow_safe_commands,
                        allow_moderate_commands = excluded.allow_moderate_commands,
                        allow_dangerous_commands = excluded.allow_dangerous_commands,
                        allow_git_push = excluded.allow_git_push,
                        allow_release_publish = excluded.allow_release_publish,
                        extra_blocked_patterns_json = excluded.extra_blocked_patterns_json",
                    params![
                        id,
                        pid,
                        policy.allow_file_write,
                        policy.allow_safe_commands,
                        policy.allow_moderate_commands,
                        dangerous,
                        git_push,
                        release_pub,
                        patterns_json
                    ],
                )?;
            } else {
                conn.execute(
                    "UPDATE security_policies SET
                        allow_file_write = ?1,
                        allow_safe_commands = ?2,
                        allow_moderate_commands = ?3,
                        allow_dangerous_commands = ?4,
                        allow_git_push = ?5,
                        allow_release_publish = ?6,
                        extra_blocked_patterns_json = ?7
                     WHERE id = 'global'",
                    params![
                        policy.allow_file_write,
                        policy.allow_safe_commands,
                        policy.allow_moderate_commands,
                        dangerous,
                        git_push,
                        release_pub,
                        patterns_json
                    ],
                )?;
            }

            let mut saved = policy.clone();
            saved.id = id;
            saved.allow_dangerous_commands = dangerous.to_string();
            saved.allow_git_push = git_push.to_string();
            saved.allow_release_publish = release_pub.to_string();
            Ok(saved)
        })
    }

    pub fn list_audit_logs(
        &self,
        project_id: Option<&str>,
        limit: usize,
    ) -> AppResult<Vec<AuditLogEntry>> {
        self.with_conn(|conn| {
            let mut entries = Vec::new();
            let lim = limit.clamp(1, 1000) as i64;
            if let Some(pid) = project_id {
                let mut stmt = conn.prepare(
                    "SELECT id, project_id, actor, action, target, risk_level, decision, details, created_at
                     FROM audit_logs WHERE project_id = ?1 OR project_id IS NULL ORDER BY created_at DESC LIMIT ?2",
                )?;
                let iter = stmt.query_map(params![pid, lim], map_audit_row)?;
                for item in iter {
                    entries.push(item?);
                }
            } else {
                let mut stmt = conn.prepare(
                    "SELECT id, project_id, actor, action, target, risk_level, decision, details, created_at
                     FROM audit_logs ORDER BY created_at DESC LIMIT ?1",
                )?;
                let iter = stmt.query_map(params![lim], map_audit_row)?;
                for item in iter {
                    entries.push(item?);
                }
            }
            Ok(entries)
        })
    }

    pub fn get_dashboard_summary(&self) -> AppResult<DashboardSummary> {
        self.with_conn(|conn| {
            let project_count: i64 =
                conn.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))?;
            let active_runs: i64 = conn.query_row(
                "SELECT COUNT(*) FROM agent_runs WHERE status IN ('running', 'awaiting_approval', 'paused')",
                [],
                |r| r.get(0),
            )?;
            let pending_approvals: i64 = conn.query_row(
                "SELECT COUNT(*) FROM approval_requests WHERE status = 'pending'",
                [],
                |r| r.get(0),
            )?;
            let recent_audit_count: i64 =
                conn.query_row("SELECT COUNT(*) FROM audit_logs", [], |r| r.get(0))?;

            let mut interrupted_stmt = conn.prepare(
                "SELECT id, project_id, role, goal, status, provider_id, model, task_id, iteration, max_iterations, summary, error_message, created_at, updated_at, completed_at
                 FROM agent_runs WHERE status = 'interrupted' ORDER BY updated_at DESC LIMIT 5",
            )?;
            let interrupted_runs = interrupted_stmt
                .query_map([], map_agent_run_row)?
                .collect::<Result<Vec<_>, _>>()?;

            let mut ver_stmt = conn.prepare(
                "SELECT id, project_id, status, diagnostics_json, security_findings_json, report_markdown, created_at, completed_at
                 FROM verification_runs ORDER BY created_at DESC LIMIT 5",
            )?;
            let mut recent_verification_runs = Vec::new();
            let ver_rows = ver_stmt.query_map([], |r| {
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
            })?;
            for r in ver_rows {
                let mut run = r?;
                let mut check_stmt = conn.prepare(
                    "SELECT id, run_id, kind, name, command, status, exit_code, duration_ms, stdout, stderr
                     FROM verification_checks WHERE run_id = ?1",
                )?;
                run.checks = check_stmt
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
                recent_verification_runs.push(run);
            }

            Ok(DashboardSummary {
                project_count,
                active_runs,
                pending_approvals,
                recent_verification_runs,
                recent_audit_count,
                interrupted_runs,
            })
        })
    }
}

fn query_policy<P: rusqlite::Params>(
    conn: &Connection,
    sql: &str,
    params: P,
) -> AppResult<Option<SecurityPolicyConfig>> {
    let row = conn
        .query_row(sql, params, |r| {
            let patterns_json: String = r.get(8)?;
            Ok(SecurityPolicyConfig {
                id: r.get(0)?,
                project_id: r.get(1)?,
                allow_file_write: r.get(2)?,
                allow_safe_commands: r.get(3)?,
                allow_moderate_commands: r.get(4)?,
                allow_dangerous_commands: r.get(5)?,
                allow_git_push: r.get(6)?,
                allow_release_publish: r.get(7)?,
                extra_blocked_patterns: serde_json::from_str(&patterns_json).unwrap_or_default(),
            })
        })
        .optional()?;
    Ok(row)
}

fn map_audit_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<AuditLogEntry> {
    let risk_str: String = r.get(5)?;
    let risk_level = match risk_str.as_str() {
        "moderate" => RiskLevel::Moderate,
        "dangerous" => RiskLevel::Dangerous,
        "forbidden" => RiskLevel::Forbidden,
        _ => RiskLevel::Safe,
    };
    Ok(AuditLogEntry {
        id: r.get(0)?,
        project_id: r.get(1)?,
        actor: r.get(2)?,
        action: r.get(3)?,
        target: r.get(4)?,
        risk_level,
        decision: r.get(6)?,
        details: r.get(7)?,
        created_at: r.get(8)?,
    })
}

pub fn map_agent_run_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<AgentRun> {
    Ok(AgentRun {
        id: r.get(0)?,
        project_id: r.get(1)?,
        role: r.get(2)?,
        goal: r.get(3)?,
        status: r.get(4)?,
        provider_id: r.get(5)?,
        model: r.get(6)?,
        task_id: r.get(7)?,
        iteration: r.get(8)?,
        max_iterations: r.get(9)?,
        summary: r.get(10)?,
        error_message: r.get(11)?,
        created_at: r.get(12)?,
        updated_at: r.get(13)?,
        completed_at: r.get(14)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::security::audit::record_audit;

    #[test]
    fn settings_and_crash_recovery_work() {
        let db = Database::open_in_memory().unwrap();
        let mut settings = db.get_settings().unwrap();
        assert_eq!(settings.theme, "midnight");
        settings.theme = "daylight".to_string();
        settings.reduced_transparency = true;
        db.save_settings(&settings).unwrap();
        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.theme, "daylight");
        assert!(loaded.reduced_transparency);

        // Seed a project and an in-flight agent run, then trigger crash recovery
        db.with_conn(|conn| {
            let now = Utc::now().to_rfc3339();
            conn.execute(
                "INSERT INTO projects (id, name, path, created_at, updated_at, last_opened_at) VALUES ('p1', 'demo', '/tmp/demo', ?1, ?1, ?1)",
                params![now],
            )?;
            conn.execute(
                "INSERT INTO agent_runs (id, project_id, role, goal, status, provider_id, model, iteration, max_iterations, created_at, updated_at)
                 VALUES ('r1', 'p1', 'developer', 'build feature', 'running', 'prov1', 'gpt-4.1', 2, 10, ?1, ?1)",
                params![now],
            )?;
            let fake_key = concat!("sk-proj-", "secret1234567890");
            record_audit(conn, Some("p1"), "agent", "write_file", "src/app.ts", RiskLevel::Moderate, "allowed", &format!("test {fake_key}"))?;
            Ok(())
        })
        .unwrap();

        let recovered = db.recover_interrupted_runs().unwrap();
        assert_eq!(recovered, 1);
        let summary = db.get_dashboard_summary().unwrap();
        assert_eq!(summary.interrupted_runs.len(), 1);
        assert_eq!(summary.interrupted_runs[0].status, "interrupted");

        let logs = db.list_audit_logs(Some("p1"), 10).unwrap();
        assert_eq!(logs.len(), 1);
        assert!(!logs[0].details.contains("secret1234567890"));
    }
}
