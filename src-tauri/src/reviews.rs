use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::workspaces::workspace_dir;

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

#[cfg(test)]
mod tests {
    use super::{is_valid_reviewer_name, is_valid_review_id, is_valid_workspace_id};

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
}
