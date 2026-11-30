pub mod agents;
pub mod ai;
pub mod db;
pub mod error;
pub mod git;
pub mod models;
pub mod plans;
pub mod projects;
pub mod releases;
pub mod security;
pub mod terminal;
pub mod verification;
pub mod workflows;

use agents::{AgentControlHub, AgentRunDetails, ApprovalCoordinator, StartAgentRunInput};
use ai::{CreateThreadInput, SaveProviderInput, SendMessageInput};
use db::Database;
use error::AppResult;
use models::{
    AgentRun, AiProviderConfig, AppSettings, ApprovalRequest, AuditLogEntry, ChatMessage,
    ChatThread, DashboardSummary, FileContent, FileNode, GitBranchInfo, GitCommitInfo,
    GitRepoStatus, GitStashEntry, PlanDiffEntry, PlanRevision, Project, ProjectPlan,
    ProjectSearchResult, ProviderTestResult, ReleaseRecord, SecurityPolicyConfig, VerificationRun,
    WorkflowDefinition, WorkflowRun,
};
use plans::{GeneratePlanInput, RevisePlanInput, SavePlanInput};
use projects::{CloneProjectInput, CreateProjectInput, UpdateProjectConfigInput};
use releases::{BumpVersionResult, PrepareReleaseInput, ProjectVersionInfo};
use tauri::{AppHandle, Manager, State};
use terminal::{TerminalManager, TerminalSpawned};
use verification::RunVerificationInput;
use workflows::WorkflowCancelHub;

pub struct AppState {
    pub db: Database,
    pub terminal: TerminalManager,
    pub approvals: ApprovalCoordinator,
    pub agent_hub: AgentControlHub,
    pub workflow_cancels: WorkflowCancelHub,
}

#[tauri::command]
fn health_check() -> &'static str {
    "shipfast-ok"
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> AppResult<AppSettings> {
    state.db.get_settings()
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings: AppSettings) -> AppResult<AppSettings> {
    state.db.save_settings(&settings)
}

#[tauri::command]
fn get_dashboard_summary(state: State<'_, AppState>) -> AppResult<DashboardSummary> {
    state.db.get_dashboard_summary()
}

// Projects
#[tauri::command]
fn list_projects(state: State<'_, AppState>) -> AppResult<Vec<Project>> {
    projects::list_projects(&state.db)
}

#[tauri::command]
fn open_existing_project(state: State<'_, AppState>, path: String) -> AppResult<Project> {
    projects::open_existing_project(&state.db, &path)
}

#[tauri::command]
fn create_new_project(state: State<'_, AppState>, input: CreateProjectInput) -> AppResult<Project> {
    projects::create_new_project(&state.db, input)
}

#[tauri::command]
fn clone_git_project(state: State<'_, AppState>, input: CloneProjectInput) -> AppResult<Project> {
    projects::clone_git_project(&state.db, input)
}

#[tauri::command]
fn update_project_config(
    state: State<'_, AppState>,
    input: UpdateProjectConfigInput,
) -> AppResult<Project> {
    projects::update_project_config(&state.db, input)
}

#[tauri::command]
fn remove_project(state: State<'_, AppState>, project_id: String) -> AppResult<()> {
    projects::remove_project(&state.db, &project_id)
}

#[tauri::command]
fn index_project_files(state: State<'_, AppState>, project_id: String) -> AppResult<Project> {
    projects::index_project_files(&state.db, &project_id)
}

#[tauri::command]
fn get_file_tree(state: State<'_, AppState>, project_id: String) -> AppResult<Vec<FileNode>> {
    projects::get_file_tree(&state.db, &project_id)
}

#[tauri::command]
fn read_project_file(
    state: State<'_, AppState>,
    project_id: String,
    relative_path: String,
) -> AppResult<FileContent> {
    projects::read_project_file(&state.db, &project_id, &relative_path)
}

#[tauri::command]
fn write_project_file(
    state: State<'_, AppState>,
    project_id: String,
    relative_path: String,
    content: String,
) -> AppResult<FileContent> {
    projects::write_project_file(&state.db, &project_id, &relative_path, &content, "user")
}

#[tauri::command]
fn create_project_entry(
    state: State<'_, AppState>,
    project_id: String,
    relative_path: String,
    is_dir: bool,
) -> AppResult<()> {
    projects::create_project_entry(&state.db, &project_id, &relative_path, is_dir)
}

#[tauri::command]
fn delete_project_entry(
    state: State<'_, AppState>,
    project_id: String,
    relative_path: String,
) -> AppResult<()> {
    projects::delete_project_entry(&state.db, &project_id, &relative_path)
}

