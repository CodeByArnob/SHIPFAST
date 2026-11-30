use crate::agents::ApprovalCoordinator;
use crate::ai::{complete_provider_prompt, PromptMessage};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    ApprovalRequest, RiskLevel, WorkflowDefinition, WorkflowGraphEdge, WorkflowGraphNode,
    WorkflowNodeExecution, WorkflowRun,
};
use crate::projects::get_project_by_id;
use crate::security::audit::record_audit;
use crate::security::policy::{classify_command, evaluate_policy, PolicyDecision};
use crate::security::secrets::redact_secrets;
use crate::terminal::run_command_captured;
use crate::verification::{run_verification_suite, RunVerificationInput};
use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

#[derive(Clone, Default)]
pub struct WorkflowCancelHub {
    flags: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl WorkflowCancelHub {
    fn register(&self, run_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.flags.lock() {
            guard.insert(run_id.to_string(), flag.clone());
        }
        flag
    }

    pub fn cancel(&self, run_id: &str) {
        if let Ok(guard) = self.flags.lock() {
            if let Some(f) = guard.get(run_id) {
                f.store(true, Ordering::SeqCst);
            }
        }
    }

    fn remove(&self, run_id: &str) {
        if let Ok(mut guard) = self.flags.lock() {
            guard.remove(run_id);
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowEventPayload {
    run: WorkflowRun,
}

pub fn list_workflows(db: &Database, project_id: &str) -> AppResult<Vec<WorkflowDefinition>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, name, description, trigger_type, nodes_json, edges_json, created_at, updated_at
             FROM workflows WHERE project_id = ?1 ORDER BY updated_at DESC",
        )?;
        let rows = stmt
            .query_map(params![project_id], map_workflow_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

pub fn get_workflow(db: &Database, workflow_id: &str) -> AppResult<WorkflowDefinition> {
    db.with_conn(|conn| {
        conn.query_row(
            "SELECT id, project_id, name, description, trigger_type, nodes_json, edges_json, created_at, updated_at
             FROM workflows WHERE id = ?1",
            params![workflow_id],
            map_workflow_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Workflow '{workflow_id}' not found")))
    })
}

pub fn save_workflow(db: &Database, mut wf: WorkflowDefinition) -> AppResult<WorkflowDefinition> {
    if wf.name.trim().is_empty() {
        return Err(AppError::Validation(
            "Workflow name cannot be empty".to_string(),
        ));
    }
    validate_workflow_dag(&wf.nodes, &wf.edges)?;

    let now = Utc::now().to_rfc3339();
    if wf.id.trim().is_empty() {
        wf.id = Uuid::new_v4().to_string();
        wf.created_at = now.clone();
    } else if wf.created_at.trim().is_empty() {
        wf.created_at = now.clone();
    }
    wf.updated_at = now;

    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO workflows (id, project_id, name, description, trigger_type, nodes_json, edges_json, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                trigger_type = excluded.trigger_type,
                nodes_json = excluded.nodes_json,
                edges_json = excluded.edges_json,
                updated_at = excluded.updated_at",
            params![
                wf.id,
                wf.project_id,
                wf.name.trim(),
                wf.description.trim(),
                wf.trigger_type,
                serde_json::to_string(&wf.nodes)?,
                serde_json::to_string(&wf.edges)?,
                wf.created_at,
                wf.updated_at
            ],
        )?;
        Ok(())
    })?;

    Ok(wf)
}

pub fn delete_workflow(db: &Database, workflow_id: &str) -> AppResult<()> {
    db.with_conn(|conn| {
        conn.execute("DELETE FROM workflows WHERE id = ?1", params![workflow_id])?;
        Ok(())
    })
}

pub fn list_workflow_runs(db: &Database, project_id: &str) -> AppResult<Vec<WorkflowRun>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, workflow_id, project_id, status, node_runs_json, logs_json, created_at, completed_at
             FROM workflow_runs WHERE project_id = ?1 ORDER BY created_at DESC LIMIT 30",
        )?;
        let rows = stmt
            .query_map(params![project_id], map_workflow_run_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

pub fn validate_workflow_dag(
    nodes: &[WorkflowGraphNode],
    edges: &[WorkflowGraphEdge],
) -> AppResult<()> {
    let ids: HashSet<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
    let mut in_deg: HashMap<&str, usize> = ids.iter().map(|&id| (id, 0)).collect();
    let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();

    for e in edges {
        if !ids.contains(e.source.as_str()) || !ids.contains(e.target.as_str()) {
            return Err(AppError::Validation(format!(
                "Edge '{}' references an unknown node",
                e.id
            )));
        }
        *in_deg.entry(e.target.as_str()).or_insert(0) += 1;
        adj.entry(e.source.as_str())
            .or_default()
            .push(e.target.as_str());
    }

    let mut q: VecDeque<&str> = in_deg
        .iter()
        .filter_map(|(&id, &deg)| if deg == 0 { Some(id) } else { None })
        .collect();
    let mut visited = 0usize;

    while let Some(u) = q.pop_front() {
        visited += 1;
        if let Some(nexts) = adj.get(u) {
            for &v in nexts {
                if let Some(d) = in_deg.get_mut(v) {
                    *d -= 1;
                    if *d == 0 {
                        q.push_back(v);
                    }
                }
            }
        }
    }

    if visited != nodes.len() {
        return Err(AppError::Validation(
            "Workflow graph contains a cycle. Workflows must be acyclic (DAG).".to_string(),
        ));
    }

    Ok(())
}

pub fn execute_workflow(
    app: AppHandle,
    db: Database,
    approvals: ApprovalCoordinator,
    cancels: WorkflowCancelHub,
    workflow_id: &str,
) -> AppResult<WorkflowRun> {
    let wf = get_workflow(&db, workflow_id)?;
    validate_workflow_dag(&wf.nodes, &wf.edges)?;
    let _project = get_project_by_id(&db, &wf.project_id)?;

    let run_id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    let initial_nodes: Vec<WorkflowNodeExecution> = wf
        .nodes
        .iter()
        .map(|n| WorkflowNodeExecution {
            node_id: n.id.clone(),
            label: n.data.label.clone(),
            kind: n.data.kind.clone(),
            status: "pending".to_string(),
            attempt: 0,
            output: String::new(),
            duration_ms: None,
        })
        .collect();

    let run = WorkflowRun {
        id: run_id.clone(),
        workflow_id: wf.id.clone(),
        project_id: wf.project_id.clone(),
        status: "running".to_string(),
        node_runs: initial_nodes,
        logs: vec![format!("[{}] Started workflow '{}'", created_at, wf.name)],
        created_at: created_at.clone(),
        completed_at: None,
    };

    persist_workflow_run(&db, &run, true)?;
    let cancel_flag = cancels.register(&run_id);
    let run_clone = run.clone();
    tokio::spawn(async move {
        run_workflow_task(
            Some(app),
            db,
            approvals,
            cancels,
            cancel_flag,
            wf,
            run_clone,
        )
        .await;
    });

    Ok(run)
}

pub fn cancel_workflow_run(
    db: &Database,
    cancels: &WorkflowCancelHub,
    approvals: &ApprovalCoordinator,
    run_id: &str,
) -> AppResult<WorkflowRun> {
    cancels.cancel(run_id);
    let pending = crate::agents::list_pending_approvals(db, None)?;
    for req in pending {
        if req.workflow_run_id.as_deref() == Some(run_id) {
            let _ = crate::agents::resolve_approval(
                db,
                approvals,
                &req.id,
                false,
                Some("Workflow cancelled"),
            );
        }
    }
    db.with_conn(|conn| {
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE workflow_runs SET status = 'cancelled', completed_at = ?1 WHERE id = ?2",
            params![now, run_id],
        )?;
        conn.query_row(
            "SELECT id, workflow_id, project_id, status, node_runs_json, logs_json, created_at, completed_at
             FROM workflow_runs WHERE id = ?1",
            params![run_id],
            map_workflow_run_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Workflow run '{run_id}' not found")))
    })
}

pub async fn run_workflow_task(
    app: Option<AppHandle>,
    db: Database,
    approvals: ApprovalCoordinator,
    cancels: WorkflowCancelHub,
    cancel_flag: Arc<AtomicBool>,
    wf: WorkflowDefinition,
    mut run: WorkflowRun,
) {
    let node_map: HashMap<String, WorkflowGraphNode> = wf
        .nodes
        .iter()
        .cloned()
        .map(|n| (n.id.clone(), n))
        .collect();
    let order = topological_order(&wf.nodes, &wf.edges);
    let mut incoming: HashMap<String, Vec<&WorkflowGraphEdge>> = HashMap::new();
    for e in &wf.edges {
        incoming.entry(e.target.clone()).or_default().push(e);
    }

    let mut outcomes: HashMap<String, (bool, bool, String)> = HashMap::new(); // (executed, passed_or_true, output)
    let mut overall_ok = true;

    for node_id in order {
        if cancel_flag.load(Ordering::SeqCst) {
            run.status = "cancelled".to_string();
            run.logs.push("Workflow cancelled by user.".to_string());
            break;
        }

        let Some(node) = node_map.get(&node_id) else {
            continue;
        };

        // Determine if incoming edges activate this node
        let inc = incoming.get(&node_id);
        let should_run = match inc {
            None => true,
            Some(edges) if edges.is_empty() => true,
            Some(edges) => edges.iter().any(|e| {
                let Some((src_exec, src_ok, _)) = outcomes.get(&e.source) else {
                    return false;
                };
                if !*src_exec {
                    return false;
                }
                match e.condition.as_deref().unwrap_or("success") {
                    "always" => true,
                    "failure" | "false" => !*src_ok,
                    _ => *src_ok,
                }
            }),
        };

        if !should_run {
            set_node_state(
                &mut run,
                &node_id,
                "skipped",
                0,
                "Branch condition not matched",
                Some(0),
            );
            outcomes.insert(node_id.clone(), (false, false, String::new()));
            let _ = persist_workflow_run(&db, &run, false);
            emit_wf(app.as_ref(), &run);
            continue;
        }

        let max_attempts = node.data.max_retries + 1;
        let mut passed = false;
        let mut final_output = String::new();
        let start = std::time::Instant::now();

        for attempt in 1..=max_attempts {
            set_node_state(&mut run, &node_id, "running", attempt, "", None);
            run.logs.push(format!(
                "Executing node '{}' (attempt {}/{})",
                node.data.label, attempt, max_attempts
            ));
            let _ = persist_workflow_run(&db, &run, false);
            emit_wf(app.as_ref(), &run);

            let res =
                execute_single_node(app.as_ref(), &db, &approvals, &mut run, node, &outcomes).await;

            match res {
                Ok((ok_val, out_txt)) => {
                    passed = ok_val;
                    final_output = redact_secrets(&out_txt);
                    if passed || node.data.kind == "condition" {
                        break;
                    }
                }
                Err(e) => {
                    passed = false;
                    final_output = redact_secrets(&e.to_string());
                }
            }

            if attempt < max_attempts && node.data.retry_delay_ms > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(
                    node.data.retry_delay_ms.min(10_000),
                ))
                .await;
            }
        }

        let dur = start.elapsed().as_millis() as i64;
        let node_status = if node.data.kind == "condition" || passed {
            "passed"
        } else {
            overall_ok = false;
            "failed"
        };

        set_node_state(
            &mut run,
            &node_id,
            node_status,
            max_attempts.min(1),
            &final_output,
            Some(dur),
        );
        run.logs.push(format!(
            "Node '{}' finished with status '{}' ({}ms)",
            node.data.label, node_status, dur
        ));
        outcomes.insert(node_id.clone(), (true, passed, final_output));
        let _ = persist_workflow_run(&db, &run, false);
        emit_wf(app.as_ref(), &run);
    }

    if run.status != "cancelled" {
        run.status = if overall_ok { "passed" } else { "failed" }.to_string();
    }
    run.completed_at = Some(Utc::now().to_rfc3339());
    let _ = persist_workflow_run(&db, &run, false);
    emit_wf(app.as_ref(), &run);
    cancels.remove(&run.id);
}

async fn execute_single_node(
    app: Option<&AppHandle>,
    db: &Database,
    approvals: &ApprovalCoordinator,
    run: &mut WorkflowRun,
    node: &WorkflowGraphNode,
    outcomes: &HashMap<String, (bool, bool, String)>,
) -> AppResult<(bool, String)> {
    let cfg = &node.data.config;
    match node.data.kind.as_str() {
        "trigger" => Ok((true, "Trigger activated.".to_string())),
        "condition" => {
            let expr = cfg
                .get("expression")
                .and_then(|v| v.as_str())
                .unwrap_or("all_previous_passed");
            let eval = match expr {
                "any_failed" => outcomes.values().any(|(exec, ok, _)| *exec && !*ok),
                _ => outcomes.values().all(|(exec, ok, _)| !*exec || *ok),
            };
            Ok((eval, format!("Condition '{expr}' evaluated to {eval}")))
        }
        "approval" => {
            let prompt = cfg
                .get("prompt")
                .and_then(|v| v.as_str())
                .unwrap_or("Workflow requires human approval to continue.");
            let req = ApprovalRequest {
                id: Uuid::new_v4().to_string(),
                run_id: None,
                workflow_run_id: Some(run.id.clone()),
                project_id: run.project_id.clone(),
                action_type: "workflow_approval".to_string(),
                description: prompt.to_string(),
                command_or_target: node.data.label.clone(),
                risk_level: RiskLevel::Moderate,
                status: "pending".to_string(),
                created_at: Utc::now().to_rfc3339(),
                resolved_at: None,
            };
            let rx = approvals.register_waiter(&req.id);
            db.with_conn(|conn| {
                conn.execute(
                    "INSERT INTO approval_requests (id, run_id, workflow_run_id, project_id, action_type, description, command_or_target, risk_level, status, created_at)
                     VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, 'moderate', 'pending', ?7)",
                    params![
                        req.id,
                        req.workflow_run_id,
                        req.project_id,
                        req.action_type,
                        req.description,
                        req.command_or_target,
                        req.created_at
                    ],
                )?;
                Ok(())
            })?;
            run.status = "awaiting_approval".to_string();
            let _ = persist_workflow_run(db, run, false);
            emit_wf(app, run);

            let approved = rx.await.unwrap_or(false);
            run.status = "running".to_string();
            Ok((
                approved,
                if approved {
                    "Approved by operator.".to_string()
                } else {
                    "Denied by operator.".to_string()
                },
            ))
        }
        "verification" => {
            let vrun = run_verification_suite(
                app,
                db,
                RunVerificationInput {
                    project_id: run.project_id.clone(),
                    include_tests: cfg.get("tests").and_then(|v| v.as_bool()).unwrap_or(true),
                    include_build: cfg.get("build").and_then(|v| v.as_bool()).unwrap_or(true),
                    include_lint: cfg.get("lint").and_then(|v| v.as_bool()).unwrap_or(true),
                    include_typecheck: cfg
                        .get("typecheck")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true),
                    include_security: cfg
                        .get("security")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true),
                },
            )
            .await?;
            Ok((vrun.status == "passed", vrun.report_markdown))
        }
        "command" => {
            let cmd = cfg
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if cmd.is_empty() {
                return Err(AppError::Validation(
                    "Command node has no command configured".to_string(),
                ));
            }
            let policy = db.get_security_policy(Some(&run.project_id))?;
            let assessment = classify_command(cmd, &policy.extra_blocked_patterns);
            if assessment.risk == RiskLevel::Forbidden {
                return Err(AppError::Security(assessment.reason));
            }
            let decision = evaluate_policy(&policy, "run_command", assessment.risk);
            if decision == PolicyDecision::Deny {
                return Err(AppError::Security("Command denied by policy".to_string()));
            }
            if decision == PolicyDecision::RequireApproval {
                let req = ApprovalRequest {
                    id: Uuid::new_v4().to_string(),
                    run_id: None,
                    workflow_run_id: Some(run.id.clone()),
                    project_id: run.project_id.clone(),
                    action_type: "workflow_command".to_string(),
                    description: format!(
                        "Workflow node '{}' wants to run command",
                        node.data.label
                    ),
                    command_or_target: redact_secrets(cmd),
                    risk_level: assessment.risk,
                    status: "pending".to_string(),
                    created_at: Utc::now().to_rfc3339(),
                    resolved_at: None,
                };
                let rx = approvals.register_waiter(&req.id);
                db.with_conn(|conn| {
                    conn.execute(
                        "INSERT INTO approval_requests (id, run_id, workflow_run_id, project_id, action_type, description, command_or_target, risk_level, status, created_at)
                         VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8)",
                        params![
                            req.id,
                            req.workflow_run_id,
                            req.project_id,
                            req.action_type,
                            req.description,
                            req.command_or_target,
                            req.risk_level.as_str(),
                            req.created_at
                        ],
                    )?;
                    Ok(())
                })?;
                run.status = "awaiting_approval".to_string();
                let _ = persist_workflow_run(db, run, false);
                emit_wf(app, run);
                let approved = rx.await.unwrap_or(false);
                run.status = "running".to_string();
                if !approved {
                    return Ok((false, format!("User denied command '{cmd}'")));
                }
            }

            let project = get_project_by_id(db, &run.project_id)?;
            let out = run_command_captured(Path::new(&project.path), cmd, 120).await?;
            let ok = !out.timed_out && out.exit_code == Some(0);
            let _ = db.with_conn(|conn| {
                record_audit(
                    conn,
                    Some(&run.project_id),
                    "workflow",
                    "run_command",
                    cmd,
                    assessment.risk,
                    if ok { "allowed" } else { "error" },
                    &format!("exit={:?}", out.exit_code),
                )?;
                Ok(())
            });
            Ok((
                ok,
                format!("Exit {:?}\n{}\n{}", out.exit_code, out.stdout, out.stderr),
            ))
        }
        "agent" => {
            let goal = cfg
                .get("goal")
                .and_then(|v| v.as_str())
                .unwrap_or("Review workspace state");
            let role = cfg
                .get("role")
                .and_then(|v| v.as_str())
                .unwrap_or("reviewer");
            let providers = crate::ai::list_providers(db)?;
            let provider = providers.into_iter().find(|p| p.enabled).ok_or_else(|| {
                AppError::Provider("No enabled AI provider configured for agent node".into())
            })?;
            let reply = complete_provider_prompt(
                db,
                &provider.id,
                None,
                &format!("You are the SHIPFAST {role} workflow agent. Provide concise engineering output."),
                &[PromptMessage {
                    role: "user".to_string(),
                    content: goal.to_string(),
                }],
            )
            .await?;
            Ok((true, reply))
        }
        other => Err(AppError::Validation(format!(
            "Unsupported workflow node kind '{other}'"
        ))),
    }
}

