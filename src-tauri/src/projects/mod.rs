use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::RiskLevel;
use crate::models::{FileContent, FileNode, Project, ProjectSearchResult};
use crate::security::audit::record_audit;
use crate::security::policy::{normalize_display_path, resolve_project_path};
use crate::security::secrets::redact_secrets;
use chrono::Utc;
use ignore::WalkBuilder;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::Command;
use uuid::Uuid;

const MAX_READ_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectInput {
    pub parent_dir: String,
    pub name: String,
    pub template: String,
    pub init_git: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloneProjectInput {
    pub url: String,
    pub parent_dir: String,
    pub folder_name: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProjectConfigInput {
    pub project_id: String,
    pub name: String,
    pub description: String,
    pub build_command: Option<String>,
    pub test_command: Option<String>,
    pub lint_command: Option<String>,
    pub typecheck_command: Option<String>,
}

pub struct DetectedMetadata {
    pub frameworks: Vec<String>,
    pub languages: Vec<String>,
    pub package_manager: Option<String>,
    pub git_remote: Option<String>,
    pub default_branch: Option<String>,
    pub build_command: Option<String>,
    pub test_command: Option<String>,
    pub lint_command: Option<String>,
    pub typecheck_command: Option<String>,
}

pub fn detect_project_metadata(root: &Path) -> DetectedMetadata {
    let mut frameworks = BTreeSet::new();
    let mut languages = BTreeSet::new();
    let mut package_manager = None;
    let mut build_command = None;
    let mut test_command = None;
    let mut lint_command = None;
    let mut typecheck_command = None;

    // Node / JS / TS detection
    let pkg_path = root.join("package.json");
    if pkg_path.exists() {
        languages.insert("JavaScript".to_string());
        if root.join("pnpm-lock.yaml").exists() {
            package_manager = Some("pnpm".to_string());
        } else if root.join("yarn.lock").exists() {
            package_manager = Some("yarn".to_string());
        } else if root.join("bun.lockb").exists() || root.join("bun.lock").exists() {
            package_manager = Some("bun".to_string());
        } else {
            package_manager = Some("npm".to_string());
        }

        let pm = package_manager.as_deref().unwrap_or("npm");
        let run_prefix = if pm == "npm" { "npm run" } else { pm };

        if let Ok(raw) = std::fs::read_to_string(&pkg_path) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                let mut all_deps = HashMap::new();
                for section in ["dependencies", "devDependencies"] {
                    if let Some(obj) = json.get(section).and_then(|v| v.as_object()) {
                        for (k, v) in obj {
                            all_deps.insert(k.clone(), v.clone());
                        }
                    }
                }
                if all_deps.contains_key("typescript") || root.join("tsconfig.json").exists() {
                    languages.insert("TypeScript".to_string());
                }
                if all_deps.contains_key("react") {
                    frameworks.insert("React".to_string());
                }
                if all_deps.contains_key("next") {
                    frameworks.insert("Next.js".to_string());
                }
                if all_deps.contains_key("vite") {
                    frameworks.insert("Vite".to_string());
                }
                if all_deps.contains_key("tailwindcss") {
                    frameworks.insert("Tailwind CSS".to_string());
                }
                if all_deps.contains_key("@tauri-apps/api")
                    || all_deps.contains_key("@tauri-apps/cli")
                {
                    frameworks.insert("Tauri".to_string());
                }
                if all_deps.contains_key("vue") {
                    frameworks.insert("Vue".to_string());
                }
                if all_deps.contains_key("svelte") {
                    frameworks.insert("Svelte".to_string());
                }
                if all_deps.contains_key("express") {
                    frameworks.insert("Express".to_string());
                }
                if all_deps.contains_key("vitest") {
                    frameworks.insert("Vitest".to_string());
                }

                if let Some(scripts) = json.get("scripts").and_then(|v| v.as_object()) {
                    if scripts.contains_key("build") {
                        build_command = Some(format!("{run_prefix} build"));
                    }
                    if scripts.contains_key("test") {
                        test_command = Some(if pm == "npm" {
                            "npm test".to_string()
                        } else {
                            format!("{pm} test")
                        });
                    }
                    if scripts.contains_key("lint") {
                        lint_command = Some(format!("{run_prefix} lint"));
                    }
                    if scripts.contains_key("typecheck") {
                        typecheck_command = Some(format!("{run_prefix} typecheck"));
                    } else if root.join("tsconfig.json").exists() {
                        typecheck_command = Some("npx tsc --noEmit".to_string());
                    }
                }
            }
        }
    }

    // Rust detection
    if root.join("Cargo.toml").exists() || root.join("src-tauri/Cargo.toml").exists() {
        languages.insert("Rust".to_string());
        if root.join("src-tauri/tauri.conf.json").exists() {
            frameworks.insert("Tauri 2".to_string());
        }
        if package_manager.is_none() {
            package_manager = Some("cargo".to_string());
        }
        if root.join("Cargo.toml").exists() {
            build_command.get_or_insert_with(|| "cargo build".to_string());
            test_command.get_or_insert_with(|| "cargo test".to_string());
            lint_command.get_or_insert_with(|| "cargo clippy".to_string());
            typecheck_command.get_or_insert_with(|| "cargo check".to_string());
        }
    }

    // Python detection
    if root.join("pyproject.toml").exists() || root.join("requirements.txt").exists() {
        languages.insert("Python".to_string());
        if package_manager.is_none() {
            package_manager = Some(if root.join("uv.lock").exists() {
                "uv".to_string()
            } else {
                "pip".to_string()
            });
        }
        test_command.get_or_insert_with(|| "pytest".to_string());
        lint_command.get_or_insert_with(|| "ruff check .".to_string());
        typecheck_command.get_or_insert_with(|| "mypy .".to_string());
    }

    // Go detection
    if root.join("go.mod").exists() {
        languages.insert("Go".to_string());
        if package_manager.is_none() {
            package_manager = Some("go".to_string());
        }
        build_command.get_or_insert_with(|| "go build ./...".to_string());
        test_command.get_or_insert_with(|| "go test ./...".to_string());
        lint_command.get_or_insert_with(|| "go vet ./...".to_string());
    }

    let git_remote = run_git_simple(root, &["remote", "get-url", "origin"]);
    let default_branch = run_git_simple(root, &["symbolic-ref", "--short", "HEAD"]);

    DetectedMetadata {
        frameworks: frameworks.into_iter().collect(),
        languages: languages.into_iter().collect(),
        package_manager,
        git_remote,
        default_branch,
        build_command,
        test_command,
        lint_command,
        typecheck_command,
    }
}

