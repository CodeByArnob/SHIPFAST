use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    GitBranchInfo, GitCommitInfo, GitFileStatus, GitRepoStatus, GitStashEntry, RiskLevel,
};
use crate::projects::get_project_by_id;
use crate::security::audit::record_audit;
use crate::security::secrets::redact_secrets;
use std::path::Path;
use std::process::Command;

fn run_git(root: &Path, args: &[&str]) -> AppResult<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()?;

    if out.status.success() {
        Ok(redact_secrets(&String::from_utf8_lossy(&out.stdout)))
    } else {
        let stderr = redact_secrets(&String::from_utf8_lossy(&out.stderr));
        let stdout = redact_secrets(&String::from_utf8_lossy(&out.stdout));
        Err(AppError::Git(if stderr.trim().is_empty() {
            stdout
        } else {
            stderr
        }))
    }
}

pub fn get_git_status(db: &Database, project_id: &str) -> AppResult<GitRepoStatus> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    get_git_status_for_path(root)
}

pub fn get_git_status_for_path(root: &Path) -> AppResult<GitRepoStatus> {
    let check = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["rev-parse", "--is-inside-work-tree"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()?;

    if !check.status.success() {
        return Ok(GitRepoStatus {
            is_repo: false,
            branch: None,
            head_oid: None,
            upstream: None,
            ahead: 0,
            behind: 0,
            files: vec![],
            has_conflicts: false,
            clean: true,
        });
    }

    let raw = run_git(root, &["status", "--porcelain=v2", "--branch"])?;
    Ok(parse_porcelain_v2(&raw))
}

pub fn parse_porcelain_v2(raw: &str) -> GitRepoStatus {
    let mut branch = None;
    let mut head_oid = None;
    let mut upstream = None;
    let mut ahead = 0;
    let mut behind = 0;
    let mut files = Vec::new();
    let mut has_conflicts = false;

    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("# branch.oid ") {
            if rest != "(initial)" {
                head_oid = Some(rest.trim().to_string());
            }
        } else if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = Some(rest.trim().to_string());
        } else if let Some(rest) = line.strip_prefix("# branch.upstream ") {
            upstream = Some(rest.trim().to_string());
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for part in rest.split_whitespace() {
                if let Some(a) = part.strip_prefix('+') {
                    ahead = a.parse::<i32>().unwrap_or(0);
                } else if let Some(b) = part.strip_prefix('-') {
                    behind = b.parse::<i32>().unwrap_or(0);
                }
            }
        } else if line.starts_with("1 ") || line.starts_with("2 ") {
            let parts: Vec<&str> = line.splitn(9, ' ').collect();
            if parts.len() >= 9 {
                let xy = parts[1];
                let x = xy.chars().next().unwrap_or('.').to_string();
                let y = xy.chars().nth(1).unwrap_or('.').to_string();
                let path_part = parts[8];
                let path = if line.starts_with("2 ") {
                    path_part
                        .split('\t')
                        .next()
                        .unwrap_or(path_part)
                        .to_string()
                } else {
                    path_part.to_string()
                };
                files.push(GitFileStatus {
                    path,
                    staged: x != ".",
                    unstaged: y != ".",
                    untracked: false,
                    conflicted: false,
                    index_status: x,
                    worktree_status: y,
                });
            }
        } else if line.starts_with("u ") {
            has_conflicts = true;
            let parts: Vec<&str> = line.splitn(11, ' ').collect();
            if parts.len() >= 11 {
                let xy = parts[1];
                files.push(GitFileStatus {
                    path: parts[10].to_string(),
                    index_status: xy.chars().next().unwrap_or('U').to_string(),
                    worktree_status: xy.chars().nth(1).unwrap_or('U').to_string(),
                    staged: false,
                    unstaged: true,
                    untracked: false,
                    conflicted: true,
                });
            }
        } else if let Some(rest) = line.strip_prefix("? ") {
            files.push(GitFileStatus {
                path: rest.trim().to_string(),
                index_status: "?".to_string(),
                worktree_status: "?".to_string(),
                staged: false,
                unstaged: false,
                untracked: true,
                conflicted: false,
            });
        }
    }

    let clean = files.is_empty();
    GitRepoStatus {
        is_repo: true,
        branch,
        head_oid,
        upstream,
        ahead,
        behind,
        files,
        has_conflicts,
        clean,
    }
}

pub fn get_git_diff(
    db: &Database,
    project_id: &str,
    file_path: Option<&str>,
    staged: bool,
) -> AppResult<String> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);

    let mut args = vec!["diff", "--no-color"];
    if staged {
        args.push("--cached");
    }
    if let Some(fp) = file_path {
        if !fp.trim().is_empty() {
            args.push("--");
            args.push(fp.trim());
        }
    }
    run_git(root, &args)
}

