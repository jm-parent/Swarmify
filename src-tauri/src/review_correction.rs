//! Correction automatique des constats de review.

use std::collections::HashMap;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, TryLockError};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::github::CREATE_NO_WINDOW;
use crate::hooks::{now_ms, write_atomic};
use crate::reviews::{
    PrRef, ReviewLocks, ReviewRecord, Severity, is_valid_review_id, review_dir,
    update_review_checked,
};

const CORRECTION_FILE: &str = "correction.json";
const CORRECTION_CONFIG_PATH: &str = ".swarmify/correction.json";
const CORRECTION_VERSION: u32 = 1;
/// Attente maximale d'une correction derrière celle qui tient le verrou de la PR (FR-033).
const PR_LOCK_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const PR_LOCK_POLL: Duration = Duration::from_millis(50);
/// Nombre de cycles de correction par `headSha` (FR-032).
const CYCLE_LIMIT: u32 = 2;
/// Délai avant l'unique relance d'une tâche en échec (FR-035).
pub(crate) const RETRY_DELAY_MS: u64 = 2000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum CorrectionState {
    #[serde(rename = "en attente")]
    Pending,
    #[serde(rename = "en cours")]
    Running,
    #[serde(rename = "terminée")]
    Done,
    #[serde(rename = "arrêtée")]
    Stopped,
    #[serde(rename = "interrompue")]
    Interrupted,
    #[serde(rename = "alerte")]
    Alert,
}