fn run_git_simple(root: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .ok()?;
    if out.status.success() {
        let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    } else {
        None
    }
}

pub fn list_projects(db: &Database) -> AppResult<Vec<Project>> {
    db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, name, path, description, frameworks_json, languages_json, package_manager,
                    git_remote, default_branch, build_command, test_command, lint_command,
                    typecheck_command, file_count, indexed_at, created_at, updated_at, last_opened_at
             FROM projects ORDER BY last_opened_at DESC",
        )?;
        let rows = stmt.query_map([], map_project_row)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })
}

pub fn get_project_by_id(db: &Database, project_id: &str) -> AppResult<Project> {
    db.with_conn(|conn| {
        conn.query_row(
            "SELECT id, name, path, description, frameworks_json, languages_json, package_manager,
                    git_remote, default_branch, build_command, test_command, lint_command,
                    typecheck_command, file_count, indexed_at, created_at, updated_at, last_opened_at
             FROM projects WHERE id = ?1",
            params![project_id],
            map_project_row,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Project '{project_id}' not found")))
    })
}

pub fn open_existing_project(db: &Database, raw_path: &str) -> AppResult<Project> {
    let path = PathBuf::from(raw_path.trim());
    if !path.exists() || !path.is_dir() {
        return Err(AppError::Validation(format!(
            "Directory '{}' does not exist",
            path.display()
        )));
    }

    let canonical = normalize_display_path(&std::fs::canonicalize(&path)?);
    let path_str = canonical.to_string_lossy().to_string();
    let folder_name = canonical
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Workspace".to_string());

    let meta = detect_project_metadata(&canonical);
    let now = Utc::now().to_rfc3339();

    let project = db.with_conn(|conn| {
        let existing_id: Option<String> = conn
            .query_row(
                "SELECT id FROM projects WHERE path = ?1",
                params![path_str],
                |r| r.get(0),
            )
            .optional()?;

        let id = existing_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        let fw_json = serde_json::to_string(&meta.frameworks)?;
        let lang_json = serde_json::to_string(&meta.languages)?;

        conn.execute(
            "INSERT INTO projects (
                id, name, path, description, frameworks_json, languages_json, package_manager,
                git_remote, default_branch, build_command, test_command, lint_command,
                typecheck_command, file_count, indexed_at, created_at, updated_at, last_opened_at
             ) VALUES (?1, ?2, ?3, '', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, NULL, ?13, ?13, ?13)
             ON CONFLICT(path) DO UPDATE SET
                frameworks_json = excluded.frameworks_json,
                languages_json = excluded.languages_json,
                package_manager = excluded.package_manager,
                git_remote = excluded.git_remote,
                default_branch = excluded.default_branch,
                build_command = COALESCE(projects.build_command, excluded.build_command),
                test_command = COALESCE(projects.test_command, excluded.test_command),
                lint_command = COALESCE(projects.lint_command, excluded.lint_command),
                typecheck_command = COALESCE(projects.typecheck_command, excluded.typecheck_command),
                updated_at = excluded.updated_at,
                last_opened_at = excluded.last_opened_at",
            params![
                id,
                folder_name,
                path_str,
                fw_json,
                lang_json,
                meta.package_manager,
                meta.git_remote,
                meta.default_branch,
                meta.build_command,
                meta.test_command,
                meta.lint_command,
                meta.typecheck_command,
                now
            ],
        )?;

        record_audit(
            conn,
            Some(&id),
            "user",
            "project_open",
            &path_str,
            RiskLevel::Safe,
            "allowed",
            "Opened local project workspace",
        )?;
        Ok::<String, AppError>(id)
    })?;

    index_project_files(db, &project)
}