#[tauri::command]
fn rename_project_entry(
    state: State<'_, AppState>,
    project_id: String,
    old_relative_path: String,
    new_relative_path: String,
) -> AppResult<()> {
    projects::rename_project_entry(
        &state.db,
        &project_id,
        &old_relative_path,
        &new_relative_path,
    )
}

#[tauri::command]
fn search_project_files(
    state: State<'_, AppState>,
    project_id: String,
    query: String,
    max_results: Option<usize>,
) -> AppResult<Vec<ProjectSearchResult>> {
    projects::search_project_files(&state.db, &project_id, &query, max_results)
}

// Terminal PTY
#[tauri::command]
fn spawn_terminal(
    app: AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    cols: u16,
    rows: u16,
) -> AppResult<TerminalSpawned> {
    state
        .terminal
        .spawn(&app, &state.db, &project_id, cols, rows)
}

#[tauri::command]
fn write_terminal(state: State<'_, AppState>, session_id: String, data: String) -> AppResult<()> {
    state.terminal.write(&session_id, &data)
}

#[tauri::command]
fn resize_terminal(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    state.terminal.resize(&session_id, cols, rows)
}

#[tauri::command]
fn kill_terminal(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.terminal.kill(&session_id)
}

// AI Providers & Chat
#[tauri::command]
fn list_ai_providers(state: State<'_, AppState>) -> AppResult<Vec<AiProviderConfig>> {
    ai::list_providers(&state.db)
}

#[tauri::command]
fn save_ai_provider(
    state: State<'_, AppState>,
    input: SaveProviderInput,
) -> AppResult<AiProviderConfig> {
    ai::save_provider(&state.db, input)
}

#[tauri::command]
fn delete_ai_provider(state: State<'_, AppState>, provider_id: String) -> AppResult<()> {
    ai::delete_provider(&state.db, &provider_id)
}

#[tauri::command]
async fn test_ai_provider(
    state: State<'_, AppState>,
    provider_id: String,
) -> AppResult<ProviderTestResult> {
    ai::test_provider_connection(&state.db, &provider_id).await
}

