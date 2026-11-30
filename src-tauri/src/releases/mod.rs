use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::git::list_git_commits;
use crate::models::{ReleaseArtifact, ReleaseRecord, RiskLevel};
use crate::projects::get_project_by_id;
use crate::security::audit::record_audit;
use crate::security::secrets::redact_secrets;
use crate::verification::list_verification_runs;
use chrono::Utc;
use regex::Regex;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::process::Command;
use uuid::Uuid;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectVersionInfo {
    pub version: String,
    pub source_file: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BumpVersionResult {
    pub version: String,
    pub updated_files: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareReleaseInput {
    pub project_id: String,
    pub version: String,
    pub title: String,
    pub since_tag: Option<String>,
}

pub fn get_project_version(db: &Database, project_id: &str) -> AppResult<ProjectVersionInfo> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);

    let pkg = root.join("package.json");
    if pkg.exists() {
        if let Ok(raw) = std::fs::read_to_string(&pkg) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(v) = val.get("version").and_then(|s| s.as_str()) {
                    return Ok(ProjectVersionInfo {
                        version: v.to_string(),
                        source_file: Some("package.json".to_string()),
                    });
                }
            }
        }
    }

    let cargo = root.join("Cargo.toml");
    if cargo.exists() {
        if let Ok(raw) = std::fs::read_to_string(&cargo) {
            let rx = Regex::new(r#"(?m)^version\s*=\s*"([^"]+)""#).unwrap();
            if let Some(cap) = rx.captures(&raw) {
                return Ok(ProjectVersionInfo {
                    version: cap[1].to_string(),
                    source_file: Some("Cargo.toml".to_string()),
                });
            }
        }
    }

    let py = root.join("pyproject.toml");
    if py.exists() {
        if let Ok(raw) = std::fs::read_to_string(&py) {
            let rx = Regex::new(r#"(?m)^version\s*=\s*"([^"]+)""#).unwrap();
            if let Some(cap) = rx.captures(&raw) {
                return Ok(ProjectVersionInfo {
                    version: cap[1].to_string(),
                    source_file: Some("pyproject.toml".to_string()),
                });
            }
        }
    }

    Ok(ProjectVersionInfo {
        version: "0.1.0".to_string(),
        source_file: None,
    })
}

pub fn bump_project_version(
    db: &Database,
    project_id: &str,
    new_version: &str,
) -> AppResult<BumpVersionResult> {
    let clean = new_version.trim();
    let semver_rx = Regex::new(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z\.\-]+)?$").unwrap();
    if !semver_rx.is_match(clean) {
        return Err(AppError::Validation(format!(
            "Invalid semantic version '{clean}'. Expected X.Y.Z"
        )));
    }

    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let mut updated = Vec::new();

    for rel in ["package.json", "src-tauri/tauri.conf.json"] {
        let path = root.join(rel);
        if path.exists() {
            if let Ok(raw) = std::fs::read_to_string(&path) {
                if let Ok(mut json) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if json.get("version").is_some() {
                        json["version"] = serde_json::Value::String(clean.to_string());
                        let formatted = serde_json::to_string_pretty(&json)? + "\n";
                        std::fs::write(&path, formatted)?;
                        updated.push(rel.to_string());
                    }
                }
            }
        }
    }

    let ver_rx = Regex::new(r#"(?m)^(version\s*=\s*")([^"]+)(")"#).unwrap();
    for rel in ["Cargo.toml", "src-tauri/Cargo.toml", "pyproject.toml"] {
        let path = root.join(rel);
        if path.exists() {
            if let Ok(raw) = std::fs::read_to_string(&path) {
                if ver_rx.is_match(&raw) {
                    let next = ver_rx.replace(&raw, format!("${{1}}{clean}${{3}}"));
                    std::fs::write(&path, next.as_ref())?;
                    updated.push(rel.to_string());
                }
            }
        }
    }

    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "version_bump",
            clean,
            RiskLevel::Moderate,
            "allowed",
            &format!("Updated version in: {}", updated.join(", ")),
        )?;
        Ok(())
    })?;

    Ok(BumpVersionResult {
        version: clean.to_string(),
        updated_files: updated,
    })
}