pub fn create_new_project(db: &Database, input: CreateProjectInput) -> AppResult<Project> {
    let clean_name = input.name.trim();
    if clean_name.is_empty()
        || clean_name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || clean_name == "."
        || clean_name == ".."
    {
        return Err(AppError::Validation(
            "Invalid project folder name".to_string(),
        ));
    }

    let parent = PathBuf::from(input.parent_dir.trim());
    if !parent.exists() || !parent.is_dir() {
        return Err(AppError::Validation(
            "Parent directory does not exist".to_string(),
        ));
    }

    let target = parent.join(clean_name);
    if target.exists() {
        return Err(AppError::Validation(format!(
            "Target directory '{}' already exists",
            target.display()
        )));
    }

    std::fs::create_dir_all(&target)?;
    scaffold_template(&target, clean_name, &input.template)?;

    if input.init_git {
        let _ = Command::new("git")
            .arg("init")
            .current_dir(&target)
            .env("GIT_TERMINAL_PROMPT", "0")
            .output();
    }

    open_existing_project(db, &target.to_string_lossy())
}

fn scaffold_template(root: &Path, name: &str, template: &str) -> AppResult<()> {
    std::fs::write(
        root.join(".gitignore"),
        "node_modules/\ndist/\ntarget/\n.venv/\n__pycache__/\n.env\n",
    )?;

    match template {
        "vite-react-ts" => {
            std::fs::create_dir_all(root.join("src"))?;
            std::fs::write(
                root.join("package.json"),
                format!(
                    r#"{{
  "name": "{name}",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {{
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "test": "vitest run"
  }},
  "dependencies": {{
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  }},
  "devDependencies": {{
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "@vitejs/plugin-react": "^4.3.0",
    "typescript": "^5.8.0",
    "vite": "^6.0.0",
    "vitest": "^3.0.0"
  }}
}}
"#
                ),
            )?;
            std::fs::write(
                root.join("tsconfig.json"),
                r#"{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true
  },
  "include": ["src"]
}
"#,
            )?;
            std::fs::write(
                root.join("src/main.tsx"),
                "export function App() {\n  return <h1>Hello from ".to_string()
                    + name
                    + "</h1>;\n}\n",
            )?;
        }
        "rust-bin" => {
            std::fs::create_dir_all(root.join("src"))?;
            std::fs::write(
                root.join("Cargo.toml"),
                format!(
                    "[package]\nname = \"{name}\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[dependencies]\n"
                ),
            )?;
            std::fs::write(
                root.join("src/main.rs"),
                "fn main() {\n    println!(\"Hello from SHIPFAST Rust starter!\");\n}\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn smoke() {\n        assert_eq!(2 + 2, 4);\n    }\n}\n",
            )?;
        }
        "node-ts" => {
            std::fs::create_dir_all(root.join("src"))?;
            std::fs::write(
                root.join("package.json"),
                format!(
                    r#"{{
  "name": "{name}",
  "version": "0.1.0",
  "type": "module",
  "scripts": {{
    "build": "tsc",
    "typecheck": "tsc --noEmit",
    "test": "node --test"
  }},
  "devDependencies": {{
    "typescript": "^5.8.0"
  }}
}}
"#
                ),
            )?;
            std::fs::write(
                root.join("tsconfig.json"),
                "{\n  \"compilerOptions\": {\n    \"target\": \"ES2022\",\n    \"module\": \"NodeNext\",\n    \"strict\": true,\n    \"outDir\": \"dist\"\n  },\n  \"include\": [\"src\"]\n}\n",
            )?;
            std::fs::write(
                root.join("src/index.ts"),
                "export function greet(target: string): string {\n  return `Hello, ${target}`;\n}\n",
            )?;
        }
        "python-pkg" => {
            std::fs::create_dir_all(root.join("src"))?;
            std::fs::create_dir_all(root.join("tests"))?;
            std::fs::write(
                root.join("pyproject.toml"),
                format!(
                    "[project]\nname = \"{name}\"\nversion = \"0.1.0\"\nrequires-python = \">=3.11\"\n"
                ),
            )?;
            std::fs::write(
                root.join("src/__init__.py"),
                "def greet(name: str) -> str:\n    return f\"Hello, {name}\"\n",
            )?;
            std::fs::write(
                root.join("tests/test_smoke.py"),
                "from src import greet\n\ndef test_greet():\n    assert greet(\"SHIPFAST\") == \"Hello, SHIPFAST\"\n",
            )?;
        }
        _ => {
            std::fs::write(
                root.join("README.md"),
                format!("# {name}\n\nInitialized with SHIPFAST.\n"),
            )?;
        }
    }

    Ok(())
}