pub fn list_git_branches(db: &Database, project_id: &str) -> AppResult<Vec<GitBranchInfo>> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let raw = run_git(
        root,
        &[
            "for-each-ref",
            "--format=%(HEAD)%09%(refname:short)%09%(refname)%09%(upstream:short)%09%(upstream:track)",
            "refs/heads",
            "refs/remotes",
        ],
    )?;

    let mut branches = Vec::new();
    for line in raw.lines() {
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() >= 3 {
            let is_current = cols[0].trim() == "*";
            let name = cols[1].to_string();
            let full_ref = cols[2];
            if name.ends_with("/HEAD") {
                continue;
            }
            let is_remote = full_ref.starts_with("refs/remotes/");
            let upstream = cols
                .get(3)
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let track = cols.get(4).unwrap_or(&"");
            let mut ahead = 0;
            let mut behind = 0;
            if let Some(idx) = track.find("ahead ") {
                ahead = track[idx + 6..]
                    .split([',', ']'])
                    .next()
                    .and_then(|n| n.trim().parse().ok())
                    .unwrap_or(0);
            }
            if let Some(idx) = track.find("behind ") {
                behind = track[idx + 7..]
                    .split([',', ']'])
                    .next()
                    .and_then(|n| n.trim().parse().ok())
                    .unwrap_or(0);
            }
            branches.push(GitBranchInfo {
                name,
                is_current,
                is_remote,
                upstream,
                ahead,
                behind,
            });
        }
    }
    Ok(branches)
}

pub fn list_git_stashes(db: &Database, project_id: &str) -> AppResult<Vec<GitStashEntry>> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let raw = run_git(root, &["stash", "list", "--format=%gd%x09%gs"])?;
    let mut entries = Vec::new();
    for (idx, line) in raw.lines().enumerate() {
        if let Some((ref_name, msg)) = line.split_once('\t') {
            entries.push(GitStashEntry {
                index: idx,
                ref_name: ref_name.to_string(),
                message: msg.to_string(),
            });
        }
    }
    Ok(entries)
}

pub fn list_git_commits(
    db: &Database,
    project_id: &str,
    limit: usize,
) -> AppResult<Vec<GitCommitInfo>> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let lim = format!("-{}", limit.clamp(1, 200));
    let raw = match run_git(
        root,
        &["log", &lim, "--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s"],
    ) {
        Ok(out) => out,
        Err(_) => return Ok(vec![]), // empty repo without commits
    };

    let mut commits = Vec::new();
    for line in raw.lines() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() >= 5 {
            commits.push(GitCommitInfo {
                hash: parts[0].to_string(),
                short_hash: parts[1].to_string(),
                author: parts[2].to_string(),
                date: parts[3].to_string(),
                subject: parts[4].to_string(),
            });
        }
    }
    Ok(commits)
}

pub fn git_stage_files(
    db: &Database,
    project_id: &str,
    paths: Vec<String>,
) -> AppResult<GitRepoStatus> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    if paths.is_empty() {
        run_git(root, &["add", "-A"])?;
    } else {
        let mut args = vec!["add", "--"];
        let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
        args.extend(refs);
        run_git(root, &args)?;
    }
    get_git_status_for_path(root)
}

pub fn git_unstage_files(
    db: &Database,
    project_id: &str,
    paths: Vec<String>,
) -> AppResult<GitRepoStatus> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let has_head = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["rev-parse", "--verify", "HEAD"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    if paths.is_empty() {
        if has_head {
            run_git(root, &["reset", "HEAD", "--"])?;
        } else {
            run_git(root, &["rm", "-r", "--cached", "."])?;
        }
    } else {
        let mut args = if has_head {
            vec!["reset", "HEAD", "--"]
        } else {
            vec!["rm", "--cached", "--"]
        };
        let refs: Vec<&str> = paths.iter().map(String::as_str).collect();
        args.extend(refs);
        run_git(root, &args)?;
    }
    get_git_status_for_path(root)
}

pub fn git_commit(db: &Database, project_id: &str, message: &str) -> AppResult<GitCommitInfo> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "Commit message cannot be empty".to_string(),
        ));
    }
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let status = get_git_status_for_path(root)?;
    if status.has_conflicts {
        return Err(AppError::Git(
            "Cannot commit while unresolved merge conflicts exist".to_string(),
        ));
    }

    run_git(root, &["commit", "-m", trimmed])?;

    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "git_commit",
            trimmed,
            RiskLevel::Moderate,
            "allowed",
            "Created git commit",
        )?;
        Ok(())
    })?;

    list_git_commits(db, project_id, 1)?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::Git("Commit created but log entry unavailable".to_string()))
}