#[tauri::command]
fn list_chat_threads(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> AppResult<Vec<ChatThread>> {
    ai::list_threads(&state.db, project_id.as_deref())
}

#[tauri::command]
fn create_chat_thread(
    state: State<'_, AppState>,
    input: CreateThreadInput,
) -> AppResult<ChatThread> {
    ai::create_thread(&state.db, input)
}

#[tauri::command]
fn update_thread_context(
    state: State<'_, AppState>,
    thread_id: String,
    context_files: Vec<String>,
    provider_id: Option<String>,
    model: Option<String>,
) -> AppResult<ChatThread> {
    ai::update_thread_context(&state.db, &thread_id, context_files, provider_id, model)
}

#[tauri::command]
fn delete_chat_thread(state: State<'_, AppState>, thread_id: String) -> AppResult<()> {
    ai::delete_thread(&state.db, &thread_id)
}

#[tauri::command]
fn list_chat_messages(
    state: State<'_, AppState>,
    thread_id: String,
) -> AppResult<Vec<ChatMessage>> {
    ai::list_messages(&state.db, &thread_id)
}

#[tauri::command]
async fn send_chat_message(
    app: AppHandle,
    state: State<'_, AppState>,
    input: SendMessageInput,
) -> AppResult<ChatMessage> {
    ai::send_chat_message(&app, &state.db, input).await
}

// Planning
#[tauri::command]
fn get_project_plan(state: State<'_, AppState>, project_id: String) -> AppResult<ProjectPlan> {
    plans::get_project_plan(&state.db, &project_id)
}

#[tauri::command]
fn save_project_plan(state: State<'_, AppState>, input: SavePlanInput) -> AppResult<ProjectPlan> {
    plans::save_project_plan(&state.db, input)
}

#[tauri::command]
async fn generate_ai_plan(
    state: State<'_, AppState>,
    input: GeneratePlanInput,
) -> AppResult<ProjectPlan> {
    plans::generate_ai_plan(&state.db, input).await
}

#[tauri::command]
async fn revise_ai_plan(
    state: State<'_, AppState>,
    input: RevisePlanInput,
) -> AppResult<ProjectPlan> {
    plans::revise_ai_plan(&state.db, input).await
}

#[tauri::command]
fn list_plan_revisions(
    state: State<'_, AppState>,
    plan_id: String,
) -> AppResult<Vec<PlanRevision>> {
    plans::list_plan_revisions(&state.db, &plan_id)
}

#[tauri::command]
fn diff_plan_revisions(
    state: State<'_, AppState>,
    plan_id: String,
    from_version: i32,
    to_version: i32,
) -> AppResult<Vec<PlanDiffEntry>> {
    plans::diff_plan_revisions(&state.db, &plan_id, from_version, to_version)
}

// Agents & Approvals
#[tauri::command]
fn list_agent_runs(state: State<'_, AppState>, project_id: String) -> AppResult<Vec<AgentRun>> {
    agents::list_agent_runs(&state.db, &project_id)
}

#[tauri::command]
fn get_agent_run_details(state: State<'_, AppState>, run_id: String) -> AppResult<AgentRunDetails> {
    agents::get_agent_run_details(&state.db, &run_id)
}

#[tauri::command]
fn start_agent_run(
    app: AppHandle,
    state: State<'_, AppState>,
    input: StartAgentRunInput,
) -> AppResult<AgentRun> {
    agents::start_agent_run(
        app,
        state.db.clone(),
        state.approvals.clone(),
        state.agent_hub.clone(),
        input,
    )
}

#[tauri::command]
fn pause_agent_run(state: State<'_, AppState>, run_id: String) -> AppResult<AgentRun> {
    agents::pause_agent_run(&state.db, &state.agent_hub, &run_id)
}

#[tauri::command]
fn resume_agent_run(
    app: AppHandle,
    state: State<'_, AppState>,
    run_id: String,
) -> AppResult<AgentRun> {
    agents::resume_agent_run(
        app,
        state.db.clone(),
        state.approvals.clone(),
        state.agent_hub.clone(),
        &run_id,
    )
}

#[tauri::command]
fn cancel_agent_run(state: State<'_, AppState>, run_id: String) -> AppResult<AgentRun> {
    agents::cancel_agent_run(&state.db, &state.agent_hub, &state.approvals, &run_id)
}

#[tauri::command]
fn retry_agent_run(
    app: AppHandle,
    state: State<'_, AppState>,
    run_id: String,
) -> AppResult<AgentRun> {
    agents::retry_agent_run(
        app,
        state.db.clone(),
        state.approvals.clone(),
        state.agent_hub.clone(),
        &run_id,
    )
}

#[tauri::command]
fn rollback_checkpoint(state: State<'_, AppState>, checkpoint_id: String) -> AppResult<()> {
    agents::rollback_checkpoint(&state.db, &checkpoint_id)
}

#[tauri::command]
fn list_pending_approvals(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> AppResult<Vec<ApprovalRequest>> {
    agents::list_pending_approvals(&state.db, project_id.as_deref())
}

#[tauri::command]
fn resolve_approval(
    state: State<'_, AppState>,
    approval_id: String,
    approved: bool,
    note: Option<String>,
) -> AppResult<ApprovalRequest> {
    agents::resolve_approval(
        &state.db,
        &state.approvals,
        &approval_id,
        approved,
        note.as_deref(),
    )
}

#[tauri::command]
fn get_security_policy(
    state: State<'_, AppState>,
    project_id: Option<String>,
) -> AppResult<SecurityPolicyConfig> {
    state.db.get_security_policy(project_id.as_deref())
}

#[tauri::command]
fn save_security_policy(
    state: State<'_, AppState>,
    policy: SecurityPolicyConfig,
) -> AppResult<SecurityPolicyConfig> {
    state.db.save_security_policy(&policy)
}

#[tauri::command]
fn list_audit_logs(
    state: State<'_, AppState>,
    project_id: Option<String>,
    limit: Option<usize>,
) -> AppResult<Vec<AuditLogEntry>> {
    state
        .db
        .list_audit_logs(project_id.as_deref(), limit.unwrap_or(200))
}

// Verification
#[tauri::command]
fn list_verification_runs(
    state: State<'_, AppState>,
    project_id: String,
) -> AppResult<Vec<VerificationRun>> {
    verification::list_verification_runs(&state.db, &project_id)
}

#[tauri::command]
async fn run_verification_suite(
    app: AppHandle,
    state: State<'_, AppState>,
    input: RunVerificationInput,
) -> AppResult<VerificationRun> {
    verification::run_verification_suite(Some(&app), &state.db, input).await
}

// Git
#[tauri::command]
fn get_git_status(state: State<'_, AppState>, project_id: String) -> AppResult<GitRepoStatus> {
    git::get_git_status(&state.db, &project_id)
}

#[tauri::command]
fn get_git_diff(
    state: State<'_, AppState>,
    project_id: String,
    file_path: Option<String>,
    staged: bool,
) -> AppResult<String> {
    git::get_git_diff(&state.db, &project_id, file_path.as_deref(), staged)
}

#[tauri::command]
fn list_git_branches(
    state: State<'_, AppState>,
    project_id: String,
) -> AppResult<Vec<GitBranchInfo>> {
    git::list_git_branches(&state.db, &project_id)
}

#[tauri::command]
fn list_git_stashes(
    state: State<'_, AppState>,
    project_id: String,
) -> AppResult<Vec<GitStashEntry>> {
    git::list_git_stashes(&state.db, &project_id)
}

#[tauri::command]
fn list_git_commits(
    state: State<'_, AppState>,
    project_id: String,
    limit: Option<usize>,
) -> AppResult<Vec<GitCommitInfo>> {
    git::list_git_commits(&state.db, &project_id, limit.unwrap_or(30))
}

#[tauri::command]
fn git_stage_files(
    state: State<'_, AppState>,
    project_id: String,
    paths: Vec<String>,
) -> AppResult<GitRepoStatus> {
    git::git_stage_files(&state.db, &project_id, paths)
}

#[tauri::command]
fn git_unstage_files(
    state: State<'_, AppState>,
    project_id: String,
    paths: Vec<String>,
) -> AppResult<GitRepoStatus> {
    git::git_unstage_files(&state.db, &project_id, paths)
}

#[tauri::command]
fn git_commit(
    state: State<'_, AppState>,
    project_id: String,
    message: String,
) -> AppResult<GitCommitInfo> {
    git::git_commit(&state.db, &project_id, &message)
}

#[tauri::command]
fn git_create_branch(
    state: State<'_, AppState>,
    project_id: String,
    name: String,
    checkout: bool,
) -> AppResult<Vec<GitBranchInfo>> {
    git::git_create_branch(&state.db, &project_id, &name, checkout)
}

#[tauri::command]
fn git_checkout_branch(
    state: State<'_, AppState>,
    project_id: String,
    name: String,
) -> AppResult<GitRepoStatus> {
    git::git_checkout_branch(&state.db, &project_id, &name)
}

#[tauri::command]
fn git_pull(state: State<'_, AppState>, project_id: String) -> AppResult<String> {
    git::git_pull(&state.db, &project_id)
}

#[tauri::command]
fn git_push(
    state: State<'_, AppState>,
    project_id: String,
    force_approved: bool,
) -> AppResult<String> {
    git::git_push(&state.db, &project_id, force_approved)
}

#[tauri::command]
fn git_stash_push(
    state: State<'_, AppState>,
    project_id: String,
    message: String,
) -> AppResult<Vec<GitStashEntry>> {
    git::git_stash_push(&state.db, &project_id, &message)
}

#[tauri::command]
fn git_stash_apply(
    state: State<'_, AppState>,
    project_id: String,
    index: usize,
    pop: bool,
) -> AppResult<GitRepoStatus> {
    git::git_stash_apply(&state.db, &project_id, index, pop)
}

#[tauri::command]
fn git_discard_changes(
    state: State<'_, AppState>,
    project_id: String,
    relative_path: String,
    explicit_confirm: bool,
) -> AppResult<GitRepoStatus> {
    git::git_discard_changes(&state.db, &project_id, &relative_path, explicit_confirm)
}

#[tauri::command]
fn git_delete_branch(
    state: State<'_, AppState>,
    project_id: String,
    name: String,
) -> AppResult<Vec<GitBranchInfo>> {
    git::git_delete_branch(&state.db, &project_id, &name)
}

#[tauri::command]
fn git_create_tag(
    state: State<'_, AppState>,
    project_id: String,
    tag_name: String,
    message: String,
) -> AppResult<()> {
    git::git_create_tag(&state.db, &project_id, &tag_name, &message)
}

// Workflows
#[tauri::command]
fn list_workflows(
    state: State<'_, AppState>,
    project_id: String,
) -> AppResult<Vec<WorkflowDefinition>> {
    workflows::list_workflows(&state.db, &project_id)
}

#[tauri::command]
fn save_workflow(
    state: State<'_, AppState>,
    workflow: WorkflowDefinition,
) -> AppResult<WorkflowDefinition> {
    workflows::save_workflow(&state.db, workflow)
}

#[tauri::command]
fn delete_workflow(state: State<'_, AppState>, workflow_id: String) -> AppResult<()> {
    workflows::delete_workflow(&state.db, &workflow_id)
}

#[tauri::command]
fn list_workflow_runs(
    state: State<'_, AppState>,
    project_id: String,
) -> AppResult<Vec<WorkflowRun>> {
    workflows::list_workflow_runs(&state.db, &project_id)
}

#[tauri::command]
fn execute_workflow(
    app: AppHandle,
    state: State<'_, AppState>,
    workflow_id: String,
) -> AppResult<WorkflowRun> {
    workflows::execute_workflow(
        app,
        state.db.clone(),
        state.approvals.clone(),
        state.workflow_cancels.clone(),
        &workflow_id,
    )
}

#[tauri::command]
fn cancel_workflow_run(state: State<'_, AppState>, run_id: String) -> AppResult<WorkflowRun> {
    workflows::cancel_workflow_run(
        &state.db,
        &state.workflow_cancels,
        &state.approvals,
        &run_id,
    )
}

// Releases
#[tauri::command]
fn get_project_version(
    state: State<'_, AppState>,
    project_id: String,
) -> AppResult<ProjectVersionInfo> {
    releases::get_project_version(&state.db, &project_id)
}

#[tauri::command]
fn bump_project_version(
    state: State<'_, AppState>,
    project_id: String,
    new_version: String,
) -> AppResult<BumpVersionResult> {
    releases::bump_project_version(&state.db, &project_id, &new_version)
}

#[tauri::command]
fn list_releases(state: State<'_, AppState>, project_id: String) -> AppResult<Vec<ReleaseRecord>> {
    releases::list_releases(&state.db, &project_id)
}

#[tauri::command]
fn prepare_release_draft(
    state: State<'_, AppState>,
    input: PrepareReleaseInput,
) -> AppResult<ReleaseRecord> {
    releases::prepare_release_draft(&state.db, input)
}

#[tauri::command]
fn update_release_draft(
    state: State<'_, AppState>,
    release_id: String,
    title: String,
    changelog: String,
) -> AppResult<ReleaseRecord> {
    releases::update_release_draft(&state.db, &release_id, &title, &changelog)
}

#[tauri::command]
fn publish_github_release(
    state: State<'_, AppState>,
    release_id: String,
    draft_only: bool,
    explicit_approval: bool,
) -> AppResult<ReleaseRecord> {
    releases::publish_github_release(&state.db, &release_id, draft_only, explicit_approval)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("shipfast"));
            let db_path = data_dir.join("shipfast.db");
            let db = Database::open_at(&db_path)?;

            app.manage(AppState {
                db,
                terminal: TerminalManager::default(),
                approvals: ApprovalCoordinator::default(),
                agent_hub: AgentControlHub::default(),
                workflow_cancels: WorkflowCancelHub::default(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            health_check,
            get_settings,
            save_settings,
            get_dashboard_summary,
            list_projects,
            open_existing_project,
            create_new_project,
            clone_git_project,
            update_project_config,
            remove_project,
            index_project_files,
            get_file_tree,
            read_project_file,
            write_project_file,
            create_project_entry,
            delete_project_entry,
            rename_project_entry,
            search_project_files,
            spawn_terminal,
            write_terminal,
            resize_terminal,
            kill_terminal,
            list_ai_providers,
            save_ai_provider,
            delete_ai_provider,
            test_ai_provider,
            list_chat_threads,
            create_chat_thread,
            update_thread_context,
            delete_chat_thread,
            list_chat_messages,
            send_chat_message,
            get_project_plan,
            save_project_plan,
            generate_ai_plan,
            revise_ai_plan,
            list_plan_revisions,
            diff_plan_revisions,
            list_agent_runs,
            get_agent_run_details,
            start_agent_run,
            pause_agent_run,
            resume_agent_run,
            cancel_agent_run,
            retry_agent_run,
            rollback_checkpoint,
            list_pending_approvals,
            resolve_approval,
            get_security_policy,
            save_security_policy,
            list_audit_logs,
            list_verification_runs,
            run_verification_suite,
            get_git_status,
            get_git_diff,
            list_git_branches,
            list_git_stashes,
            list_git_commits,
            git_stage_files,
            git_unstage_files,
            git_commit,
            git_create_branch,
            git_checkout_branch,
            git_pull,
            git_push,
            git_stash_push,
            git_stash_apply,
            git_discard_changes,
            git_delete_branch,
            git_create_tag,
            list_workflows,
            save_workflow,
            delete_workflow,
            list_workflow_runs,
            execute_workflow,
            cancel_workflow_run,
            get_project_version,
            bump_project_version,
            list_releases,
            prepare_release_draft,
            update_release_draft,
            publish_github_release
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