fn topological_order(nodes: &[WorkflowGraphNode], edges: &[WorkflowGraphEdge]) -> Vec<String> {
    let mut in_deg: HashMap<String, usize> = nodes.iter().map(|n| (n.id.clone(), 0)).collect();
    let mut adj: HashMap<String, Vec<String>> = HashMap::new();
    for e in edges {
        *in_deg.entry(e.target.clone()).or_insert(0) += 1;
        adj.entry(e.source.clone())
            .or_default()
            .push(e.target.clone());
    }
    let mut q: VecDeque<String> = nodes
        .iter()
        .filter(|n| in_deg.get(&n.id).copied().unwrap_or(0) == 0)
        .map(|n| n.id.clone())
        .collect();
    let mut out = Vec::new();
    while let Some(u) = q.pop_front() {
        out.push(u.clone());
        if let Some(nexts) = adj.get(&u) {
            for v in nexts {
                if let Some(d) = in_deg.get_mut(v) {
                    *d -= 1;
                    if *d == 0 {
                        q.push_back(v.clone());
                    }
                }
            }
        }
    }
    out
}

fn set_node_state(
    run: &mut WorkflowRun,
    node_id: &str,
    status: &str,
    attempt: u32,
    output: &str,
    duration_ms: Option<i64>,
) {
    for nr in &mut run.node_runs {
        if nr.node_id == node_id {
            nr.status = status.to_string();
            if attempt > 0 {
                nr.attempt = attempt;
            }
            if !output.is_empty() {
                nr.output = output.to_string();
            }
            if let Some(d) = duration_ms {
                nr.duration_ms = Some(d);
            }
        }
    }
}

