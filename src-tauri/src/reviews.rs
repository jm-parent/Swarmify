use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::workspaces::workspace_dir;

const REVIEW_VERSION: u32 = 1;

const RESERVED_WINDOWS_NAMES: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReviewState {
    Running,
    Done,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrRef {
    pub owner: String,
    pub repo: String,
    pub number: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FailedReviewer {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewRecord {
    pub version: u32,
    pub review_id: String,
    pub group_id: String,
    pub pr_ref: PrRef,
    pub state: ReviewState,
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub error_reason: Option<String>,
    pub failed_reviewers: Vec<FailedReviewer>,
    pub dismissed: bool,
}

fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && !RESERVED_WINDOWS_NAMES
            .iter()
            .any(|name| id.eq_ignore_ascii_case(name))
}

pub fn is_valid_review_id(review_id: &str) -> bool {
    is_valid_id(review_id)
}

pub fn is_valid_workspace_id(workspace_id: &str) -> bool {
    is_valid_id(workspace_id)
}

pub fn is_valid_reviewer_name(reviewer: &str) -> bool {
    is_valid_id(reviewer)
}

pub(crate) fn review_dir(
    app: &AppHandle,
    workspace_id: &str,
    review_id: &str,
) -> Result<PathBuf, String> {
    if !is_valid_workspace_id(workspace_id) {
        return Err("Identifiant de workspace invalide".to_string());
    }
    if !is_valid_review_id(review_id) {
        return Err("Identifiant de review invalide".to_string());
    }
    Ok(workspace_dir(app, workspace_id)?
        .join("reviews")
        .join(review_id))
}

#[tauri::command]
pub fn list_review_reports(
    app: AppHandle,
    workspace_id: String,
) -> Result<Vec<ReviewRecord>, String> {
    if !is_valid_workspace_id(&workspace_id) {
        return Err("Identifiant de workspace invalide".to_string());
    }
    let reviews_dir = workspace_dir(&app, &workspace_id)?.join("reviews");
    Ok(read_review_reports(&reviews_dir))
}

fn read_review_reports(reviews_dir: &Path) -> Vec<ReviewRecord> {
    let Ok(entries) = fs::read_dir(reviews_dir) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| is_valid_review_id(&entry.file_name().to_string_lossy()))
        .filter_map(|entry| fs::read_to_string(entry.path().join("review.json")).ok())
        .filter_map(|body| serde_json::from_str::<ReviewRecord>(&body).ok())
        .filter(|record| is_valid_review_id(&record.review_id) && is_listed(record))
        .collect()
}

fn is_listed(record: &ReviewRecord) -> bool {
    record.version == REVIEW_VERSION && !record.dismissed
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use super::{
        is_valid_reviewer_name, is_valid_review_id, is_valid_workspace_id, read_review_reports,
    };

    struct TempReviews(PathBuf);

    impl TempReviews {
        fn new(name: &str) -> Self {
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join(format!("test-reviews-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn write_review(&self, folder: &str, body: &str) {
            let dir = self.0.join(folder);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("review.json"), body).unwrap();
        }
    }

    impl Drop for TempReviews {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn review_json(review_id: &str, state: &str, version: u32, dismissed: bool) -> String {
        format!(
            r#"{{
  "version": {version},
  "reviewId": "{review_id}",
  "groupId": "node-42",
  "prRef": {{ "owner": "jm-parent", "repo": "Swarmify", "number": 123 }},
  "state": "{state}",
  "startedAt": 1785715200000,
  "endedAt": null,
  "errorReason": null,
  "failedReviewers": [],
  "dismissed": {dismissed}
}}"#
        )
    }

    #[test]
    fn review_id_rejects_path_traversal_characters() {
        assert!(!is_valid_review_id(".."));
        assert!(!is_valid_review_id("abc..def"));
        assert!(!is_valid_review_id("abc/def"));
        assert!(!is_valid_review_id("abc\\def"));
        assert!(!is_valid_review_id(""));
    }

    #[test]
    fn review_id_accepts_plain_identifier() {
        assert!(is_valid_review_id("abc-123_XY"));
    }

    #[test]
    fn workspace_id_applies_same_rules() {
        assert!(!is_valid_workspace_id("../evil"));
        assert!(is_valid_workspace_id("550e8400-e29b-41d4-a716-446655440000"));
    }

    #[test]
    fn reviewer_name_applies_same_rules() {
        assert!(!is_valid_reviewer_name("security/../x"));
        assert!(is_valid_reviewer_name("security-reviewer_1"));
    }

    #[test]
    fn reserved_windows_names_are_rejected_case_insensitively() {
        assert!(!is_valid_review_id("CON"));
        assert!(!is_valid_review_id("nul"));
        assert!(!is_valid_review_id("Lpt9"));
        assert!(!is_valid_workspace_id("com1"));
        assert!(!is_valid_reviewer_name("AUX"));
        assert!(is_valid_review_id("CONSOLE"));
        assert!(is_valid_review_id("COM10"));
    }

    #[test]
    fn list_keeps_valid_running_review() {
        let tmp = TempReviews::new("keep");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, false));
        let records = read_review_reports(&tmp.0);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].review_id, "rev-1");
        assert_eq!(records[0].version, 1);
    }

    #[test]
    fn list_skips_dismissed_review() {
        let tmp = TempReviews::new("dismissed");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, true));
        assert!(read_review_reports(&tmp.0).is_empty());
    }

    #[test]
    fn list_skips_unknown_version() {
        let tmp = TempReviews::new("version");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 2, false));
        assert!(read_review_reports(&tmp.0).is_empty());
    }

    #[test]
    fn list_skips_unknown_state() {
        let tmp = TempReviews::new("state");
        tmp.write_review("rev-1", &review_json("rev-1", "weird", 1, false));
        assert!(read_review_reports(&tmp.0).is_empty());
    }

    #[test]
    fn list_rejects_reserved_folder_name_and_skips_malformed_json() {
        let tmp = TempReviews::new("reserved");
        tmp.write_review("CON", &review_json("CON", "running", 1, false));
        tmp.write_review("rev-bad", "{ not json");
        tmp.write_review("rev-ok", &review_json("rev-ok", "error", 1, false));
        let records = read_review_reports(&tmp.0);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].review_id, "rev-ok");
    }

    #[test]
    fn list_returns_empty_when_reviews_folder_is_missing() {
        let tmp = TempReviews::new("missing");
        assert!(read_review_reports(&tmp.0.join("absent")).is_empty());
    }
}
