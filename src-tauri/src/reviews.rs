use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::github::is_valid_name;
use crate::hooks::{now_ms, write_atomic};
use crate::review_correction::{clear_blocage_on_close, start_correction_in, CorrectionLocks};
use crate::workspaces::workspace_dir;

const REVIEW_VERSION: u32 = 1;

const MAX_ID_LEN: usize = 64;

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

/// Gravité d'un constat (FR-002).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Bloquant,
    Majeur,
    Mineur,
    Information,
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
    // Absent tant que l'orchestrateur ne recrute pas de reviewer : le groupe est créé à ce moment-là.
    #[serde(default)]
    pub group_id: Option<String>,
    pub pr_ref: PrRef,
    pub state: ReviewState,
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub error_reason: Option<String>,
    pub failed_reviewers: Vec<FailedReviewer>,
    pub dismissed: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modified_files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed_commit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pr_title: Option<String>,
}

pub(crate) fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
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
    review_dir_in(&workspace_dir(app, workspace_id)?, review_id)
}

fn review_dir_in(workspace_root: &Path, review_id: &str) -> Result<PathBuf, String> {
    if !is_valid_review_id(review_id) {
        return Err("Identifiant de review invalide".to_string());
    }
    Ok(workspace_root.join("reviews").join(review_id))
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
    let active_ids = active_review_ids();
    let sweep = claim_startup_sweep(&SWEPT_REVIEWS_DIRS, &reviews_dir);
    let locks = app.state::<ReviewLocks>();
    Ok(read_review_reports(
        &locks,
        &reviews_dir,
        &active_ids,
        sweep,
    ))
}

static SWEPT_REVIEWS_DIRS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// Grants the interrupted-review sweep to the first list of each reviews directory in this process.
fn claim_startup_sweep(swept: &Mutex<Vec<PathBuf>>, reviews_dir: &Path) -> bool {
    let mut swept = swept.lock().unwrap_or_else(|err| err.into_inner());
    if swept.iter().any(|dir| dir == reviews_dir) {
        return false;
    }
    swept.push(reviews_dir.to_path_buf());
    true
}

/// Review ids persisted as running by this process, kept in step with review.json.
static ACTIVE_REVIEWS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Ids of reviews still running in this process; the startup sweep spares them.
pub fn active_review_ids() -> HashSet<String> {
    ACTIVE_REVIEWS
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .iter()
        .cloned()
        .collect()
}

fn mark_review_active(review_id: &str, running: bool) {
    let mut ids = ACTIVE_REVIEWS.lock().unwrap_or_else(|err| err.into_inner());
    ids.retain(|id| id.as_str() != review_id);
    if running {
        ids.push(review_id.to_string());
    }
}

fn read_review_reports(
    locks: &ReviewLocks,
    reviews_dir: &Path,
    active_ids: &HashSet<String>,
    sweep: bool,
) -> Vec<ReviewRecord> {
    let Ok(entries) = fs::read_dir(reviews_dir) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| is_valid_review_id(&entry.file_name().to_string_lossy()))
        .filter_map(|entry| {
            let review_id = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path().join("review.json");
            with_review_lock(locks, &review_id, || -> Option<ReviewRecord> {
                let body = fs::read_to_string(&path).ok()?;
                let mut record = serde_json::from_str::<ReviewRecord>(&body).ok()?;
                // Rewrite only records this version understands, so no unknown field is lost.
                if sweep
                    && record.version == REVIEW_VERSION
                    && reconcile_interrupted(&mut record, active_ids)
                {
                    let _ = persist_review(&path, &record);
                }
                Some(record)
            })
        })
        .filter(|record| is_valid_review_id(&record.review_id) && is_listed(record))
        .collect()
}

fn reconcile_interrupted(record: &mut ReviewRecord, active_ids: &HashSet<String>) -> bool {
    if record.state != ReviewState::Running || active_ids.contains(&record.review_id) {
        return false;
    }
    record.state = ReviewState::Error;
    record.error_reason = Some("review interrompue".to_string());
    record.ended_at = Some(now_ms());
    true
}

/// Serializes the read-modify-write cycles on each review.json, keyed by review id.
#[derive(Default)]
pub struct ReviewLocks(Mutex<HashMap<String, Arc<Mutex<()>>>>);

// ponytail: lock entries are never evicted; one small entry per review id seen by this process.
pub(crate) fn with_review_lock<T>(locks: &ReviewLocks, review_id: &str, f: impl FnOnce() -> T) -> T {
    let lock = {
        let mut map = locks.0.lock().unwrap_or_else(|err| err.into_inner());
        Arc::clone(map.entry(review_id.to_string()).or_default())
    };
    let _guard = lock.lock().unwrap_or_else(|err| err.into_inner());
    f()
}

