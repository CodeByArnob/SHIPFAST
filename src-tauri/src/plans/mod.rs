use crate::ai::{assemble_project_context, complete_provider_prompt, PromptMessage};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{Milestone, PlanDiffEntry, PlanRevision, PlanTask, ProjectPlan};
use crate::projects::get_project_by_id;
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavePlanInput {
    pub project_id: String,
    pub title: String,
    pub specification: String,
    pub architecture: String,
    pub milestones: Vec<Milestone>,
    pub tasks: Vec<PlanTask>,
    pub revision_summary: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratePlanInput {
    pub project_id: String,
    pub provider_id: String,
    pub model: String,
    pub goal: String,
    pub context_files: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisePlanInput {
    pub project_id: String,
    pub provider_id: String,
    pub model: String,
    pub instructions: String,
    pub context_files: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlanSnapshot {
    title: String,
    specification: String,
    architecture: String,
    milestones: Vec<Milestone>,
    tasks: Vec<PlanTask>,
}

pub fn get_project_plan(db: &Database, project_id: &str) -> AppResult<ProjectPlan> {
    let project = get_project_by_id(db, project_id)?;

    let existing = db.with_conn(|conn| {
        conn.query_row(
            "SELECT id, project_id, title, specification, architecture, milestones_json, tasks_json, version, updated_at
             FROM project_plans WHERE project_id = ?1",
            params![project_id],
            map_plan_row,
        )
        .optional()
        .map_err(AppError::from)
    })?;

    if let Some(plan) = existing {
        return Ok(plan);
    }

    let now = Utc::now().to_rfc3339();
    let plan = ProjectPlan {
        id: Uuid::new_v4().to_string(),
        project_id: project.id.clone(),
        title: format!("{} — Engineering Plan", project.name),
        specification: format!(
            "# {} Specification\n\nDefine functional goals, user flows, constraints, and non-functional requirements.\n",
            project.name
        ),
        architecture: format!(
            "# Architecture Overview\n\nDetected stack: {}\n",
            if project.frameworks.is_empty() {
                project.languages.join(", ")
            } else {
                project.frameworks.join(", ")
            }
        ),
        milestones: vec![],
        tasks: vec![],
        version: 1,
        updated_at: now.clone(),
    };

    db.with_conn(|conn| {
        let snap = PlanSnapshot {
            title: plan.title.clone(),
            specification: plan.specification.clone(),
            architecture: plan.architecture.clone(),
            milestones: plan.milestones.clone(),
            tasks: plan.tasks.clone(),
        };
        conn.execute(
            "INSERT INTO project_plans (id, project_id, title, specification, architecture, milestones_json, tasks_json, version, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, '[]', '[]', 1, ?6)",
            params![
                plan.id,
                plan.project_id,
                plan.title,
                plan.specification,
                plan.architecture,
                plan.updated_at
            ],
        )?;
        conn.execute(
            "INSERT INTO plan_revisions (id, plan_id, version, summary, snapshot_json, created_at)
             VALUES (?1, ?2, 1, 'Initial workspace plan', ?3, ?4)",
            params![
                Uuid::new_v4().to_string(),
                plan.id,
                serde_json::to_string(&snap)?,
                now
            ],
        )?;
        Ok(())
    })?;

    Ok(plan)
}

pub fn save_project_plan(db: &Database, input: SavePlanInput) -> AppResult<ProjectPlan> {
    let current = get_project_plan(db, &input.project_id)?;
    let next_version = current.version + 1;
    let now = Utc::now().to_rfc3339();

    let updated = ProjectPlan {
        id: current.id.clone(),
        project_id: input.project_id.clone(),
        title: if input.title.trim().is_empty() {
            current.title
        } else {
            input.title.trim().to_string()
        },
        specification: input.specification,
        architecture: input.architecture,
        milestones: input.milestones,
        tasks: input.tasks,
        version: next_version,
        updated_at: now.clone(),
    };

    let snap = PlanSnapshot {
        title: updated.title.clone(),
        specification: updated.specification.clone(),
        architecture: updated.architecture.clone(),
        milestones: updated.milestones.clone(),
        tasks: updated.tasks.clone(),
    };

    db.with_conn(|conn| {
        let m_json = serde_json::to_string(&updated.milestones)?;
        let t_json = serde_json::to_string(&updated.tasks)?;
        let snap_json = serde_json::to_string(&snap)?;

        conn.execute(
            "UPDATE project_plans SET title = ?1, specification = ?2, architecture = ?3, milestones_json = ?4, tasks_json = ?5, version = ?6, updated_at = ?7
             WHERE id = ?8",
            params![
                updated.title,
                updated.specification,
                updated.architecture,
                m_json,
                t_json,
                updated.version,
                updated.updated_at,
                updated.id
            ],
        )?;

        let summary = if input.revision_summary.trim().is_empty() {
            format!("Updated plan (v{})", updated.version)
        } else {
            input.revision_summary.trim().to_string()
        };

        conn.execute(
            "INSERT INTO plan_revisions (id, plan_id, version, summary, snapshot_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                Uuid::new_v4().to_string(),
                updated.id,
                updated.version,
                summary,
                snap_json,
                now
            ],
        )?;
        Ok(())
    })?;

    Ok(updated)
}

pub async fn generate_ai_plan(db: &Database, input: GeneratePlanInput) -> AppResult<ProjectPlan> {
    let ctx = assemble_project_context(db, Some(&input.project_id), &input.context_files);
    let system_prompt = format!(
        "You are a principal software architect. Return ONLY valid JSON (no markdown fences) matching this schema:\n\
        {{\n\
          \"title\": \"string\",\n\
          \"specification\": \"markdown string\",\n\
          \"architecture\": \"markdown string\",\n\
          \"milestones\": [{{\"id\": \"m1\", \"title\": \"string\", \"description\": \"string\", \"status\": \"planned\", \"order\": 1}}],\n\
          \"tasks\": [{{\"id\": \"t1\", \"milestoneId\": \"m1\", \"title\": \"string\", \"description\": \"string\", \"status\": \"todo\", \"priority\": \"high\", \"assignedRole\": \"developer\", \"dependsOn\": [], \"acceptanceCriteria\": [\"string\"]}}]\n\
        }}\n\
        Valid assignedRole values: planner, developer, qa, reviewer, security, documentation.\n\
        Valid priority values: low, medium, high, critical.\n\n{ctx}"
    );

    let messages = vec![PromptMessage {
        role: "user".to_string(),
        content: format!("Create a thorough engineering plan for: {}", input.goal),
    }];

    let raw = complete_provider_prompt(
        db,
        &input.provider_id,
        Some(&input.model),
        &system_prompt,
        &messages,
    )
    .await?;

    let json_text = extract_json_block(&raw);
    let parsed: PlanSnapshot = serde_json::from_str(json_text).map_err(|e| {
        AppError::Provider(format!(
            "AI response could not be parsed as structured plan JSON: {e}"
        ))
    })?;

    save_project_plan(
        db,
        SavePlanInput {
            project_id: input.project_id,
            title: parsed.title,
            specification: parsed.specification,
            architecture: parsed.architecture,
            milestones: parsed.milestones,
            tasks: parsed.tasks,
            revision_summary: format!("AI-generated plan: {}", input.goal),
        },
    )
}

pub async fn revise_ai_plan(db: &Database, input: RevisePlanInput) -> AppResult<ProjectPlan> {
    let existing = get_project_plan(db, &input.project_id)?;
    let ctx = assemble_project_context(db, Some(&input.project_id), &input.context_files);
    let existing_json = serde_json::to_string_pretty(&PlanSnapshot {
        title: existing.title.clone(),
        specification: existing.specification.clone(),
        architecture: existing.architecture.clone(),
        milestones: existing.milestones.clone(),
        tasks: existing.tasks.clone(),
    })?;

    let system_prompt = format!(
        "You are a principal software architect revising an existing plan. Preserve unchanged milestone and task IDs so structural diffs stay accurate. \
        Return ONLY valid JSON matching the exact schema:\n\
        {{\"title\": \"...\", \"specification\": \"...\", \"architecture\": \"...\", \"milestones\": [...], \"tasks\": [...]}}\n\n{ctx}"
    );

    let messages = vec![PromptMessage {
        role: "user".to_string(),
        content: format!(
            "Current Plan JSON:\n{existing_json}\n\nRevision Instructions:\n{}",
            input.instructions
        ),
    }];

    let raw = complete_provider_prompt(
        db,
        &input.provider_id,
        Some(&input.model),
        &system_prompt,
        &messages,
    )
    .await?;

    let json_text = extract_json_block(&raw);
    let parsed: PlanSnapshot = serde_json::from_str(json_text).map_err(|e| {
        AppError::Provider(format!(
            "AI revision response could not be parsed as plan JSON: {e}"
        ))
    })?;

    save_project_plan(
        db,
        SavePlanInput {
            project_id: input.project_id,
            title: parsed.title,
            specification: parsed.specification,
            architecture: parsed.architecture,
            milestones: parsed.milestones,
            tasks: parsed.tasks,
            revision_summary: format!("AI revision: {}", input.instructions),
        },
    )
}

pub fn update_plan_task_status(
    db: &Database,
    project_id: &str,
    task_id: &str,
    new_status: &str,
) -> AppResult<()> {
    let mut plan = get_project_plan(db, project_id)?;
    let mut found = false;
    for t in &mut plan.tasks {
        if t.id == task_id {
            t.status = new_status.to_string();
            found = true;
        }
    }
    if !found {
        return Err(AppError::NotFound(format!(
            "Task '{task_id}' not found in project plan"
        )));
    }
    save_project_plan(
        db,
        SavePlanInput {
            project_id: project_id.to_string(),
            title: plan.title,
            specification: plan.specification,
            architecture: plan.architecture,
            milestones: plan.milestones,
            tasks: plan.tasks,
            revision_summary: format!("Task {task_id} -> {new_status}"),
        },
    )?;
    Ok(())
}

pub fn list_plan_revisions(db: &Database, plan_id: &str) -> AppResult<Vec<PlanRevision>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, plan_id, version, summary, snapshot_json, created_at
             FROM plan_revisions WHERE plan_id = ?1 ORDER BY version DESC",
        )?;
        let rows = stmt
            .query_map(params![plan_id], |r| {
                Ok(PlanRevision {
                    id: r.get(0)?,
                    plan_id: r.get(1)?,
                    version: r.get(2)?,
                    summary: r.get(3)?,
                    snapshot_json: r.get(4)?,
                    created_at: r.get(5)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

pub fn diff_plan_revisions(
    db: &Database,
    plan_id: &str,
    from_version: i32,
    to_version: i32,
) -> AppResult<Vec<PlanDiffEntry>> {
    let (from_json, to_json) = db.with_conn(|conn| {
        let a: String = conn
            .query_row(
                "SELECT snapshot_json FROM plan_revisions WHERE plan_id = ?1 AND version = ?2",
                params![plan_id, from_version],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| {
                AppError::NotFound(format!("Plan revision v{from_version} not found"))
            })?;
        let b: String = conn
            .query_row(
                "SELECT snapshot_json FROM plan_revisions WHERE plan_id = ?1 AND version = ?2",
                params![plan_id, to_version],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Plan revision v{to_version} not found")))?;
        Ok((a, b))
    })?;

    let from_snap: PlanSnapshot = serde_json::from_str(&from_json)?;
    let to_snap: PlanSnapshot = serde_json::from_str(&to_json)?;
    Ok(compute_snapshot_diff(&from_snap, &to_snap))
}

fn compute_snapshot_diff(a: &PlanSnapshot, b: &PlanSnapshot) -> Vec<PlanDiffEntry> {
    let mut diffs = Vec::new();

    if a.specification != b.specification {
        diffs.push(PlanDiffEntry {
            section: "specification".to_string(),
            change_type: "modified".to_string(),
            item_id: "specification".to_string(),
            label: "Specification Document".to_string(),
            before: Some(a.specification.clone()),
            after: Some(b.specification.clone()),
        });
    }

    if a.architecture != b.architecture {
        diffs.push(PlanDiffEntry {
            section: "architecture".to_string(),
            change_type: "modified".to_string(),
            item_id: "architecture".to_string(),
            label: "Architecture Plan".to_string(),
            before: Some(a.architecture.clone()),
            after: Some(b.architecture.clone()),
        });
    }

    let a_ms: HashMap<&str, &Milestone> = a.milestones.iter().map(|m| (m.id.as_str(), m)).collect();
    let b_ms: HashMap<&str, &Milestone> = b.milestones.iter().map(|m| (m.id.as_str(), m)).collect();

    for (id, m) in &b_ms {
        match a_ms.get(id) {
            None => diffs.push(PlanDiffEntry {
                section: "milestone".to_string(),
                change_type: "added".to_string(),
                item_id: id.to_string(),
                label: m.title.clone(),
                before: None,
                after: Some(format!("{} ({})", m.title, m.status)),
            }),
            Some(prev) if *prev != *m => diffs.push(PlanDiffEntry {
                section: "milestone".to_string(),
                change_type: "modified".to_string(),
                item_id: id.to_string(),
                label: m.title.clone(),
                before: Some(format!("{} ({})", prev.title, prev.status)),
                after: Some(format!("{} ({})", m.title, m.status)),
            }),
            _ => {}
        }
    }
    for (id, m) in &a_ms {
        if !b_ms.contains_key(id) {
            diffs.push(PlanDiffEntry {
                section: "milestone".to_string(),
                change_type: "removed".to_string(),
                item_id: id.to_string(),
                label: m.title.clone(),
                before: Some(m.title.clone()),
                after: None,
            });
        }
    }

    let a_tasks: HashMap<&str, &PlanTask> = a.tasks.iter().map(|t| (t.id.as_str(), t)).collect();
    let b_tasks: HashMap<&str, &PlanTask> = b.tasks.iter().map(|t| (t.id.as_str(), t)).collect();

    for (id, t) in &b_tasks {
        match a_tasks.get(id) {
            None => diffs.push(PlanDiffEntry {
                section: "task".to_string(),
                change_type: "added".to_string(),
                item_id: id.to_string(),
                label: t.title.clone(),
                before: None,
                after: Some(format!("[{}] {} -> {}", t.priority, t.title, t.status)),
            }),
            Some(prev) if *prev != *t => diffs.push(PlanDiffEntry {
                section: "task".to_string(),
                change_type: "modified".to_string(),
                item_id: id.to_string(),
                label: t.title.clone(),
                before: Some(format!(
                    "[{}] {} -> {}",
                    prev.priority, prev.title, prev.status
                )),
                after: Some(format!("[{}] {} -> {}", t.priority, t.title, t.status)),
            }),
            _ => {}
        }
    }
    for (id, t) in &a_tasks {
        if !b_tasks.contains_key(id) {
            diffs.push(PlanDiffEntry {
                section: "task".to_string(),
                change_type: "removed".to_string(),
                item_id: id.to_string(),
                label: t.title.clone(),
                before: Some(t.title.clone()),
                after: None,
            });
        }
    }

    diffs
}

pub fn extract_json_block(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            if end >= start {
                return &trimmed[start..=end];
            }
        }
    }
    trimmed
}

fn map_plan_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ProjectPlan> {
    let m_json: String = r.get(5)?;
    let t_json: String = r.get(6)?;
    Ok(ProjectPlan {
        id: r.get(0)?,
        project_id: r.get(1)?,
        title: r.get(2)?,
        specification: r.get(3)?,
        architecture: r.get(4)?,
        milestones: serde_json::from_str(&m_json).unwrap_or_default(),
        tasks: serde_json::from_str(&t_json).unwrap_or_default(),
        version: r.get(7)?,
        updated_at: r.get(8)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects::create_new_project;
    use crate::projects::CreateProjectInput;
    use tempfile::TempDir;

    #[test]
    fn saves_plan_revisions_and_computes_diffs() {
        let db = Database::open_in_memory().unwrap();
        let tmp = TempDir::new().unwrap();
        let proj = create_new_project(
            &db,
            CreateProjectInput {
                parent_dir: tmp.path().to_string_lossy().to_string(),
                name: "plan-app".into(),
                template: "blank".into(),
                init_git: false,
            },
        )
        .unwrap();

        let p1 = get_project_plan(&db, &proj.id).unwrap();
        assert_eq!(p1.version, 1);

        let p2 = save_project_plan(
            &db,
            SavePlanInput {
                project_id: proj.id.clone(),
                title: p1.title.clone(),
                specification: "Updated spec".into(),
                architecture: p1.architecture.clone(),
                milestones: vec![Milestone {
                    id: "m1".into(),
                    title: "Core Foundation".into(),
                    description: "Base modules".into(),
                    status: "in_progress".into(),
                    order: 1,
                }],
                tasks: vec![PlanTask {
                    id: "t1".into(),
                    milestone_id: "m1".into(),
                    title: "Implement auth".into(),
                    description: "Add keyring storage".into(),
                    status: "todo".into(),
                    priority: "high".into(),
                    assigned_role: "security".into(),
                    depends_on: vec![],
                    acceptance_criteria: vec!["Zero plaintext secrets".into()],
                }],
                revision_summary: "Added core milestone and auth task".into(),
            },
        )
        .unwrap();
        assert_eq!(p2.version, 2);

        let diffs = diff_plan_revisions(&db, &p2.id, 1, 2).unwrap();
        assert!(diffs
            .iter()
            .any(|d| d.section == "specification" && d.change_type == "modified"));
        assert!(diffs
            .iter()
            .any(|d| d.section == "milestone" && d.change_type == "added"));
        assert!(diffs
            .iter()
            .any(|d| d.section == "task" && d.change_type == "added"));
    }
}