pub fn list_releases(db: &Database, project_id: &str) -> AppResult<Vec<ReleaseRecord>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, project_id, version, tag_name, title, changelog, verification_run_id, verification_passed, artifacts_json, status, github_release_url, created_at, updated_at
             FROM releases WHERE project_id = ?1 ORDER BY created_at DESC",
        )?;
        let rows = stmt
            .query_map(params![project_id], map_release_row)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })
}

pub fn prepare_release_draft(
    db: &Database,
    input: PrepareReleaseInput,
) -> AppResult<ReleaseRecord> {
    let project = get_project_by_id(db, &input.project_id)?;
    let root = Path::new(&project.path);

    let ver = input.version.trim();
    if ver.is_empty() {
        return Err(AppError::Validation("Version is required".to_string()));
    }
    let tag_name = if ver.starts_with('v') {
        ver.to_string()
    } else {
        format!("v{ver}")
    };

    let latest_ver = list_verification_runs(db, &project.id)?.into_iter().next();
    let (verification_run_id, verification_passed) = match latest_ver {
        Some(v) => (Some(v.id), v.status == "passed"),
        None => (None, false),
    };

    let changelog =
        generate_changelog_from_git(db, &project.id, root, input.since_tag.as_deref(), &tag_name);
    let artifacts = collect_release_artifacts(root);

    let now = Utc::now().to_rfc3339();
    let rec = ReleaseRecord {
        id: Uuid::new_v4().to_string(),
        project_id: project.id.clone(),
        version: ver.trim_start_matches('v').to_string(),
        tag_name,
        title: if input.title.trim().is_empty() {
            format!("{} {ver}", project.name)
        } else {
            input.title.trim().to_string()
        },
        changelog,
        verification_run_id,
        verification_passed,
        artifacts,
        status: "draft".to_string(),
        github_release_url: None,
        created_at: now.clone(),
        updated_at: now,
    };

    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO releases (id, project_id, version, tag_name, title, changelog, verification_run_id, verification_passed, artifacts_json, status, github_release_url, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, NULL, ?11, ?12)",
            params![
                rec.id,
                rec.project_id,
                rec.version,
                rec.tag_name,
                rec.title,
                rec.changelog,
                rec.verification_run_id,
                if rec.verification_passed { 1 } else { 0 },
                serde_json::to_string(&rec.artifacts)?,
                rec.status,
                rec.created_at,
                rec.updated_at
            ],
        )?;
        Ok(())
    })?;

    Ok(rec)
}

pub fn update_release_draft(
    db: &Database,
    release_id: &str,
    title: &str,
    changelog: &str,
) -> AppResult<ReleaseRecord> {
    db.with_conn(|conn| {
        let now = Utc::now().to_rfc3339();
        let rows = conn.execute(
            "UPDATE releases SET title = ?1, changelog = ?2, updated_at = ?3 WHERE id = ?4",
            params![title.trim(), changelog, now, release_id],
        )?;
        if rows == 0 {
            return Err(AppError::NotFound(format!("Release '{release_id}' not found")));
        }
        conn.query_row(
            "SELECT id, project_id, version, tag_name, title, changelog, verification_run_id, verification_passed, artifacts_json, status, github_release_url, created_at, updated_at
             FROM releases WHERE id = ?1",
            params![release_id],
            map_release_row,
        )
        .map_err(AppError::from)
    })
}