fn persist_workflow_run(db: &Database, run: &WorkflowRun, insert: bool) -> AppResult<()> {
    db.with_conn(|conn| {
        let nr_json = serde_json::to_string(&run.node_runs)?;
        let logs_json = serde_json::to_string(&run.logs)?;
        if insert {
            conn.execute(
                "INSERT INTO workflow_runs (id, workflow_id, project_id, status, node_runs_json, logs_json, created_at, completed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    run.id,
                    run.workflow_id,
                    run.project_id,
                    run.status,
                    nr_json,
                    logs_json,
                    run.created_at,
                    run.completed_at
                ],
            )?;
        } else {
            conn.execute(
                "UPDATE workflow_runs SET status = ?1, node_runs_json = ?2, logs_json = ?3, completed_at = ?4 WHERE id = ?5",
                params![run.status, nr_json, logs_json, run.completed_at, run.id],
            )?;
        }
        Ok(())
    })
}

fn emit_wf(app: Option<&AppHandle>, run: &WorkflowRun) {
    if let Some(a) = app {
        let _ = a.emit("workflow:update", WorkflowEventPayload { run: run.clone() });
    }
}

fn map_workflow_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<WorkflowDefinition> {
    let nodes_json: String = r.get(5)?;
    let edges_json: String = r.get(6)?;
    Ok(WorkflowDefinition {
        id: r.get(0)?,
        project_id: r.get(1)?,
        name: r.get(2)?,
        description: r.get(3)?,
        trigger_type: r.get(4)?,
        nodes: serde_json::from_str(&nodes_json).unwrap_or_default(),
        edges: serde_json::from_str(&edges_json).unwrap_or_default(),
        created_at: r.get(7)?,
        updated_at: r.get(8)?,
    })
}