pub fn clone_git_project(db: &Database, input: CloneProjectInput) -> AppResult<Project> {
    let url = input.url.trim();
    if url.starts_with('-')
        || !(url.starts_with("https://")
            || url.starts_with("http://")
            || url.starts_with("ssh://")
            || url.starts_with("git@"))
    {
        return Err(AppError::Security(
            "Git clone URL must use https://, http://, ssh://, or git@ protocol".to_string(),
        ));
    }

    let parent = PathBuf::from(input.parent_dir.trim());
    if !parent.exists() || !parent.is_dir() {
        return Err(AppError::Validation(
            "Destination parent directory does not exist".to_string(),
        ));
    }

    let derived = url
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("cloned-repo")
        .trim_end_matches(".git");
    let folder = input
        .folder_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(derived);

    if folder.contains(['/', '\\', '.']) && folder == ".." {
        return Err(AppError::Validation("Invalid folder name".to_string()));
    }

    let target = parent.join(folder);
    if target.exists() {
        return Err(AppError::Validation(format!(
            "Target path '{}' already exists",
            target.display()
        )));
    }

    let out = Command::new("git")
        .args(["clone", "--", url])
        .arg(&target)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()?;

    if !out.status.success() {
        let stderr = redact_secrets(&String::from_utf8_lossy(&out.stderr));
        return Err(AppError::Git(format!("git clone failed: {stderr}")));
    }

    open_existing_project(db, &target.to_string_lossy())
}

pub fn update_project_config(db: &Database, input: UpdateProjectConfigInput) -> AppResult<Project> {
    db.with_conn(|conn| {
        let now = Utc::now().to_rfc3339();
        let rows = conn.execute(
            "UPDATE projects SET
                name = ?1,
                description = ?2,
                build_command = ?3,
                test_command = ?4,
                lint_command = ?5,
                typecheck_command = ?6,
                updated_at = ?7
             WHERE id = ?8",
            params![
                input.name.trim(),
                input.description.trim(),
                input
                    .build_command
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                input
                    .test_command
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                input
                    .lint_command
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                input
                    .typecheck_command
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty()),
                now,
                input.project_id
            ],
        )?;
        if rows == 0 {
            return Err(AppError::NotFound(format!(
                "Project '{}' not found",
                input.project_id
            )));
        }
        Ok(())
    })?;
    get_project_by_id(db, &input.project_id)
}

