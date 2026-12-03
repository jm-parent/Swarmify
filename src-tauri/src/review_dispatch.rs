use std::fs;
use std::io::ErrorKind;
use std::path::Path;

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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use super::read_review_plan_in;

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
}