impl CorrectionState {
    /// Transitions du modèle de données ; toute autre transition est refusée.
    pub fn can_move_to(self, next: Self) -> bool {
        use CorrectionState::*;
        matches!(
            (self, next),
            (Pending, Running)
                | (Running, Done | Stopped | Alert | Interrupted)
                | (Alert, Running)
                | (Stopped | Alert | Interrupted, Pending)
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConstatStatus {
    #[serde(rename = "a_traiter")]
    ToProcess,
    #[serde(rename = "corrige")]
    Fixed,
    #[serde(rename = "ecarte")]
    Rejected,
    #[serde(rename = "echec")]
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TaskState {
    #[serde(rename = "en attente")]
    Pending,
    #[serde(rename = "en cours")]
    Running,
    #[serde(rename = "terminée")]
    Done,
    #[serde(rename = "échec")]
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Constat {
    pub id: String,
    /// Absente quand la gravité n'a pas été fournie : elle reste None, jamais devinée.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub severity: Option<Severity>,
    pub path: String,
    pub line: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_id: Option<String>,
    pub status: ConstatStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tache {
    pub id: String,
    pub constat_ids: Vec<String>,
    pub agent: String,
    pub state: TaskState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConstatEcarte {
    pub constat_id: String,
    pub justification: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AlerteKind {
    #[serde(rename = "decision")]
    Decision,
    #[serde(rename = "blocage")]
    Blocage,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlerteOption {
    pub id: String,
    pub libelle: String,
}

/// Alerte de supervision : elle n'a pas de fichier dédié (data-model.md).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alerte {
    pub kind: AlerteKind,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    /// Décision seulement.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub question: Option<String>,
    /// Décision seulement.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<AlerteOption>,
    /// Décision seulement : `id` d'une option, renseigné une seule fois.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reponse: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CorrectionRecord {
    pub version: u32,
    pub review_id: String,
    pub head_sha: String,
    pub state: CorrectionState,
    pub cycles: u32,
    pub triage: Vec<Constat>,
    pub tasks: Vec<Tache>,
    pub rejected: Vec<ConstatEcarte>,
    pub created_at: u64,
    pub updated_at: u64,
}

impl CorrectionRecord {
    pub fn new(review_id: &str, head_sha: &str, now: u64) -> Self {
        Self {
            version: CORRECTION_VERSION,
            review_id: review_id.into(),
            head_sha: head_sha.into(),
            state: CorrectionState::Pending,
            cycles: 0,
            triage: Vec::new(),
            tasks: Vec::new(),
            rejected: Vec::new(),
            created_at: now,
            updated_at: now,
        }
    }

    /// Ouvre un cycle sur `head_sha` ; un nouveau head remet le compteur à zéro (FR-032).
    /// Renvoie `false` au-delà de la limite : l'appelant passe alors à `arrêtée` avec une alerte `blocage` (FR-025).
    pub fn begin_cycle(&mut self, head_sha: &str) -> bool {
        if self.head_sha != head_sha {
            self.head_sha = head_sha.into();
            self.cycles = 0;
        }
        if self.cycles >= CYCLE_LIMIT {
            return false;
        }
        self.cycles += 1;
        true
    }
}

pub(crate) fn read_correction_record(dir: &Path) -> Result<CorrectionRecord, String> {
    let body = fs::read_to_string(dir.join(CORRECTION_FILE))
        .map_err(|err| format!("correction.json illisible : {err}"))?;
    let record: CorrectionRecord =
        serde_json::from_str(&body).map_err(|err| format!("correction.json invalide : {err}"))?;
    if record.version != CORRECTION_VERSION {
        return Err(format!(
            "version de correction.json non prise en charge : {}",
            record.version
        ));
    }
    Ok(record)
}

pub(crate) fn write_correction_record(dir: &Path, record: &CorrectionRecord) -> Result<(), String> {
    let body = serde_json::to_string_pretty(record).map_err(|err| err.to_string())?;
    write_atomic(&dir.join(CORRECTION_FILE), &body)
}

/// Seul point d'écriture de review.json par la correction : sous le verrou de review (FR-030), pas celui de la PR.
pub(crate) fn update_review_json_locked(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    f: impl FnOnce(&mut ReviewRecord) -> Result<(), String>,
) -> Result<ReviewRecord, String> {
    if !is_valid_review_id(review_id) {
        return Err("Identifiant de review invalide".to_string());
    }
    update_review_checked(locks, review_id, dir, f)
}

/// Relance une fois après un échec (`is_failure`), après `delay_ms`. Au second échec, le résultat est renvoyé tel quel.
pub(crate) fn with_single_retry<T>(
    delay_ms: u64,
    attempt: impl Fn() -> T,
    is_failure: impl Fn(&T) -> bool,
    pause: impl Fn(u64),
) -> T {
    let first = attempt();
    if !is_failure(&first) {
        return first;
    }
    pause(delay_ms);
    attempt()
}

/// Verrou par PR, sur le modèle de `ReviewLocks` : une seule correction à la fois (FR-033).
#[derive(Default)]
pub struct CorrectionLocks(Mutex<HashMap<String, Arc<Mutex<()>>>>);

// ponytail: lock entries are never evicted; one small entry per PR seen by this process.
fn with_pr_lock<T>(
    locks: &CorrectionLocks,
    key: &str,
    timeout: Duration,
    f: impl FnOnce() -> T,
) -> Result<T, String> {
    let lock = {
        let mut map = locks.0.lock().unwrap_or_else(|err| err.into_inner());
        Arc::clone(map.entry(key.to_string()).or_default())
    };
    let deadline = Instant::now() + timeout;
    let _guard = loop {
        match lock.try_lock() {
            Ok(guard) => break guard,
            Err(TryLockError::Poisoned(err)) => break err.into_inner(),
            Err(TryLockError::WouldBlock) => {
                if Instant::now() >= deadline {
                    return Err("verrou occupé".to_string());
                }
                thread::sleep(PR_LOCK_POLL);
            }
        }
    };
    Ok(f())
}

/// Contenu de `.swarmify/correction.json` ; seule `version` est obligatoire.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CorrectionConfig {
    pub version: u32,
    pub build: Option<String>,
    pub test: Option<String>,
    pub retry_delay_ms: Option<u64>,
}

/// Commandes et délai effectifs : la config l'emporte sur la détection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CorrectionSettings {
    pub build: Option<String>,
    pub test: Option<String>,
    pub retry_delay_ms: u64,
}

pub(crate) fn parse_correction_config(body: &str) -> Result<CorrectionConfig, String> {
    let config: CorrectionConfig = serde_json::from_str(body)
        .map_err(|err| format!("{CORRECTION_CONFIG_PATH} invalide : {err}"))?;
    if config.version != CORRECTION_VERSION {
        return Err(format!(
            "version de {CORRECTION_CONFIG_PATH} non prise en charge : {}",
            config.version
        ));
    }
    Ok(config)
}

/// Le script `test` placeholder de `npm init` ne compte pas comme un test.
fn package_has_script(root: &Path, script: &str) -> bool {
    fs::read_to_string(root.join("package.json"))
        .ok()
        .and_then(|body| serde_json::from_str::<serde_json::Value>(&body).ok())
        .is_some_and(|json| {
            json["scripts"][script]
                .as_str()
                .is_some_and(|command| !command.contains("no test specified"))
        })
}

/// Détecte les commandes dans `root` ; chaque commande fournie par la config remplace la détection.
pub(crate) fn resolve_correction_settings(
    root: &Path,
    config: Option<&CorrectionConfig>,
) -> CorrectionSettings {
    let detected_build = package_has_script(root, "build").then(|| "npm run build".to_string());
    let mut detected_tests = Vec::new();
    if package_has_script(root, "test") {
        detected_tests.push("npm test");
    }
    if root.join("src-tauri").join("Cargo.toml").is_file() {
        detected_tests.push("cargo test --manifest-path src-tauri/Cargo.toml");
    }
    let detected_test = (!detected_tests.is_empty()).then(|| detected_tests.join(" && "));
    CorrectionSettings {
        build: config.and_then(|c| c.build.clone()).or(detected_build),
        test: config.and_then(|c| c.test.clone()).or(detected_test),
        retry_delay_ms: config
            .and_then(|c| c.retry_delay_ms)
            .unwrap_or(RETRY_DELAY_MS),
    }
}

/// Lit la config dans la base avec `git show <base>:...` ; fichier absent = `Ok(None)`.
pub(crate) fn read_base_correction_config(
    repo: &Path,
    base_ref: &str,
) -> Result<Option<CorrectionConfig>, String> {
    // Une référence commençant par `-` serait lue comme une option de git.
    if base_ref.starts_with('-') {
        return Err(format!("référence de base invalide : {base_ref}"));
    }
    // ls-tree distingue l'absence sans dépendre des messages de git, traduits selon la locale.
    if git_stdout(repo, &["ls-tree", base_ref, "--", CORRECTION_CONFIG_PATH])?
        .trim()
        .is_empty()
    {
        return Ok(None);
    }
    let body = git_stdout(
        repo,
        &["show", &format!("{base_ref}:{CORRECTION_CONFIG_PATH}")],
    )?;
    parse_correction_config(&body).map(Some)
}

fn git_stdout(repo: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("git introuvable : {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let first_line = stderr
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("git a échoué sans message.");
        return Err(first_line.to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Refus de reprise (FR-026) : état non reprenable, ou décision non tranchée.
pub(crate) fn check_resume(
    record: &CorrectionRecord,
    open_alerts: &[Alerte],
) -> Result<(), String> {
    if !matches!(
        record.state,
        CorrectionState::Stopped | CorrectionState::Alert | CorrectionState::Interrupted
    ) {
        return Err(
            "Reprise refusée : la correction n'est ni arrêtée, ni en alerte, ni interrompue"
                .to_string(),
        );
    }
    if open_alerts
        .iter()
        .any(|alerte| alerte.kind == AlerteKind::Decision && alerte.reponse.is_none())
    {
        return Err("Reprise refusée : une décision attend une réponse".to_string());
    }
    Ok(())
}

fn start_record(dir: &Path, review_id: &str) -> Result<CorrectionRecord, String> {
    if dir.join(CORRECTION_FILE).is_file() {
        return read_correction_record(dir);
    }
    if !dir.join("review.json").is_file() {
        return Err("Review introuvable".to_string());
    }
    // headSha reste vide tant qu'aucun cycle n'a été ouvert (`begin_cycle`).
    let record = CorrectionRecord::new(review_id, "", now_ms());
    write_correction_record(dir, &record)?;
    Ok(record)
}

fn read_pr_ref(dir: &Path) -> Option<PrRef> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PrRefOnly {
        pr_ref: PrRef,
    }
    let body = fs::read_to_string(dir.join("review.json")).ok()?;
    serde_json::from_str::<PrRefOnly>(&body)
        .ok()
        .map(|only| only.pr_ref)
}

/// Clé du verrou : l'identité de la PR (FR-033), pour que deux reviews d'une même PR partagent un verrou.
/// Sans `prRef` lisible, la clé retombe sur la review.
fn correction_lock_key(dir: &Path, workspace_id: &str, review_id: &str) -> String {
    read_pr_ref(dir)
        .map(|pr| {
            format!(
                "{}/{}#{}",
                pr.owner.to_ascii_lowercase(),
                pr.repo.to_ascii_lowercase(),
                pr.number
            )
        })
        .unwrap_or_else(|| format!("{workspace_id}/{review_id}"))
}

fn start_correction_in(
    app: &AppHandle,
    locks: &CorrectionLocks,
    workspace_id: &str,
    review_id: &str,
) -> Result<CorrectionRecord, String> {
    let dir = review_dir(app, workspace_id, review_id)?;
    let key = correction_lock_key(&dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || {
        start_record(&dir, review_id)
    })?
}

fn read_correction_in(dir: &Path) -> Result<Option<CorrectionRecord>, String> {
    if !dir.join(CORRECTION_FILE).is_file() {
        return Ok(None);
    }
    read_correction_record(dir).map(Some)
}

fn resume_correction_in(dir: &Path, review_id: &str) -> Result<CorrectionRecord, String> {
    let record = read_correction_in(dir)?
        .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
    // Les alertes ne sont pas encore persistées : aucune alerte ouverte ne peut exister à ce stade.
    check_resume(&record, &[])?;
    eprintln!(
        "reprise de la correction {review_id} : le pipeline sera branché par les unités suivantes"
    );
    Ok(record)
}

#[tauri::command]
pub async fn start_correction(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let locks = app.state::<CorrectionLocks>();
        start_correction_in(&app, &locks, &workspace_id, &review_id)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn read_correction(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<Option<CorrectionRecord>, String> {
    read_correction_in(&review_dir(&app, &workspace_id, &review_id)?)
}

#[tauri::command]
pub fn resume_correction(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<CorrectionRecord, String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    resume_correction_in(&dir, &review_id)
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::thread;
    use std::time::{Duration, Instant};

    use serde_json::Value;

    use super::{
        Alerte, AlerteKind, AlerteOption, CORRECTION_FILE, Constat, ConstatEcarte, ConstatStatus,
        CorrectionLocks, CorrectionRecord, CorrectionSettings, CorrectionState, RETRY_DELAY_MS,
        Tache, TaskState, check_resume, correction_lock_key, parse_correction_config,
        read_base_correction_config, read_correction_record, resolve_correction_settings,
        update_review_json_locked, with_pr_lock, with_single_retry, write_correction_record,
    };
    use crate::reviews::{ReviewLocks, Severity, read_review_record, with_review_lock};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join(format!(
                    "test-review-correction-{name}-{}",
                    std::process::id()
                ));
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

    const REVIEW_JSON: &str = r#"{
  "version": 1,
  "reviewId": "rev-1",
  "groupId": "node-42",
  "prRef": { "owner": "jm-parent", "repo": "Swarmify", "number": 123 },
  "state": "done",
  "startedAt": 1785715200000,
  "endedAt": 1785715300000,
  "errorReason": null,
  "failedReviewers": [],
  "dismissed": false
}"#;

    #[test]
    fn review_json_update_applies_closure_and_persists_it() {
        let dir = TempDir::new("review-update");
        fs::write(dir.0.join("review.json"), REVIEW_JSON).unwrap();
        let locks = ReviewLocks::default();

        let record = update_review_json_locked(&locks, "rev-1", &dir.0, |record| {
            record.reviewed_commit = Some("abc123".into());
            Ok(())
        })
        .unwrap();

        assert_eq!(record.reviewed_commit.as_deref(), Some("abc123"));
        let persisted = read_review_record(&dir.0).unwrap();
        assert_eq!(persisted.reviewed_commit.as_deref(), Some("abc123"));
    }

    #[test]
    fn review_json_update_waits_for_the_review_lock_holder() {
        let hold = Duration::from_millis(100);
        let dir = TempDir::new("review-update-lock");
        fs::write(dir.0.join("review.json"), REVIEW_JSON).unwrap();
        let locks = ReviewLocks::default();
        let (held_tx, held_rx) = mpsc::channel();

        thread::scope(|scope| {
            let holder = scope.spawn(|| {
                with_review_lock(&locks, "rev-1", || {
                    held_tx.send(()).unwrap();
                    thread::sleep(hold);
                    Instant::now()
                })
            });
            held_rx.recv().unwrap();
            let started = Instant::now();
            update_review_json_locked(&locks, "rev-1", &dir.0, |record| {
                record.dismissed = true;
                Ok(())
            })
            .unwrap();
            let finished = Instant::now();
            let released = holder.join().unwrap();

            assert!(finished >= released);
            assert!(started.elapsed() >= hold - Duration::from_millis(20));
        });
    }

    #[test]
    fn review_json_update_refuses_invalid_id_before_locking() {
        let dir = TempDir::new("review-update-invalid");
        let locks = ReviewLocks::default();
        let called = Cell::new(false);

        let result = update_review_json_locked(&locks, "../escape", &dir.0, |_| {
            called.set(true);
            Ok(())
        });

        assert!(result.is_err());
        assert!(!called.get());
        assert!(!dir.0.join("review.json").exists());
    }

    #[test]
    fn correction_record_round_trips_with_camel_case_and_french_states() {
        let dir = TempDir::new("round-trip");
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1_000);
        record.state = CorrectionState::Running;
        record.cycles = 1;
        record.triage.push(Constat {
            id: "c1".into(),
            severity: Some(Severity::Majeur),
            path: "src/a.ts".into(),
            line: 4,
            comment_id: Some("42".into()),
            status: ConstatStatus::ToProcess,
        });
        record.triage.push(Constat {
            id: "c2".into(),
            severity: None,
            path: "src/b.ts".into(),
            line: 9,
            comment_id: None,
            status: ConstatStatus::Rejected,
        });
        record.tasks.push(Tache {
            id: "t1".into(),
            constat_ids: vec!["c1".into()],
            agent: "dev".into(),
            state: TaskState::Failed,
            commit_sha: None,
        });
        record.rejected.push(ConstatEcarte {
            constat_id: "c2".into(),
            justification: "Faux positif".into(),
        });

        write_correction_record(&dir.0, &record).unwrap();
        let json: Value =
            serde_json::from_str(&fs::read_to_string(dir.0.join(CORRECTION_FILE)).unwrap())
                .unwrap();
        assert_eq!(json["version"], 1);
        assert_eq!(json["headSha"], "abc123");
        assert_eq!(json["state"], "en cours");
        assert_eq!(json["triage"][0]["severity"], "majeur");
        assert_eq!(json["triage"][0]["commentId"], "42");
        assert_eq!(json["triage"][0]["status"], "a_traiter");
        assert!(json["triage"][1].get("severity").is_none());
        assert_eq!(json["tasks"][0]["state"], "échec");
        assert_eq!(json["createdAt"], 1_000);

        assert_eq!(read_correction_record(&dir.0).unwrap(), record);
    }

    #[test]
    fn correction_json_with_another_version_is_refused() {
        let dir = TempDir::new("version");
        let mut record = CorrectionRecord::new("rev-2", "def456", 1);
        record.version = 2;
        write_correction_record(&dir.0, &record).unwrap();

        let err = read_correction_record(&dir.0).unwrap_err();
        assert!(
            err.contains("version de correction.json non prise en charge : 2"),
            "{err}"
        );
    }

    #[test]
    fn failed_attempt_is_retried_once_after_the_delay_then_given_up() {
        let calls = Cell::new(0);
        let pauses = RefCell::new(Vec::new());
        let result = with_single_retry(
            RETRY_DELAY_MS,
            || {
                calls.set(calls.get() + 1);
                TaskState::Failed
            },
            |state| *state == TaskState::Failed,
            |ms| pauses.borrow_mut().push(ms),
        );
        assert_eq!(result, TaskState::Failed);
        assert_eq!(calls.get(), 2);
        assert_eq!(*pauses.borrow(), vec![2000]);

        calls.set(0);
        pauses.borrow_mut().clear();
        let result = with_single_retry(
            RETRY_DELAY_MS,
            || TaskState::Done,
            |state| *state == TaskState::Failed,
            |ms| pauses.borrow_mut().push(ms),
        );
        assert_eq!(result, TaskState::Done);
        assert!(pauses.borrow().is_empty());
    }

    #[test]
    fn state_machine_allows_only_the_documented_moves() {
        assert!(CorrectionState::Pending.can_move_to(CorrectionState::Running));
        assert!(CorrectionState::Alert.can_move_to(CorrectionState::Running));
        assert!(CorrectionState::Interrupted.can_move_to(CorrectionState::Pending));
        assert!(!CorrectionState::Pending.can_move_to(CorrectionState::Done));
        assert!(!CorrectionState::Done.can_move_to(CorrectionState::Running));
    }

    #[test]
    fn third_cycle_on_the_same_head_is_refused_and_a_new_head_resets_the_count() {
        let mut record = CorrectionRecord::new("rev-3", "abc", 1);
        assert!(record.begin_cycle("abc"));
        assert!(record.begin_cycle("abc"));
        assert!(!record.begin_cycle("abc"));
        assert_eq!(record.cycles, 2);

        assert!(record.begin_cycle("def"));
        assert_eq!(record.cycles, 1);
        assert_eq!(record.head_sha, "def");
    }

    #[test]
    fn pr_lock_makes_a_second_correction_wait_for_the_first() {
        let locks = &CorrectionLocks::default();
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let first_done = &AtomicBool::new(false);
        thread::scope(|scope| {
            scope.spawn(move || {
                with_pr_lock(locks, "ws/rev", Duration::from_secs(10), || {
                    started_tx.send(()).unwrap();
                    release_rx.recv().unwrap();
                    first_done.store(true, Ordering::SeqCst);
                })
                .unwrap();
            });
            started_rx.recv().unwrap();
            scope.spawn(move || {
                thread::sleep(Duration::from_millis(100));
                release_tx.send(()).unwrap();
            });
            let first_finished_before_second =
                with_pr_lock(locks, "ws/rev", Duration::from_secs(10), || {
                    first_done.load(Ordering::SeqCst)
                })
                .unwrap();
            assert!(first_finished_before_second);
        });
    }

    #[test]
    fn pr_lock_gives_up_with_occupied_message_when_the_holder_keeps_it() {
        let locks = &CorrectionLocks::default();
        let (held_tx, held_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        thread::scope(|scope| {
            scope.spawn(move || {
                with_pr_lock(locks, "ws/rev", Duration::from_secs(10), || {
                    held_tx.send(()).unwrap();
                    release_rx.recv().unwrap();
                })
                .unwrap();
            });
            held_rx.recv().unwrap();
            let waited = with_pr_lock(locks, "ws/rev", Duration::from_millis(100), || ());
            release_tx.send(()).unwrap();
            assert_eq!(waited, Err("verrou occupé".to_string()));
        });
    }

    #[test]
    fn config_commands_and_delay_override_the_detected_ones() {
        let dir = TempDir::new("config-override");
        fs::write(
            dir.0.join("package.json"),
            r#"{"scripts":{"build":"vite build","test":"vitest"}}"#,
        )
        .unwrap();
        let config = parse_correction_config(
            r#"{"version":1,"build":"make all","test":"make test","retryDelayMs":500}"#,
        )
        .unwrap();
        assert_eq!(
            resolve_correction_settings(&dir.0, Some(&config)),
            CorrectionSettings {
                build: Some("make all".into()),
                test: Some("make test".into()),
                retry_delay_ms: 500,
            }
        );
    }

    #[test]
    fn correction_config_with_another_version_is_refused() {
        let err = parse_correction_config(r#"{"version":2}"#).unwrap_err();
        assert_eq!(
            err,
            "version de .swarmify/correction.json non prise en charge : 2"
        );
    }

    #[test]
    fn commands_are_detected_from_package_json_and_src_tauri() {
        let dir = TempDir::new("detect");
        assert_eq!(
            resolve_correction_settings(&dir.0, None),
            CorrectionSettings {
                build: None,
                test: None,
                retry_delay_ms: RETRY_DELAY_MS,
            }
        );
        fs::write(
            dir.0.join("package.json"),
            r#"{"scripts":{"build":"vite build","test":"vitest"}}"#,
        )
        .unwrap();
        fs::create_dir_all(dir.0.join("src-tauri")).unwrap();
        fs::write(dir.0.join("src-tauri").join("Cargo.toml"), "[package]\n").unwrap();
        let settings = resolve_correction_settings(&dir.0, None);
        assert_eq!(settings.build.as_deref(), Some("npm run build"));
        assert_eq!(
            settings.test.as_deref(),
            Some("npm test && cargo test --manifest-path src-tauri/Cargo.toml")
        );

        let placeholder = TempDir::new("detect-placeholder");
        fs::write(
            placeholder.0.join("package.json"),
            r#"{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}"#,
        )
        .unwrap();
        assert_eq!(resolve_correction_settings(&placeholder.0, None).test, None);
    }

    #[test]
    fn resume_is_accepted_only_from_stopped_alert_or_interrupted() {
        let mut record = CorrectionRecord::new("rev-4", "abc", 1);
        for state in [
            CorrectionState::Stopped,
            CorrectionState::Alert,
            CorrectionState::Interrupted,
        ] {
            record.state = state;
            assert!(check_resume(&record, &[]).is_ok(), "{state:?}");
        }
        for state in [
            CorrectionState::Pending,
            CorrectionState::Running,
            CorrectionState::Done,
        ] {
            record.state = state;
            assert!(check_resume(&record, &[]).is_err(), "{state:?}");
        }
    }

    #[test]
    fn correction_lock_is_keyed_on_the_pr_so_two_reviews_of_one_pr_share_it() {
        let same_pr_first = TempDir::new("lock-key-first");
        let same_pr_second = TempDir::new("lock-key-second");
        let other_pr = TempDir::new("lock-key-other");
        let without_pr_ref = TempDir::new("lock-key-fallback");
        let review_json = |number: u64| {
            format!(r#"{{"prRef":{{"owner":"Acme","repo":"App","number":{number}}}}}"#)
        };
        fs::write(same_pr_first.0.join("review.json"), review_json(7)).unwrap();
        fs::write(same_pr_second.0.join("review.json"), review_json(7)).unwrap();
        fs::write(other_pr.0.join("review.json"), review_json(8)).unwrap();
        fs::write(without_pr_ref.0.join("review.json"), r#"{"version":1}"#).unwrap();

        let key = correction_lock_key(&same_pr_first.0, "ws", "rev-a");
        assert_eq!(key, correction_lock_key(&same_pr_second.0, "ws", "rev-b"));
        assert_ne!(key, correction_lock_key(&other_pr.0, "ws", "rev-c"));
        assert_eq!(
            correction_lock_key(&without_pr_ref.0, "ws", "rev-d"),
            "ws/rev-d"
        );
    }

    #[test]
    fn base_ref_starting_with_a_dash_is_rejected_before_git_runs() {
        let err = read_base_correction_config(Path::new("."), "--output=x").unwrap_err();
        assert_eq!(err, "référence de base invalide : --output=x");
    }

    #[test]
    fn resume_is_refused_while_a_decision_has_no_answer() {
        let mut record = CorrectionRecord::new("rev-5", "abc", 1);
        record.state = CorrectionState::Alert;
        let open = Alerte {
            kind: AlerteKind::Decision,
            message: "Choisir une option".into(),
            agent: None,
            question: Some("Quelle option ?".into()),
            options: vec![AlerteOption {
                id: "a".into(),
                libelle: "Option A".into(),
            }],
            reponse: None,
        };
        assert!(check_resume(&record, std::slice::from_ref(&open)).is_err());
        let answered = Alerte {
            reponse: Some("a".into()),
            ..open
        };
        assert!(check_resume(&record, &[answered]).is_ok());
    }
}
