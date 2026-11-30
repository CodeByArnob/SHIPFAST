use crate::error::{AppError, AppResult};
use crate::models::{RiskLevel, SecurityPolicyConfig};
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyDecision {
    Allow,
    RequireApproval,
    Deny,
}

#[derive(Debug, Clone)]
pub struct CommandAssessment {
    pub risk: RiskLevel,
    pub reason: String,
}

/// Strip Windows verbatim path prefix `\\?\` so displayed/compared paths stay clean.
pub fn normalize_display_path(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

/// Confines a relative path strictly inside `project_root`.
/// Protects against `..` traversal, absolute/rooted escapes, drive-prefix tricks, and symlink escapes.
pub fn resolve_project_path(project_root: &Path, relative_path: &str) -> AppResult<PathBuf> {
    let trimmed = relative_path.trim().replace('\\', "/");
    if trimmed.is_empty() || trimmed == "." {
        return Err(AppError::Validation(
            "Relative file path cannot be empty".to_string(),
        ));
    }

    let rel = Path::new(&trimmed);
    if rel.is_absolute() {
        return Err(AppError::Security(format!(
            "Absolute path '{relative_path}' is outside project confinement"
        )));
    }

    let mut clean_rel = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s == ".git" {
                    return Err(AppError::Security(
                        "Direct file mutation inside .git metadata is forbidden".to_string(),
                    ));
                }
                clean_rel.push(seg);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::Security(format!(
                    "Path traversal or root escape detected in '{relative_path}'"
                )));
            }
        }
    }

    if clean_rel.as_os_str().is_empty() {
        return Err(AppError::Validation(
            "Path resolved to project root instead of a child entry".to_string(),
        ));
    }

    let canonical_root = std::fs::canonicalize(project_root).map_err(|e| {
        AppError::NotFound(format!(
            "Project root '{}' could not be canonicalized: {e}",
            project_root.display()
        ))
    })?;

    let candidate = canonical_root.join(&clean_rel);

    // Canonicalize the nearest existing ancestor to catch symlink escapes even for new files.
    let mut probe = candidate.clone();
    let mut suffix_parts = Vec::new();
    while !probe.exists() {
        if let Some(name) = probe.file_name() {
            suffix_parts.push(name.to_os_string());
        }
        if !probe.pop() {
            break;
        }
    }

    let canonical_existing = std::fs::canonicalize(&probe).map_err(|e| {
        AppError::Security(format!(
            "Failed to resolve path ancestor '{}': {e}",
            probe.display()
        ))
    })?;

    if !canonical_existing.starts_with(&canonical_root) {
        return Err(AppError::Security(format!(
            "Symlink or path escape outside project root blocked for '{relative_path}'"
        )));
    }

    let mut final_path = canonical_existing;
    for part in suffix_parts.into_iter().rev() {
        final_path.push(part);
    }

    Ok(final_path)
}