pub fn publish_github_release(
    db: &Database,
    release_id: &str,
    draft_only: bool,
    explicit_approval: bool,
) -> AppResult<ReleaseRecord> {
    if !explicit_approval {
        return Err(AppError::Security(
            "Publishing or drafting an external GitHub release requires explicit user approval."
                .to_string(),
        ));
    }

    let rec = db.with_conn(|conn| {
        conn.query_row(
            "SELECT id, project_id, version, tag_name, title, changelog, verification_run_id, verification_passed, artifacts_json, status, github_release_url, created_at, updated_at
             FROM releases WHERE id = ?1",
            params![release_id],
            map_release_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Release '{release_id}' not found")))
    })?;

    let policy = db.get_security_policy(Some(&rec.project_id))?;
    if policy.allow_release_publish == "deny" {
        return Err(AppError::Security(
            "Release publishing is disabled by project security policy.".to_string(),
        ));
    }
    if !draft_only && !rec.verification_passed {
        return Err(AppError::Validation(
            "Cannot publish a public release without a passing verification run. Run verification first or publish as Draft.".to_string(),
        ));
    }

    let project = get_project_by_id(db, &rec.project_id)?;
    let root = Path::new(&project.path);

    let mut args = vec![
        "release".to_string(),
        "create".to_string(),
        rec.tag_name.clone(),
        "--title".to_string(),
        rec.title.clone(),
        "--notes".to_string(),
        rec.changelog.clone(),
    ];
    if draft_only {
        args.push("--draft".to_string());
    }
    for art in &rec.artifacts {
        let p = root.join(&art.relative_path);
        if p.exists() {
            args.push(p.to_string_lossy().to_string());
        }
    }

    let out = Command::new("gh")
        .current_dir(root)
        .args(&args)
        .output()
        .map_err(|e| {
            AppError::Execution(format!(
                "Failed to invoke GitHub CLI (`gh`). Ensure `gh` is installed and authenticated: {e}"
            ))
        })?;

    if !out.status.success() {
        let err = redact_secrets(&String::from_utf8_lossy(&out.stderr));
        return Err(AppError::Execution(format!(
            "gh release create failed: {err}"
        )));
    }

    let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let new_status = if draft_only { "approved" } else { "published" };
    let now = Utc::now().to_rfc3339();

    db.with_conn(|conn| {
        conn.execute(
            "UPDATE releases SET status = ?1, github_release_url = ?2, updated_at = ?3 WHERE id = ?4",
            params![new_status, url, now, release_id],
        )?;
        record_audit(
            conn,
            Some(&rec.project_id),
            "user",
            "github_release_create",
            &rec.tag_name,
            RiskLevel::Dangerous,
            "approved",
            &format!("Created GitHub release (draft={draft_only}): {url}"),
        )?;
        conn.query_row(
            "SELECT id, project_id, version, tag_name, title, changelog, verification_run_id, verification_passed, artifacts_json, status, github_release_url, created_at, updated_at
             FROM releases WHERE id = ?1",
            params![release_id],
            map_release_row,
        )
        .map_err(AppError::from)
    })
}

pub fn generate_changelog_from_git(
    db: &Database,
    project_id: &str,
    root: &Path,
    since_tag: Option<&str>,
    target_tag: &str,
) -> String {
    let mut subjects: Vec<String> = Vec::new();
    if let Some(tag) = since_tag.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(out) = Command::new("git")
            .arg("-C")
            .arg(root)
            .args(["log", &format!("{tag}..HEAD"), "--format=%s (%h)"])
            .output()
        {
            if out.status.success() {
                subjects = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .map(str::trim)
                    .filter(|l| !l.is_empty())
                    .map(str::to_string)
                    .collect();
            }
        }
    }

    if subjects.is_empty() {
        if let Ok(commits) = list_git_commits(db, project_id, 40) {
            subjects = commits
                .into_iter()
                .map(|c| format!("{} ({})", c.subject, c.short_hash))
                .collect();
        }
    }

    let mut feats = Vec::new();
    let mut fixes = Vec::new();
    let mut security = Vec::new();
    let mut other = Vec::new();

    for line in subjects {
        let lower = line.to_lowercase();
        if lower.starts_with("feat") {
            feats.push(line);
        } else if lower.starts_with("fix") {
            fixes.push(line);
        } else if lower.starts_with("sec") || lower.contains("security") {
            security.push(line);
        } else {
            other.push(line);
        }
    }

    let mut md = format!("## Release {target_tag}\n\n");
    if !feats.is_empty() {
        md.push_str("### Features\n");
        for f in feats {
            md.push_str(&format!("- {f}\n"));
        }
        md.push('\n');
    }
    if !fixes.is_empty() {
        md.push_str("### Bug Fixes\n");
        for f in fixes {
            md.push_str(&format!("- {f}\n"));
        }
        md.push('\n');
    }
    if !security.is_empty() {
        md.push_str("### Security\n");
        for f in security {
            md.push_str(&format!("- {f}\n"));
        }
        md.push('\n');
    }
    if !other.is_empty() {
        md.push_str("### Engineering & Maintenance\n");
        for f in other {
            md.push_str(&format!("- {f}\n"));
        }
        md.push('\n');
    }

    if feats_empty_check(&md) {
        md.push_str("- Initial release prepared via SHIPFAST.\n");
    }

    md
}

