use crate::error::AppResult;
use crate::models::{AuditLogEntry, RiskLevel};
use crate::security::secrets::redact_secrets;
use chrono::Utc;
use rusqlite::{params, Connection};
use uuid::Uuid;

#[allow(clippy::too_many_arguments)]
pub fn record_audit(
    conn: &Connection,
    project_id: Option<&str>,
    actor: &str,
    action: &str,
    target: &str,
    risk_level: RiskLevel,
    decision: &str,
    details: &str,
) -> AppResult<AuditLogEntry> {
    let entry = AuditLogEntry {
        id: Uuid::new_v4().to_string(),
        project_id: project_id.map(|s| s.to_string()),
        actor: actor.to_string(),
        action: action.to_string(),
        target: redact_secrets(target),
        risk_level,
        decision: decision.to_string(),
        details: redact_secrets(details),
        created_at: Utc::now().to_rfc3339(),
    };

    conn.execute(
        "INSERT INTO audit_logs (id, project_id, actor, action, target, risk_level, decision, details, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            entry.id,
            entry.project_id,
            entry.actor,
            entry.action,
            entry.target,
            entry.risk_level.as_str(),
            entry.decision,
            entry.details,
            entry.created_at
        ],
    )?;

    Ok(entry)
}