fn update_review_in(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    mutate: impl FnOnce(&mut ReviewRecord),
) -> Result<(), String> {
    update_review_checked(locks, review_id, dir, |record| {
        mutate(record);
        Ok(())
    })
    .map(|_| ())
}

/// Read-modify-write de review.json sous `with_review_lock` ; une erreur de `mutate` n'écrit rien.
pub(crate) fn update_review_checked(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    mutate: impl FnOnce(&mut ReviewRecord) -> Result<(), String>,
) -> Result<ReviewRecord, String> {
    with_review_lock(locks, review_id, || {
        let mut record = read_review_record(dir)?;
        let before = record.clone();
        mutate(&mut record)?;
        if record != before {
            persist_review(&dir.join("review.json"), &record)?;
            mark_review_active(review_id, record.state == ReviewState::Running);
        }
        Ok(record)
    })
}

pub(crate) fn record_reviewed_commit(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    oid: &str,
) -> Result<(), String> {
    update_review_in(locks, review_id, dir, |record| {
        record.reviewed_commit = Some(oid.to_string());
    })
}

pub(crate) fn record_pr_title(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    title: &str,
) -> Result<(), String> {
    update_review_in(locks, review_id, dir, |record| {
        record.pr_title = Some(title.to_string());
    })
}

fn persist_review(path: &Path, record: &ReviewRecord) -> Result<(), String> {
    let mut body = serde_json::to_string_pretty(record).map_err(|err| err.to_string())?;
    body.push('\n');
    write_atomic(path, &body)
}