fn feats_empty_check(md: &str) -> bool {
    !md.contains("\n- ")
}

pub fn collect_release_artifacts(root: &Path) -> Vec<ReleaseArtifact> {
    let candidate_dirs = [
        "dist",
        "build",
        "target/release/bundle",
        "src-tauri/target/release/bundle",
    ];
    let mut artifacts = Vec::new();
    for rel_dir in candidate_dirs {
        let dir = root.join(rel_dir);
        if dir.exists() && dir.is_dir() {
            collect_dir_artifacts(root, &dir, &mut artifacts, 0);
        }
    }
    artifacts.truncate(40);
    artifacts
}

fn collect_dir_artifacts(root: &Path, dir: &Path, out: &mut Vec<ReleaseArtifact>, depth: usize) {
    if depth > 4 || out.len() >= 40 {
        return;
    }
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                collect_dir_artifacts(root, &p, out, depth + 1);
            } else if p.is_file() {
                if let Ok(meta) = entry.metadata() {
                    if meta.len() > 0 && meta.len() <= 250 * 1024 * 1024 {
                        if let Ok(hash) = sha256_file(&p) {
                            let rel = p
                                .strip_prefix(root)
                                .unwrap_or(&p)
                                .to_string_lossy()
                                .replace('\\', "/");
                            out.push(ReleaseArtifact {
                                name: entry.file_name().to_string_lossy().to_string(),
                                relative_path: rel,
                                size_bytes: meta.len(),
                                sha256: hash,
                            });
                        }
                    }
                }
            }
        }
    }
}

fn sha256_file(path: &Path) -> AppResult<String> {
    let bytes = std::fs::read(path)?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

fn map_release_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ReleaseRecord> {
    let art_json: String = r.get(8)?;
    Ok(ReleaseRecord {
        id: r.get(0)?,
        project_id: r.get(1)?,
        version: r.get(2)?,
        tag_name: r.get(3)?,
        title: r.get(4)?,
        changelog: r.get(5)?,
        verification_run_id: r.get(6)?,
        verification_passed: r.get::<_, i32>(7)? != 0,
        artifacts: serde_json::from_str(&art_json).unwrap_or_default(),
        status: r.get(9)?,
        github_release_url: r.get(10)?,
        created_at: r.get(11)?,
        updated_at: r.get(12)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects::{create_new_project, CreateProjectInput};
    use tempfile::TempDir;

    #[test]
    fn bumps_version_collects_artifacts_and_prepares_release() {
        let db = Database::open_in_memory().unwrap();
        let tmp = TempDir::new().unwrap();
        let proj = create_new_project(
            &db,
            CreateProjectInput {
                parent_dir: tmp.path().to_string_lossy().to_string(),
                name: "rel-demo".into(),
                template: "node-ts".into(),
                init_git: true,
            },
        )
        .unwrap();

        let bumped = bump_project_version(&db, &proj.id, "1.2.0").unwrap();
        assert_eq!(bumped.version, "1.2.0");
        assert!(bumped.updated_files.contains(&"package.json".to_string()));
        assert_eq!(get_project_version(&db, &proj.id).unwrap().version, "1.2.0");

        let dist = Path::new(&proj.path).join("dist");
        std::fs::create_dir_all(&dist).unwrap();
        std::fs::write(dist.join("bundle.js"), "console.log('shipfast');").unwrap();

        let rel = prepare_release_draft(
            &db,
            PrepareReleaseInput {
                project_id: proj.id.clone(),
                version: "1.2.0".into(),
                title: "v1.2.0".into(),
                since_tag: None,
            },
        )
        .unwrap();

        assert_eq!(rel.tag_name, "v1.2.0");
        assert!(!rel.verification_passed);
        assert_eq!(rel.artifacts.len(), 1);
        assert_eq!(rel.artifacts[0].sha256.len(), 64);

        // Cannot publish non-draft without passing verification
        assert!(publish_github_release(&db, &rel.id, false, true).is_err());
    }
}