pub fn remove_project(db: &Database, project_id: &str) -> AppResult<()> {
    db.with_conn(|conn| {
        conn.execute("DELETE FROM projects WHERE id = ?1", params![project_id])?;
        Ok(())
    })
}

pub fn index_project_files(db: &Database, project_id: &str) -> AppResult<Project> {
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);
    if !root.exists() {
        return Err(AppError::NotFound(format!(
            "Project path '{}' no longer exists on disk",
            project.path
        )));
    }

    let mut entries: Vec<(String, String, i64, String)> = Vec::new();
    let walker = WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(true)
        .git_exclude(true)
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            !matches!(
                name.as_ref(),
                ".git" | "node_modules" | "target" | ".next" | "dist" | "__pycache__" | ".venv"
            )
        })
        .build();

    for res in walker.flatten() {
        if res.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            if let Ok(rel) = res.path().strip_prefix(&root) {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                let ext = res
                    .path()
                    .extension()
                    .map(|e| e.to_string_lossy().to_lowercase())
                    .unwrap_or_default();
                let size = res.metadata().map(|m| m.len() as i64).unwrap_or(0);

                let preview = if size > 0 && size <= 128_000 && !is_binary_ext(&ext) {
                    if let Ok(text) = std::fs::read_to_string(res.path()) {
                        let snippet: String = text.lines().take(24).collect::<Vec<_>>().join("\n");
                        redact_secrets(&snippet.chars().take(1200).collect::<String>())
                    } else {
                        String::new()
                    }
                } else {
                    String::new()
                };

                entries.push((rel_str, ext, size, preview));
            }
        }
    }

    let now = Utc::now().to_rfc3339();
    let file_count = entries.len() as i64;

    db.with_conn(|conn| {
        conn.execute(
            "DELETE FROM project_files WHERE project_id = ?1",
            params![project_id],
        )?;
        let mut stmt = conn.prepare(
            "INSERT INTO project_files (project_id, relative_path, extension, size_bytes, preview_text, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for (rel, ext, size, preview) in &entries {
            stmt.execute(params![project_id, rel, ext, size, preview, now])?;
        }
        conn.execute(
            "UPDATE projects SET file_count = ?1, indexed_at = ?2, updated_at = ?2 WHERE id = ?3",
            params![file_count, now, project_id],
        )?;
        Ok(())
    })?;

    get_project_by_id(db, project_id)
}

pub fn get_file_tree(db: &Database, project_id: &str) -> AppResult<Vec<FileNode>> {
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);
    build_tree_dir(&root, &root, 0)
}

fn build_tree_dir(root: &Path, dir: &Path, depth: usize) -> AppResult<Vec<FileNode>> {
    if depth > 12 {
        return Ok(vec![]);
    }
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(
            name.as_str(),
            ".git" | "node_modules" | "target" | ".venv" | "__pycache__"
        ) {
            continue;
        }
        let path = entry.path();
        let meta = entry.metadata()?;
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");

        if meta.is_dir() {
            let children = build_tree_dir(root, &path, depth + 1)?;
            dirs.push(FileNode {
                name,
                path: path.to_string_lossy().to_string(),
                relative_path: rel,
                is_dir: true,
                size: 0,
                children: Some(children),
            });
        } else {
            files.push(FileNode {
                name,
                path: path.to_string_lossy().to_string(),
                relative_path: rel,
                is_dir: false,
                size: meta.len(),
                children: None,
            });
        }
    }

    dirs.sort_by_key(|a| a.name.to_lowercase());
    files.sort_by_key(|a| a.name.to_lowercase());
    dirs.extend(files);
    Ok(dirs)
}

pub fn read_project_file(
    db: &Database,
    project_id: &str,
    relative_path: &str,
) -> AppResult<FileContent> {
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);
    let abs = resolve_project_path(&root, relative_path)?;

    if !abs.exists() || !abs.is_file() {
        return Err(AppError::NotFound(format!(
            "File '{relative_path}' not found"
        )));
    }
    let meta = std::fs::metadata(&abs)?;
    if meta.len() > MAX_READ_BYTES {
        return Err(AppError::Validation(format!(
            "File '{relative_path}' exceeds 2 MB viewer limit"
        )));
    }

    let bytes = std::fs::read(&abs)?;
    if bytes.iter().take(4096).any(|&b| b == 0) {
        return Err(AppError::Validation(format!(
            "File '{relative_path}' appears to be binary"
        )));
    }

    let content = String::from_utf8(bytes)
        .map_err(|_| AppError::Validation(format!("File '{relative_path}' is not valid UTF-8")))?;
    let line_count = content.lines().count();
    let language = detect_monaco_language(relative_path);

    Ok(FileContent {
        relative_path: relative_path.replace('\\', "/"),
        content,
        language,
        size: meta.len(),
        line_count,
    })
}

