//! Correction automatique des constats de review.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::hooks::write_atomic;
use crate::reviews::Severity;

const CORRECTION_FILE: &str = "correction.json";
const CORRECTION_VERSION: u32 = 1;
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

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::fs;
    use std::path::{Path, PathBuf};

    use serde_json::Value;

    use super::{
        CORRECTION_FILE, Constat, ConstatEcarte, ConstatStatus, CorrectionRecord, CorrectionState,
        RETRY_DELAY_MS, Tache, TaskState, read_correction_record, with_single_retry,
        write_correction_record,
    };
    use crate::reviews::Severity;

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
}