fn is_listed(record: &ReviewRecord) -> bool {
    record.version == REVIEW_VERSION && !record.dismissed
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ReportContent {
    Text {
        raw: String,
    },
    Missing {
        #[serde(rename = "expectedPath")]
        expected_path: String,
    },
    Unreadable {
        reason: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewReport {
    pub review: ReviewRecord,
    pub report: ReportContent,
}

#[tauri::command]
pub fn read_review_report(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<ReviewReport, String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    read_review_report_in(&dir)
}

fn read_review_report_in(dir: &Path) -> Result<ReviewReport, String> {
    let review = read_review_record(dir)?;
    Ok(ReviewReport {
        review,
        report: read_report_content(dir),
    })
}

#[tauri::command]
pub fn dismiss_review_report(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<(), String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    let locks = app.state::<ReviewLocks>();
    dismiss_review_in(&locks, &review_id, &dir)
}

fn dismiss_review_in(locks: &ReviewLocks, review_id: &str, dir: &Path) -> Result<(), String> {
    update_review_in(locks, review_id, dir, |record| record.dismissed = true)
}

#[tauri::command]
pub async fn close_review(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<ReviewLocks>();
        close_review_in(&locks, &review_id, &dir)?;
        let correction_locks = app.state::<CorrectionLocks>();
        if let Err(err) = clear_blocage_on_close(&dir, &workspace_id, &review_id, &correction_locks)
        {
            eprintln!("blocage non retiré pour {review_id} : {err}");
        }
        Ok(())
    })
    .await
    .map_err(|err| err.to_string())?
}

fn close_review_in(locks: &ReviewLocks, review_id: &str, dir: &Path) -> Result<(), String> {
    update_review_in(locks, review_id, dir, |record| {
        apply_outcome(
            record,
            ReviewOutcome {
                state: ReviewState::Error,
                error_reason: Some("annulée par l'utilisateur".to_string()),
                failed_reviewers: None,
                modified_files: None,
            },
            now_ms(),
        )
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewOutcome {
    pub state: ReviewState,
    pub error_reason: Option<String>,
    pub failed_reviewers: Option<Vec<FailedReviewer>>,
    pub modified_files: Option<Vec<String>>,
}

#[tauri::command]
pub fn create_review(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    group_id: Option<String>,
    pr_ref: PrRef,
) -> Result<(), String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    let locks = app.state::<ReviewLocks>();
    create_review_in(&locks, &review_id, &dir, group_id.as_deref(), &pr_ref, now_ms())
}

#[tauri::command]
pub fn set_review_group(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    group_id: String,
) -> Result<(), String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    let locks = app.state::<ReviewLocks>();
    set_review_group_in(&locks, &review_id, &dir, &group_id)
}

fn set_review_group_in(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    group_id: &str,
) -> Result<(), String> {
    if !is_valid_id(group_id) {
        return Err("Identifiant de groupe invalide".to_string());
    }
    update_review_in(locks, review_id, dir, |record| {
        record.group_id = Some(group_id.to_string())
    })
}

fn create_review_in(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    group_id: Option<&str>,
    pr_ref: &PrRef,
    now: u64,
) -> Result<(), String> {
    if group_id.is_some_and(|id| !is_valid_id(id)) {
        return Err("Identifiant de groupe invalide".to_string());
    }
    if !is_valid_name(&pr_ref.owner) || !is_valid_name(&pr_ref.repo) || pr_ref.number == 0 {
        return Err("Référence de PR invalide".to_string());
    }
    with_review_lock(locks, review_id, || {
        let path = dir.join("review.json");
        if path.exists() {
            return Err("Review déjà existante".to_string());
        }
        fs::create_dir_all(dir.join("briefs")).map_err(|err| err.to_string())?;
        fs::create_dir_all(dir.join("findings")).map_err(|err| err.to_string())?;
        let record = ReviewRecord {
            version: REVIEW_VERSION,
            review_id: review_id.to_string(),
            group_id: group_id.map(str::to_string),
            pr_ref: pr_ref.clone(),
            state: ReviewState::Running,
            started_at: now,
            ended_at: None,
            error_reason: None,
            failed_reviewers: Vec::new(),
            dismissed: false,
            modified_files: Vec::new(),
            reviewed_commit: None,
            pr_title: None,
        };
        persist_review(&path, &record)?;
        mark_review_active(review_id, true);
        Ok(())
    })
}

#[tauri::command]
pub fn record_review_outcome(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    outcome: ReviewOutcome,
) -> Result<(), String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    let locks = app.state::<ReviewLocks>();
    let started = record_review_outcome_in(&locks, &review_id, &dir, outcome)?;
    if started {
        start_correction_after_done(app.clone(), workspace_id, review_id);
    }
    Ok(())
}

/// Returns true when this call moved the review from running to done.
fn record_review_outcome_in(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    outcome: ReviewOutcome,
) -> Result<bool, String> {
    let mut reached_done = false;
    update_review_in(locks, review_id, dir, |record| {
        let before = record.state;
        apply_outcome(record, outcome, now_ms());
        reached_done = starts_correction(before, record.state) && !record.dismissed;
    })?;
    Ok(reached_done)
}

/// Runs the correction start off the caller's thread, once the review outcome is durable.
fn start_correction_after_done(app: AppHandle, workspace_id: String, review_id: String) {
    tauri::async_runtime::spawn_blocking(move || {
        let locks = app.state::<CorrectionLocks>();
        if let Err(err) = start_correction_in(&app, &locks, &workspace_id, &review_id) {
            eprintln!("correction impossible pour {review_id} : {err}");
        }
    });
}

/// A review that already ended (done or error) is left untouched.
fn apply_outcome(record: &mut ReviewRecord, outcome: ReviewOutcome, now: u64) {
    if record.state != ReviewState::Running {
        return;
    }
    record.state = outcome.state;
    record.error_reason = outcome.error_reason;
    if let Some(failed_reviewers) = outcome.failed_reviewers {
        record.failed_reviewers = failed_reviewers;
    }
    if let Some(modified_files) = outcome.modified_files {
        record.modified_files = modified_files;
    }
    if outcome.state != ReviewState::Running {
        record.ended_at = Some(now);
    }
}

fn starts_correction(before: ReviewState, after: ReviewState) -> bool {
    before == ReviewState::Running && after == ReviewState::Done
}

pub(crate) fn read_review_record(dir: &Path) -> Result<ReviewRecord, String> {
    let body = fs::read_to_string(dir.join("review.json"))
        .map_err(|err| format!("review.json illisible : {err}"))?;
    let record: ReviewRecord =
        serde_json::from_str(&body).map_err(|err| format!("review.json invalide : {err}"))?;
    if record.version != REVIEW_VERSION {
        return Err(format!(
            "version de review.json non prise en charge : {}",
            record.version
        ));
    }
    Ok(record)
}

fn read_report_content(dir: &Path) -> ReportContent {
    let path = dir.join("rapport.md");
    match fs::read_to_string(&path) {
        Ok(raw) => ReportContent::Text { raw },
        Err(err) if err.kind() == ErrorKind::NotFound => ReportContent::Missing {
            expected_path: path.to_string_lossy().into_owned(),
        },
        Err(err) => ReportContent::Unreadable {
            reason: format!("rapport.md illisible : {err}"),
        },
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    use super::{
        active_review_ids, claim_startup_sweep, close_review_in, create_review_in,
        dismiss_review_in, is_valid_id, is_valid_review_id, is_valid_reviewer_name,
        is_valid_workspace_id, persist_review, read_review_record, read_review_report_in,
        read_review_reports, reconcile_interrupted, record_review_outcome_in, review_dir_in,
        set_review_group_in, starts_correction, update_review_in, FailedReviewer, PrRef,
        ReportContent, ReviewLocks,
        ReviewOutcome, ReviewRecord, ReviewState,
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
        let records = read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), false);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].review_id, "rev-1");
        assert_eq!(records[0].version, 1);
    }

    #[test]
    fn list_skips_dismissed_review() {
        let tmp = TempReviews::new("dismissed");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, true));
        assert!(
            read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), false).is_empty()
        );
    }

    #[test]
    fn list_skips_unknown_version() {
        let tmp = TempReviews::new("version");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 2, false));
        assert!(
            read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), false).is_empty()
        );
    }

    #[test]
    fn list_skips_unknown_state() {
        let tmp = TempReviews::new("state");
        tmp.write_review("rev-1", &review_json("rev-1", "weird", 1, false));
        assert!(
            read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), false).is_empty()
        );
    }

    #[test]
    fn list_rejects_reserved_folder_name_and_skips_malformed_json() {
        let tmp = TempReviews::new("reserved");
        tmp.write_review("CON", &review_json("CON", "running", 1, false));
        tmp.write_review("rev-bad", "{ not json");
        tmp.write_review("rev-ok", &review_json("rev-ok", "error", 1, false));
        let records = read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), false);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].review_id, "rev-ok");
    }

    #[test]
    fn list_returns_empty_when_reviews_folder_is_missing() {
        let tmp = TempReviews::new("missing");
        assert!(read_review_reports(
            &ReviewLocks::default(),
            &tmp.0.join("absent"),
            &HashSet::new(),
            false
        )
        .is_empty());
    }

    fn record(state: &str) -> ReviewRecord {
        serde_json::from_str(&review_json("rev-1", state, 1, false)).unwrap()
    }

    #[test]
    fn modified_files_defaults_to_empty_and_is_omitted_when_empty() {
        let record = record("done");
        assert!(record.modified_files.is_empty());
        assert!(!serde_json::to_string(&record)
            .unwrap()
            .contains("modifiedFiles"));
    }

    #[test]
    fn reviewed_commit_is_absent_in_older_records_and_omitted_when_unset() {
        let record = record("done");
        assert_eq!(record.reviewed_commit, None);
        assert!(!serde_json::to_string(&record)
            .unwrap()
            .contains("reviewedCommit"));
    }

    #[test]
    fn pr_title_is_camel_case_and_absent_in_older_records() {
        let mut record = record("done");
        assert_eq!(record.pr_title, None);
        record.pr_title = Some("Ajoute le cache".to_string());
        let json = serde_json::to_string(&record).unwrap();
        assert!(json.contains("\"prTitle\":\"Ajoute le cache\""));
        let back: ReviewRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(back.pr_title.as_deref(), Some("Ajoute le cache"));
    }

    #[test]
    fn reconcile_marks_running_review_missing_from_active_ids_as_error() {
        let mut record = record("running");
        assert!(reconcile_interrupted(&mut record, &HashSet::new()));
        assert_eq!(record.state, ReviewState::Error);
        assert_eq!(record.error_reason.as_deref(), Some("review interrompue"));
        assert!(record.ended_at.is_some());
    }

    #[test]
    fn reconcile_keeps_running_review_that_is_still_active() {
        let mut record = record("running");
        let before = record.clone();
        let active = HashSet::from(["rev-1".to_string()]);
        assert!(!reconcile_interrupted(&mut record, &active));
        assert_eq!(record, before);
    }

    #[test]
    fn reconcile_never_changes_done_or_error_reviews() {
        for state in ["done", "error"] {
            let mut record = record(state);
            let before = record.clone();
            assert!(!reconcile_interrupted(&mut record, &HashSet::new()));
            assert_eq!(record, before);
        }
    }

    #[test]
    fn list_persists_only_interrupted_reviews_to_disk() {
        let tmp = TempReviews::new("reconcile-disk");
        tmp.write_review("rev-gone", &review_json("rev-gone", "running", 1, false));
        tmp.write_review("rev-live", &review_json("rev-live", "running", 1, false));
        tmp.write_review("rev-done", &review_json("rev-done", "done", 1, false));
        tmp.write_review("rev-error", &review_json("rev-error", "error", 1, false));
        let read =
            |folder: &str| fs::read_to_string(tmp.0.join(folder).join("review.json")).unwrap();
        let live_before = read("rev-live");
        let done_before = read("rev-done");
        let error_before = read("rev-error");

        let active = HashSet::from(["rev-live".to_string()]);
        assert_eq!(
            read_review_reports(&ReviewLocks::default(), &tmp.0, &active, true).len(),
            4
        );

        let stored: ReviewRecord = serde_json::from_str(&read("rev-gone")).unwrap();
        assert_eq!(stored.state, ReviewState::Error);
        assert_eq!(stored.error_reason.as_deref(), Some("review interrompue"));
        assert!(stored.ended_at.is_some());
        assert_eq!(read("rev-live"), live_before);
        assert_eq!(read("rev-done"), done_before);
        assert_eq!(read("rev-error"), error_before);
    }

    #[test]
    fn startup_sweep_runs_once_and_later_lists_keep_running_review() {
        let tmp = TempReviews::new("sweep-once");
        let swept = Mutex::new(Vec::new());
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, false));

        let first = claim_startup_sweep(&swept, &tmp.0);
        let records = read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), first);
        assert!(first);
        assert_eq!(records[0].state, ReviewState::Error);

        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, false));
        let later = claim_startup_sweep(&swept, &tmp.0);
        let records = read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), later);
        assert!(!later);
        assert_eq!(records[0].state, ReviewState::Running);
        assert_eq!(
            read_review_record(&tmp.0.join("rev-1")).unwrap().state,
            ReviewState::Running
        );
    }

    #[test]
    fn restart_sweep_marks_running_review_error_and_keeps_failed_reviewers() {
        let tmp = TempReviews::new("restart-dispatch");
        let swept = Mutex::new(Vec::new());
        tmp.write_review(
            "rev-1",
            r#"{
  "version": 1,
  "reviewId": "rev-1",
  "groupId": "node-42",
  "prRef": { "owner": "jm-parent", "repo": "Swarmify", "number": 123 },
  "state": "running",
  "startedAt": 1785715200000,
  "endedAt": null,
  "errorReason": null,
  "failedReviewers": [{ "name": "securite", "reason": "CLI indisponible" }],
  "dismissed": false
}"#,
        );

        let sweep = claim_startup_sweep(&swept, &tmp.0);
        let records = read_review_reports(&ReviewLocks::default(), &tmp.0, &HashSet::new(), sweep);
        assert!(sweep);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].state, ReviewState::Error);
        assert_eq!(records[0].error_reason.as_deref(), Some("review interrompue"));
        assert!(records[0].ended_at.is_some());
        assert_eq!(records[0].failed_reviewers.len(), 1);
        assert_eq!(records[0].failed_reviewers[0].name, "securite");

        let stored = read_review_record(&tmp.0.join("rev-1")).unwrap();
        assert_eq!(stored.state, ReviewState::Error);
        assert_eq!(stored.failed_reviewers.len(), 1);
        assert_eq!(stored.failed_reviewers[0].reason, "CLI indisponible");
    }

    #[test]
    fn review_dir_rejects_invalid_and_reserved_review_ids() {
        let tmp = TempReviews::new("dir-ids");
        assert!(review_dir_in(&tmp.0, "CON").is_err());
        assert!(review_dir_in(&tmp.0, "../escape").is_err());
        assert_eq!(
            review_dir_in(&tmp.0, "rev-1").unwrap(),
            tmp.0.join("reviews").join("rev-1")
        );
    }

    #[test]
    fn is_valid_id_bounds_length_to_sixty_four_chars() {
        assert!(is_valid_id(&"a".repeat(64)));
        assert!(!is_valid_id(&"a".repeat(65)));
        assert!(is_valid_id("0f8fad5b-d9cb-469f-a165-8c45a3b9f1e2"));
    }

    #[test]
    fn control_review_ids_are_valid() {
        assert!(is_valid_review_id(
            "0f8fad5b-d9cb-469f-a165-8c45a3b9f1e2-control-1"
        ));
        assert!(is_valid_review_id(
            "0f8fad5b-d9cb-469f-a165-8c45a3b9f1e2-control-1000000000"
        ));
    }

    #[test]
    fn report_returns_text_when_rapport_exists() {
        let tmp = TempReviews::new("report-text");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, false));
        fs::write(tmp.0.join("rev-1").join("rapport.md"), "# Rapport\n").unwrap();
        let report = read_review_report_in(&tmp.0.join("rev-1")).unwrap();
        assert_eq!(report.review.review_id, "rev-1");
        assert_eq!(
            report.report,
            ReportContent::Text {
                raw: "# Rapport\n".to_string()
            }
        );
    }

    #[test]
    fn report_returns_missing_with_expected_path_when_rapport_absent() {
        let tmp = TempReviews::new("report-missing");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, false));
        let dir = tmp.0.join("rev-1");
        let report = read_review_report_in(&dir).unwrap();
        assert_eq!(
            report.report,
            ReportContent::Missing {
                expected_path: dir.join("rapport.md").to_string_lossy().into_owned()
            }
        );
    }

    #[test]
    fn report_returns_unreadable_when_rapport_is_not_utf8() {
        let tmp = TempReviews::new("report-bad-utf8");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, false));
        fs::write(tmp.0.join("rev-1").join("rapport.md"), [0xff, 0xfe, 0x00]).unwrap();
        let report = read_review_report_in(&tmp.0.join("rev-1")).unwrap();
        assert!(matches!(report.report, ReportContent::Unreadable { .. }));
    }

    #[test]
    fn report_fails_when_review_json_is_missing_or_version_unknown() {
        let tmp = TempReviews::new("report-review-errors");
        assert!(read_review_report_in(&tmp.0.join("absent")).is_err());
        tmp.write_review("rev-2", &review_json("rev-2", "done", 2, false));
        assert!(read_review_report_in(&tmp.0.join("rev-2")).is_err());
    }

    #[test]
    fn dismiss_marks_review_dismissed_and_keeps_other_fields() {
        let tmp = TempReviews::new("dismiss");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, false));
        dismiss_review_in(&ReviewLocks::default(), "rev-1", &tmp.0.join("rev-1")).unwrap();
        let record = read_review_record(&tmp.0.join("rev-1")).unwrap();
        assert!(record.dismissed);
        assert_eq!(record.state, ReviewState::Done);
        assert_eq!(record.version, 1);
        assert_eq!(record.review_id, "rev-1");
    }

    #[test]
    fn dismiss_fails_when_review_json_is_missing() {
        let tmp = TempReviews::new("dismiss-missing");
        let dir = tmp.0.join("empty");
        fs::create_dir_all(&dir).unwrap();
        assert!(dismiss_review_in(&ReviewLocks::default(), "empty", &dir).is_err());
        assert!(!dir.join("review.json").exists());
    }

    fn pr_ref(number: u64) -> PrRef {
        PrRef {
            owner: "jm-parent".into(),
            repo: "Swarmify".into(),
            number,
        }
    }

    #[test]
    fn create_review_writes_running_record_visible_to_the_sweep() {
        let tmp = TempReviews::new("create-running");
        let dir = tmp.0.join("rev-create-1");
        create_review_in(
            &ReviewLocks::default(),
            "rev-create-1",
            &dir,
            Some("node-42"),
            &pr_ref(18),
            1785715200000,
        )
        .unwrap();
        let record = read_review_record(&dir).unwrap();
        assert_eq!(record.state, ReviewState::Running);
        assert_eq!(record.group_id.as_deref(), Some("node-42"));
        assert!(dir.join("briefs").is_dir());
        assert!(dir.join("findings").is_dir());
        assert_eq!(record.pr_ref, pr_ref(18));
        assert_eq!(record.started_at, 1785715200000);
        let records = read_review_reports(&ReviewLocks::default(), &tmp.0, &active_review_ids(), true);
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].state, ReviewState::Running);
    }

    #[test]
    fn create_review_refuses_an_existing_review() {
        let tmp = TempReviews::new("create-exists");
        let dir = tmp.0.join("rev-create-2");
        let locks = ReviewLocks::default();
        create_review_in(&locks, "rev-create-2", &dir, Some("node-42"), &pr_ref(18), 1).unwrap();
        assert!(create_review_in(&locks, "rev-create-2", &dir, Some("node-42"), &pr_ref(18), 2).is_err());
        assert_eq!(read_review_record(&dir).unwrap().started_at, 1);
    }

    #[test]
    fn create_review_rejects_invalid_group_or_pr_ref_without_writing() {
        let tmp = TempReviews::new("create-invalid");
        let dir = tmp.0.join("rev-create-3");
        let locks = ReviewLocks::default();
        assert!(create_review_in(&locks, "rev-create-3", &dir, Some("../evil"), &pr_ref(18), 1).is_err());
        assert!(create_review_in(&locks, "rev-create-3", &dir, Some("node-42"), &pr_ref(0), 1).is_err());
        let empty_owner = PrRef {
            owner: String::new(),
            ..pr_ref(18)
        };
        assert!(create_review_in(&locks, "rev-create-3", &dir, Some("node-42"), &empty_owner, 1).is_err());
        assert!(!dir.exists());
    }

    #[test]
    fn review_without_group_gets_its_group_on_first_recruit() {
        let tmp = TempReviews::new("create-lazy-group");
        let dir = tmp.0.join("rev-create-5");
        let locks = ReviewLocks::default();
        create_review_in(&locks, "rev-create-5", &dir, None, &pr_ref(18), 1).unwrap();
        assert_eq!(read_review_record(&dir).unwrap().group_id, None);
        set_review_group_in(&locks, "rev-create-5", &dir, "node-77").unwrap();
        assert_eq!(read_review_record(&dir).unwrap().group_id.as_deref(), Some("node-77"));
        assert!(set_review_group_in(&locks, "rev-create-5", &dir, "../evil").is_err());
    }

    #[test]
    fn closing_a_created_review_releases_its_active_slot() {
        let tmp = TempReviews::new("create-close");
        let dir = tmp.0.join("rev-create-4");
        let locks = ReviewLocks::default();
        create_review_in(&locks, "rev-create-4", &dir, Some("node-42"), &pr_ref(18), 1).unwrap();
        close_review_in(&locks, "rev-create-4", &dir).unwrap();
        assert!(!active_review_ids().contains("rev-create-4"));
    }

    fn outcome(state: ReviewState) -> ReviewOutcome {
        ReviewOutcome {
            state,
            error_reason: None,
            failed_reviewers: None,
            modified_files: None,
        }
    }

    #[test]
    fn outcome_keeps_dismissed_flag() {
        let tmp = TempReviews::new("outcome-dismissed");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, true));
        let dir = tmp.0.join("rev-1");
        record_review_outcome_in(
            &ReviewLocks::default(),
            "rev-1",
            &dir,
            outcome(ReviewState::Done),
        )
        .unwrap();
        let record = read_review_record(&dir).unwrap();
        assert_eq!(record.state, ReviewState::Done);
        assert!(record.dismissed);
    }

    #[test]
    fn outcome_fills_end_fields_of_running_review() {
        let tmp = TempReviews::new("outcome-fill");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, false));
        let dir = tmp.0.join("rev-1");
        let outcome = ReviewOutcome {
            state: ReviewState::Error,
            error_reason: Some("reviewer en échec".to_string()),
            failed_reviewers: Some(vec![FailedReviewer {
                name: "security".to_string(),
                reason: "timeout".to_string(),
            }]),
            modified_files: Some(vec!["src/a.rs".to_string()]),
        };
        record_review_outcome_in(&ReviewLocks::default(), "rev-1", &dir, outcome).unwrap();
        let record = read_review_record(&dir).unwrap();
        assert_eq!(record.state, ReviewState::Error);
        assert_eq!(record.error_reason.as_deref(), Some("reviewer en échec"));
        assert!(record.ended_at.is_some());
        assert_eq!(record.failed_reviewers.len(), 1);
        assert_eq!(record.modified_files, vec!["src/a.rs".to_string()]);
    }

    #[test]
    fn outcome_never_rewrites_done_or_error_review() {
        let tmp = TempReviews::new("outcome-terminal");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, false));
        let dir = tmp.0.join("rev-1");
        let before = fs::read_to_string(dir.join("review.json")).unwrap();
        let late = ReviewOutcome {
            state: ReviewState::Error,
            error_reason: Some("trop tard".to_string()),
            failed_reviewers: None,
            modified_files: Some(vec!["src/a.rs".to_string()]),
        };
        record_review_outcome_in(&ReviewLocks::default(), "rev-1", &dir, late).unwrap();
        assert_eq!(fs::read_to_string(dir.join("review.json")).unwrap(), before);
    }

    #[test]
    fn starts_correction_only_for_running_to_done() {
        assert!(starts_correction(ReviewState::Running, ReviewState::Done));
        assert!(!starts_correction(ReviewState::Running, ReviewState::Error));
        assert!(!starts_correction(ReviewState::Done, ReviewState::Done));
    }

    #[test]
    fn outcome_reports_done_transition_only_on_first_call() {
        let tmp = TempReviews::new("outcome-transition");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, false));
        let dir = tmp.0.join("rev-1");
        let locks = ReviewLocks::default();
        assert!(
            record_review_outcome_in(&locks, "rev-1", &dir, outcome(ReviewState::Done)).unwrap()
        );
        assert!(
            !record_review_outcome_in(&locks, "rev-1", &dir, outcome(ReviewState::Done)).unwrap()
        );
    }

    #[test]
    fn outcome_does_not_start_correction_for_dismissed_review() {
        let tmp = TempReviews::new("outcome-dismissed-transition");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, true));
        let dir = tmp.0.join("rev-1");
        let locks = ReviewLocks::default();
        assert!(
            !record_review_outcome_in(&locks, "rev-1", &dir, outcome(ReviewState::Done)).unwrap()
        );
        assert_eq!(read_review_record(&dir).unwrap().state, ReviewState::Done);

        tmp.write_review("rev-2", &review_json("rev-2", "running", 1, false));
        let dir = tmp.0.join("rev-2");
        assert!(
            record_review_outcome_in(&locks, "rev-2", &dir, outcome(ReviewState::Done)).unwrap()
        );
    }

    #[test]
    fn close_marks_running_review_as_error() {
        let tmp = TempReviews::new("close-running");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, false));
        let dir = tmp.0.join("rev-1");
        close_review_in(&ReviewLocks::default(), "rev-1", &dir).unwrap();
        let record = read_review_record(&dir).unwrap();
        assert_eq!(record.state, ReviewState::Error);
        assert_eq!(
            record.error_reason.as_deref(),
            Some("annulée par l'utilisateur")
        );
        assert!(record.ended_at.is_some());
    }

    #[test]
    fn close_leaves_done_review_untouched() {
        let tmp = TempReviews::new("close-done");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, false));
        let dir = tmp.0.join("rev-1");
        let mut record = read_review_record(&dir).unwrap();
        record.ended_at = Some(1785715300000);
        persist_review(&dir.join("review.json"), &record).unwrap();
        close_review_in(&ReviewLocks::default(), "rev-1", &dir).unwrap();
        let record = read_review_record(&dir).unwrap();
        assert_eq!(record.state, ReviewState::Done);
        assert_eq!(record.error_reason, None);
        assert_eq!(record.ended_at, Some(1785715300000));
    }

    #[test]
    fn close_keeps_dismissed_flag() {
        let tmp = TempReviews::new("close-dismissed");
        tmp.write_review("rev-1", &review_json("rev-1", "running", 1, true));
        let dir = tmp.0.join("rev-1");
        close_review_in(&ReviewLocks::default(), "rev-1", &dir).unwrap();
        let record = read_review_record(&dir).unwrap();
        assert_eq!(record.state, ReviewState::Error);
        assert!(record.dismissed);
    }

    #[test]
    fn concurrent_updates_to_one_review_keep_every_modification() {
        let tmp = TempReviews::new("concurrent-updates");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, false));
        let dir = tmp.0.join("rev-1");
        let locks = ReviewLocks::default();
        std::thread::scope(|scope| {
            for i in 0..20 {
                let (locks, dir) = (&locks, &dir);
                scope.spawn(move || {
                    update_review_in(locks, "rev-1", dir, |record| {
                        record.modified_files.push(format!("file-{i}.rs"));
                    })
                    .unwrap();
                });
            }
        });
        let record = read_review_record(&dir).unwrap();
        assert_eq!(record.modified_files.len(), 20);
    }

    #[test]
    fn concurrent_updates_after_dismiss_never_reset_dismissed() {
        let tmp = TempReviews::new("concurrent-dismissed");
        tmp.write_review("rev-1", &review_json("rev-1", "done", 1, false));
        let dir = tmp.0.join("rev-1");
        let locks = ReviewLocks::default();
        std::thread::scope(|scope| {
            let (locks, dir) = (&locks, &dir);
            scope.spawn(move || dismiss_review_in(locks, "rev-1", dir).unwrap());
            for i in 0..20 {
                scope.spawn(move || {
                    // Errors are ignored so a lost write shows up in the assertions below, not as a panic.
                    let _ = update_review_in(locks, "rev-1", dir, |record| {
                        record.modified_files.push(format!("file-{i}.rs"));
                    });
                });
            }
        });
        let record = read_review_record(&dir).unwrap();
        assert!(record.dismissed);
        assert_eq!(record.modified_files.len(), 20);
    }

    #[test]
    fn report_content_serializes_kind_tags_in_camel_case() {
        let text = serde_json::to_value(ReportContent::Text {
            raw: "x".to_string(),
        })
        .unwrap();
        assert_eq!(text, serde_json::json!({ "kind": "text", "raw": "x" }));
        let missing = serde_json::to_value(ReportContent::Missing {
            expected_path: "/a/rapport.md".to_string(),
        })
        .unwrap();
        assert_eq!(
            missing,
            serde_json::json!({ "kind": "missing", "expectedPath": "/a/rapport.md" })
        );
        let unreadable = serde_json::to_value(ReportContent::Unreadable {
            reason: "r".to_string(),
        })
        .unwrap();
        assert_eq!(
            unreadable,
            serde_json::json!({ "kind": "unreadable", "reason": "r" })
        );
    }
}