pub fn git_create_branch(
    db: &Database,
    project_id: &str,
    name: &str,
    checkout: bool,
) -> AppResult<Vec<GitBranchInfo>> {
    let clean = name.trim();
    if clean.is_empty() || clean.starts_with('-') || clean.contains(' ') {
        return Err(AppError::Validation("Invalid branch name".to_string()));
    }
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    if checkout {
        run_git(root, &["checkout", "-b", clean])?;
    } else {
        run_git(root, &["branch", clean])?;
    }
    list_git_branches(db, project_id)
}

pub fn git_checkout_branch(
    db: &Database,
    project_id: &str,
    name: &str,
) -> AppResult<GitRepoStatus> {
    let clean = name.trim();
    if clean.is_empty() || clean.starts_with('-') {
        return Err(AppError::Validation("Invalid branch name".to_string()));
    }
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let status = get_git_status_for_path(root)?;
    if status.has_conflicts {
        return Err(AppError::Git(
            "Resolve existing merge conflicts before switching branches".to_string(),
        ));
    }
    run_git(root, &["checkout", clean])?;
    get_git_status_for_path(root)
}

pub fn git_pull(db: &Database, project_id: &str) -> AppResult<String> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let out = run_git(root, &["pull", "--ff-only"])?;
    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "git_pull",
            "origin",
            RiskLevel::Moderate,
            "allowed",
            "Pulled upstream updates (--ff-only)",
        )?;
        Ok(())
    })?;
    Ok(if out.trim().is_empty() {
        "Up to date.".to_string()
    } else {
        out
    })
}

pub fn git_push(db: &Database, project_id: &str, force_approved: bool) -> AppResult<String> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let status = get_git_status_for_path(root)?;
    if status.has_conflicts {
        return Err(AppError::Git(
            "Cannot push while merge conflicts exist".to_string(),
        ));
    }

    let policy = db.get_security_policy(Some(project_id))?;
    if policy.allow_git_push == "deny" {
        return Err(AppError::Security(
            "Git push is denied by project security policy.".to_string(),
        ));
    }

    let out = if force_approved {
        if status.upstream.is_some() {
            run_git(root, &["push", "--force-with-lease"])?
        } else if let Some(branch) = status.branch.as_deref() {
            run_git(
                root,
                &["push", "--force-with-lease", "-u", "origin", branch],
            )?
        } else {
            run_git(root, &["push", "--force-with-lease"])?
        }
    } else if status.upstream.is_some() {
        run_git(root, &["push"])?
    } else if let Some(branch) = status.branch.as_deref() {
        run_git(root, &["push", "-u", "origin", branch])?
    } else {
        run_git(root, &["push"])?
    };

    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "git_push",
            status.branch.as_deref().unwrap_or("HEAD"),
            if force_approved {
                RiskLevel::Dangerous
            } else {
                RiskLevel::Moderate
            },
            "approved",
            if force_approved {
                "Pushed commits to remote (--force-with-lease)"
            } else {
                "Pushed commits to remote"
            },
        )?;
        Ok(())
    })?;

    Ok(if out.trim().is_empty() {
        "Push completed.".to_string()
    } else {
        out
    })
}

pub fn git_stash_push(
    db: &Database,
    project_id: &str,
    message: &str,
) -> AppResult<Vec<GitStashEntry>> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let msg = if message.trim().is_empty() {
        "SHIPFAST WIP stash"
    } else {
        message.trim()
    };
    run_git(root, &["stash", "push", "-u", "-m", msg])?;
    list_git_stashes(db, project_id)
}

pub fn git_stash_apply(
    db: &Database,
    project_id: &str,
    index: usize,
    pop: bool,
) -> AppResult<GitRepoStatus> {
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let stash_ref = format!("stash@{{{index}}}");
    if pop {
        run_git(root, &["stash", "pop", &stash_ref])?;
    } else {
        run_git(root, &["stash", "apply", &stash_ref])?;
    }
    get_git_status_for_path(root)
}

