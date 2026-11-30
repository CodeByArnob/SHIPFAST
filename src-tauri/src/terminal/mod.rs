use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::projects::get_project_by_id;
use crate::security::secrets::redact_secrets;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::process::Command as TokioCommand;
use uuid::Uuid;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSpawned {
    pub session_id: String,
    pub shell: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutputPayload {
    session_id: String,
    data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExitPayload {
    session_id: String,
    exit_code: Option<i32>,
}

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

#[derive(Clone, Default)]
pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl TerminalManager {
    pub fn spawn(
        &self,
        app: &AppHandle,
        db: &Database,
        project_id: &str,
        cols: u16,
        rows: u16,
    ) -> AppResult<TerminalSpawned> {
        let project = get_project_by_id(db, project_id)?;
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(10),
                cols: cols.max(30),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| AppError::Execution(format!("Failed to open PTY: {e}")))?;

        let (shell_bin, shell_args): (&str, Vec<&str>) = if cfg!(target_os = "windows") {
            ("powershell.exe", vec!["-NoLogo"])
        } else {
            ("/bin/sh", vec!["-i"])
        };

        let mut cmd = CommandBuilder::new(shell_bin);
        for arg in &shell_args {
            cmd.arg(arg);
        }
        cmd.cwd(&project.path);

        let child = pair.slave.spawn_command(cmd).map_err(|e| {
            AppError::Execution(format!("Failed to spawn shell '{shell_bin}': {e}"))
        })?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| AppError::Execution(format!("Failed to clone PTY reader: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| AppError::Execution(format!("Failed to take PTY writer: {e}")))?;

        let session_id = Uuid::new_v4().to_string();
        {
            let mut guard = self
                .sessions
                .lock()
                .map_err(|_| AppError::Internal("Terminal registry lock poisoned".into()))?;
            guard.insert(
                session_id.clone(),
                PtySession {
                    master: pair.master,
                    writer,
                    child,
                },
            );
        }

        let app_clone = app.clone();
        let sid_clone = session_id.clone();
        let registry = self.sessions.clone();

        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let chunk = String::from_utf8_lossy(&buf[..n]).to_string();
                        let safe_chunk = redact_secrets(&chunk);
                        let _ = app_clone.emit(
                            "terminal:output",
                            TerminalOutputPayload {
                                session_id: sid_clone.clone(),
                                data: safe_chunk,
                            },
                        );
                    }
                    Err(_) => break,
                }
            }
            let exit_code = if let Ok(mut guard) = registry.lock() {
                if let Some(mut sess) = guard.remove(&sid_clone) {
                    sess.child.wait().ok().map(|s| s.exit_code() as i32)
                } else {
                    None
                }
            } else {
                None
            };
            let _ = app_clone.emit(
                "terminal:exit",
                TerminalExitPayload {
                    session_id: sid_clone,
                    exit_code,
                },
            );
        });

        Ok(TerminalSpawned {
            session_id,
            shell: shell_bin.to_string(),
        })
    }

    pub fn write(&self, session_id: &str, data: &str) -> AppResult<()> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| AppError::Internal("Terminal registry lock poisoned".into()))?;
        let session = guard.get_mut(session_id).ok_or_else(|| {
            AppError::NotFound(format!("Terminal session '{session_id}' not found"))
        })?;
        session.writer.write_all(data.as_bytes())?;
        session.writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> AppResult<()> {
        let guard = self
            .sessions
            .lock()
            .map_err(|_| AppError::Internal("Terminal registry lock poisoned".into()))?;
        if let Some(session) = guard.get(session_id) {
            session
                .master
                .resize(PtySize {
                    rows: rows.max(5),
                    cols: cols.max(20),
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| AppError::Execution(format!("PTY resize failed: {e}")))?;
        }
        Ok(())
    }

    pub fn kill(&self, session_id: &str) -> AppResult<()> {
        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| AppError::Internal("Terminal registry lock poisoned".into()))?;
        if let Some(mut session) = guard.remove(session_id) {
            let _ = session.child.kill();
        }
        Ok(())
    }
}

pub struct CapturedCommandOutput {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub duration_ms: i64,
    pub timed_out: bool,
}

pub async fn run_command_captured(
    working_dir: &Path,
    command: &str,
    timeout_secs: u64,
) -> AppResult<CapturedCommandOutput> {
    let start = Instant::now();
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = TokioCommand::new("cmd");
        c.args(["/C", command]);
        c
    } else {
        let mut c = TokioCommand::new("sh");
        c.args(["-c", command]);
        c
    };

    cmd.current_dir(working_dir);
    cmd.kill_on_drop(true);

    let fut = cmd.output();
    let result = tokio::time::timeout(Duration::from_secs(timeout_secs.max(5)), fut).await;

    let duration_ms = start.elapsed().as_millis() as i64;
    match result {
        Ok(Ok(out)) => Ok(CapturedCommandOutput {
            exit_code: out.status.code(),
            stdout: redact_secrets(&String::from_utf8_lossy(&out.stdout)),
            stderr: redact_secrets(&String::from_utf8_lossy(&out.stderr)),
            duration_ms,
            timed_out: false,
        }),
        Ok(Err(e)) => Err(AppError::Execution(format!(
            "Failed to launch command '{command}': {e}"
        ))),
        Err(_) => Ok(CapturedCommandOutput {
            exit_code: None,
            stdout: String::new(),
            stderr: format!("Command timed out after {timeout_secs}s"),
            duration_ms,
            timed_out: true,
        }),
    }
}
