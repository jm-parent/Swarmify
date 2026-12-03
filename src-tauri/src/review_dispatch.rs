use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path};

use tauri::AppHandle;

use crate::reviews::review_dir;

#[tauri::command]
pub fn read_review_plan(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<Option<String>, String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    read_review_plan_in(&dir)
}

// The raw text is returned unparsed: validation of the plan lives in TypeScript.
fn read_review_plan_in(dir: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(dir.join("plan.json")) {
        Ok(raw) => Ok(Some(raw)),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("plan.json illisible : {err}")),
    }
}

#[tauri::command]
pub fn review_files_exist(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    review_files_exist_in(&dir, &paths)
}

// Returns the relative paths that do not exist, in input order. A single refused path fails the whole call.
fn review_files_exist_in(dir: &Path, paths: &[String]) -> Result<Vec<String>, String> {
    let mut missing = Vec::new();
    for raw in paths {
        if !is_confined_relative(raw) {
            return Err(format!("Chemin refusé : {raw}"));
        }
        if !dir.join(raw).exists() {
            missing.push(raw.clone());
        }
    }
    Ok(missing)
}

fn is_confined_relative(raw: &str) -> bool {
    !raw.is_empty()
        && !raw.starts_with(['/', '\\'])
        && Path::new(raw)
            .components()
            .all(|component| matches!(component, Component::Normal(_)))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use super::{read_review_plan_in, review_files_exist_in};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join(format!("test-review-plan-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn read_review_plan_returns_none_when_plan_is_absent() {
        let dir = TempDir::new("absent");
        assert_eq!(read_review_plan_in(&dir.0), Ok(None));
    }

    #[test]
    fn read_review_plan_returns_raw_text_without_parsing_json() {
        let dir = TempDir::new("raw");
        let body = "{\"version\":";
        fs::write(dir.0.join("plan.json"), body).unwrap();
        assert_eq!(read_review_plan_in(&dir.0), Ok(Some(body.to_string())));
    }

    #[test]
    fn read_review_plan_returns_err_when_plan_is_unreadable() {
        let dir = TempDir::new("unreadable");
        fs::create_dir(dir.0.join("plan.json")).unwrap();
        assert!(read_review_plan_in(&dir.0).is_err());
    }

    #[test]
    fn review_files_exist_returns_missing_paths_in_input_order() {
        let dir = TempDir::new("files-missing");
        fs::create_dir(dir.0.join("sub")).unwrap();
        fs::write(dir.0.join("a.md"), "").unwrap();
        fs::write(dir.0.join("sub").join("b.md"), "").unwrap();
        let paths = ["a.md", "missing.md", "sub/b.md", "other.md"].map(String::from);
        assert_eq!(
            review_files_exist_in(&dir.0, &paths),
            Ok(vec!["missing.md".to_string(), "other.md".to_string()])
        );
    }

    #[test]
    fn review_files_exist_returns_err_when_a_path_escapes() {
        let dir = TempDir::new("files-dotdot");
        fs::write(dir.0.join("a.md"), "").unwrap();
        let paths = ["a.md", "../secret.md"].map(String::from);
        assert!(review_files_exist_in(&dir.0, &paths).is_err());
    }

    #[test]
    fn review_files_exist_returns_err_for_absolute_path() {
        let dir = TempDir::new("files-absolute");
        let absolute = std::env::temp_dir()
            .join("x.md")
            .to_string_lossy()
            .into_owned();
        assert!(review_files_exist_in(&dir.0, &[absolute]).is_err());
    }
}