pub fn git_discard_changes(
    db: &Database,
    project_id: &str,
    relative_path: &str,
    explicit_confirm: bool,
) -> AppResult<GitRepoStatus> {
    if !explicit_confirm {
        return Err(AppError::Security(
            "Discarding working-tree changes requires explicit user confirmation.".to_string(),
        ));
    }
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let status = get_git_status_for_path(root)?;
    let file_entry = status
        .files
        .iter()
        .find(|f| f.path == relative_path)
        .ok_or_else(|| AppError::NotFound(format!("No changes found for '{relative_path}'")))?;

    if file_entry.untracked {
        let abs = crate::security::policy::resolve_project_path(root, relative_path)?;
        if abs.exists() {
            if abs.is_dir() {
                std::fs::remove_dir_all(&abs)?;
            } else {
                std::fs::remove_file(&abs)?;
            }
        }
    } else {
        run_git(root, &["checkout", "--", relative_path])?;
    }

    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "git_discard",
            relative_path,
            RiskLevel::Dangerous,
            "approved",
            "Discarded working tree modifications",
        )?;
        Ok(())
    })?;
    get_git_status_for_path(root)
}

pub fn git_delete_branch(
    db: &Database,
    project_id: &str,
    name: &str,
) -> AppResult<Vec<GitBranchInfo>> {
    let clean = name.trim();
    if clean.is_empty() || clean.starts_with('-') {
        return Err(AppError::Validation("Invalid branch name".to_string()));
    }
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    run_git(root, &["branch", "-d", clean])?;
    list_git_branches(db, project_id)
}

pub fn git_create_tag(
    db: &Database,
    project_id: &str,
    tag_name: &str,
    message: &str,
) -> AppResult<()> {
    let clean = tag_name.trim();
    if clean.is_empty() || clean.starts_with('-') || clean.contains(' ') {
        return Err(AppError::Validation("Invalid git tag name".to_string()));
    }
    let project = get_project_by_id(db, project_id)?;
    let root = Path::new(&project.path);
    let msg = if message.trim().is_empty() {
        format!("Release {clean}")
    } else {
        message.trim().to_string()
    };
    run_git(root, &["tag", "-a", clean, "-m", &msg])?;
    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "git_tag",
            clean,
            RiskLevel::Moderate,
            "allowed",
            &format!("Created annotated tag {clean}"),
        )?;
        Ok(())
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::projects::open_existing_project;
    use tempfile::TempDir;

    #[test]
    fn parses_porcelain_v2_with_conflicts_and_branches() {
        let sample = "\
# branch.oid abcdef123456
# branch.head main
# branch.upstream origin/main
# branch.ab +2 -1
1 M. N... 100644 100644 100644 abc def src/main.rs
1 .M N... 100644 100644 100644 abc def README.md
u UU N... 100644 100644 100644 100644 abc def ghi conflict.txt
? notes.txt
";
        let status = parse_porcelain_v2(sample);
        assert!(status.is_repo);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.ahead, 2);
        assert_eq!(status.behind, 1);
        assert!(status.has_conflicts);
        assert_eq!(status.files.len(), 4);
        assert!(status.files[0].staged);
        assert!(status.files[1].unstaged);
        assert!(status.files[2].conflicted);
        assert!(status.files[3].untracked);
    }

    #[test]
    fn executes_real_git_workflow_init_stage_commit_branch_stash() {
        let tmp = TempDir::new().unwrap();
        let root = tmp.path();
        Command::new("git")
            .arg("init")
            .current_dir(root)
            .output()
            .unwrap();
        Command::new("git")
            .args(["config", "user.name", "SHIPFAST Test"])
            .current_dir(root)
            .output()
            .unwrap();
        Command::new("git")
            .args(["config", "user.email", "test@shipfast.dev"])
            .current_dir(root)
            .output()
            .unwrap();
        std::fs::write(root.join("README.md"), "# Test\n").unwrap();

        let db = Database::open_in_memory().unwrap();
        let project = open_existing_project(&db, &root.to_string_lossy()).unwrap();

        let s1 = get_git_status(&db, &project.id).unwrap();
        assert!(s1.is_repo);
        assert!(!s1.clean);

        git_stage_files(&db, &project.id, vec!["README.md".into()]).unwrap();
        let commit = git_commit(&db, &project.id, "chore: initial commit").unwrap();
        assert_eq!(commit.subject, "chore: initial commit");

        let branches = git_create_branch(&db, &project.id, "feat/demo", true).unwrap();
        assert!(branches
            .iter()
            .any(|b| b.name == "feat/demo" && b.is_current));

        std::fs::write(root.join("README.md"), "# Updated\n").unwrap();
        let diff = get_git_diff(&db, &project.id, Some("README.md"), false).unwrap();
        assert!(diff.contains("+ # Updated") || diff.contains("+# Updated"));

        let stashes = git_stash_push(&db, &project.id, "save wip").unwrap();
        assert_eq!(stashes.len(), 1);
        let s2 = git_stash_apply(&db, &project.id, 0, true).unwrap();
        assert!(!s2.clean);
    }
}