fn map_workflow_run_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<WorkflowRun> {
    let nr_json: String = r.get(4)?;
    let logs_json: String = r.get(5)?;
    Ok(WorkflowRun {
        id: r.get(0)?,
        workflow_id: r.get(1)?,
        project_id: r.get(2)?,
        status: r.get(3)?,
        node_runs: serde_json::from_str(&nr_json).unwrap_or_default(),
        logs: serde_json::from_str(&logs_json).unwrap_or_default(),
        created_at: r.get(6)?,
        completed_at: r.get(7)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{WorkflowNodeData, WorkflowNodePosition};
    use crate::projects::{create_new_project, CreateProjectInput};
    use tempfile::TempDir;

    #[test]
    fn rejects_cyclic_workflow_dag() {
        let n1 = WorkflowGraphNode {
            id: "a".into(),
            node_type: "trigger".into(),
            position: WorkflowNodePosition { x: 0.0, y: 0.0 },
            data: WorkflowNodeData {
                label: "Start".into(),
                kind: "trigger".into(),
                config: HashMap::new(),
                max_retries: 0,
                retry_delay_ms: 0,
            },
        };
        let n2 = WorkflowGraphNode {
            id: "b".into(),
            node_type: "command".into(),
            position: WorkflowNodePosition { x: 100.0, y: 0.0 },
            data: WorkflowNodeData {
                label: "Cmd".into(),
                kind: "command".into(),
                config: HashMap::new(),
                max_retries: 0,
                retry_delay_ms: 0,
            },
        };
        let edges = vec![
            WorkflowGraphEdge {
                id: "e1".into(),
                source: "a".into(),
                target: "b".into(),
                label: None,
                condition: None,
            },
            WorkflowGraphEdge {
                id: "e2".into(),
                source: "b".into(),
                target: "a".into(),
                label: None,
                condition: None,
            },
        ];
        assert!(validate_workflow_dag(&[n1, n2], &edges).is_err());
    }

    #[tokio::test]
    async fn executes_trigger_command_condition_workflow() {
        let db = Database::open_in_memory().unwrap();
        let tmp = TempDir::new().unwrap();
        let proj = create_new_project(
            &db,
            CreateProjectInput {
                parent_dir: tmp.path().to_string_lossy().to_string(),
                name: "wf-demo".into(),
                template: "blank".into(),
                init_git: false,
            },
        )
        .unwrap();

        let mut cmd_cfg = HashMap::new();
        cmd_cfg.insert("command".into(), serde_json::json!("echo shipfast-ok"));

        let wf = save_workflow(
            &db,
            WorkflowDefinition {
                id: String::new(),
                project_id: proj.id.clone(),
                name: "CI Check".into(),
                description: "Echo and branch".into(),
                trigger_type: "manual".into(),
                nodes: vec![
                    WorkflowGraphNode {
                        id: "n1".into(),
                        node_type: "trigger".into(),
                        position: WorkflowNodePosition { x: 0.0, y: 0.0 },
                        data: WorkflowNodeData {
                            label: "Trigger".into(),
                            kind: "trigger".into(),
                            config: HashMap::new(),
                            max_retries: 0,
                            retry_delay_ms: 0,
                        },
                    },
                    WorkflowGraphNode {
                        id: "n2".into(),
                        node_type: "command".into(),
                        position: WorkflowNodePosition { x: 200.0, y: 0.0 },
                        data: WorkflowNodeData {
                            label: "Echo".into(),
                            kind: "command".into(),
                            config: cmd_cfg,
                            max_retries: 0,
                            retry_delay_ms: 0,
                        },
                    },
                    WorkflowGraphNode {
                        id: "n3".into(),
                        node_type: "condition".into(),
                        position: WorkflowNodePosition { x: 400.0, y: 0.0 },
                        data: WorkflowNodeData {
                            label: "Check".into(),
                            kind: "condition".into(),
                            config: HashMap::new(),
                            max_retries: 0,
                            retry_delay_ms: 0,
                        },
                    },
                ],
                edges: vec![
                    WorkflowGraphEdge {
                        id: "e1".into(),
                        source: "n1".into(),
                        target: "n2".into(),
                        label: None,
                        condition: Some("success".into()),
                    },
                    WorkflowGraphEdge {
                        id: "e2".into(),
                        source: "n2".into(),
                        target: "n3".into(),
                        label: None,
                        condition: Some("success".into()),
                    },
                ],
                created_at: String::new(),
                updated_at: String::new(),
            },
        )
        .unwrap();

        let run = WorkflowRun {
            id: Uuid::new_v4().to_string(),
            workflow_id: wf.id.clone(),
            project_id: proj.id.clone(),
            status: "running".into(),
            node_runs: wf
                .nodes
                .iter()
                .map(|n| WorkflowNodeExecution {
                    node_id: n.id.clone(),
                    label: n.data.label.clone(),
                    kind: n.data.kind.clone(),
                    status: "pending".into(),
                    attempt: 0,
                    output: String::new(),
                    duration_ms: None,
                })
                .collect(),
            logs: vec![],
            created_at: Utc::now().to_rfc3339(),
            completed_at: None,
        };
        persist_workflow_run(&db, &run, true).unwrap();
        let cancels = WorkflowCancelHub::default();
        let flag = cancels.register(&run.id);
        run_workflow_task(
            None,
            db.clone(),
            ApprovalCoordinator::default(),
            cancels,
            flag,
            wf,
            run,
        )
        .await;

        let runs = list_workflow_runs(&db, &proj.id).unwrap();
        assert_eq!(runs[0].status, "passed");
        assert!(runs[0].node_runs.iter().all(|n| n.status == "passed"));
    }
}