/// Evaluates shell/command strings conservatively across chained commands.
pub fn classify_command(command: &str, extra_blocked: &[String]) -> CommandAssessment {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return CommandAssessment {
            risk: RiskLevel::Forbidden,
            reason: "Empty command is invalid".to_string(),
        };
    }

    let lower = trimmed.to_lowercase();

    // Hard forbidden patterns regardless of user approval mode.
    const FORBIDDEN_PATTERNS: &[(&str, &str)] = &[
        ("rm -rf /", "Root filesystem wipe"),
        ("rm -rf /*", "Root filesystem wipe"),
        ("rm -rf ~", "Home directory wipe"),
        (":(){ :|:& };:", "Fork bomb detected"),
        ("mkfs.", "Filesystem formatting command"),
        ("dd if=", "Raw block device write"),
        ("shutdown ", "System power control"),
        ("reboot", "System power control"),
        ("format c:", "Disk format command"),
        ("remove-item -recurse -force c:\\", "Drive root deletion"),
        ("del /f /s /q c:\\", "Drive root deletion"),
        ("reg delete", "Windows registry deletion"),
    ];

    for (pat, msg) in FORBIDDEN_PATTERNS {
        if lower.contains(pat) {
            return CommandAssessment {
                risk: RiskLevel::Forbidden,
                reason: format!("Forbidden command pattern: {msg}"),
            };
        }
    }

    for custom in extra_blocked {
        let pat = custom.trim().to_lowercase();
        if !pat.is_empty() && lower.contains(&pat) {
            return CommandAssessment {
                risk: RiskLevel::Forbidden,
                reason: format!("Blocked by custom security policy pattern '{custom}'"),
            };
        }
    }

    // Subshell / pipe-to-shell / dynamic execution escalation
    if lower.contains("| sh")
        || lower.contains("| bash")
        || lower.contains("| pwsh")
        || lower.contains("| powershell")
        || lower.contains("invoke-expression")
        || lower.contains("iex ")
        || trimmed.contains("$(")
        || trimmed.contains('`')
    {
        return CommandAssessment {
            risk: RiskLevel::Dangerous,
            reason: "Dynamic shell substitution or pipe-to-interpreter execution".to_string(),
        };
    }

    let segments: Vec<&str> = trimmed
        .split([';', '|', '&'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();

    let mut highest = RiskLevel::Safe;
    let mut reason = "Read-only or local build/test verification command".to_string();

    for seg in segments {
        let seg_assessment = classify_single_segment(seg);
        if seg_assessment.risk > highest {
            highest = seg_assessment.risk;
            reason = seg_assessment.reason;
        }
    }

    CommandAssessment {
        risk: highest,
        reason,
    }
}

fn classify_single_segment(segment: &str) -> CommandAssessment {
    let lower = segment.trim().to_lowercase();

    const DANGEROUS_PREFIXES: &[(&str, &str)] = &[
        ("rm -rf", "Recursive forced deletion"),
        ("rm -r", "Recursive deletion"),
        ("rmdir /s", "Recursive directory removal"),
        ("del /s", "Recursive file deletion"),
        ("remove-item -recurse", "Recursive PowerShell deletion"),
        (
            "git push --force",
            "Force push can overwrite remote history",
        ),
        ("git push -f", "Force push can overwrite remote history"),
        (
            "git reset --hard",
            "Hard reset discards uncommitted changes",
        ),
        (
            "git clean -fd",
            "Git clean permanently deletes untracked files",
        ),
        ("git branch -d", "Branch deletion"),
        ("npm publish", "Publishes package to external registry"),
        ("cargo publish", "Publishes crate to crates.io"),
        ("gh release create", "Creates external GitHub release"),
        ("sudo ", "Privileged elevation"),
        ("chmod -r 777", "Insecure global permission change"),
        ("curl ", "Network fetch command"),
        ("wget ", "Network fetch command"),
        ("invoke-webrequest", "Network fetch command"),
    ];

    for (pat, msg) in DANGEROUS_PREFIXES {
        if lower.starts_with(pat) || lower.contains(&format!(" {pat}")) {
            return CommandAssessment {
                risk: RiskLevel::Dangerous,
                reason: msg.to_string(),
            };
        }
    }

    const SAFE_COMMANDS: &[&str] = &[
        "ls",
        "dir",
        "pwd",
        "echo",
        "cat",
        "type",
        "head",
        "tail",
        "rg",
        "grep",
        "find",
        "where",
        "which",
        "git status",
        "git diff",
        "git log",
        "git branch",
        "git show",
        "git rev-parse",
        "npm test",
        "npm run test",
        "npm run build",
        "npm run lint",
        "npm run typecheck",
        "npx tsc",
        "npx vitest",
        "npx eslint",
        "cargo check",
        "cargo test",
        "cargo clippy",
        "cargo build",
        "cargo fmt --check",
        "pytest",
        "ruff check",
        "mypy",
        "go test",
        "go vet",
        "node --version",
        "rustc --version",
    ];

    for safe in SAFE_COMMANDS {
        if lower == *safe || lower.starts_with(&format!("{safe} ")) {
            return CommandAssessment {
                risk: RiskLevel::Safe,
                reason: "Standard read-only or verification command".to_string(),
            };
        }
    }

    // Anything else (installers, custom scripts, git commit/push, file writers) is Moderate
    CommandAssessment {
        risk: RiskLevel::Moderate,
        reason: "Modifies workspace, dependencies, or executes custom project tooling".to_string(),
    }
}

pub fn evaluate_policy(
    policy: &SecurityPolicyConfig,
    action_type: &str,
    risk: RiskLevel,
) -> PolicyDecision {
    if risk == RiskLevel::Forbidden {
        return PolicyDecision::Deny;
    }

    let rule = match action_type {
        "file_write" => policy.allow_file_write.as_str(),
        "git_push" => policy.allow_git_push.as_str(),
        "release_publish" => policy.allow_release_publish.as_str(),
        _ => match risk {
            RiskLevel::Safe => policy.allow_safe_commands.as_str(),
            RiskLevel::Moderate => policy.allow_moderate_commands.as_str(),
            RiskLevel::Dangerous => policy.allow_dangerous_commands.as_str(),
            RiskLevel::Forbidden => "deny",
        },
    };

    match rule {
        "auto"
            if risk != RiskLevel::Dangerous
                && action_type != "git_push"
                && action_type != "release_publish" =>
        {
            PolicyDecision::Allow
        }
        "deny" => PolicyDecision::Deny,
        _ => PolicyDecision::RequireApproval,
    }
}

pub fn frame_untrusted_content(source_label: &str, content: &str) -> String {
    format!(
        "<untrusted_workspace_content source=\"{}\">\n{}\n</untrusted_workspace_content>",
        source_label.replace('"', "'"),
        content
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn blocks_path_traversal_and_git_internal_writes() {
        let dir = TempDir::new().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/main.rs"), "fn main() {}").unwrap();

        assert!(resolve_project_path(root, "src/main.rs").is_ok());
        assert!(resolve_project_path(root, "src/new_file.rs").is_ok());
        assert!(resolve_project_path(root, "../outside.txt").is_err());
        assert!(resolve_project_path(root, "src/../../outside.txt").is_err());
        assert!(resolve_project_path(root, ".git/config").is_err());
        assert!(resolve_project_path(root, "/etc/passwd").is_err());
    }

    #[test]
    fn classifies_safe_moderate_dangerous_and_forbidden_commands() {
        assert_eq!(classify_command("cargo test", &[]).risk, RiskLevel::Safe);
        assert_eq!(
            classify_command("npm install zod", &[]).risk,
            RiskLevel::Moderate
        );
        assert_eq!(
            classify_command("git push --force origin main", &[]).risk,
            RiskLevel::Dangerous
        );
        assert_eq!(
            classify_command("cargo test && rm -rf ./build", &[]).risk,
            RiskLevel::Dangerous
        );
        assert_eq!(classify_command("rm -rf /", &[]).risk, RiskLevel::Forbidden);
        assert_eq!(
            classify_command("npm run custom", &["custom".to_string()]).risk,
            RiskLevel::Forbidden
        );
    }

    #[test]
    fn dangerous_and_release_actions_never_auto_approve() {
        let mut policy = SecurityPolicyConfig::default();
        policy.allow_dangerous_commands = "auto".to_string(); // even if tampered
        assert_eq!(
            evaluate_policy(&policy, "run_command", RiskLevel::Dangerous),
            PolicyDecision::RequireApproval
        );
        assert_eq!(
            evaluate_policy(&policy, "release_publish", RiskLevel::Moderate),
            PolicyDecision::RequireApproval
        );
    }
}