pub fn write_project_file(
    db: &Database,
    project_id: &str,
    relative_path: &str,
    content: &str,
    actor: &str,
) -> AppResult<FileContent> {
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);
    let abs = resolve_project_path(&root, relative_path)?;

    if let Some(parent) = abs.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&abs, content)?;

    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            actor,
            "file_write",
            relative_path,
            RiskLevel::Moderate,
            "allowed",
            &format!("Wrote {} bytes", content.len()),
        )?;
        Ok(())
    })?;

    read_project_file(db, project_id, relative_path)
}

pub fn create_project_entry(
    db: &Database,
    project_id: &str,
    relative_path: &str,
    is_dir: bool,
) -> AppResult<()> {
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);
    let abs = resolve_project_path(&root, relative_path)?;
    if abs.exists() {
        return Err(AppError::Validation(format!(
            "Path '{relative_path}' already exists"
        )));
    }
    if is_dir {
        std::fs::create_dir_all(&abs)?;
    } else {
        if let Some(parent) = abs.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&abs, "")?;
    }
    Ok(())
}

pub fn delete_project_entry(db: &Database, project_id: &str, relative_path: &str) -> AppResult<()> {
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);
    let abs = resolve_project_path(&root, relative_path)?;
    if !abs.exists() {
        return Err(AppError::NotFound(format!(
            "Path '{relative_path}' not found"
        )));
    }
    if abs.is_dir() {
        std::fs::remove_dir_all(&abs)?;
    } else {
        std::fs::remove_file(&abs)?;
    }
    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "file_delete",
            relative_path,
            RiskLevel::Moderate,
            "allowed",
            "Deleted project entry",
        )?;
        Ok(())
    })?;
    Ok(())
}

pub fn rename_project_entry(
    db: &Database,
    project_id: &str,
    old_relative_path: &str,
    new_relative_path: &str,
) -> AppResult<()> {
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);
    let old_abs = resolve_project_path(&root, old_relative_path)?;
    let new_abs = resolve_project_path(&root, new_relative_path)?;

    if !old_abs.exists() {
        return Err(AppError::NotFound(format!(
            "Source path '{old_relative_path}' not found"
        )));
    }
    if new_abs.exists() {
        return Err(AppError::Validation(format!(
            "Destination path '{new_relative_path}' already exists"
        )));
    }
    if let Some(parent) = new_abs.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::rename(&old_abs, &new_abs)?;
    db.with_conn(|conn| {
        record_audit(
            conn,
            Some(project_id),
            "user",
            "file_rename",
            &format!("{old_relative_path} -> {new_relative_path}"),
            RiskLevel::Moderate,
            "allowed",
            "Renamed project entry",
        )?;
        Ok(())
    })?;
    Ok(())
}

pub fn search_project_files(
    db: &Database,
    project_id: &str,
    query: &str,
    max_results: Option<usize>,
) -> AppResult<Vec<ProjectSearchResult>> {
    let needle = query.trim();
    if needle.is_empty() {
        return Ok(vec![]);
    }
    let lower_needle = needle.to_lowercase();
    let cap = max_results.unwrap_or(100).clamp(1, 300);
    let project = get_project_by_id(db, project_id)?;
    let root = PathBuf::from(&project.path);

    let mut results = Vec::new();
    let walker = WalkBuilder::new(&root)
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
        if results.len() >= cap {
            break;
        }
        if !res.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let ext = res
            .path()
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if is_binary_ext(&ext) {
            continue;
        }
        if res.metadata().map(|m| m.len() > 512_000).unwrap_or(true) {
            continue;
        }
        if let Ok(content) = std::fs::read_to_string(res.path()) {
            let rel = res
                .path()
                .strip_prefix(&root)
                .unwrap_or(res.path())
                .to_string_lossy()
                .replace('\\', "/");
            for (idx, line) in content.lines().enumerate() {
                if let Some(pos) = line.to_lowercase().find(&lower_needle) {
                    results.push(ProjectSearchResult {
                        relative_path: rel.clone(),
                        line_number: idx + 1,
                        line_text: redact_secrets(
                            line.chars().take(240).collect::<String>().as_str(),
                        ),
                        match_start: pos,
                        match_end: pos + needle.len(),
                    });
                    if results.len() >= cap {
                        break;
                    }
                }
            }
        }
    }

    Ok(results)
}

pub fn detect_monaco_language(path: &str) -> String {
    let lower = path.to_lowercase();
    if lower.ends_with(".tsx") || lower.ends_with(".ts") {
        "typescript".to_string()
    } else if lower.ends_with(".jsx") || lower.ends_with(".js") || lower.ends_with(".mjs") {
        "javascript".to_string()
    } else if lower.ends_with(".rs") {
        "rust".to_string()
    } else if lower.ends_with(".py") {
        "python".to_string()
    } else if lower.ends_with(".json") {
        "json".to_string()
    } else if lower.ends_with(".toml") {
        "ini".to_string()
    } else if lower.ends_with(".yaml") || lower.ends_with(".yml") {
        "yaml".to_string()
    } else if lower.ends_with(".css") || lower.ends_with(".scss") {
        "css".to_string()
    } else if lower.ends_with(".html") {
        "html".to_string()
    } else if lower.ends_with(".md") {
        "markdown".to_string()
    } else if lower.ends_with(".sql") {
        "sql".to_string()
    } else if lower.ends_with(".sh") || lower.ends_with(".ps1") {
        "shell".to_string()
    } else if lower.ends_with(".go") {
        "go".to_string()
    } else {
        "plaintext".to_string()
    }
}

fn is_binary_ext(ext: &str) -> bool {
    matches!(
        ext,
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "ico"
            | "exe"
            | "dll"
            | "so"
            | "dylib"
            | "wasm"
            | "zip"
            | "tar"
            | "gz"
            | "pdf"
            | "woff"
            | "woff2"
            | "ttf"
            | "db"
            | "sqlite"
    )
}

fn map_project_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Project> {
    let fw_json: String = r.get(4)?;
    let lang_json: String = r.get(5)?;
    Ok(Project {
        id: r.get(0)?,
        name: r.get(1)?,
        path: r.get(2)?,
        description: r.get(3)?,
        frameworks: serde_json::from_str(&fw_json).unwrap_or_default(),
        languages: serde_json::from_str(&lang_json).unwrap_or_default(),
        package_manager: r.get(6)?,
        git_remote: r.get(7)?,
        default_branch: r.get(8)?,
        build_command: r.get(9)?,
        test_command: r.get(10)?,
        lint_command: r.get(11)?,
        typecheck_command: r.get(12)?,
        file_count: r.get(13)?,
        indexed_at: r.get(14)?,
        created_at: r.get(15)?,
        updated_at: r.get(16)?,
        last_opened_at: r.get(17)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn creates_indexes_reads_writes_and_searches_project() {
        let db = Database::open_in_memory().unwrap();
        let tmp = TempDir::new().unwrap();
        let project = create_new_project(
            &db,
            CreateProjectInput {
                parent_dir: tmp.path().to_string_lossy().to_string(),
                name: "demo-rust".to_string(),
                template: "rust-bin".to_string(),
                init_git: false,
            },
        )
        .unwrap();

        assert_eq!(project.name, "demo-rust");
        assert!(project.languages.contains(&"Rust".to_string()));
        assert_eq!(project.test_command.as_deref(), Some("cargo test"));
        assert!(project.file_count >= 3);

        let content = read_project_file(&db, &project.id, "src/main.rs").unwrap();
        assert!(content.content.contains("SHIPFAST"));

        write_project_file(
            &db,
            &project.id,
            "src/lib.rs",
            "pub fn answer() -> i32 { 42 }\n",
            "test",
        )
        .unwrap();

        let hits = search_project_files(&db, &project.id, "answer", Some(10)).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].relative_path, "src/lib.rs");

        // Ensure path traversal outside project fails
        assert!(read_project_file(&db, &project.id, "../secret.txt").is_err());
    }
}
