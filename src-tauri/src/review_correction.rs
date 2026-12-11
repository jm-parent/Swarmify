//! Correction automatique des constats de review.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, TryLockError};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::github::{CREATE_NO_WINDOW, is_valid_name, run_gh};
use crate::hooks::{now_ms, write_atomic};
use crate::review_comments::{
    Proposal, ProposalState, control_reviewed_commit, read_publications, review_thread_counts,
    validated_proposals, write_control_publication_source, ReviewThreadCounts,
};
use crate::review_dispatch::{
    CACHE_LOCK, add_detached_worktree, bare_cache_path, gh_failure, path_str,
    read_review_reviewers, remove_detached_worktree, run_git_scoped, validate_pr_ref,
};
use crate::review_merge::{
    MergeDecision, MergeGate, StepOutcome, StopReason, ThreadFailure, ThreadStep, ThreadTarget,
    rebase_onto, rejected_threads, reply_task_threads, resolve_corrected_threads,
    resolve_on_github, resolve_validated_threads, run_step,
    sensitive_files, should_merge, verify,
};
use crate::reviews::{
    PrRef, Severity, is_valid_id, is_valid_reviewer_name, read_review_record, review_dir,
};
use crate::workspaces::workspace_dir;

const CORRECTION_FILE: &str = "correction.json";
/// Dossier du worktree de correction, à côté de `worktree` (la revue) dans le dossier de la review.
const CORRECTION_WORKTREE: &str = "correction";
const TRIAGE_FILE: &str = "triage.json";
// Distinct de `plan.json`, le plan des reviewers : au premier cycle, les deux vivent dans le dossier de la review.
const DEV_PLAN_FILE: &str = "plan-dev.json";
const CORRECTION_DISPATCH_EVENT: &str = "correction://dispatch";
const CORRECTION_UPDATED_EVENT: &str = "correction://updated";
const CORRECTION_ALERT_EVENT: &str = "correction://alert";
const CORRECTION_CONTROL_REVIEW_EVENT: &str = "correction://control-review";
/// Suffixe du dossier de la revue de contrôle, frère de la review source.
const CONTROL_REVIEW_SUFFIX: &str = "-control";
/// Copie détachée de la tête relue, posée dans le dossier de la passe de contrôle.
const CONTROL_WORKTREE: &str = "worktree";
/// Plafonds de FR-005, hors orchestrateur.
const MAX_DEV_AGENTS: usize = 3;
const MAX_ARCHITECT_AGENTS: usize = 1;
/// Plafond des recrues hors dev (testeur et autre cumulés), hors orchestrateur et architecte.
const MAX_TEST_AGENTS: usize = 2;
/// Motif d'un constat informatif : il est hors périmètre, sans décision de l'orchestrateur.
const OUT_OF_SCOPE: &str = "hors périmètre";
/// Motif d'un constat sans gravité valide (spec, FR-002) : il reste listé mais hors tâches.
const SEVERITY_MISSING: &str = "gravité absente";
const DISPATCH_REFUSED_MESSAGE: &str = "Dispatch de la correction refusé.";
const INTERRUPTED_MESSAGE: &str =
    "Correction interrompue au redémarrage de Swarmify. Relance humaine requise.";
/// Compteur atomique : deux blocages créés dans la même milliseconde gardent des occurrences distinctes.
static OCCURRENCE_SEQ: AtomicU64 = AtomicU64::new(0);

fn nouvelle_occurrence() -> String {
    format!("{}-{}", now_ms(), OCCURRENCE_SEQ.fetch_add(1, Ordering::Relaxed))
}
const CORRECTION_CONFIG_PATH: &str = ".swarmify/correction.json";
const CORRECTION_VERSION: u32 = 1;
/// Attente maximale d'une correction derrière celle qui tient le verrou de la PR (FR-033).
pub(crate) const PR_LOCK_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const PR_LOCK_POLL: Duration = Duration::from_millis(50);
/// Nombre de cycles de correction par `headSha` (FR-032).
const CYCLE_LIMIT: u32 = 2;
/// Délai avant l'unique relance d'une tâche en échec (FR-035).
pub(crate) const RETRY_DELAY_MS: u64 = 2000;
/// Option de décision qui arrête la correction au lieu de la relancer.
const OPTION_ARRETER: &str = "arreter";
/// Option de décision qui accorde un cycle au-delà de la limite (FR-032).
const OPTION_PROLONGER: &str = "prolonger";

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
            (Pending, Running | Stopped)
                | (Running, Done | Stopped | Alert | Interrupted | Pending)
                | (Alert, Running | Stopped)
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
    /// Réponse rédigée par le dev après sa correction, posée dans le fil ; absente, le texte par défaut sert.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reponse: Option<String>,
    /// Fils ouverts par les revues de contrôle qui ont redit ce constat : résolus avec lui au merge.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub duplicate_comment_ids: Vec<String>,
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
    /// Fichiers touchés, pour séquencer les tâches ; vide = tout le dépôt.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fichiers: Vec<String>,
    /// Ids des tâches à terminer avant celle-ci, calculés au triage.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub depends_on: Vec<String>,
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
    /// Décision seulement : jeton qui identifie la décision ouverte, pour refuser une réponse tardive.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Blocage de la revue de contrôle seulement : horodatage du blocage, qui fait la clé d'acquittement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub occurrence: Option<String>,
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
    /// Alertes de supervision ouvertes (`blocage` jusqu'à une relance humaine, `decision` jusqu'à réponse).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub alertes: Vec<Alerte>,
    /// Alertes que l'humain a acquittées (clé opaque construite côté interface) : elles sortent du décompte sans être supprimées.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub alertes_acquittees: Vec<String>,
    /// Revue de contrôle de la branche corrigée, présente une fois le cycle fini (FR-011).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub control_review: Option<ControlReview>,
    /// Tête de la correction après rebase sur une nouvelle tête de PR (U18) ; absente tant qu'aucun rebase n'a eu lieu.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_head: Option<String>,
    /// Nombre de revues de contrôle lancées sur ce cycle ; sert à distinguer chaque relance (U18).
    #[serde(default)]
    pub control_runs: u32,
    /// Relance issue d'une décision : elle poursuit le cycle interrompu au lieu d'en ouvrir un (FR-016).
    #[serde(default)]
    pub relance_decision: bool,
    /// Résultat du merge ; absent tant que le merge n'a pas tourné.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub merge_outcome: Option<MergeOutcome>,
    pub created_at: u64,
    pub updated_at: u64,
}

/// Résultat persisté du merge, miroir de `MergeDecision`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeOutcome {
    pub result: MergeResult,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MergeResult {
    Merged,
    Refused,
    Failed,
}

/// Revue de contrôle de la branche corrigée : lancée par le front avec l'équipe de revue 009.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlReview {
    pub status: ControlReviewStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<ControlReviewOutcome>,
    /// Tête de la branche corrigée sur laquelle la passe a été lancée ; absente des records écrits avant ce champ.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head_sha: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ControlReviewStatus {
    Pending,
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ControlVerdict {
    Green,
    Red,
}

/// Issue de la revue de contrôle, rapportée par le front. `red` exactement quand un constat est bloquant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlReviewOutcome {
    pub verdict: ControlVerdict,
    pub blocking_findings: u32,
    pub review_folder: String,
}

/// Charge utile de `correction://control-review`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ControlReviewEvent {
    pub workspace_id: String,
    pub review_id: String,
    pub control_review_id: String,
    pub branch: String,
    pub worktree: String,
    pub head_sha: String,
    pub retry_delay_ms: u64,
}

/// Émetteurs et délai de relance de la revue de contrôle (FR-035), passés à part pour les tests.
pub(crate) struct ControlReviewHooks<'a> {
    pub retry_delay_ms: u64,
    pub emit_control: &'a dyn Fn(&ControlReviewEvent) -> Result<(), String>,
    pub emit_alert: &'a dyn Fn(&Alerte) -> Result<(), String>,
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
            alertes: Vec::new(),
            alertes_acquittees: Vec::new(),
            control_review: None,
            target_head: None,
            control_runs: 0,
            relance_decision: false,
            merge_outcome: None,
            created_at: now,
            updated_at: now,
        }
    }

    /// Ouvre un cycle sur `head_sha` ; un nouveau head remet le compteur à zéro (FR-032).
    /// Renvoie `false` au-delà de la limite : l'appelant passe alors à `arrêtée` avec une alerte `blocage` (FR-025).
    pub fn begin_cycle(&mut self, head_sha: &str) -> bool {
        self.continue_cycle(head_sha);
        if self.cycles >= CYCLE_LIMIT {
            return false;
        }
        self.cycles += 1;
        true
    }

    /// Ouvre un cycle au-delà de la limite, accordé par une décision `prolonger` : il compte comme les autres.
    pub fn begin_extended_cycle(&mut self, head_sha: &str) {
        self.continue_cycle(head_sha);
        self.cycles += 1;
    }

    /// Poursuit le cycle ouvert sur `head_sha` sans le compter (relance après décision) ; un nouveau head remet le compteur à zéro.
    pub fn continue_cycle(&mut self, head_sha: &str) {
        if self.head_sha != head_sha {
            self.head_sha = head_sha.into();
            self.cycles = 0;
        }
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

/// Relance une fois une étape en échec après `delay_ms` (FR-035). Les alertes `decision` n'y passent jamais.
pub(crate) fn retry_failed_step<T>(
    delay_ms: u64,
    attempt: impl Fn() -> T,
    is_failure: impl Fn(&T) -> bool,
) -> T {
    retry_with_pause(delay_ms, attempt, is_failure, |ms| {
        thread::sleep(Duration::from_millis(ms))
    })
}

fn retry_with_pause<T>(
    delay_ms: u64,
    attempt: impl Fn() -> T,
    is_failure: impl Fn(&T) -> bool,
    pause: impl Fn(u64),
) -> T {
    with_single_retry(delay_ms, attempt, is_failure, pause)
}

/// Verrou par PR, sur le modèle de `ReviewLocks` : une seule correction à la fois (FR-033).
#[derive(Default)]
pub struct CorrectionLocks(Mutex<HashMap<String, Arc<Mutex<()>>>>);

// ponytail: lock entries are never evicted; one small entry per PR seen by this process.
pub(crate) fn with_pr_lock<T>(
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

/// Fichiers de détection lus dans la branche de base (FR-008) ; un fichier absent vaut `None` ou `false`.
pub(crate) struct DetectionFiles {
    pub(crate) package_json: Option<String>,
    pub(crate) tauri_cargo: bool,
}

/// Le script `test` placeholder de `npm init` ne compte pas comme un test.
fn package_has_script(package_json: Option<&str>, script: &str) -> bool {
    package_json
        .and_then(|body| serde_json::from_str::<serde_json::Value>(body).ok())
        .is_some_and(|json| {
            json["scripts"][script]
                .as_str()
                .is_some_and(|command| !command.contains("no test specified"))
        })
}

/// Détecte les commandes depuis `detected` ; chaque commande fournie par la config remplace la détection.
pub(crate) fn resolve_correction_settings(
    detected: &DetectionFiles,
    config: Option<&CorrectionConfig>,
) -> CorrectionSettings {
    let package_json = detected.package_json.as_deref();
    let detected_build =
        package_has_script(package_json, "build").then(|| "npm run build".to_string());
    let mut detected_tests = Vec::new();
    if package_has_script(package_json, "test") {
        detected_tests.push("npm test");
    }
    if detected.tauri_cargo {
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

/// Lit la config dans la base avec `git show <sha>:...` ; fichier absent = `Ok(None)`.
/// `git_dir` est le dépôt nu du cache (`--git-dir`, pas `-C`, car git ne découvre pas un dépôt nu sous `safe.bareRepository=explicit`).
pub(crate) fn read_base_correction_config(
    git_dir: &str,
    base_ref: &str,
) -> Result<Option<CorrectionConfig>, String> {
    read_base_file(git_dir, base_ref, CORRECTION_CONFIG_PATH)?
        .map(|body| parse_correction_config(&body))
        .transpose()
}

/// Détection lue dans la base : `package.json` et `src-tauri/Cargo.toml` (FR-008), jamais dans le worktree de la PR.
fn read_base_detection_files(git_dir: &str, base_ref: &str) -> Result<DetectionFiles, String> {
    Ok(DetectionFiles {
        package_json: read_base_file(git_dir, base_ref, "package.json")?,
        tauri_cargo: read_base_file(git_dir, base_ref, "src-tauri/Cargo.toml")?.is_some(),
    })
}

/// Contenu de `path` à `base_ref` ; fichier absent = `Ok(None)`.
fn read_base_file(git_dir: &str, base_ref: &str, path: &str) -> Result<Option<String>, String> {
    // Une référence commençant par `-` serait lue comme une option de git.
    if base_ref.starts_with('-') {
        return Err(format!("référence de base invalide : {base_ref}"));
    }
    let scope = ["--git-dir", git_dir];
    // ls-tree distingue l'absence sans dépendre des messages de git, traduits selon la locale.
    if run_git_scoped(&scope, &["ls-tree", base_ref, "--", path])?
        .trim()
        .is_empty()
    {
        return Ok(None);
    }
    run_git_scoped(&scope, &["show", &format!("{base_ref}:{path}")]).map(Some)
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
        CorrectionState::Pending
            | CorrectionState::Stopped
            | CorrectionState::Alert
            | CorrectionState::Interrupted
    ) {
        return Err(
            "Reprise refusée : la correction n'est ni en attente, ni arrêtée, ni en alerte, ni interrompue"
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentRole {
    Orchestrateur,
    Dev,
    Architecte,
    Testeur,
    Autre,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchAgent {
    pub role: AgentRole,
    pub name: String,
    /// Chemin absolu du brief, dans le dossier de la review.
    pub brief: String,
}

/// `review` : plan initial, rapporté par le front (`report_correction_dispatch`).
/// `dev` : plan des devs, émis en `en cours` : aucun rapport n'est attendu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DispatchKind {
    Review,
    Dev,
}

/// Payload de `correction://dispatch` : le front ouvre les cartes des agents décidés ici.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchPlan {
    pub kind: DispatchKind,
    pub workspace_id: String,
    pub review_id: String,
    pub agents: Vec<DispatchAgent>,
    /// Worktree de correction, cwd des agents dev. Absent pour un plan review.
    pub worktree: Option<String>,
    /// Délai avant la relance d'une tâche dev en échec (FR-035). Absent pour un plan review.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_delay_ms: Option<u64>,
    /// Branche de la PR : les devs y poussent leur commit. Absente pour un plan review.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head_ref_name: Option<String>,
}

fn dispatch_agent(dir: &Path, role: AgentRole, name: &str) -> DispatchAgent {
    DispatchAgent {
        role,
        name: name.into(),
        brief: dir
            .join("briefs")
            .join(format!("{name}.md"))
            .to_string_lossy()
            .into_owned(),
    }
}

/// Plan initial : l'orchestrateur et l'architecte. Les devs viennent après le triage.
pub(crate) fn initial_dispatch_plan(
    workspace_id: &str,
    review_id: &str,
    dir: &Path,
) -> DispatchPlan {
    DispatchPlan {
        kind: DispatchKind::Review,
        workspace_id: workspace_id.into(),
        review_id: review_id.into(),
        agents: vec![
            dispatch_agent(dir, AgentRole::Orchestrateur, "orchestrateur"),
            dispatch_agent(dir, AgentRole::Architecte, "architecte"),
        ],
        worktree: None,
        retry_delay_ms: None,
        head_ref_name: None,
    }
}

/// Dossier du cycle en cours : après une revue de contrôle (le cycle suivant reprend ses constats), celui de la
/// dernière revue de contrôle ; sinon celui de la revue source.
fn cycle_folder(dir: &Path, review_id: &str, record: &CorrectionRecord) -> PathBuf {
    match record.control_runs {
        0 => dir.to_path_buf(),
        runs => control_folder(dir, &control_review_id(review_id, runs)),
    }
}

/// Plan du cycle en cours : l'orchestrateur et l'architecte, dans le dossier du cycle.
fn dispatch_plan_for(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    record: &CorrectionRecord,
) -> DispatchPlan {
    initial_dispatch_plan(
        workspace_id,
        review_id,
        &cycle_folder(dir, review_id, record),
    )
}

/// Écrit les briefs de l'orchestrateur et de l'architecte du cycle, avant l'émission de leur plan.
/// Ces briefs sont régénérés à chaque départ de cycle : un brief resté d'une version précédente nommerait un mauvais fichier de plan. Les briefs des devs sont écrits par l'orchestrateur.
/// Un cycle déjà trié (triage présent) repart d'un dossier propre, sinon l'orchestrateur refuserait de réécrire ses sorties.
fn ensure_cycle_briefs(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    record: &CorrectionRecord,
) -> Result<(), String> {
    let cycle = cycle_folder(dir, review_id, record);
    fs::create_dir_all(cycle.join("briefs"))
        .map_err(|err| format!("dossier briefs illisible : {err}"))?;
    if cycle.join(TRIAGE_FILE).is_file() {
        clear_stale_orchestrator_outputs(&cycle)?;
    }
    let constats = constats_to_triage(record);
    for agent in dispatch_plan_for(dir, workspace_id, review_id, record).agents {
        let path = PathBuf::from(&agent.brief);
        let body = match agent.role {
            AgentRole::Orchestrateur => orchestrator_brief(dir, &cycle, &constats),
            AgentRole::Architecte => architect_brief(dir, &cycle, &constats),
            AgentRole::Dev | AgentRole::Testeur | AgentRole::Autre => continue,
        };
        write_atomic(&path, &body)?;
    }
    Ok(())
}

/// Retire le triage, le plan des devs et leurs briefs d'un cycle déjà parcouru.
/// Gardés : les briefs de l'orchestrateur, de l'architecte et des reviewers, et `avis-architecte.md`.
fn clear_stale_orchestrator_outputs(cycle: &Path) -> Result<(), String> {
    let mut kept: HashSet<String> = read_review_reviewers(cycle)?
        .iter()
        .map(|name| format!("{name}.md"))
        .collect();
    kept.insert("orchestrateur.md".into());
    kept.insert("architecte.md".into());

    remove_stale_file(&cycle.join(TRIAGE_FILE))?;
    remove_stale_file(&cycle.join(DEV_PLAN_FILE))?;
    let entries = fs::read_dir(cycle.join("briefs"))
        .map_err(|err| format!("dossier briefs illisible : {err}"))?;
    for entry in entries {
        let path = entry
            .map_err(|err| format!("dossier briefs illisible : {err}"))?
            .path();
        let name = path.file_name().and_then(|name| name.to_str()).unwrap_or_default();
        if path.extension().is_some_and(|ext| ext == "md") && !kept.contains(name) {
            remove_stale_file(&path)?;
        }
    }
    Ok(())
}

fn remove_stale_file(path: &Path) -> Result<(), String> {
    if path.is_file() {
        fs::remove_file(path)
            .map_err(|err| format!("suppression de {} impossible : {err}", path.display()))?;
    }
    Ok(())
}

/// Constats à trancher du cycle, repris dans les briefs pour que l'orchestrateur n'ait pas à les rechercher.
fn constats_to_triage(record: &CorrectionRecord) -> String {
    let lines: Vec<String> = record
        .triage
        .iter()
        .filter(|constat| constat.status == ConstatStatus::ToProcess)
        .map(|constat| {
            let severity = match constat.severity {
                Some(Severity::Bloquant) => "bloquant",
                Some(Severity::Majeur) => "majeur",
                Some(Severity::Mineur) => "mineur",
                Some(Severity::Information) => "information",
                None => "gravité absente",
            };
            format!("- `{}` · {severity} · {}:{}", constat.id, constat.path, constat.line)
        })
        .collect();
    if lines.is_empty() {
        "(aucun)".to_string()
    } else {
        lines.join("\n")
    }
}

fn orchestrator_brief(dir: &Path, cycle: &Path, constats: &str) -> String {
    [
        "# Brief de l'orchestrateur de la correction".to_string(),
        "Tu es l'orchestrateur de l'équipe de correction. Tu es autonome : ne pose aucune question, tranche seul et consigne tes justifications dans triage.json. Tu ne corriges rien et tu ne modifies ni le worktree ni le dépôt.".to_string(),
        format!("Dossier de la revue : {}", dir.display()),
        format!("Dossier du cycle : {}", cycle.display()),
        "## Constats à trancher".to_string(),
        constats.to_string(),
        format!(
            "Pour le détail de chaque constat, lis {} et {}.",
            dir.join("rapport.md").display(),
            dir.join("commentaires.json").display()
        ),
        "## Ce que tu écris".to_string(),
        format!(
            "1. Avis de l'architecte : avant de trancher, vérifie si {} existe. S'il est absent, attends-le : vérifie de nouveau une fois par minute, 10 fois au plus. S'il reste absent, continue sans lui et dis-le dans tes justifications.",
            cycle.join("avis-architecte.md").display()
        ),
        format!(
            "2. {} : {{\"decisions\":[{{\"constatId\":\"<id>\",\"decision\":\"retenu|ecarte\",\"justification\":\"<texte>\"}}],\"architecteAvis\":\"<contenu de avis-architecte.md, optionnel>\"}}. Une décision par constat bloquant ou majeur de la liste, sans doublon, et aucune pour un constat mineur ou informatif : les mineurs sont corrigés d'office, les informatifs sont hors périmètre et écartés sans toi. « retenu » : à corriger. « ecarte » : à ne pas corriger, avec une justification.",
            cycle.join(TRIAGE_FILE).display()
        ),
        format!(
            "3. Un brief par dev dans {} : les tâches qu'il porte, avec leur identifiant tache-<constatId>, le fichier, la ligne et ce qu'il faut corriger. Un dev peut porter plusieurs tâches ; les tâches qui touchent le même fichier vont dans un même dev. Un brief par testeur ou autre recruté, dans le même dossier : ce qu'il doit vérifier ou faire, sans tâche.",
            cycle.join("briefs").join("<nom>.md").display()
        ),
        format!(
            "4. {} en dernier : {{\"version\":1,\"actions\":[{{\"name\":\"add_correction_agent\",\"args\":{{\"dev\":\"<nom du dev>\",\"taskIds\":[\"tache-<constatId>\"]}}}},{{\"name\":\"add_test_agent\",\"args\":{{\"name\":\"<nom>\",\"role\":\"testeur|autre\"}}}}]}}. Un dev par action add_correction_agent. Le nombre de devs suit la recommandation de l'architecte, sans dépasser 3. Chaque tâche retenue, mineurs compris (ils n'ont pas de décision, ils sont retenus d'office), doit être portée par exactement un dev : une tâche sans dev bloque la correction. Le nom du dev est celui de son brief. Une action add_test_agent recrute un testeur (role « testeur » : il lance la suite de tests du dépôt) ou un autre (role « autre » : il exécute son brief, sans suite de tests). Son brief est briefs/<nom>.md ; il ne porte aucune tâche. Au plus 2 recrues de ces deux rôles par cycle.",
            cycle.join(DEV_PLAN_FILE).display()
        ),
        "Si ce brief contient une section « ## Décision de l'utilisateur », l'utilisateur a déjà tranché : applique son choix tel quel, sans le remettre en question. Le choix « Continuer » signifie que la correction va au bout, les fils restés ouverts étant repris à la fusion. Le choix « Arrêter » ne te relance pas : Swarmify arrête la correction lui-même.".to_string(),
        "Écris chaque fichier directement sous son nom final avec l'outil d'écriture. Un fichier existant n'est jamais réécrit.".to_string(),
    ]
    .join("\n\n")
}

fn architect_brief(dir: &Path, cycle: &Path, constats: &str) -> String {
    [
        "# Brief de l'architecte de la correction".to_string(),
        "Tu es l'architecte de l'équipe de correction. Tu es autonome : ne pose aucune question. Ton rôle est consultatif : tu ne tranches pas, tu ne corriges rien et tu ne modifies aucun fichier du dépôt ni du worktree.".to_string(),
        format!("Dossier de la revue : {}", dir.display()),
        format!("Dossier du cycle : {}", cycle.display()),
        "## Constats à trancher".to_string(),
        constats.to_string(),
        format!(
            "Lis {} et {}, ainsi que le code en lecture seule si besoin.",
            dir.join("rapport.md").display(),
            dir.join("commentaires.json").display()
        ),
        format!(
            "Écris seul {} en Markdown : pour chaque constat, ton avis technique (fondé ou non, risque de la correction, approche recommandée, dépendances entre corrections). Ne modifie ni triage.json ni plan-dev.json. Ne réponds qu'une fois le fichier écrit.",
            cycle.join("avis-architecte.md").display()
        ),
    ]
    .join("\n\n")
}

/// Émetteurs de la porte de contrôle : état, alerte, revue de contrôle relancée après rebase et plan de dispatch du cycle suivant.
struct CorrectionEmitters<'a> {
    updated: &'a dyn Fn(&CorrectionRecord) -> Result<(), String>,
    alert: &'a dyn Fn(&Alerte) -> Result<(), String>,
    control: &'a dyn Fn(&ControlReviewEvent) -> Result<(), String>,
    dispatch: &'a dyn Fn(&DispatchPlan) -> Result<(), String>,
    retry_delay_ms: u64,
}

/// Plafonds de FR-005, orchestrateur exclu : 3 devs au plus, 1 architecte au plus, 2 testeurs ou autres au plus.
pub(crate) fn validate_dispatch_plan(agents: &[DispatchAgent]) -> Result<(), String> {
    let count = |role: AgentRole| agents.iter().filter(|agent| agent.role == role).count();
    let devs = count(AgentRole::Dev);
    if devs > MAX_DEV_AGENTS {
        return Err(format!(
            "plan refusé : {devs} agents dev, maximum {MAX_DEV_AGENTS}"
        ));
    }
    let architects = count(AgentRole::Architecte);
    if architects > MAX_ARCHITECT_AGENTS {
        return Err(format!(
            "plan refusé : {architects} agents architecte, maximum {MAX_ARCHITECT_AGENTS}"
        ));
    }
    let recruits = count(AgentRole::Testeur) + count(AgentRole::Autre);
    if recruits > MAX_TEST_AGENTS {
        return Err(format!(
            "plan refusé : {recruits} testeurs ou autres, maximum {MAX_TEST_AGENTS}"
        ));
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum TriageVerdict {
    Retenu,
    Ecarte,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TriageDecision {
    pub constat_id: String,
    pub decision: TriageVerdict,
    #[serde(default)]
    pub justification: Option<String>,
}

/// Contenu de `triage.json`, écrit par l'orchestrateur dans le dossier de la review.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TriageFile {
    pub decisions: Vec<TriageDecision>,
    #[serde(default)]
    pub architecte_avis: Option<String>,
}

pub(crate) fn parse_triage(body: &str) -> Result<TriageFile, String> {
    serde_json::from_str(body).map_err(|err| format!("triage.json invalide : {err}"))
}

pub(crate) fn read_triage(dir: &Path) -> Result<TriageFile, String> {
    let body = fs::read_to_string(dir.join(TRIAGE_FILE))
        .map_err(|err| format!("triage.json illisible : {err}"))?;
    parse_triage(&body)
}

/// Contenu de `plan-dev.json`, écrit par l'orchestrateur à côté de `triage.json` : les devs du cycle et les tâches que chacun porte.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct DevPlanFile {
    pub version: u32,
    pub actions: Vec<DevPlanAction>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "name", content = "args", rename_all = "snake_case")]
pub(crate) enum DevPlanAction {
    AddCorrectionAgent(AddCorrectionAgentArgs),
    AddTestAgent(AddTestAgentArgs),
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AddCorrectionAgentArgs {
    pub dev: String,
    pub task_ids: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum TestAgentRole {
    Testeur,
    Autre,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AddTestAgentArgs {
    pub name: String,
    pub role: TestAgentRole,
}

pub(crate) fn parse_dev_plan(body: &str) -> Result<DevPlanFile, String> {
    serde_json::from_str(body).map_err(|err| format!("{DEV_PLAN_FILE} invalide : {err}"))
}

pub(crate) fn read_dev_plan(dir: &Path) -> Result<DevPlanFile, String> {
    let body = fs::read_to_string(dir.join(DEV_PLAN_FILE))
        .map_err(|err| format!("{DEV_PLAN_FILE} illisible : {err}"))?;
    parse_dev_plan(&body)
}

/// Insensible à la casse : sous Windows, `Architecte.md` désigne le brief de l'architecte.
const RESERVED_AGENT_NAMES: [&str; 2] = ["orchestrateur", "architecte"];

fn is_reserved_agent_name(name: &str) -> bool {
    RESERVED_AGENT_NAMES
        .iter()
        .any(|reserved| name.eq_ignore_ascii_case(reserved))
}

/// Agents dev du plan, validés contre les tâches triées : chaque tâche a exactement un dev,
/// et le brief se dérive du nom (`briefs/<dev>.md`), jamais d'un chemin écrit dans le plan.
pub(crate) fn dev_agents_for(
    dir: &Path,
    tasks: &[Tache],
    plan: &DevPlanFile,
) -> Result<Vec<DispatchAgent>, String> {
    if plan.version != 1 {
        return Err(format!("{DEV_PLAN_FILE} : version {} non prise en charge", plan.version));
    }
    let known: HashSet<&str> = tasks.iter().map(|task| task.id.as_str()).collect();
    // Une tâche terminée (reprise après interruption) n'a plus besoin de dev.
    let open: Vec<&Tache> = tasks
        .iter()
        .filter(|task| matches!(task.state, TaskState::Pending | TaskState::Running))
        .collect();
    let mut names = HashSet::new();
    let mut assigned = HashMap::new();
    let mut agents = Vec::new();
    for action in &plan.actions {
        let DevPlanAction::AddCorrectionAgent(args) = action else {
            continue;
        };
        if !is_valid_name(&args.dev) {
            return Err(format!("nom de dev invalide : {}", args.dev));
        }
        if is_reserved_agent_name(&args.dev) {
            return Err(format!("nom de dev réservé : {}", args.dev));
        }
        if !names.insert(args.dev.as_str()) {
            return Err(format!("dev en double : {}", args.dev));
        }
        if args.task_ids.is_empty() {
            return Err(format!("dev sans tâche : {}", args.dev));
        }
        for id in &args.task_ids {
            if !known.contains(id.as_str()) {
                return Err(format!("tâche inconnue pour {} : {id}", args.dev));
            }
            if !open.iter().any(|task| task.id == *id) {
                return Err(format!("tâche déjà terminée pour {} : {id}", args.dev));
            }
            if assigned.insert(id.as_str(), args.dev.as_str()).is_some() {
                return Err(format!("tâche portée par plusieurs devs : {id}"));
            }
        }
        let agent = dispatch_agent(dir, AgentRole::Dev, &args.dev);
        if !Path::new(&agent.brief).is_file() {
            return Err(format!("brief manquant pour {} : {}", args.dev, agent.brief));
        }
        agents.push(agent);
    }
    if let Some(task) = open.iter().find(|task| !assigned.contains_key(task.id.as_str())) {
        return Err(format!("tâche sans dev : {}", task.id));
    }
    for action in &plan.actions {
        let DevPlanAction::AddTestAgent(args) = action else {
            continue;
        };
        if !is_valid_name(&args.name) {
            return Err(format!("nom d'agent invalide : {}", args.name));
        }
        // Insensible à la casse : sous Windows, `Architecte.md` désigne le brief de l'architecte.
        if is_reserved_agent_name(&args.name) {
            return Err(format!("nom d'agent réservé : {}", args.name));
        }
        if !names.insert(args.name.as_str()) {
            return Err(format!("agent en double : {}", args.name));
        }
        let role = match args.role {
            TestAgentRole::Testeur => AgentRole::Testeur,
            TestAgentRole::Autre => AgentRole::Autre,
        };
        let agent = dispatch_agent(dir, role, &args.name);
        if !Path::new(&agent.brief).is_file() {
            return Err(format!("brief manquant pour {} : {}", args.name, agent.brief));
        }
        agents.push(agent);
    }
    let open_ids: HashSet<&str> = open.iter().map(|task| task.id.as_str()).collect();
    // Les tâches liées s'exécutent en série dans le tour d'un même dev (FR-007).
    for task in &open {
        let dev = assigned[task.id.as_str()];
        if let Some(dep) = task
            .depends_on
            .iter()
            .find(|dep| open_ids.contains(dep.as_str()) && assigned.get(dep.as_str()) != Some(&dev))
        {
            return Err(format!("tâches liées réparties entre devs : {} et {dep}", task.id));
        }
    }
    validate_dispatch_plan(&agents)?;
    Ok(agents)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TriageOutcome {
    pub constats: Vec<Constat>,
    pub tasks: Vec<Tache>,
    pub rejected: Vec<ConstatEcarte>,
    pub architecte_avis: Option<String>,
}

fn needs_decision(constat: &Constat) -> bool {
    matches!(constat.severity, Some(Severity::Bloquant | Severity::Majeur))
}

/// Les mineurs sont toujours corrigés : l'orchestrateur n'a rien à trancher.
fn is_retained_by_rule(constat: &Constat) -> bool {
    matches!(constat.severity, Some(Severity::Mineur))
}

fn task_for(constat: &Constat) -> Tache {
    Tache {
        id: format!("tache-{}", constat.id),
        constat_ids: vec![constat.id.clone()],
        agent: String::new(),
        state: TaskState::Pending,
        commit_sha: None,
        fichiers: if constat.path.is_empty() {
            Vec::new()
        } else {
            vec![constat.path.clone()]
        },
        depends_on: Vec::new(),
    }
}

/// Tranche les constats `a_traiter`. Bloquant et majeur exigent une décision de l'orchestrateur ;
/// les mineurs sont retenus d'office ; les autres sont écartés : hors périmètre, ou gravité absente quand le constat n'en porte aucune.
/// Une décision prise sur un constat non bloquant est ignorée : elle ne doit pas bloquer la correction.
pub(crate) fn triage_constats(
    constats: &[Constat],
    triage: &TriageFile,
) -> Result<TriageOutcome, String> {
    let mut seen = HashSet::new();
    for entry in &triage.decisions {
        let constat = constats
            .iter()
            .find(|constat| constat.id == entry.constat_id)
            .ok_or_else(|| format!("décision pour un constat inconnu : {}", entry.constat_id))?;
        if constat.status != ConstatStatus::ToProcess || !needs_decision(constat) {
            continue;
        }
        if !seen.insert(entry.constat_id.as_str()) {
            return Err(format!(
                "décision en double pour le constat {}",
                entry.constat_id
            ));
        }
    }

    let mut triaged = constats.to_vec();
    let mut tasks = Vec::new();
    let mut rejected = Vec::new();
    for constat in triaged
        .iter_mut()
        .filter(|constat| constat.status == ConstatStatus::ToProcess)
    {
        if is_retained_by_rule(constat) {
            tasks.push(task_for(constat));
            continue;
        }
        if !needs_decision(constat) {
            constat.status = ConstatStatus::Rejected;
            let motif = if constat.severity.is_none() {
                SEVERITY_MISSING
            } else {
                OUT_OF_SCOPE
            };
            rejected.push(ConstatEcarte {
                constat_id: constat.id.clone(),
                justification: motif.into(),
            });
            continue;
        }
        let entry = triage
            .decisions
            .iter()
            .find(|entry| entry.constat_id == constat.id)
            .ok_or_else(|| format!("aucune décision pour le constat {}", constat.id))?;
        match entry.decision {
            TriageVerdict::Retenu => tasks.push(task_for(constat)),
            TriageVerdict::Ecarte => {
                let justification = entry
                    .justification
                    .as_deref()
                    .map(str::trim)
                    .filter(|justification| !justification.is_empty())
                    .ok_or_else(|| {
                        format!("justification manquante pour le constat écarté {}", constat.id)
                    })?;
                constat.status = ConstatStatus::Rejected;
                rejected.push(ConstatEcarte {
                    constat_id: constat.id.clone(),
                    justification: justification.into(),
                });
            }
        }
    }

    Ok(TriageOutcome {
        constats: triaged,
        tasks: order_tasks(tasks),
        rejected,
        architecte_avis: triage.architecte_avis.clone(),
    })
}

fn touches_common_file(a: &[String], b: &[String]) -> bool {
    a.is_empty() || b.is_empty() || a.iter().any(|file| b.contains(file))
}

/// Une tâche dépend de chaque tâche précédente qui touche un fichier commun.
/// Une tâche sans fichiers connus est séquencée avec toutes les autres.
pub(crate) fn order_tasks(mut tasks: Vec<Tache>) -> Vec<Tache> {
    for i in 0..tasks.len() {
        let deps: Vec<String> = (0..i)
            .filter(|&j| touches_common_file(&tasks[i].fichiers, &tasks[j].fichiers))
            .map(|j| tasks[j].id.clone())
            .collect();
        tasks[i].depends_on = deps;
    }
    tasks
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
pub(crate) fn correction_lock_key(dir: &Path, workspace_id: &str, review_id: &str) -> String {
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

fn reviewed_commit(dir: &Path) -> Result<String, String> {
    read_review_record(dir)?
        .reviewed_commit
        .ok_or_else(|| "reviewedCommit absent de review.json".to_string())
}

fn cycle_limit_error() -> String {
    format!("limite de {CYCLE_LIMIT} cycles atteinte pour ce commit")
}

/// Nom de la branche de correction d'une review (FR-006).
pub(crate) fn correction_branch(review_id: &str) -> String {
    format!("swarmify/correction-{review_id}")
}

/// Crée le worktree de correction au premier cycle et le réutilise ensuite : un cycle suivant repart des commits du précédent.
fn ensure_correction_worktree(workspace_root: &Path, dir: &Path, review_id: &str) -> Result<(), String> {
    if dir.join(CORRECTION_WORKTREE).exists() {
        return Ok(());
    }
    let pr = read_pr_ref(dir).ok_or_else(|| "prRef absent de review.json".to_string())?;
    create_correction_worktree(workspace_root, dir, review_id, &pr)
        .map(|_| ())
        .map_err(|err| format!("worktree de correction impossible : {err}"))
}

/// Worktree de correction sur la branche `swarmify/correction-<review_id>`, au commit relu (`reviewedCommit`), dans `<review>/correction`.
/// Ne touche ni à `review.json` ni aux preuves (`pr.md`, `pr.diff`) : ce n'est pas une review. Le cache bare doit déjà contenir le commit.
/// Ne touche pas à `correction.json` : un échec laisse le record tel quel, sans cycle `en cours` orphelin.
pub(crate) fn create_correction_worktree(
    workspace_root: &Path,
    dir: &Path,
    review_id: &str,
    pr: &PrRef,
) -> Result<String, String> {
    validate_pr_ref(&pr.owner, &pr.repo, pr.number)?;
    let worktree = dir.join(CORRECTION_WORKTREE);
    if worktree.exists() {
        return Err(format!(
            "Le worktree de correction existe déjà : {}",
            worktree.display()
        ));
    }
    let sha = reviewed_commit(dir)?;
    if sha.is_empty() || !sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(format!("reviewedCommit invalide : {sha}"));
    }
    let cache = bare_cache_path(workspace_root, &pr.owner, &pr.repo);
    let cache = path_str(&cache)?;
    let branch = correction_branch(review_id);

    let _guard = CACHE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    add_detached_worktree(cache, &worktree, &sha)?;
    if let Err(err) = git_stdout(&worktree, &["switch", "-c", &branch]) {
        return Err(match remove_detached_worktree(cache, &worktree) {
            Ok(()) => format!("branche {branch} non créée : {err}"),
            Err(cleanup) => format!(
                "branche {branch} non créée : {err} ; nettoyage du worktree échoué : {cleanup}"
            ),
        });
    }
    Ok(path_str(&worktree)?.to_string())
}

// Constats de départ : toutes les propositions valides de la review, sauf celles qu'un humain a déjà rejetées.
// Le tri Retenu/Écarté revient ensuite à l'orchestrateur (`triage.json`).
fn constats_from_review(dir: &Path) -> Result<Vec<Constat>, String> {
    let mut seen = HashSet::new();
    let mut constats = Vec::new();
    for proposal in validated_proposals(dir)? {
        if proposal.state == ProposalState::Rejected || !seen.insert(proposal.id.clone()) {
            continue;
        }
        constats.push(Constat {
            id: proposal.id,
            severity: proposal.severity,
            path: proposal.path,
            line: proposal.line,
            comment_id: proposal.comment_id,
            status: ConstatStatus::ToProcess,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        });
    }
    Ok(constats)
}

/// Émet le plan initial sans rien persister de plus : la correction reste `en attente` jusqu'au
/// rapport du front. Le cycle n'est compté qu'à `started` (`report_dispatch_with`).
fn start_correction_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    emit: impl FnOnce(&DispatchPlan) -> Result<(), String>,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
    prepare_worktree: impl FnOnce() -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = start_record(dir, review_id)?;
        if record.state != CorrectionState::Pending {
            return Ok(record);
        }
        if record.triage.is_empty() {
            match constats_from_review(dir) {
                Ok(constats) => {
                    record.triage = constats;
                    write_correction_record(dir, &record)?;
                }
                Err(err) => {
                    stop_with_blocage(dir, &mut record, err.clone(), None, emit_updated, emit_alert)?;
                    return Err(err);
                }
            }
        }
        let plan = dispatch_plan_for(dir, workspace_id, review_id, &record);

        validate_dispatch_plan(&plan.agents)?;
        let mut probe = record.clone();
        if !probe.begin_cycle(&reviewed_commit(dir)?) {
            stop_with_blocage(
                dir,
                &mut record,
                cycle_limit_error(),
                None,
                emit_updated,
                emit_alert,
            )?;
            return Err(cycle_limit_error());
        }
        if let Err(err) = prepare_worktree() {
            stop_with_blocage(dir, &mut record, err.clone(), None, emit_updated, emit_alert)?;
            return Err(err);
        }
        if let Err(err) = ensure_cycle_briefs(dir, workspace_id, review_id, &record) {
            stop_with_blocage(dir, &mut record, err.clone(), None, emit_updated, emit_alert)?;
            return Err(err);
        }
        emit(&plan)?;
        Ok(record)
    })?
}

pub(crate) fn start_correction_in(
    app: &AppHandle,
    locks: &CorrectionLocks,
    workspace_id: &str,
    review_id: &str,
) -> Result<CorrectionRecord, String> {
    let dir = review_dir(app, workspace_id, review_id)?;
    let root = workspace_dir(app, workspace_id)?;
    start_correction_with(
        &dir,
        workspace_id,
        review_id,
        locks,
        |plan| {
            app.emit(CORRECTION_DISPATCH_EVENT, plan)
                .map_err(|err| err.to_string())
        },
        |record| emit_correction_updated(app, record),
        |alerte| emit_correction_alert(app, review_id, alerte),
        || ensure_correction_worktree(&root, &dir, review_id),
    )
}

/// Retire le résultat de test précédent des testeurs du plan, dans le dossier du cycle seulement : les cycles antérieurs restent lisibles par le verdict.
fn clear_test_results(folder: &Path, plan: &DevPlanFile) -> Result<(), String> {
    for action in &plan.actions {
        let DevPlanAction::AddTestAgent(args) = action else {
            continue;
        };
        let path = folder.join("status").join(&args.name).join(TEST_RESULT_FILE);
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(format!("suppression de {} impossible : {err}", path.display())),
        }
    }
    Ok(())
}

/// Plan des devs, lu après le triage : `triage.json` et `plan-dev.json` du dossier du cycle, validés puis émis sous le verrou de la PR.
fn dev_dispatch_plan_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    retry_delay_ms: u64,
    head_ref_name: &str,
    emit: impl FnOnce(&DispatchPlan) -> Result<(), String>,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
) -> Result<DispatchPlan, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<DispatchPlan, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        if record.state != CorrectionState::Running {
            return Err("Plan dev non attendu : la correction n'est pas en cours".to_string());
        }
        let folder = cycle_folder(dir, review_id, &record);
        let planned = apply_triage(&folder, &mut record).and_then(|()| {
            if record.tasks.is_empty() {
                Ok(None)
            } else {
                dev_assignments(&folder, &record).map(Some)
            }
        });
        let (agents, assignments) = match planned {
            Ok(Some(planned)) => planned,
            // Aucun constat retenu : rien à corriger, la correction se termine sans dev ni branche.
            Ok(None) => {
                record.merge_outcome = None;
                complete_record(dir, record, emit_updated)?;
                return Ok(DispatchPlan {
                    kind: DispatchKind::Dev,
                    workspace_id: workspace_id.into(),
                    review_id: review_id.into(),
                    agents: Vec::new(),
                    worktree: None,
                    retry_delay_ms: Some(retry_delay_ms),
                    head_ref_name: None,
                });
            }
            Err(refus) => {
                let message = format!("Plan dev refusé : {refus}");
                let lead = orchestrator_name(workspace_id, review_id, dir);
                stop_with_blocage(
                    dir,
                    &mut record,
                    message.clone(),
                    lead,
                    emit_updated,
                    emit_alert,
                )?;
                return Err(message);
            }
        };
        // Un résultat de test déposé avant ce plan vient d'une passe antérieure : il ne vaut plus pour ce cycle.
        clear_test_results(&folder, &read_dev_plan(&folder)?)?;
        // Une tâche `en cours` au moment d'un plan dev n'a plus de carte : un démarrage partiel l'a laissée ainsi. Elle repasse en attente pour être relancée.
        for task in record.tasks.iter_mut().filter(|task| task.state == TaskState::Running) {
            task.state = TaskState::Pending;
            record.updated_at = now_ms();
        }
        for (id, dev) in assignments {
            if let Some(task) = record.tasks.iter_mut().find(|task| task.id == id) {
                task.agent = dev;
            }
        }
        write_correction_record(dir, &record)?;
        log_emit_failure("correction", emit_updated(&record));
        let dispatch = DispatchPlan {
            kind: DispatchKind::Dev,
            workspace_id: workspace_id.into(),
            review_id: review_id.into(),
            agents,
            worktree: Some(dir.join(CORRECTION_WORKTREE).to_string_lossy().into_owned()),
            retry_delay_ms: Some(retry_delay_ms),
            head_ref_name: Some(head_ref_name.into()),
        };
        emit(&dispatch)?;
        Ok(dispatch)
    })?
}

/// Agents dev et affectation tâche → dev d'un plan dev, validés sans rien écrire.
/// Applique le triage du cycle au record : tâches, constats écartés et statuts. Sans effet si des tâches existent déjà, pour ne pas écraser leur avancement à la reprise.
fn apply_triage(folder: &Path, record: &mut CorrectionRecord) -> Result<(), String> {
    if !record.tasks.is_empty() {
        return Ok(());
    }
    let triage = read_triage(folder)?;
    let outcome = triage_constats(&record.triage, &triage)?;
    record.triage = outcome.constats;
    for rejected in outcome.rejected {
        if !record.rejected.iter().any(|known| known.constat_id == rejected.constat_id) {
            record.rejected.push(rejected);
        }
    }
    record.tasks = outcome.tasks;
    Ok(())
}

fn dev_assignments(
    folder: &Path,
    record: &CorrectionRecord,
) -> Result<(Vec<DispatchAgent>, Vec<(String, String)>), String> {
    let plan = read_dev_plan(folder)?;
    let agents = dev_agents_for(folder, &record.tasks, &plan)?;
    if agents.is_empty() {
        return Err(format!("{DEV_PLAN_FILE} ne déclare aucun dev"));
    }
    let mut assignments = Vec::new();
    for action in &plan.actions {
        let DevPlanAction::AddCorrectionAgent(args) = action else {
            continue;
        };
        for id in &args.task_ids {
            if !record.tasks.iter().any(|task| &task.id == id) {
                return Err(format!("tâche absente de la correction : {id}"));
            }
            assignments.push((id.clone(), args.dev.clone()));
        }
    }
    Ok((agents, assignments))
}

pub(crate) fn dispatch_dev_plan_in(
    app: &AppHandle,
    locks: &CorrectionLocks,
    workspace_id: &str,
    review_id: &str,
) -> Result<DispatchPlan, String> {
    let dir = review_dir(app, workspace_id, review_id)?;
    let launch = workspace_dir(app, workspace_id).and_then(|root| {
        let settings = launch_settings(&dir, &root)?;
        let head_ref_name = pr_head_ref_name(&dir, &root)?;
        Ok((settings, head_ref_name))
    });
    let (settings, head_ref_name) = match launch {
        Ok(launch) => launch,
        Err(message) => {
            stop_launch_with_blocage(
                &dir,
                workspace_id,
                review_id,
                locks,
                message.clone(),
                |record| emit_correction_updated(app, record),
                |alerte| emit_correction_alert(app, review_id, alerte),
            )?;
            return Err(message);
        }
    };
    let dispatch = dev_dispatch_plan_with(
        &dir,
        workspace_id,
        review_id,
        locks,
        settings.retry_delay_ms,
        &head_ref_name,
        |plan| {
            app.emit(CORRECTION_DISPATCH_EVENT, plan)
                .map_err(|err| err.to_string())
        },
        |record| emit_correction_updated(app, record),
        |alerte| emit_correction_alert(app, review_id, alerte),
    );
    log_emit_failure(
        "fils écartés",
        settle_rejected_threads_in(
            &dir,
            workspace_id,
            review_id,
            locks,
            |record| emit_correction_updated(app, record),
            |alerte| emit_correction_alert(app, review_id, alerte),
        ),
    );
    dispatch
}

#[tauri::command]
pub async fn dispatch_dev_plan(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<DispatchPlan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let locks = app.state::<CorrectionLocks>();
        dispatch_dev_plan_in(&app, &locks, &workspace_id, &review_id)
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Vrai quand `dispatch_dev_plan` peut partir sans refus : la correction tourne, le triage du cycle est lisible, et soit aucun constat n'est retenu, soit `plan-dev.json` est lisible.
/// Lecture seule, hors verrou : l'orchestrateur écrit `plan-dev.json` en dernier, donc un fichier lisible est complet.
pub(crate) fn dev_plan_ready_in(dir: &Path, review_id: &str) -> Result<bool, String> {
    let Some(record) = read_correction_in(dir)? else {
        return Ok(false);
    };
    if record.state != CorrectionState::Running {
        return Ok(false);
    }
    let folder = cycle_folder(dir, review_id, &record);
    let mut planned = record;
    if apply_triage(&folder, &mut planned).is_err() {
        return Ok(false);
    }
    if planned.tasks.is_empty() {
        return Ok(true);
    }
    Ok(read_dev_plan(&folder).is_ok())
}

#[tauri::command]
pub async fn dev_plan_ready(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        dev_plan_ready_in(&dir, &review_id)
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Émetteur unique de `correction://updated` : chaque changement d'état ou de tâche passe par ici (FR-024).
fn emit_correction_updated(app: &AppHandle, record: &CorrectionRecord) -> Result<(), String> {
    app.emit(CORRECTION_UPDATED_EVENT, record)
        .map_err(|err| err.to_string())
}

/// Émetteur unique de `correction://alert` (FR-025, FR-034).
fn emit_correction_alert(app: &AppHandle, review_id: &str, alerte: &Alerte) -> Result<(), String> {
    app.emit(
        CORRECTION_ALERT_EVENT,
        CorrectionAlertEvent { review_id, alerte },
    )
    .map_err(|err| err.to_string())
}

/// Émetteur unique de `correction://control-review` (FR-011).
fn emit_control_review(app: &AppHandle, event: &ControlReviewEvent) -> Result<(), String> {
    app.emit(CORRECTION_CONTROL_REVIEW_EVENT, event)
        .map_err(|err| err.to_string())
}

/// Arrête la correction sur une alerte `blocage` persistée puis émise (FR-025, FR-034).
/// L'écriture précède les émissions : une alerte émise est toujours présente dans `correction.json`.
fn stop_with_blocage(
    dir: &Path,
    record: &mut CorrectionRecord,
    message: String,
    agent: Option<String>,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
) -> Result<(), String> {
    stop_with_blocage_occurrence(dir, record, message, agent, None, emit_updated, emit_alert)
}

/// `stop_with_blocage` portant l'occurrence d'un blocage de contrôle (voir `Alerte::occurrence`).
fn stop_with_blocage_occurrence(
    dir: &Path,
    record: &mut CorrectionRecord,
    message: String,
    agent: Option<String>,
    occurrence: Option<String>,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
) -> Result<(), String> {
    let alerte = Alerte {
        kind: AlerteKind::Blocage,
        message,
        agent,
        question: None,
        options: Vec::new(),
        reponse: None,
        id: None,
        occurrence: occurrence
            .filter(|occurrence| !occurrence.is_empty())
            .or_else(|| Some(nouvelle_occurrence())),
    };
    if !record.state.can_move_to(CorrectionState::Stopped) {
        return Err("arrêt refusé : la correction ne peut pas être arrêtée dans cet état".to_string());
    }
    record.state = CorrectionState::Stopped;
    record.updated_at = now_ms();
    record.alertes.push(alerte.clone());
    write_correction_record(dir, record)?;
    log_emit_failure("correction", emit_updated(record));
    log_emit_failure("alerte de blocage", emit_alert(&alerte));
    Ok(())
}

/// Charge utile de `correction://alert` : le contrat y ajoute `reviewId` à l'alerte.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CorrectionAlertEvent<'a> {
    review_id: &'a str,
    #[serde(flatten)]
    alerte: &'a Alerte,
}

/// Issue du dispatch côté front : `started` une fois les cartes ouvertes, `refused` sinon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DispatchOutcome {
    Started,
    Refused,
}

/// Enregistre l'issue du dispatch. Seul `en attente` accepte un rapport.
/// `started` passe à `en cours` et compte un cycle ; `refused` passe à `arrêtée` avec une alerte `blocage`.
fn report_dispatch_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    outcome: DispatchOutcome,
    message: Option<String>,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        if record.state != CorrectionState::Pending {
            return Err("Dispatch non attendu : la correction n'est pas en attente".to_string());
        }
        // Tout rapport clôt la tentative de dispatch, démarrée ou refusée : le drapeau est consommé.
        let continuation = std::mem::take(&mut record.relance_decision);
        match outcome {
            DispatchOutcome::Started => {
                let head = reviewed_commit(dir)?;
                let started = if continuation && record.cycles < CYCLE_LIMIT {
                    record.continue_cycle(&head);
                    true
                } else if continuation {
                    record.begin_extended_cycle(&head);
                    true
                } else {
                    record.begin_cycle(&head)
                };
                if !started {
                    stop_with_blocage(
                        dir,
                        &mut record,
                        cycle_limit_error(),
                        None,
                        emit_updated,
                        emit_alert,
                    )?;
                    return Err(cycle_limit_error());
                }
                record.state = CorrectionState::Running;
                record.updated_at = now_ms();
                write_correction_record(dir, &record)?;
                log_emit_failure("correction", emit_updated(&record));
                Ok(record)
            }
            DispatchOutcome::Refused => {
                let motif = message
                    .as_deref()
                    .map(str::trim)
                    .filter(|motif| !motif.is_empty())
                    .unwrap_or(DISPATCH_REFUSED_MESSAGE)
                    .to_string();
                // Le plan émis est toujours le plan initial, dont l'orchestrateur porte le dispatch.
                let lead = orchestrator_name(workspace_id, review_id, dir);
                stop_with_blocage(dir, &mut record, motif, lead, emit_updated, emit_alert)?;
                Ok(record)
            }
        }
    })?
}

/// Refus d'un plan dev constaté par le front après son émission : une correction `en cours` s'arrête sur un blocage nommant l'orchestrateur.
fn report_dev_dispatch_refusal_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    motif: String,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        if record.state != CorrectionState::Running {
            return Err("Refus dev non attendu : la correction n'est pas en cours".to_string());
        }
        let lead = orchestrator_name(workspace_id, review_id, dir);
        stop_with_blocage(dir, &mut record, motif, lead, emit_updated, emit_alert)?;
        Ok(record)
    })?
}

/// Commit tardif d'une tâche déjà mise en échec au délai : le commit reste dans la branche, un blocage le signale sans changer la tâche ni l'état de la correction.
fn report_late_commit_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    task_id: &str,
    commit_sha: &str,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    if commit_sha.is_empty() || !commit_sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(format!("commit tardif invalide : {commit_sha}"));
    }
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let task = record
            .tasks
            .iter()
            .find(|task| task.id == task_id)
            .ok_or_else(|| format!("tâche absente de la correction : {task_id}"))?;
        if task.state != TaskState::Failed {
            return Err(format!("commit tardif non attendu : la tâche {task_id} n'est pas en échec"));
        }
        let alerte = Alerte {
            kind: AlerteKind::Blocage,
            message: format!("Commit tardif sur la tâche {task_id} ({commit_sha}) : conservé dans la branche, à vérifier."),
            agent: Some(task.agent.clone()),
            question: None,
            options: Vec::new(),
            reponse: None,
            id: None,
            occurrence: Some(nouvelle_occurrence()),
        };
        record.updated_at = now_ms();
        record.alertes.push(alerte.clone());
        write_correction_record(dir, &record)?;
        log_emit_failure("correction", emit_updated(&record));
        log_emit_failure("alerte de commit tardif", emit_alert(&alerte));
        Ok(record)
    })?
}

/// Nom de l'orchestrateur du plan initial : l'agent qui porte une alerte `blocage` levée par la correction (U10).
fn orchestrator_name(workspace_id: &str, review_id: &str, dir: &Path) -> Option<String> {
    initial_dispatch_plan(workspace_id, review_id, dir)
        .agents
        .into_iter()
        .find(|agent| agent.role == AgentRole::Orchestrateur)
        .map(|agent| agent.name)
}

/// Émet un événement après l'écriture durable : un échec d'émission ne doit pas faire échouer l'opération.
fn log_emit_failure(what: &str, emitted: Result<(), String>) {
    if let Err(err) = emitted {
        eprintln!("émission impossible pour {what} : {err}");
    }
}

/// Passe une tâche `en attente` à `en cours` avant que le pipeline ne lance son dev (data-model.md).
/// Seule une correction `en cours` démarre une tâche, et une tâche déjà démarrée ou finie ne redémarre pas.
pub(crate) fn mark_task_running(
    record: &mut CorrectionRecord,
    task_id: &str,
    now: u64,
) -> Result<(), String> {
    if record.state != CorrectionState::Running {
        return Err("démarrage de tâche refusé : la correction n'est pas en cours".to_string());
    }
    let index = record
        .tasks
        .iter()
        .position(|task| task.id == task_id)
        .ok_or_else(|| format!("tâche inconnue : {task_id}"))?;
    match record.tasks[index].state {
        TaskState::Pending => {}
        TaskState::Running => return Err(format!("tâche déjà en cours : {task_id}")),
        TaskState::Done => return Err(format!("tâche déjà terminée : {task_id}")),
        TaskState::Failed => return Err(format!("tâche déjà en échec : {task_id}")),
    }
    // Une dépendance encore `en attente` n'a pas encore été démarrée : la tâche ne peut pas passer devant.
    if let Some(dep) = record.tasks[index].depends_on.iter().find(|dep| {
        record.tasks.iter().any(|other| &other.id == *dep && other.state == TaskState::Pending)
    }) {
        return Err(format!("tâche {task_id} bloquée : la dépendance {dep} n'a pas démarré"));
    }
    record.tasks[index].state = TaskState::Running;
    record.updated_at = now;
    Ok(())
}

/// Démarre une tâche sous le verrou de la PR, puis émet le record une seule fois.
fn start_task_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    task_id: &str,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        mark_task_running(&mut record, task_id, now_ms())?;
        write_correction_record(dir, &record)?;
        log_emit_failure("correction", emit_updated(&record));
        Ok(record)
    })?
}

/// Résultat final d'une tâche, rapporté par le pipeline une fois son commit fait ou son échec constaté.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TaskResult {
    pub task_id: String,
    pub agent: String,
    pub state: TaskState,
    pub commit_sha: Option<String>,
    /// Raison d'un échec, déposée par le dev : elle part dans le blocage pour l'humain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motif: Option<String>,
    /// Réponse au commentaire d'une correction réussie : elle est posée dans chaque fil couvert.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reponse: Option<String>,
}

/// Applique le résultat d'une tâche au record. Seule une correction `en cours` accepte un résultat final,
/// et une tâche `terminée` ne se réécrit pas. Les constats couverts suivent la tâche (data-model.md).
pub(crate) fn apply_task_result(
    record: &mut CorrectionRecord,
    result: &TaskResult,
    now: u64,
) -> Result<(), String> {
    if record.state != CorrectionState::Running {
        return Err("résultat de tâche refusé : la correction n'est pas en cours".to_string());
    }
    if !matches!(result.state, TaskState::Done | TaskState::Failed) {
        return Err("résultat de tâche refusé : l'état doit être terminée ou échec".to_string());
    }
    if !is_valid_reviewer_name(&result.agent) {
        return Err(format!("nom d'agent de dev invalide : {}", result.agent));
    }
    let commit_sha = result
        .commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|sha| !sha.is_empty());
    if result.state == TaskState::Done && commit_sha.is_none() {
        return Err("tâche terminée sans commit".to_string());
    }
    let task = record
        .tasks
        .iter_mut()
        .find(|task| task.id == result.task_id)
        .ok_or_else(|| format!("tâche inconnue : {}", result.task_id))?;
    match task.state {
        TaskState::Running => {}
        TaskState::Done => return Err(format!("tâche déjà terminée : {}", result.task_id)),
        _ => return Err(format!("tâche n'est pas en cours : {}", result.task_id)),
    }
    task.state = result.state;
    task.agent = result.agent.clone();
    task.commit_sha = commit_sha.map(str::to_string);
    let covered = task.constat_ids.clone();
    let constat_status = match result.state {
        TaskState::Done => ConstatStatus::Fixed,
        _ => ConstatStatus::Failed,
    };
    let reponse = result
        .reponse
        .as_deref()
        .map(str::trim)
        .filter(|texte| !texte.is_empty() && result.state == TaskState::Done)
        .map(str::to_string);
    for constat in record
        .triage
        .iter_mut()
        .filter(|constat| covered.contains(&constat.id))
    {
        constat.status = constat_status;
        constat.reponse = reponse.clone();
    }
    record.updated_at = now;
    Ok(())
}

/// Passe en échec les tâches ouvertes d'un dev qui n'a déposé aucun résultat vérifiable.
/// Les tâches déjà terminées ou en échec restent telles quelles. Renvoie les tâches passées en échec.
pub(crate) fn apply_dev_failures(
    record: &mut CorrectionRecord,
    agent: &str,
    task_ids: &[String],
    now: u64,
) -> Result<Vec<String>, String> {
    if record.state != CorrectionState::Running {
        return Err("échecs de tâches refusés : la correction n'est pas en cours".to_string());
    }
    if !is_valid_reviewer_name(agent) {
        return Err(format!("nom d'agent de dev invalide : {agent}"));
    }
    for task_id in task_ids {
        let task = record
            .tasks
            .iter()
            .find(|task| &task.id == task_id)
            .ok_or_else(|| format!("tâche inconnue : {task_id}"))?;
        if task.agent != agent {
            return Err(format!("tâche {task_id} n'appartient pas à l'agent {agent}"));
        }
    }
    let mut failed = Vec::new();
    for task in record.tasks.iter_mut().filter(|task| {
        task_ids.contains(&task.id) && matches!(task.state, TaskState::Pending | TaskState::Running)
    }) {
        task.state = TaskState::Failed;
        failed.push(task.id.clone());
    }
    let covered: Vec<String> = record
        .tasks
        .iter()
        .filter(|task| failed.contains(&task.id))
        .flat_map(|task| task.constat_ids.clone())
        .collect();
    for constat in record
        .triage
        .iter_mut()
        .filter(|constat| covered.contains(&constat.id))
    {
        constat.status = ConstatStatus::Failed;
    }
    record.updated_at = now;
    Ok(failed)
}

/// Enregistre le résultat d'une tâche sous le verrou de la PR, puis émet le record une seule fois.
/// Quand le cycle est fini, la correction passe à `terminée` et la revue de contrôle est lancée (FR-011).
fn record_task_result_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    result: &TaskResult,
    hooks: &ControlReviewHooks,
    mut emit_updated: impl FnMut(&CorrectionRecord) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let published = validated_proposals(dir).unwrap_or_default();
        fill_published_comment_ids(&mut record.triage, &published);
        apply_task_result(&mut record, result, now_ms())?;
        let nothing_running = !record.tasks.iter().any(|task| task.state == TaskState::Running);
        if cycle_finished(&record) {
            finish_cycle(dir, workspace_id, review_id, &mut record, hooks, &mut emit_updated)?;
        } else if result.state == TaskState::Failed && nothing_running {
            let motif = result
                .motif
                .as_deref()
                .map(str::trim)
                .filter(|motif| !motif.is_empty());
            let message = match motif {
                Some(motif) => format!("tâche {} en échec : {motif}", result.task_id),
                None => format!("tâche {} en échec (aucun motif déposé par le dev)", result.task_id),
            };
            stop_with_blocage(
                dir,
                &mut record,
                message,
                Some(result.agent.clone()),
                |updated| emit_updated(updated),
                |alerte| (hooks.emit_alert)(alerte),
            )?;
        } else {
            write_correction_record(dir, &record)?;
            log_emit_failure("correction", emit_updated(&record));
        }
        Ok(record)
    })?
}

/// Un résultat `terminée` n'est accepté que si son commit est déjà sur la PR ; sinon la tâche passe en échec, motif à l'appui.
/// Une vérification en échec est reprise une fois (FR-035) : un décalage de GitHub ou du cache ne doit pas faire échouer un push réussi.
fn checked_task_result(result: TaskResult, verify: impl Fn(&str) -> Result<(), String>) -> TaskResult {
    if result.state != TaskState::Done {
        return result;
    }
    let Some(sha) = result.commit_sha.clone() else {
        return result;
    };
    let verdict = retry_failed_step(
        RETRY_DELAY_MS,
        || verify(sha.as_str()),
        |verdict: &Result<(), String>| verdict.is_err(),
    );
    match verdict {
        Ok(()) => result,
        Err(reason) => TaskResult {
            state: TaskState::Failed,
            commit_sha: None,
            motif: Some(format!("commit non poussé sur la PR : {reason}")),
            reponse: None,
            ..result
        },
    }
}

/// Le commit du dev doit être dans l'historique de la tête de la PR, telle que GitHub l'annonce et que le cache la récupère.
fn verify_task_commit_pushed(dir: &Path, workspace_root: &Path, sha: &str) -> Result<(), String> {
    let sha = sha.trim();
    if sha.len() != 40 || !sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(format!("SHA de commit invalide : {sha}"));
    }
    let pr = read_pr_ref(dir).ok_or_else(|| "PR de la review introuvable".to_string())?;
    let state = fetch_pr_state(&pr)?;
    let head = fetch_pr_head(
        &dir.join(CORRECTION_WORKTREE),
        workspace_root,
        &pr,
        &state.head_ref_name,
        &state.head_ref_oid,
    )?;
    let cache = bare_cache_path(workspace_root, &pr.owner, &pr.repo);
    let scope = ["--git-dir", path_str(&cache)?];
    // `merge-base` plutôt que `--is-ancestor` : ce dernier sort en code 1 quand le commit n'est pas ancêtre.
    let base = run_git_scoped(&scope, &["merge-base", sha, head.as_str()])?;
    if base.trim().eq_ignore_ascii_case(sha) {
        Ok(())
    } else {
        Err(format!("le commit {sha} n'est pas dans l'historique de la PR"))
    }
}

/// Triage tel qu'il sera après le résultat de la tâche : les constats corrigés passent `corrigé`, ce qui ouvre leurs fils à la réponse.
fn triage_after_task_result(
    record: &CorrectionRecord,
    result: &TaskResult,
    published: &[Proposal],
) -> Result<Vec<Constat>, String> {
    let mut applied = record.clone();
    apply_task_result(&mut applied, result, now_ms())?;
    let mut triage = applied.triage;
    fill_published_comment_ids(&mut triage, published);
    Ok(triage)
}

/// Pose la réponse du dev dans les fils d'une tâche dès son push vérifié, sans les résoudre. Un fil qui échoue ne stoppe pas
/// la correction : il reste ouvert, l'orchestrateur en est saisi par décision, et la revue de contrôle le reprend.
fn reply_task_threads_in(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    result: &TaskResult,
    record: &CorrectionRecord,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl Fn(&Alerte) -> Result<(), String>,
) -> Result<(), String> {
    let Some(pr) = read_pr_ref(dir) else {
        return Ok(());
    };
    let Some(task) = record.tasks.iter().find(|task| task.id == result.task_id) else {
        return Ok(());
    };
    let published = validated_proposals(dir).unwrap_or_default();
    let triage = triage_after_task_result(record, result, &published)?;
    let failures = reply_task_threads(&pr, &triage, &task.constat_ids, &task.agent);
    if failures.is_empty() {
        return Ok(());
    }
    let orchestrator = orchestrator_name(workspace_id, review_id, dir);
    let key = correction_lock_key(dir, workspace_id, review_id);
    let (updated, alertes) = with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<(CorrectionRecord, Vec<Alerte>), String> {
        let mut current = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let alertes = open_thread_alertes(&mut current, &failures, orchestrator.clone(), now_ms());
        current.updated_at = now_ms();
        write_correction_record(dir, &current)?;
        Ok((current, alertes))
    })??;
    log_emit_failure("correction", emit_updated(&updated));
    for alerte in &alertes {
        log_emit_failure("alerte", emit_alert(alerte));
    }
    Ok(())
}

/// Pose l'écart et résout les fils des constats écartés dès le dispatch : la revue de contrôle ne les valide pas.
/// Un fil en échec devient un blocage ; la passe de fusion ne fait que reprendre ceux qui restent ouverts.
fn settle_rejected_threads_in(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl Fn(&Alerte) -> Result<(), String>,
) -> Result<(), String> {
    let Some(pr) = read_pr_ref(dir) else {
        return Ok(());
    };
    let Some(record) = read_correction_in(dir)? else {
        return Ok(());
    };
    if record.rejected.is_empty() {
        return Ok(());
    }
    let published = validated_proposals(dir).unwrap_or_default();
    let targets = rejected_dispatch_targets(&record.triage, &record.rejected, &published);
    let failures = resolve_on_github(&pr, &targets);
    if failures.is_empty() {
        return Ok(());
    }
    let orchestrator = orchestrator_name(workspace_id, review_id, dir);
    let key = correction_lock_key(dir, workspace_id, review_id);
    let (updated, alertes) = with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<(CorrectionRecord, Vec<Alerte>), String> {
        let mut current = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let alertes = open_thread_alertes(&mut current, &failures, orchestrator.clone(), now_ms());
        current.updated_at = now_ms();
        write_correction_record(dir, &current)?;
        Ok((current, alertes))
    })??;
    log_emit_failure("correction", emit_updated(&updated));
    for alerte in &alertes {
        log_emit_failure("alerte", emit_alert(alerte));
    }
    Ok(())
}

/// Résout les fils que la revue de contrôle a validés (FR-021), sous le verrou de la PR. Un fil qui échoue reste ouvert
/// et devient un blocage visible : à ce stade la correction ne peut plus être reprise, donc aucune décision n'est ouverte.
fn resolve_validated_threads_in(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    control: &Path,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl Fn(&Alerte) -> Result<(), String>,
) -> Result<(), String> {
    let Some(pr) = read_pr_ref(dir) else {
        return Ok(());
    };
    let record = read_correction_in(dir)?
        .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
    let blocages: Vec<Alerte> = match read_validated_constats(control) {
        Ok(validated) => {
            let triage = triage_for_resolution(&record.triage, &validated_proposals(dir).unwrap_or_default());
            resolve_validated_threads(&pr, &triage, &validated)
        }
            .iter()
            .map(|failure| thread_blocage(failure, None))
            .collect(),
        Err(reason) => vec![Alerte {
            kind: AlerteKind::Blocage,
            message: format!("Fils de revue non résolus après le contrôle : {reason}."),
            agent: None,
            question: None,
            options: Vec::new(),
            reponse: None,
            id: None,
            occurrence: Some(nouvelle_occurrence()),
        }],
    };
    if blocages.is_empty() {
        return Ok(());
    }
    let key = correction_lock_key(dir, workspace_id, review_id);
    let updated = with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut current = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        current.alertes.extend(blocages.iter().cloned());
        current.updated_at = now_ms();
        write_correction_record(dir, &current)?;
        Ok(current)
    })??;
    log_emit_failure("correction", emit_updated(&updated));
    for alerte in &blocages {
        log_emit_failure("alerte", emit_alert(alerte));
    }
    Ok(())
}

/// Un fil resté ouvert après le push d'un dev ouvre une décision à l'orchestrateur, qui décide de la suite.
/// Si la décision est impossible (correction hors cours, décision déjà ouverte), le fil reste un blocage visible.
fn open_thread_alertes(
    record: &mut CorrectionRecord,
    failures: &[ThreadFailure],
    orchestrator: Option<String>,
    now: u64,
) -> Vec<Alerte> {
    if let Some(agent) = orchestrator.as_deref() {
        let request = DecisionRequest {
            question: "Des fils de revue restent ouverts après le push d'un dev : faut-il continuer la correction ?".into(),
            explication: failures
                .iter()
                .map(ThreadFailure::message)
                .collect::<Vec<_>>()
                .join(" "),
            options: vec![
                AlerteOption {
                    id: "continuer".into(),
                    libelle: "Continuer : les fils seront repris à la fusion".into(),
                },
                AlerteOption {
                    id: OPTION_ARRETER.into(),
                    libelle: "Arrêter la correction et le signaler à l'utilisateur".into(),
                },
            ],
        };
        if let Ok(alerte) = raise_decision(record, request, agent, now) {
            return vec![alerte];
        }
    }
    let blocages: Vec<Alerte> = failures
        .iter()
        .map(|failure| thread_blocage(failure, orchestrator.clone()))
        .collect();
    record.alertes.extend(blocages.iter().cloned());
    blocages
}

/// Enregistre en échec les tâches ouvertes d'un dev sans résultat, sous le verrou de la PR, en une seule écriture.
/// Un seul blocage couvre le dev : ses tâches restantes ne sont plus refusées une à une après le premier échec.
fn record_dev_failures_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    agent: &str,
    task_ids: &[String],
    hooks: &ControlReviewHooks,
    mut emit_updated: impl FnMut(&CorrectionRecord) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let failed = apply_dev_failures(&mut record, agent, task_ids, now_ms())?;
        let nothing_running = !record.tasks.iter().any(|task| task.state == TaskState::Running);
        if cycle_finished(&record) {
            finish_cycle(dir, workspace_id, review_id, &mut record, hooks, &mut emit_updated)?;
        } else if !failed.is_empty() && nothing_running {
            stop_with_blocage(
                dir,
                &mut record,
                format!("tâches sans résultat en échec : {}", failed.join(", ")),
                Some(agent.to_string()),
                |updated| emit_updated(updated),
                |alerte| (hooks.emit_alert)(alerte),
            )?;
        } else {
            write_correction_record(dir, &record)?;
            log_emit_failure("correction", emit_updated(&record));
        }
        Ok(record)
    })?
}

/// Dossier, sous la revue, où chaque agent dev dépose le résultat de sa tâche (`<taskId>.json`).
const RESULTS_DIR: &str = "results";

/// État d'un fichier de tâche qui porte une décision au lieu d'un résultat (research.md section 8).
const TASK_DECISION_STATE: &str = "décision";

/// Ce que l'agent dev a déposé pour une tâche : un résultat final, ou une décision à trancher (FR-026).
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum TaskOutcome {
    Result(TaskResult),
    #[serde(rename_all = "camelCase")]
    Decision {
        task_id: String,
        agent: String,
        request: DecisionRequest,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TaskDecisionFile {
    task_id: String,
    agent: String,
    decision: DecisionBlock,
}

/// Lit ce que l'agent dev a déposé pour une tâche et le vérifie dans le worktree avant de l'accepter :
/// un `terminée` doit être dans l'historique du worktree, sous `[dev: …]`, worktree propre.
/// `dir` porte le worktree ; `cycle_dir` porte les résultats du cycle en cours (voir `cycle_folder`).
/// Renvoie `None` tant que l'agent n'a rien déposé.
pub(crate) fn read_task_result_in(
    dir: &Path,
    cycle_dir: &Path,
    task_id: &str,
) -> Result<Option<TaskOutcome>, String> {
    if task_id.is_empty()
        || !task_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(format!("identifiant de tâche invalide : {task_id}"));
    }
    let path = cycle_dir.join(RESULTS_DIR).join(format!("{task_id}.json"));
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("résultat de tâche illisible : {err}")),
    };
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|err| format!("résultat de tâche invalide : {err}"))?;
    if value.get("state").and_then(serde_json::Value::as_str) == Some(TASK_DECISION_STATE) {
        let file: TaskDecisionFile = serde_json::from_value(value)
            .map_err(|err| format!("décision de tâche invalide : {err}"))?;
        if file.task_id != task_id {
            return Err(format!("décision de tâche mal rangée : {}", file.task_id));
        }
        let request = validate_decision_block(file.decision)?;
        return Ok(Some(TaskOutcome::Decision {
            task_id: file.task_id,
            agent: file.agent,
            request,
        }));
    }
    let result: TaskResult =
        serde_json::from_value(value).map_err(|err| format!("résultat de tâche invalide : {err}"))?;
    if result.task_id != task_id {
        return Err(format!("résultat de tâche mal rangé : {}", result.task_id));
    }
    if result.state == TaskState::Done {
        verify_dev_commit(&dir.join(CORRECTION_WORKTREE), &result)?;

    }
    Ok(Some(TaskOutcome::Result(result)))
}

/// Le commit déclaré doit être dans l'historique du worktree (HEAD ou un de ses ancêtres : une tâche
/// antérieure reste valide quand un autre dev a déjà commité après elle), être un commit de dev, et rien ne doit traîner à côté.
/// Un dev qui réutilise le commit d'un autre dev (tâche déjà faite) est accepté ; le contrôle relit le code.
fn verify_dev_commit(worktree: &Path, result: &TaskResult) -> Result<(), String> {
    let sha = result
        .commit_sha
        .as_deref()
        .map(str::trim)
        .filter(|sha| !sha.is_empty())
        .ok_or_else(|| "tâche terminée sans commit".to_string())?;
    // Un SHA inconnu fait échouer `merge-base` : il n'est alors pas dans l'historique, comme un SHA hors ancêtre.
    let base = git_stdout(worktree, &["merge-base", sha, "HEAD"]).unwrap_or_default();
    if base.trim() != sha {
        return Err(format!("le commit {sha} n'est pas dans l'historique du worktree de correction"));
    }
    let subject = git_stdout(worktree, &["log", "-1", "--format=%s", sha])?;
    if !subject.starts_with("[dev: ") {
        return Err("le commit n'est pas un commit de dev".to_string());
    }
    if !git_stdout(worktree, &["status", "--porcelain"])?.trim().is_empty() {
        return Err("worktree de correction non propre après la tâche".to_string());
    }
    Ok(())
}


#[tauri::command]
pub async fn read_task_result(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    task_id: String,
) -> Result<Option<TaskOutcome>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let cycle_dir = cycle_folder(&dir, &review_id, &read_correction_record(&dir)?);
        read_task_result_in(&dir, &cycle_dir, &task_id)
    })
    .await
    .map_err(|err| err.to_string())?
}


/// Ouvre la décision déposée par l'agent dev pour une de ses tâches (FR-026). La commande relit le
/// fichier elle-même : le front ne fournit ni la question ni l'agent décideur.
#[tauri::command]
pub async fn raise_task_decision(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    task_id: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let cycle_dir = cycle_folder(&dir, &review_id, &read_correction_record(&dir)?);
        let (agent, request) = match read_task_result_in(&dir, &cycle_dir, &task_id)? {

            Some(TaskOutcome::Decision { agent, request, .. }) => (agent, request),
            _ => return Err(format!("aucune décision déposée pour la tâche {task_id}")),
        };
        let locks = app.state::<CorrectionLocks>();
        raise_task_decision_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            &task_id,
            request,
            &agent,
            |record| emit_correction_updated(&app, record),
            |alerte| emit_correction_alert(&app, &review_id, alerte),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Passe une tâche `en attente` à `en cours` avant le lancement de son dev.
#[tauri::command]
pub async fn start_task(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    task_id: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        start_task_with(&dir, &workspace_id, &review_id, &locks, &task_id, |record| {
            emit_correction_updated(&app, record)
        })
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Un cycle est fini quand toutes ses tâches sont terminées ; une tâche en échec ne le termine pas.
fn cycle_finished(record: &CorrectionRecord) -> bool {
    !record.tasks.is_empty() && record.tasks.iter().all(|task| task.state == TaskState::Done)
}

/// Identifiant d'une revue de contrôle lancée (`<source>-control-<n>`) : chaque lancement a le sien.
fn control_review_id(review_id: &str, runs: u32) -> String {
    format!("{review_id}{CONTROL_REVIEW_SUFFIX}-{runs}")
}

/// Dossier de la revue de contrôle, frère de la review source.
fn control_folder(dir: &Path, control_review_id: &str) -> PathBuf {
    dir.with_file_name(control_review_id)
}

/// Un verdict ne vaut que pour la passe en cours : son dossier est celui de `control_runs`, et cette passe a relu la tête de la correction.
fn check_control_pass(dir: &Path, review_id: &str, runs: u32, review_folder: &str) -> Result<(), String> {
    let folder = control_folder(dir, &control_review_id(review_id, runs));
    if Path::new(review_folder) != folder {
        return Err("verdict d'une autre passe de revue de contrôle".to_string());
    }
    let reviewed = control_reviewed_commit(&folder)?;
    let head = git_stdout(&dir.join(CORRECTION_WORKTREE), &["rev-parse", "HEAD"])?;
    if !reviewed.eq_ignore_ascii_case(head.trim()) {
        return Err("verdict sur une tête de correction qui n'est pas celle relue".to_string());
    }
    Ok(())
}

/// Commit de la branche corrigée : celui de la dernière tâche terminée.
fn last_task_commit(record: &CorrectionRecord) -> Result<String, String> {
    record
        .tasks
        .iter()
        .rev()
        .find_map(|task| task.commit_sha.clone())
        .ok_or_else(|| "commit de la branche corrigée introuvable".to_string())
}

/// Charge de la revue de contrôle portant sur `head_sha`, la tête de la branche corrigée à relire.
fn control_review_event(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    runs: u32,
    head_sha: &str,
    retry_delay_ms: u64,
) -> ControlReviewEvent {
    let control_review_id = control_review_id(review_id, runs);
    let worktree = control_folder(dir, &control_review_id).join(CONTROL_WORKTREE);
    ControlReviewEvent {
        workspace_id: workspace_id.into(),
        review_id: review_id.into(),
        control_review_id,
        branch: correction_branch(review_id),
        worktree: worktree.to_string_lossy().into_owned(),
        head_sha: head_sha.into(),
        retry_delay_ms,
    }
}

/// Pose dans le dossier de la passe une copie détachée de la tête relue : le contrôleur n'a accès qu'à ce dossier.
/// Idempotent, pour qu'une relance retrouve la copie déjà posée.
fn checkout_control_worktree(dir: &Path, folder: &Path, head_sha: &str) -> Result<(), String> {
    let worktree = folder.join(CONTROL_WORKTREE);
    if worktree.exists() {
        return Ok(());
    }
    let _guard = CACHE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    git_stdout(
        &dir.join(CORRECTION_WORKTREE),
        &["worktree", "add", "--detach", path_str(&worktree)?, head_sha],
    )
    .map(|_| ())
}

/// Crée le dossier de la revue de contrôle (`briefs/`, `findings/`), y écrit les fils à vérifier, puis émet l'événement.
fn launch_control_review(
    dir: &Path,
    event: &ControlReviewEvent,
    triage: &[Constat],
    hooks: &ControlReviewHooks,
) -> Result<(), String> {
    let folder = control_folder(dir, &event.control_review_id);
    fs::create_dir_all(folder.join("briefs")).map_err(|err| err.to_string())?;
    fs::create_dir_all(folder.join("findings")).map_err(|err| err.to_string())?;
    checkout_control_worktree(dir, &folder, &event.head_sha)?;
    let source = read_review_record(dir)?;
    write_control_publication_source(&folder, &source.pr_ref, &event.head_sha, &event.review_id)?;
    let fils = serde_json::to_string_pretty(&fils_a_verifier(triage)).map_err(|err| err.to_string())?;
    write_atomic(&folder.join(FILS_A_VERIFIER_FILE), &fils)?;
    (hooks.emit_control)(event)
}

/// Clôt le cycle : la correction passe à `terminée`, la revue de contrôle est persistée `en attente`
/// puis émise. Une émission en échec est relancée une fois ; un second échec arrête la correction (FR-035).
fn finish_cycle(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    record: &mut CorrectionRecord,
    hooks: &ControlReviewHooks,
    emit_updated: &mut impl FnMut(&CorrectionRecord) -> Result<(), String>,
) -> Result<(), String> {
    let review = match read_review_record(dir) {
        Ok(review) => review,
        Err(err) => {
            return stop_control_review(
                dir,
                workspace_id,
                review_id,
                record,
                format!("revue de contrôle impossible : {err}"),
                None,
                hooks.emit_alert,
                emit_updated,
            );
        }
    };
    if review.dismissed {
        record.state = CorrectionState::Done;
        record.merge_outcome = None;
        record.updated_at = now_ms();
        write_correction_record(dir, record)?;
        log_emit_failure("correction", emit_updated(record));
        return Ok(());
    }
    let head_sha = match git_stdout(&dir.join(CORRECTION_WORKTREE), &["rev-parse", "HEAD"]) {
        Ok(head_sha) => head_sha.trim().to_string(),
        Err(err) => {
            return stop_control_review(
                dir,
                workspace_id,
                review_id,
                record,
                format!("revue de contrôle non lancée : {err}"),
                None,
                hooks.emit_alert,
                emit_updated,
            );
        }
    };
    start_control_review(dir, workspace_id, review_id, record, &head_sha, hooks, emit_updated)
}

/// Lance une revue de contrôle sur `head_sha` : nouvel identifiant (`control_runs`), revue `en attente` persistée puis émise.
/// Une émission en échec est relancée une fois ; un second échec arrête la correction (FR-035).
fn start_control_review(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    record: &mut CorrectionRecord,
    head_sha: &str,
    hooks: &ControlReviewHooks,
    emit_updated: &mut impl FnMut(&CorrectionRecord) -> Result<(), String>,
) -> Result<(), String> {
    record.control_runs += 1;
    let event = control_review_event(
        dir,
        workspace_id,
        review_id,
        record.control_runs,
        head_sha,
        hooks.retry_delay_ms,
    );
    record.control_review = Some(ControlReview {
        status: ControlReviewStatus::Pending,
        outcome: None,
        head_sha: Some(head_sha.to_string()),
    });
    record.updated_at = now_ms();
    if let Err(err) = write_correction_record(dir, record) {
        if let Err(stop_err) = stop_control_review(
            dir,
            workspace_id,
            review_id,
            record,
            format!("écriture de la correction impossible : {err}"),
            None,
            hooks.emit_alert,
            emit_updated,
        ) {
            eprintln!("arrêt impossible après échec d'écriture de la correction : {stop_err}");
        }
        return Err(err);
    }
    log_emit_failure("correction", emit_updated(record));
    let launched = retry_failed_step(
        hooks.retry_delay_ms,
        || launch_control_review(dir, &event, &record.triage, hooks),
        |result: &Result<(), String>| result.is_err(),
    );
    if let Err(err) = launched {
        return stop_control_review(
            dir,
            workspace_id,
            review_id,
            record,
            format!("revue de contrôle non lancée : {err}"),
            None,
            hooks.emit_alert,
            emit_updated,
        );
    }
    Ok(())
}

/// Arrête la correction sur un échec de la revue de contrôle, en nommant l'orchestrateur (FR-035).
/// La revue `en attente` est retirée : elle n'a pas abouti et la correction reste sans revue de contrôle.
fn stop_control_review(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    record: &mut CorrectionRecord,
    motif: String,
    occurrence: Option<String>,
    emit_alert: &dyn Fn(&Alerte) -> Result<(), String>,
    emit_updated: &mut impl FnMut(&CorrectionRecord) -> Result<(), String>,
) -> Result<(), String> {
    let lead = orchestrator_name(workspace_id, review_id, dir);
    record.control_review = None;
    stop_with_blocage_occurrence(
        dir,
        record,
        motif,
        lead,
        occurrence,
        |updated| emit_updated(updated),
        emit_alert,
    )
}

/// Enregistre l'issue de la revue de contrôle rapportée par le front. Seul un record `en cours` reçoit l'issue ;
/// il reste `en cours` jusqu'à la décision de la porte de fusion.
/// Le verdict doit correspondre au nombre de constats bloquants (`red` exactement quand il y en a).
/// Un rappel avec le même verdict déjà enregistré réussit sans écriture (réponse perdue, FR-035) : `false` au lieu de `true`.
fn record_control_review_outcome_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    outcome: ControlReviewOutcome,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
) -> Result<(CorrectionRecord, bool), String> {
    if outcome.review_folder.trim().is_empty() {
        return Err("dossier de la revue de contrôle absent".to_string());
    }
    if (outcome.verdict == ControlVerdict::Green) != (outcome.blocking_findings == 0) {
        return Err("verdict incohérent avec le nombre de constats bloquants".to_string());
    }
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<(CorrectionRecord, bool), String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let control = record
            .control_review
            .as_mut()
            .ok_or_else(|| "Aucune revue de contrôle en attente".to_string())?;
        if control.status == ControlReviewStatus::Done {
            return match control.outcome.as_ref() {
                Some(done) if done.verdict == outcome.verdict => Ok((record, false)),
                _ => Err("un autre verdict est déjà enregistré pour cette revue de contrôle".to_string()),
            };
        }
        if control.status != ControlReviewStatus::Pending {
            return Err("Aucune revue de contrôle en attente".to_string());
        }
        if record.state != CorrectionState::Running {
            return Err("la correction ne peut pas être terminée dans cet état".to_string());
        }
        check_control_pass(dir, review_id, record.control_runs, &outcome.review_folder)?;
        control.status = ControlReviewStatus::Done;
        control.outcome = Some(outcome);
        record.updated_at = now_ms();
        write_correction_record(dir, &record)?;
        log_emit_failure("correction", emit_updated(&record));
        Ok((record, true))
    })?
}

/// État de la PR tel que `gh pr view` le donne, relu avant la fusion (T045).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrState {
    state: String,
    is_cross_repository: bool,
    head_ref_oid: String,
    head_ref_name: String,
    base_ref_name: String,
}

fn fetch_pr_state(pr: &PrRef) -> Result<PrState, String> {
    let number = pr.number.to_string();
    let repo = format!("{}/{}", pr.owner, pr.repo);
    let body = run_gh(&[
        "pr",
        "view",
        &number,
        "--repo",
        &repo,
        "--json",
        "state,isCrossRepository,headRefOid,headRefName,baseRefName",
    ])
    .map_err(gh_failure)?;
    serde_json::from_str(&body).map_err(|err| format!("réponse de gh pr view illisible : {err}"))
}

/// Motif d'arrêt si la PR n'est plus ouverte ou vient d'un fork. Le mouvement de tête relève de `head_step` (U18).
fn pr_pre_merge_stop(pr: &PrState) -> Option<String> {
    if pr.state != "OPEN" {
        return Some("la PR n'est plus ouverte".to_string());
    }
    if pr.is_cross_repository {
        return Some("la PR vient d'un fork".to_string());
    }
    None
}

/// Config et détection de la branche de base, après `fetch` sous `CACHE_LOCK`.
/// Un nom hors `is_valid_name` (dont ceux qui contiennent `/`) arrête la correction : il n'est pas lu.
fn base_correction_inputs(
    cache: &str,
    base_ref: &str,
) -> Result<(Option<CorrectionConfig>, DetectionFiles), String> {
    if !is_valid_name(base_ref) || base_ref.starts_with('-') {
        return Err(format!("branche de base invalide : {base_ref}"));
    }
    let scope = ["--git-dir", cache];
    let _guard = CACHE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    run_git_scoped(&scope, &["fetch", "origin", base_ref])?;
    let fetched = run_git_scoped(&scope, &["rev-parse", "--verify", "FETCH_HEAD^{commit}"])?;
    let commit = fetched.trim();
    Ok((
        read_base_correction_config(cache, commit)?,
        read_base_detection_files(cache, commit)?,
    ))
}

/// Réglages lus dans la branche de base (FR-008) ; la config y prime sur la détection.
fn base_correction_settings(cache: &str, base_ref: &str) -> Result<CorrectionSettings, String> {
    let (config, detected) = base_correction_inputs(cache, base_ref)?;
    Ok(resolve_correction_settings(&detected, config.as_ref()))
}

/// Réglages d'un lancement : la branche de base vient de gh, comme pour la porte de fusion.
fn launch_settings(dir: &Path, workspace_root: &Path) -> Result<CorrectionSettings, String> {
    let pr = read_pr_ref(dir).ok_or_else(|| "prRef absent de review.json".to_string())?;
    validate_pr_ref(&pr.owner, &pr.repo, pr.number)?;
    let state = fetch_pr_state(&pr)?;
    let cache = bare_cache_path(workspace_root, &pr.owner, &pr.repo);
    base_correction_settings(path_str(&cache)?, &state.base_ref_name)
}

/// Branche de la PR, lue sur gh : c'est là que les devs poussent leur commit.
fn pr_head_ref_name(dir: &Path, workspace_root: &Path) -> Result<String, String> {
    let pr = read_pr_ref(dir).ok_or_else(|| "prRef absent de review.json".to_string())?;
    validate_pr_ref(&pr.owner, &pr.repo, pr.number)?;
    let name = fetch_pr_state(&pr)?.head_ref_name;
    let cache = bare_cache_path(workspace_root, &pr.owner, &pr.repo);
    validate_head_ref_name(&cache, &name)?;
    Ok(name)
}

/// Arrête le lancement quand ses réglages ne se lisent pas (fail closed, comme la porte de fusion).
fn stop_launch_with_blocage(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    message: String,
    emit_updated: impl Fn(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl Fn(&Alerte) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        // Hors cours (interrompue, arrêtée…) : la cause du lancement remonte telle quelle, sans changer d'état.
        if !record.state.can_move_to(CorrectionState::Stopped) {
            return Err(message);
        }
        stop_with_blocage(dir, &mut record, message, None, &emit_updated, &emit_alert)?;
        Ok(record)
    })?
}

/// Porte de fusion (FR-010 à FR-012, T045) : contrôle de la PR, puis tête de la PR (U18), puis build, tests, zones sensibles et constats.
/// Une PR déjà fusionnée à la tête de la correction est fusionnée sans rejouer la porte.
/// La décision voyage avec la tête de correction qu'elle a vérifiée (M2).
/// Une tête déplacée donne `GateStep::Rebase` : la porte ne rebase rien elle-même.
/// `Err` arrête la correction (fail closed) ; son texte nomme la cause.
fn control_merge_gate(
    dir: &Path,
    workspace_root: &Path,
    outcome: &ControlReviewOutcome,
) -> Result<GateStep, String> {
    let snapshot = read_merge_snapshot(dir)?;
    if snapshot.state.state == "MERGED"
        && sticky_merge_applies(&snapshot.state, &snapshot.target, &snapshot.correction_head)
    {
        return Ok(GateStep::Decide(MergeDecision::Merge, snapshot.correction_head));
    }
    if let Some(reason) = pr_pre_merge_stop(&snapshot.state) {
        return Err(reason);
    }
    let worktree = dir.join(CORRECTION_WORKTREE);
    let step = gate_head_step(
        &snapshot.state.head_ref_oid,
        &snapshot.correction_head,
        &snapshot.target,
        snapshot.rebased,
    );
    match step {
        HeadStep::Keep => {}
        HeadStep::MovedAgain => {
            return Err("la tête de la PR a encore bougé pendant la passe de rebase".to_string());
        }
        HeadStep::Rebase => {
            let new_head = fetch_pr_head(
                &worktree,
                workspace_root,
                &snapshot.pr,
                &snapshot.state.head_ref_name,
                &snapshot.state.head_ref_oid,
            )?;
            return Ok(GateStep::Rebase {
                target: snapshot.target,
                new_head,
            });
        }
    }
    let cache = bare_cache_path(workspace_root, &snapshot.pr.owner, &snapshot.pr.repo);
    let settings = base_correction_settings(path_str(&cache)?, &snapshot.state.base_ref_name)?;
    let decision = merge_decision_for(
        &settings,
        |command| run_step(&worktree, command),
        |ms| thread::sleep(Duration::from_millis(ms)),
        || sensitive_files(&worktree, &snapshot.target),
        outcome.blocking_findings as usize,
    )?;
    Ok(GateStep::Decide(decision, snapshot.correction_head))
}

/// Ce que la porte décide : fusionner ou arrêter (`Decide`), ou rebaser la correction sur une tête de PR déplacée (`Rebase`, U18).
#[derive(Debug)]
enum GateStep {
    Decide(MergeDecision, String),
    Rebase { target: String, new_head: String },
}

/// Tête de la PR contre la cible de la correction (R-U18-6) : égale, elle reste ; déplacée avant toute rebase, elle est rebasée ;
/// déplacée après une rebase, elle arrête (FR-017).
#[derive(Debug, PartialEq, Eq)]
enum HeadStep {
    Keep,
    Rebase,
    MovedAgain,
}

fn head_step(pr_head: &str, target: &str, rebased: bool) -> HeadStep {
    if pr_head.eq_ignore_ascii_case(target) {
        HeadStep::Keep
    } else if rebased {
        HeadStep::MovedAgain
    } else {
        HeadStep::Rebase
    }
}

/// Les devs poussent leurs commits sur la PR : une tête égale à la correction n'est pas un mouvement externe.
fn gate_head_step(pr_head: &str, correction_head: &str, target: &str, rebased: bool) -> HeadStep {
    if pr_head.eq_ignore_ascii_case(correction_head) {
        HeadStep::Keep
    } else {
        head_step(pr_head, target, rebased)
    }
}

/// Récupère `refs/heads/<head_ref_name>` dans le cache bare sous `CACHE_LOCK` et vérifie que c'est la tête que GitHub annonce (R-U18-1).
fn fetch_pr_head(
    worktree: &Path,
    workspace_root: &Path,
    pr: &PrRef,
    head_ref_name: &str,
    gh_head: &str,
) -> Result<String, String> {
    validate_head_ref_name(worktree, head_ref_name)?;
    let cache = bare_cache_path(workspace_root, &pr.owner, &pr.repo);
    let scope = ["--git-dir", path_str(&cache)?];
    let refspec = format!("refs/heads/{head_ref_name}");
    let _guard = CACHE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    run_git_scoped(&scope, &["fetch", "origin", refspec.as_str()])?;
    let fetched = run_git_scoped(&scope, &["rev-parse", "--verify", "FETCH_HEAD^{commit}"])?;
    let fetched = fetched.trim();
    if !fetched.eq_ignore_ascii_case(gh_head) {
        return Err("la tête de la PR a changé pendant la récupération".to_string());
    }
    Ok(fetched.to_string())
}

/// Rebase de la correction sur `new_head` (R-U18-2) : `Ok(Ok(tête rebasée))`, ou `Ok(Err(conflit))` qui arrête la correction.
fn rebase_correction(
    dir: &Path,
    target: &str,
    new_head: &str,
) -> Result<Result<String, StopReason>, String> {
    let worktree = dir.join(CORRECTION_WORKTREE);
    match rebase_onto(&worktree, target, new_head)? {
        Ok(()) => Ok(Ok(git_stdout(&worktree, &["rev-parse", "HEAD"])?.trim().to_string())),
        Err(reason) => Ok(Err(reason)),
    }
}

/// Rejeu d'une correction déjà poussée : seule une PR `OPEN` ou `MERGED` à la tête de la correction est terminée sans porte.
fn sticky_merge_applies(state: &PrState, target: &str, correction_head: &str) -> bool {
    matches!(state.state.as_str(), "OPEN" | "MERGED")
        && merge_target(&state.head_ref_oid, target, correction_head) == MergeTarget::AlreadyMerged
}

/// Ce que la porte et la fusion comparent : la PR, la cible de la correction et sa tête.
struct MergeSnapshot {
    pr: PrRef,
    state: PrState,
    /// La tête rebasée si la correction a déjà été rebasée, sinon la révision relue (R-U18-5).
    target: String,
    /// Une rebase a déjà eu lieu : tout nouveau mouvement de tête arrête (R-U18-6).
    rebased: bool,
    correction_head: String,
}

fn read_merge_snapshot(dir: &Path) -> Result<MergeSnapshot, String> {
    let pr = read_pr_ref(dir).ok_or_else(|| "prRef absent de review.json".to_string())?;
    validate_pr_ref(&pr.owner, &pr.repo, pr.number)?;
    let record = read_correction_in(dir)?.ok_or_else(|| "Aucune correction pour cette review".to_string())?;
    let reviewed = reviewed_commit(dir)?;
    let state = fetch_pr_state(&pr)?;
    let correction_head = git_stdout(&dir.join(CORRECTION_WORKTREE), &["rev-parse", "HEAD"])?
        .trim()
        .to_string();
    let rebased = record.target_head.is_some();
    Ok(MergeSnapshot {
        pr,
        state,
        target: record.target_head.unwrap_or(reviewed),
        rebased,
        correction_head,
    })
}

/// Où en est la fusion, d'après les têtes de la PR, de la révision relue et de la correction (T032).
/// Une correction sans commit (tête = révision relue) reste `Push` : `AlreadyMerged` sauterait la porte.
#[derive(Debug, PartialEq, Eq)]
enum MergeTarget {
    AlreadyMerged,
    Push,
    Moved,
}

fn merge_target(pr_head: &str, reviewed: &str, correction_head: &str) -> MergeTarget {
    if !correction_head.eq_ignore_ascii_case(reviewed) && pr_head.eq_ignore_ascii_case(correction_head) {
        MergeTarget::AlreadyMerged
    } else if pr_head.eq_ignore_ascii_case(reviewed) {
        MergeTarget::Push
    } else {
        MergeTarget::Moved
    }
}

/// La correction relue sous verrou doit être celle que la porte a vérifiée (M2).
fn check_gated_head(gated: &str, locked: &str) -> Result<(), String> {
    if gated.eq_ignore_ascii_case(locked) {
        Ok(())
    } else {
        Err("la correction a changé pendant la porte".to_string())
    }
}

/// Fusion (FR-018) : pousse la correction sur la branche de la PR. `Err` est le motif d'arrêt.
/// Renvoie `true` seulement si ce passage a poussé ; une fusion déjà faite ne retraite pas les fils.
fn finish_merge(dir: &Path, snapshot: &MergeSnapshot, gated_head: &str) -> Result<bool, String> {
    check_gated_head(gated_head, &snapshot.correction_head)?;
    match merge_target(&snapshot.state.head_ref_oid, &snapshot.target, &snapshot.correction_head) {
        MergeTarget::AlreadyMerged
            if sticky_merge_applies(&snapshot.state, &snapshot.target, &snapshot.correction_head) =>
        {
            Ok(false)
        }
        MergeTarget::AlreadyMerged => Err("la PR n'est plus ouverte".to_string()),
        MergeTarget::Moved => Err("la tête de la PR a changé pendant la correction".to_string()),
        MergeTarget::Push => push_to_pr(dir, snapshot, gated_head).map(|()| true),
    }
}

fn push_to_pr(dir: &Path, snapshot: &MergeSnapshot, verified_sha: &str) -> Result<(), String> {
    if let Some(reason) = pr_pre_merge_stop(&snapshot.state) {
        return Err(reason);
    }
    let worktree = dir.join(CORRECTION_WORKTREE);
    validate_head_ref_name(&worktree, &snapshot.state.head_ref_name)?;
    push_fast_forward(&worktree, "origin", &snapshot.state.head_ref_name, verified_sha)
}

fn validate_head_ref_name(worktree: &Path, name: &str) -> Result<(), String> {
    if name.is_empty() || name.starts_with('-') {
        return Err(format!("nom de branche de la PR invalide : {name}"));
    }
    let output = Command::new("git")
        .arg("-C")
        .arg(worktree)
        .args(["check-ref-format", &format!("refs/heads/{name}")])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    ref_format_verdict(output.map(|output| output.status.success()), name)
}

/// Seul un refus de `check-ref-format` (sortie non nulle) désigne un nom invalide ; un échec de lancement reste une erreur git.
fn ref_format_verdict(spawned: std::io::Result<bool>, name: &str) -> Result<(), String> {
    match spawned {
        Ok(true) => Ok(()),
        Ok(false) => Err(format!("nom de branche de la PR invalide : {name}")),
        Err(err) => Err(format!("git introuvable : {err}")),
    }
}

/// Arguments du fast-forward : jamais de `--force`, `-f` ni de refspec `+` (FR-018).
/// Le refspec pousse le SHA vérifié par la porte, pas `HEAD`, qui peut bouger avant le push.
fn fast_forward_args(remote: &str, branch: &str, verified_sha: &str) -> [String; 3] {
    [
        "push".into(),
        remote.into(),
        format!("{verified_sha}:refs/heads/{branch}"),
    ]
}

fn push_fast_forward(
    worktree: &Path,
    remote: &str,
    branch: &str,
    verified_sha: &str,
) -> Result<(), String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(worktree)
        .args(fast_forward_args(remote, branch, verified_sha))
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("git introuvable : {err}"))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let detail = stderr
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    Err(format!(
        "Git a refusé le fast-forward ({})",
        if detail.is_empty() {
            "git a échoué sans message.".to_string()
        } else {
            detail
        }
    ))
}

/// Fusion poussée : traite les fils des constats corrigés (FR-021) et pose une alerte `blocage` par fil en
/// échec (FR-022). Le record reste `terminée` ; les alertes sont écrites avant d'être émises.
fn complete_merged_record(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    mut record: CorrectionRecord,
    pushed: bool,
    pr: &PrRef,
    emitters: &CorrectionEmitters,
) -> Result<CorrectionRecord, String> {
    let thread_alertes: Vec<Alerte> = if pushed {
        let published = validated_proposals(dir).unwrap_or_default();
        let mut failures = fill_comment_ids(&mut record.triage, |id| {
            published_comment_id(&published, id)
        });
        failures.extend(resolve_corrected_threads(pr, &record.triage, &record.rejected));
        failures
            .iter()
            .map(|failure| thread_blocage(failure, orchestrator_name(workspace_id, review_id, dir)))
            .collect()
    } else {
        Vec::new()
    };
    record.alertes.extend(thread_alertes.iter().cloned());
    record.merge_outcome = Some(MergeOutcome {
        result: MergeResult::Merged,
        reason: None,
    });
    let record = complete_record(dir, record, emitters.updated)?;
    for alerte in &thread_alertes {
        log_emit_failure("alerte de blocage", (emitters.alert)(alerte));
    }
    Ok(record)
}

/// Renseigne le `comment_id` des constats corrigés et écartés depuis les publications : la correction peut démarrer
/// avant qu'elles n'existent. Un constat corrigé sans commentaire retrouvé lève un blocage au lieu d'être ignoré ;
/// un écarté non publié est simplement ignoré (il n'a pas de fil à résoudre).
fn fill_comment_ids(
    triage: &mut [Constat],
    published: impl Fn(&str) -> Option<String>,
) -> Vec<ThreadFailure> {
    let mut failures = Vec::new();
    for constat in triage.iter_mut().filter(|constat| {
        matches!(constat.status, ConstatStatus::Fixed | ConstatStatus::Rejected)
            && constat.comment_id.is_none()
    }) {
        match published(&constat.id) {
            Some(comment_id) => constat.comment_id = Some(comment_id),
            None if constat.status == ConstatStatus::Fixed => failures.push(ThreadFailure {
                constat_id: constat.id.clone(),
                path: constat.path.clone(),
                line: constat.line,
                step: ThreadStep::Lookup,
                reason: "commentaire introuvable dans les publications de la review".to_string(),
            }),
            None => {}
        }
    }
    failures
}

/// Renseigne les `comment_id` manquants depuis les publications déjà faites : la réponse du dev et la revue de contrôle
/// doivent trouver le fil avant la fusion. Un échec n'est pas remonté ici, la fusion le signale (`complete_merged_record`).
fn fill_published_comment_ids(triage: &mut [Constat], published: &[Proposal]) {
    fill_comment_ids(triage, |id| published_comment_id(published, id));
}

fn published_comment_id(published: &[Proposal], constat_id: &str) -> Option<String> {
    published
        .iter()
        .find(|proposal| proposal.id == constat_id)
        .and_then(|proposal| proposal.comment_id.clone())
}

/// Triage lu au contrôle : un constat corrigé peut avoir été enregistré avant sa publication, son `comment_id` est alors comblé ici.
fn triage_for_resolution(triage: &[Constat], published: &[Proposal]) -> Vec<Constat> {
    let mut triage = triage.to_vec();
    fill_published_comment_ids(&mut triage, published);
    triage
}

/// Fils des constats écartés, avec le `comment_id` publié : la réponse est posée dès le dispatch, sans attendre la fusion.
fn rejected_dispatch_targets(
    triage: &[Constat],
    rejected: &[ConstatEcarte],
    published: &[Proposal],
) -> Vec<ThreadTarget> {
    let mut triage = triage.to_vec();
    fill_published_comment_ids(&mut triage, published);
    rejected_threads(&triage, rejected)
}

/// Alerte `blocage` d'un fil resté ouvert (FR-022) : fusion, ou décision impossible au push.
fn thread_blocage(failure: &ThreadFailure, agent: Option<String>) -> Alerte {
    Alerte {
        kind: AlerteKind::Blocage,
        message: failure.message(),
        agent,
        question: None,
        options: Vec::new(),
        reponse: None,
        id: None,
        occurrence: Some(nouvelle_occurrence()),
    }
}

/// Passe le record à `terminée` (fusion faite, ou rien à corriger), puis émet `updated`.
fn complete_record(
    dir: &Path,
    mut record: CorrectionRecord,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    if !record.state.can_move_to(CorrectionState::Done) {
        return Err("passage à terminée refusé : la correction n'est pas en cours".to_string());
    }
    record.state = CorrectionState::Done;
    record.updated_at = now_ms();
    write_correction_record(dir, &record)?;
    log_emit_failure("correction", emit_updated(&record));
    Ok(record)
}

/// Décision à partir des étapes injectées : `verify` (build, puis tests), zones sensibles, constats.
fn merge_decision_for(
    settings: &CorrectionSettings,
    run: impl Fn(&str) -> StepOutcome,
    pause: impl Fn(u64),
    sensitive: impl FnOnce() -> Result<Vec<String>, String>,
    blocking_findings: usize,
) -> Result<MergeDecision, String> {
    let verification = verify(settings, run, pause);
    let sensitive_files = sensitive()?;
    Ok(should_merge(&MergeGate {
        build: verification.build,
        tests: verification.tests,
        sensitive_files,
        blocking_findings,
    }))
}

fn stop_phrase(reason: &StopReason) -> String {
    match reason {
        StopReason::BuildRed => "le build de la correction est rouge".to_string(),
        StopReason::TestsNotGreen => {
            "les tests de la correction ne sont pas verts ou aucune commande de test n'est détectée"
                .to_string()
        }
        StopReason::SensitiveZone(files) => {
            format!("la correction touche des fichiers sensibles ({})", files.join(", "))
        }
        StopReason::BlockingRemaining(count) => {
            format!("{count} constat(s) à corriger restent après la correction")
        }
        StopReason::RebaseConflict(sha) => {
            format!("la rebase sur la tête {sha} entre en conflit")
        }
    }
}

fn refused(record: &mut CorrectionRecord, reason: &StopReason) -> String {
    let message = stop_phrase(reason);
    record.merge_outcome = Some(MergeOutcome {
        result: MergeResult::Refused,
        reason: Some(message.clone()),
    });
    message
}

/// Le record attend encore la porte : `en cours` avec exactement cette issue de revue de contrôle.
fn is_still_gated(record: &CorrectionRecord, outcome: &ControlReviewOutcome) -> bool {
    record.state == CorrectionState::Running
        && record.control_review.as_ref().and_then(|control| control.outcome.as_ref()) == Some(outcome)
}

/// Applique la décision de la porte, seulement si le record est toujours `en cours` avec cette même issue.
/// `Merge` pousse la correction vérifiée (`gated_head`) puis passe le record à `terminée` ; un refus arrête la correction,
/// sauf un constat bloquant au premier cycle : la correction est relancée sur le cycle suivant (FR-032).
/// `Rebase` rebase la correction sur la tête de PR déplacée, puis relance la revue de contrôle sur la tête rebasée (U18) ;
/// un conflit arrête la correction sans rien pousser.
fn apply_control_gate_decision(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    outcome: &ControlReviewOutcome,
    decision: Result<GateStep, String>,
    emitters: &CorrectionEmitters,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        if !is_still_gated(&record, outcome) {
            return Ok(record);
        }
        let motif = match decision {
            Ok(GateStep::Decide(MergeDecision::Merge, gated_head)) => {
                match read_merge_snapshot(dir).and_then(|snapshot| {
                    finish_merge(dir, &snapshot, &gated_head).map(|pushed| (snapshot.pr, pushed))
                }) {
                    Ok((pr, pushed)) => {
                        return complete_merged_record(
                            dir,
                            workspace_id,
                            review_id,
                            record,
                            pushed,
                            &pr,
                            emitters,
                        );
                    }
                    Err(motif) => {
                        record.merge_outcome = Some(MergeOutcome {
                            result: MergeResult::Failed,
                            reason: Some(motif.clone()),
                        });
                        motif
                    }
                }
            }
            Ok(GateStep::Decide(MergeDecision::Stop(StopReason::BlockingRemaining(_)), _))
                if record.cycles < CYCLE_LIMIT =>
            {
                return relaunch_correction_cycle(dir, workspace_id, review_id, record, emitters);
            }
            Ok(GateStep::Decide(MergeDecision::Stop(reason @ StopReason::BlockingRemaining(_)), _))
                if record.cycles >= CYCLE_LIMIT =>
            {
                match orchestrator_name(workspace_id, review_id, dir) {
                    Some(agent) => {
                        return ask_cycle_extension(dir, workspace_id, review_id, record, &agent, emitters);
                    }
                    None => refused(&mut record, &reason),
                }
            }
            Ok(GateStep::Decide(MergeDecision::Stop(reason), _)) => refused(&mut record, &reason),
            Ok(GateStep::Rebase { target, new_head }) => {
                match rebase_correction(dir, &target, &new_head) {
                    Ok(Ok(rebased_head)) => {
                        record.target_head = Some(new_head);
                        let hooks = ControlReviewHooks {
                            retry_delay_ms: emitters.retry_delay_ms,
                            emit_control: emitters.control,
                            emit_alert: emitters.alert,
                        };
                        let mut emit_updated = |record: &CorrectionRecord| (emitters.updated)(record);
                        let launched = start_control_review(
                            dir,
                            workspace_id,
                            review_id,
                            &mut record,
                            &rebased_head,
                            &hooks,
                            &mut emit_updated,
                        );
                        return launched.map(|()| record);
                    }
                    Ok(Err(reason)) => stop_phrase(&reason),
                    Err(err) => err,
                }
            }
            Err(err) => err,
        };
        stop_with_blocage(
            dir,
            &mut record,
            format!("Arrêt avant fusion : {motif}."),
            orchestrator_name(workspace_id, review_id, dir),
            emitters.updated,
            emitters.alert,
        )?;
        Ok(record)
    })?
}

/// Importe dans le triage les constats de la dernière revue de contrôle, identifiés par leur passage (`-r<n>`) pour
/// ne pas heurter ceux de la revue source. Un identifiant déjà présent n'est pas réimporté (relance idempotente).
/// Un constat au même fichier et à la même ligne qu'un constat connu le rouvre au lieu de le doubler : le fil du
/// contrôle va dans `duplicate_comment_ids`, résolu avec lui au merge.
/// Renvoie `true` si le triage a changé : les tâches du cycle précédent ne valent alors plus rien.
fn import_control_constats(
    dir: &Path,
    review_id: &str,
    record: &mut CorrectionRecord,
) -> Result<bool, String> {
    let runs = record.control_runs;
    let control = control_folder(dir, &control_review_id(review_id, runs));
    let mut changed = false;
    for mut constat in constats_from_review(&control)? {
        constat.id = format!("{}-r{runs}", constat.id);
        if record.triage.iter().any(|known| known.id == constat.id) {
            continue;
        }
        let same_line = record
            .triage
            .iter()
            .position(|known| known.path == constat.path && known.line == constat.line);
        match same_line {
            Some(index) => {
                let known = &mut record.triage[index];
                if let Some(thread) = constat.comment_id.take() {
                    if known.comment_id.as_ref() != Some(&thread)
                        && !known.duplicate_comment_ids.contains(&thread)
                    {
                        known.duplicate_comment_ids.push(thread);
                    }
                }
                known.status = ConstatStatus::ToProcess;
                known.reponse = None;
                known.severity = constat.severity;
            }
            None => record.triage.push(constat),
        }
        changed = true;
    }
    Ok(changed)
}

/// Repasse les constats en échec à trier : un échec ne doit pas rester sans nouvelle tentative quand la PR bloque
/// encore. Renvoie `true` si au moins un constat a été repris.
fn recycle_failed_constats(record: &mut CorrectionRecord) -> bool {
    let mut changed = false;
    for constat in record
        .triage
        .iter_mut()
        .filter(|constat| constat.status == ConstatStatus::Failed)
    {
        constat.status = ConstatStatus::ToProcess;
        changed = true;
    }
    changed
}

/// Relance le cycle suivant après un constat bloquant restant (FR-032) : le record repasse `en attente`,
/// le plan du triage vise la revue de contrôle, et le front le rapporte `started` comme un premier cycle.
/// Rien n'est poussé ni alerté ici.
fn relaunch_correction_cycle(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    mut record: CorrectionRecord,
    emitters: &CorrectionEmitters,
) -> Result<CorrectionRecord, String> {
    let plan = prepare_cycle(dir, workspace_id, review_id, &mut record)?;
    if !record.state.can_move_to(CorrectionState::Pending) {
        return Err("relance refusée : la correction n'est pas en cours".to_string());
    }
    record.state = CorrectionState::Pending;
    record.updated_at = now_ms();
    write_correction_record(dir, &record)?;
    log_emit_failure("correction", (emitters.updated)(&record));
    (emitters.dispatch)(&plan)?;
    Ok(record)
}

/// Prépare le cycle suivant : triage importé de la revue de contrôle, tâches remises à zéro si le triage a changé,
/// plan et briefs écrits. Le record n'est ni écrit ni émis ici.
fn prepare_cycle(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    record: &mut CorrectionRecord,
) -> Result<DispatchPlan, String> {
    let recycled = recycle_failed_constats(record);
    let imported = import_control_constats(dir, review_id, record)?;
    if recycled || imported {
        record.tasks.clear();
    }
    let plan = dispatch_plan_for(dir, workspace_id, review_id, record);
    validate_dispatch_plan(&plan.agents)?;
    ensure_cycle_briefs(dir, workspace_id, review_id, record)?;
    Ok(plan)
}

/// Constat bloquant après la limite de deux cycles : avant tout arrêt, l'utilisateur décide d'un cycle de plus (FR-032).
/// Le triage et les briefs sont préparés d'abord, pour que l'orchestrateur reçoive la réponse à jour.
fn ask_cycle_extension(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    mut record: CorrectionRecord,
    agent: &str,
    emitters: &CorrectionEmitters,
) -> Result<CorrectionRecord, String> {
    prepare_cycle(dir, workspace_id, review_id, &mut record)?;
    let alerte = raise_decision(&mut record, cycle_extension_request(None), agent, now_ms())?;
    write_correction_record(dir, &record)?;
    log_emit_failure("correction", (emitters.updated)(&record));
    log_emit_failure("alerte de décision", (emitters.alert)(&alerte));
    Ok(record)
}

/// Question d'extension : `choix` est la réponse qui exige un cycle de plus, quand elle vient d'une décision en cours.
fn cycle_extension_request(choix: Option<&str>) -> DecisionRequest {
    let (question, explication, libelle) = match choix {
        None => (
            "Limite de deux cycles atteinte : lancer un cycle de plus ?".to_string(),
            "Un constat bloquant reste après deux cycles. Sans accord, la correction s'arrête.".to_string(),
            "Oui, un cycle de plus".to_string(),
        ),
        Some(choix) => (
            format!("Limite de deux cycles atteinte : lancer un cycle de plus pour appliquer « {choix} » ?"),
            format!("La réponse « {choix} » demande un cycle de plus. Sans accord, la correction s'arrête."),
            format!("Oui, un cycle de plus pour appliquer « {choix} »"),
        ),
    };
    DecisionRequest {
        question,
        explication,
        options: vec![
            AlerteOption {
                id: OPTION_PROLONGER.into(),
                libelle,
            },
            AlerteOption {
                id: OPTION_ARRETER.into(),
                libelle: "Arrêter la correction".into(),
            },
        ],
    }
}

/// Enregistre l'échec de la revue de contrôle relevé par le front (orchestrateur absent, relance épuisée) :
/// la correction s'arrête sur un blocage nommant l'orchestrateur (FR-025, FR-034, FR-035).
fn report_control_review_failure_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    motif: String,
    occurrence: Option<String>,
    emit_alert: &dyn Fn(&Alerte) -> Result<(), String>,
    mut emit_updated: impl FnMut(&CorrectionRecord) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let pending = record.state == CorrectionState::Running
            && record
                .control_review
                .as_ref()
                .is_some_and(|control| control.status == ControlReviewStatus::Pending);
        if !pending {
            return Err("Aucune revue de contrôle en attente".to_string());
        }
        stop_control_review(
            dir,
            workspace_id,
            review_id,
            &mut record,
            motif,
            Some(occurrence.unwrap_or_default()),
            emit_alert,
            &mut emit_updated,
        )?;
        Ok(record)
    })?
}

/// Nombre de constats bloquants de la revue de contrôle (`<source>-control-<cycle>`), lu depuis ses commentaires.
fn control_blocking_count(dir: &Path, control_review_id: &str) -> Result<u32, String> {
    crate::review_comments::blocking_comment_count(&control_folder(dir, control_review_id))
}

/// Blocage déclaré par le reviewer de contrôle quand il ne peut pas relire la correction : il l'écrit dans son dossier.
const CONTROL_BLOCAGE_FILE: &str = "blocage.json";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlBlocage {
    pub motif: String,
    /// Horodatage ISO 8601 du blocage ; absent dans l'ancienne forme (chaîne vide).
    #[serde(default)]
    pub occurrence: String,
}

/// Blocage de la revue de contrôle, s'il y en a un. Sans fichier, la revue a relu la correction.
fn control_block_motif(dir: &Path, control_review_id: &str) -> Result<Option<ControlBlocage>, String> {
    let path = control_folder(dir, control_review_id).join(CONTROL_BLOCAGE_FILE);
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("lecture de {} impossible : {err}", path.display())),
    };
    let blocage: ControlBlocage =
        serde_json::from_str(&raw).map_err(|err| format!("{} invalide : {err}", path.display()))?;
    Ok(Some(blocage))
}

/// Résultat de la suite de tests, déposé par le testeur dans son dossier de statut (`status/<nom>/`).
const TEST_RESULT_FILE: &str = "test-result.json";

/// Issue de la suite de tests : seul `reussi` est un succès, `non_execute` n'en est pas un.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TestEtat {
    Reussi,
    Echec,
    NonExecute,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestResult {
    pub etat: TestEtat,
    pub commande: Option<String>,
    pub motif: Option<String>,
}

/// Résultat de test du testeur, s'il en a déposé un. Un fichier malformé est une erreur, jamais un succès.
fn read_test_result_in(
    dir: &Path,
    review_id: &str,
    person_id: &str,
) -> Result<Option<TestResult>, String> {
    if !is_valid_id(person_id) {
        return Err("personId invalide".to_string());
    }
    let Some(record) = read_correction_in(dir)? else {
        return Ok(None);
    };
    read_test_result_at(&cycle_folder(dir, review_id, &record), person_id)
}

/// Résultat de test déposé dans le dossier de statut du cycle `folder`.
fn read_test_result_at(folder: &Path, person_id: &str) -> Result<Option<TestResult>, String> {
    if !is_valid_id(person_id) {
        return Err("personId invalide".to_string());
    }
    let path = folder.join("status").join(person_id).join(TEST_RESULT_FILE);
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(format!("lecture de {} impossible : {err}", path.display())),
    };
    let result: TestResult =
        serde_json::from_str(&raw).map_err(|err| format!("{} invalide : {err}", path.display()))?;
    let motif_renseigne = result
        .motif
        .as_deref()
        .is_some_and(|motif| !motif.trim().is_empty());
    match result.etat {
        TestEtat::Reussi if result.motif.is_some() => {
            Err("test-result.json : motif interdit pour reussi".to_string())
        }
        TestEtat::Echec | TestEtat::NonExecute if !motif_renseigne => {
            Err("test-result.json : motif obligatoire pour echec et non_execute".to_string())
        }
        _ => Ok(Some(result)),
    }
}

/// Vrai si un test bloque le verdict. Pour chaque testeur, seul son résultat le plus récent (tous cycles confondus) compte :
/// il doit être `reussi`. Un fichier illisible ou invalide bloque ; un testeur sans fichier ne bloque rien.
fn test_failures_block_verdict_in(dir: &Path, review_id: &str) -> Result<bool, String> {
    let runs = read_correction_in(dir)?.map_or(0, |record| record.control_runs);
    let mut blocking: HashMap<String, bool> = HashMap::new();
    for n in 0..=runs {
        let folder = if n == 0 {
            dir.to_path_buf()
        } else {
            control_folder(dir, &control_review_id(review_id, n))
        };
        let status = folder.join("status");
        let entries = match fs::read_dir(&status) {
            Ok(entries) => entries,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => continue,
            Err(err) => return Err(format!("lecture de {} impossible : {err}", status.display())),
        };
        for entry in entries {
            let entry = entry.map_err(|err| format!("lecture de {} impossible : {err}", status.display()))?;
            let person_dir = entry.path();
            let file_type = entry
                .file_type()
                .map_err(|err| format!("lecture de {} impossible : {err}", person_dir.display()))?;
            if !file_type.is_dir() {
                continue;
            }
            let result_path = person_dir.join(TEST_RESULT_FILE);
            let deposited = result_path
                .try_exists()
                .map_err(|err| format!("lecture de {} impossible : {err}", result_path.display()))?;
            if !deposited {
                continue;
            }
            let person_id = entry.file_name().to_string_lossy().into_owned();
            let blocks = match read_test_result_at(&folder, &person_id) {
                Ok(Some(result)) => !matches!(result.etat, TestEtat::Reussi),
                Ok(None) => continue,
                Err(_) => true,
            };
            blocking.insert(person_id, blocks);
        }
    }
    Ok(blocking.values().any(|blocks| *blocks))
}

/// Fils à vérifier, écrits par Swarmify dans le dossier de contrôle au lancement (FR-021).
const FILS_A_VERIFIER_FILE: &str = "fils-a-verifier.json";
/// Verdict par fil du reviewer de contrôle (FR-021).
const FILS_VERDICT_FILE: &str = "fils.json";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FilAVerifier {
    pub constat_id: String,
    pub path: String,
    pub line: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reponse: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct FilsAVerifier {
    pub fils: Vec<FilAVerifier>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FilVerdict {
    constat_id: String,
    corrige: bool,
    motif: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FilsVerdicts {
    fils: Vec<FilVerdict>,
}

/// Un fil à vérifier par constat corrigé qui a un fil publié.
fn fils_a_verifier(triage: &[Constat]) -> FilsAVerifier {
    let fils = triage
        .iter()
        .filter(|constat| constat.status == ConstatStatus::Fixed && constat.comment_id.is_some())
        .map(|constat| FilAVerifier {
            constat_id: constat.id.clone(),
            path: constat.path.clone(),
            line: constat.line,
            reponse: constat.reponse.clone(),
        })
        .collect();
    FilsAVerifier { fils }
}

/// Constats que le reviewer de contrôle a marqués corrigés dans `fils.json`. Un fichier absent ne valide rien ;
/// un fichier invalide est une erreur, qui ne valide rien non plus.
fn read_validated_constats(control: &Path) -> Result<Vec<String>, String> {
    let path = control.join(FILS_VERDICT_FILE);
    let raw = match fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(err.to_string()),
    };
    let verdicts: FilsVerdicts = serde_json::from_str(&raw)
        .map_err(|err| format!("{FILS_VERDICT_FILE} invalide : {err}"))?;
    Ok(verdicts
        .fils
        .into_iter()
        .filter(|fil| fil.corrige)
        .map(|fil| fil.constat_id)
        .collect())
}

/// Demande de décision d'un agent, validée depuis son fichier de résultat (research.md section 8).
#[derive(Debug, PartialEq, Eq, Serialize)]
pub(crate) struct DecisionRequest {
    pub question: String,
    pub explication: String,
    pub options: Vec<AlerteOption>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DecisionBlock {
    question: String,
    explication: String,
    options: Vec<DecisionOptionBlock>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DecisionOptionBlock {
    id: String,
    libelle: String,
}

fn validate_decision_block(block: DecisionBlock) -> Result<DecisionRequest, String> {
    let question = block.question.trim();
    if question.is_empty() {
        return Err("bloc de décision invalide : question vide".to_string());
    }
    if block.options.len() < 2 {
        return Err("bloc de décision invalide : au moins deux options attendues".to_string());
    }
    let mut ids = HashSet::new();
    let mut options = Vec::new();
    for option in block.options {
        let id = option.id.trim();
        let libelle = option.libelle.trim();
        if id.is_empty() || libelle.is_empty() {
            return Err("bloc de décision invalide : option sans id ou sans libellé".to_string());
        }
        // Réservés aux décisions ouvertes par Swarmify : « arrêter » arrête la correction, « prolonger » accorde un cycle.
        if id == OPTION_ARRETER || id == OPTION_PROLONGER {
            return Err(format!("bloc de décision invalide : id réservé à Swarmify : {id}"));
        }
        if !ids.insert(id.to_string()) {
            return Err(format!(
                "bloc de décision invalide : id d'option en double : {id}"
            ));
        }
        options.push(AlerteOption {
            id: id.into(),
            libelle: libelle.into(),
        });
    }
    Ok(DecisionRequest {
        question: question.into(),
        explication: block.explication.trim().into(),
        options,
    })
}

/// Ouvre une alerte `decision` sur une correction `en cours` ; la tâche reste `en cours` (FR-026).
pub(crate) fn raise_decision(
    record: &mut CorrectionRecord,
    request: DecisionRequest,
    agent: &str,
    now: u64,
) -> Result<Alerte, String> {
    if record.state != CorrectionState::Running {
        return Err("décision refusée : la correction n'est pas en cours".to_string());
    }
    if !is_valid_reviewer_name(agent) {
        return Err(format!("nom d'agent invalide : {agent}"));
    }
    if record
        .alertes
        .iter()
        .any(|alerte| alerte.kind == AlerteKind::Decision && alerte.reponse.is_none())
    {
        return Err("décision refusée : une décision attend déjà une réponse".to_string());
    }
    let alerte = decision_alerte(request, agent, now, record.alertes.len());
    record.state = CorrectionState::Alert;
    record.updated_at = now;
    record.alertes.push(alerte.clone());
    Ok(alerte)
}

/// Alerte `decision` posée par `agent`, identifiée par l'instant et son rang dans le record.
fn decision_alerte(request: DecisionRequest, agent: &str, now: u64, index: usize) -> Alerte {
    let message = if request.explication.is_empty() {
        request.question.clone()
    } else {
        request.explication.clone()
    };
    Alerte {
        kind: AlerteKind::Decision,
        message,
        agent: Some(agent.into()),
        question: Some(request.question),
        options: request.options,
        reponse: None,
        id: Some(format!("decision-{now}-{index}")),
        occurrence: None,
    }
}

/// Ouvre la décision levée par l'agent sur une de ses tâches `en cours` ; la tâche reste `en cours` (FR-026).
pub(crate) fn open_task_decision(
    record: &mut CorrectionRecord,
    task_id: &str,
    request: DecisionRequest,
    agent: &str,
    now: u64,
) -> Result<Alerte, String> {
    let task = record
        .tasks
        .iter()
        .find(|task| task.id == task_id)
        .ok_or_else(|| format!("tâche inconnue : {task_id}"))?;
    if task.state != TaskState::Running {
        return Err(format!("décision refusée : la tâche n'est pas en cours : {task_id}"));
    }
    if task.agent != agent {
        return Err(format!("décision refusée : la tâche n'appartient pas à {agent}"));
    }
    raise_decision(record, request, agent, now)
}

/// Persiste l'alerte `decision` d'une tâche sous le verrou de la PR, puis émet le record et l'alerte.
fn raise_task_decision_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    task_id: &str,
    request: DecisionRequest,
    agent: &str,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_alert: impl FnOnce(&Alerte) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let alerte = open_task_decision(&mut record, task_id, request, agent, now_ms())?;
        write_correction_record(dir, &record)?;
        log_emit_failure("correction", emit_updated(&record));
        log_emit_failure("alerte de décision", emit_alert(&alerte));
        Ok(record)
    })?
}

/// Enregistre le choix sur l'alerte `decision` ouverte et repasse la correction en `pending` (T057) :
/// la relance passe par le plan de dispatch. Renvoie l'agent décideur et la section de brief à ajouter.
pub(crate) fn apply_decision_answer(
    record: &mut CorrectionRecord,
    alerte_id: &str,
    option_id: &str,
    now: u64,
) -> Result<(Option<String>, String), String> {
    if record.state != CorrectionState::Alert {
        return Err("réponse refusée : la correction n'est pas en alerte".to_string());
    }
    let alerte = record
        .alertes
        .iter_mut()
        .find(|alerte| alerte.kind == AlerteKind::Decision && alerte.reponse.is_none())
        .ok_or_else(|| "réponse refusée : aucune décision ouverte".to_string())?;
    if alerte.id.as_deref() != Some(alerte_id) {
        return Err("réponse refusée : cette décision n'est plus ouverte".to_string());
    }
    let option = alerte
        .options
        .iter()
        .find(|option| option.id == option_id)
        .ok_or_else(|| format!("option inconnue : {option_id}"))?;
    let section = format!(
        "\n## Décision de l'utilisateur\nQuestion : {}\nChoix : {}\n",
        alerte.question.as_deref().unwrap_or(alerte.message.as_str()),
        option.libelle
    );
    let agent = alerte.agent.clone();
    let libelle = option.libelle.clone();
    alerte.reponse = Some(option_id.into());
    record.updated_at = now;
    if option_id == OPTION_ARRETER {
        record.state = CorrectionState::Stopped;
        record.alertes.push(Alerte {
            kind: AlerteKind::Blocage,
            message: "Correction arrêtée sur décision de l'utilisateur : les fils restés ouverts sont à traiter à la main.".into(),
            agent: None,
            question: None,
            options: Vec::new(),
            reponse: None,
            id: None,
            occurrence: Some(nouvelle_occurrence()),
        });
    } else if option_id != OPTION_PROLONGER && record.cycles >= CYCLE_LIMIT {
        // Au-delà de la limite, une réponse qui relance attend d'abord l'accord de l'utilisateur (FR-032).
        let index = record.alertes.len();
        let extension = decision_alerte(cycle_extension_request(Some(&libelle)), "orchestrateur", now, index);
        record.alertes.push(extension);
    } else {
        record.state = CorrectionState::Pending;
        record.relance_decision = true;
    }
    Ok((agent, section))
}

/// Brief de l'agent décideur, dans le dossier `briefs/` du plan (l'orchestrateur à défaut).
fn decision_brief_path(plan: &DispatchPlan, agent: Option<&str>) -> Result<PathBuf, String> {
    let name = agent.unwrap_or("orchestrateur");
    if !is_valid_reviewer_name(name) {
        return Err(format!("nom d'agent invalide : {name}"));
    }
    let orchestrator = plan
        .agents
        .iter()
        .find(|agent| agent.role == AgentRole::Orchestrateur)
        .ok_or_else(|| "plan sans orchestrateur".to_string())?;
    Ok(Path::new(&orchestrator.brief).with_file_name(format!("{name}.md")))
}

/// Enregistre la réponse sous le verrou de la PR, ajoute le choix au brief de l'agent décideur,
/// puis émet le plan de relance et le record (T057).
pub(crate) fn answer_decision_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    alerte_id: &str,
    option_id: &str,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
    emit_dispatch: impl FnOnce(&DispatchPlan) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        let original_record = fs::read_to_string(dir.join(CORRECTION_FILE))
            .map_err(|err| format!("correction.json illisible : {err}"))?;
        let (agent, section) = apply_decision_answer(&mut record, alerte_id, option_id, now_ms())?;
        // Hors relance (arrêt ou question d'extension), rien n'est lancé : le record seul est enregistré et émis.
        if record.state != CorrectionState::Pending {
            write_correction_record(dir, &record)?;
            log_emit_failure("correction", emit_updated(&record));
            return Ok(record);
        }
        let plan = dispatch_plan_for(dir, workspace_id, review_id, &record);
        validate_dispatch_plan(&plan.agents)?;
        let brief = decision_brief_path(&plan, agent.as_deref())?;
        let original = fs::read_to_string(&brief)
            .map_err(|err| format!("brief de l'agent illisible : {err}"))?;
        write_atomic(&brief, &format!("{original}{section}"))?;
        if let Err(err) = write_correction_record(dir, &record) {
            restore_brief(&brief, &original);
            return Err(err);
        }
        if let Err(err) = emit_dispatch(&plan) {
            restore_brief(&brief, &original);
            if let Err(restore) = write_atomic(&dir.join(CORRECTION_FILE), &original_record) {
                eprintln!("correction non restaurée {} : {restore}", dir.display());
            }
            return Err(err);
        }
        log_emit_failure("correction", emit_updated(&record));
        Ok(record)
    })?
}

/// Remet le brief de l'agent décideur dans son état d'avant la réponse.
fn restore_brief(brief: &Path, original: &str) {
    if let Err(restore) = write_atomic(brief, original) {
        eprintln!("brief non restauré {} : {restore}", brief.display());
    }
}

/// Acquitte une alerte de correction : sa clé sort du décompte, rien n'est supprimé.
pub(crate) fn acknowledge_alert_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    cle: &str,
    emit_updated: impl FnOnce(&CorrectionRecord) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    if cle.trim().is_empty() {
        return Err("clé d'alerte vide".into());
    }
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        if !record.alertes_acquittees.iter().any(|acquittee| acquittee == cle) {
            record.alertes_acquittees.push(cle.into());
            write_correction_record(dir, &record)?;
            log_emit_failure("correction", emit_updated(&record));
        }
        Ok(record)
    })?
}

fn read_correction_in(dir: &Path) -> Result<Option<CorrectionRecord>, String> {
    if !dir.join(CORRECTION_FILE).is_file() {
        return Ok(None);
    }
    read_correction_record(dir).map(Some)
}

/// Au démarrage, aucun processus ne tient de correction : chaque `en cours` ou `en attente`
/// devient `interrompue` (FR-025).
/// Chaque échec est journalisé sans bloquer le démarrage ni les autres reviews.
pub(crate) fn interrupt_running_corrections(workspaces_root: &Path) {
    let Ok(workspaces) = fs::read_dir(workspaces_root) else {
        return;
    };
    for workspace in workspaces.flatten() {
        let Ok(reviews) = fs::read_dir(workspace.path().join("reviews")) else {
            continue;
        };
        for review in reviews.flatten() {
            let dir = review.path();
            if let Err(err) = interrupt_running_in(&dir) {
                eprintln!("correction non interrompue {} : {err}", dir.display());
            }
        }
    }
}

fn interrupt_running_in(dir: &Path) -> Result<(), String> {
    let Some(mut record) = read_correction_in(dir)? else {
        return Ok(());
    };
    if !matches!(record.state, CorrectionState::Running | CorrectionState::Pending) {
        return Ok(());
    }
    record.state = CorrectionState::Interrupted;
    record.updated_at = now_ms();
    record.alertes.push(Alerte {
        kind: AlerteKind::Blocage,
        message: INTERRUPTED_MESSAGE.into(),
        agent: Some("orchestrateur".into()),
        question: None,
        options: Vec::new(),
        reponse: None,
        id: None,
        occurrence: Some(nouvelle_occurrence()),
    });
    write_correction_record(dir, &record)
}

fn resume_correction_with(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
    hooks: &ControlReviewHooks,
    emit_updated: &mut impl FnMut(&CorrectionRecord) -> Result<(), String>,
    emit: impl FnOnce(&DispatchPlan) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<CorrectionRecord, String> {
        let mut record = read_correction_in(dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        check_resume(&record, &record.alertes)?;
        let awaiting_control = record.control_review.as_ref().is_some_and(|control| {
            control.status == ControlReviewStatus::Pending && control.outcome.is_none()
        });
        if awaiting_control {
            return relaunch_pending_control_review(
                dir,
                workspace_id,
                review_id,
                record,
                hooks,
                emit_updated,
            );
        }
        let plan = dispatch_plan_for(dir, workspace_id, review_id, &record);
        validate_dispatch_plan(&plan.agents)?;
        ensure_cycle_briefs(dir, workspace_id, review_id, &record)?;
        if record.state != CorrectionState::Pending {
            record.state = CorrectionState::Pending;
            record.updated_at = now_ms();
            write_correction_record(dir, &record)?;
        }
        if let Err(err) = emit(&plan) {
            // La reprise a déjà écrit `en attente` : l'échec d'émission arrête la correction sur un blocage nommant l'orchestrateur.
            let lead = orchestrator_name(workspace_id, review_id, dir);
            stop_with_blocage(
                dir,
                &mut record,
                format!("Reprise impossible : {err}"),
                lead,
                |updated| emit_updated(updated),
                |alerte| (hooks.emit_alert)(alerte),
            )?;
            return Ok(record);
        }
        if record
            .alertes
            .iter()
            .any(|alerte| alerte.kind == AlerteKind::Blocage)
        {
            record
                .alertes
                .retain(|alerte| alerte.kind != AlerteKind::Blocage);
            record.updated_at = now_ms();
            write_correction_record(dir, &record)?;
        }
        Ok(record)
    })?
}

/// Reprise d'une passe de contrôle `en attente` sans verdict (FR-031) : la passe est relancée sur sa tête persistée,
/// sans plan de dev et sans consommer de cycle. L'alerte `blocage` de l'interruption est retirée avant la relance.
fn relaunch_pending_control_review(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    mut record: CorrectionRecord,
    hooks: &ControlReviewHooks,
    emit_updated: &mut impl FnMut(&CorrectionRecord) -> Result<(), String>,
) -> Result<CorrectionRecord, String> {
    let head = match record
        .control_review
        .as_ref()
        .and_then(|control| control.head_sha.clone())
    {
        Some(head) => head,
        None => last_task_commit(&record)?,
    };
    let previous = record.clone();
    if record.state != CorrectionState::Pending {
        if !record.state.can_move_to(CorrectionState::Pending) {
            return Err(
                "relance de contrôle refusée : la correction ne peut pas être remise en attente"
                    .to_string(),
            );
        }
        record.state = CorrectionState::Pending;
    }
    if !record.state.can_move_to(CorrectionState::Running) {
        return Err("relance de contrôle refusée : la correction ne peut pas démarrer".to_string());
    }
    record.state = CorrectionState::Running;
    record
        .alertes
        .retain(|alerte| alerte.kind != AlerteKind::Blocage);
    if let Err(err) = start_control_review(
        dir,
        workspace_id,
        review_id,
        &mut record,
        &head,
        hooks,
        emit_updated,
    ) {
        if let Err(restore) = write_correction_record(dir, &previous) {
            eprintln!("correction non restaurée {} : {restore}", dir.display());
        }
        return Err(err);
    }
    Ok(record)
}

/// Fermer une review retire ses alertes `blocage` (FR-028) ;
/// les décisions restent ouvertes jusqu'à réponse.
pub(crate) fn clear_blocage_on_close(
    dir: &Path,
    workspace_id: &str,
    review_id: &str,
    locks: &CorrectionLocks,
) -> Result<(), String> {
    let key = correction_lock_key(dir, workspace_id, review_id);
    with_pr_lock(locks, &key, PR_LOCK_TIMEOUT, || -> Result<(), String> {
        let Some(mut record) = read_correction_in(dir)? else {
            return Ok(());
        };
        let before = record.alertes.len();
        record.alertes.retain(|alerte| alerte.kind != AlerteKind::Blocage);
        if record.alertes.len() == before {
            return Ok(());
        }
        record.updated_at = now_ms();
        write_correction_record(dir, &record)
    })?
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
pub async fn resume_correction(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        let emit_control = |event: &ControlReviewEvent| emit_control_review(&app, event);
        let emit_alert = |alerte: &Alerte| emit_correction_alert(&app, &review_id, alerte);
        let settings = match workspace_dir(&app, &workspace_id).and_then(|root| launch_settings(&dir, &root)) {
            Ok(settings) => settings,
            Err(message) => {
                return stop_launch_with_blocage(
                    &dir,
                    &workspace_id,
                    &review_id,
                    &locks,
                    message,
                    |record| emit_correction_updated(&app, record),
                    &emit_alert,
                );
            }
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: settings.retry_delay_ms,
            emit_control: &emit_control,
            emit_alert: &emit_alert,
        };
        let mut emit_updated = |record: &CorrectionRecord| emit_correction_updated(&app, record);
        resume_correction_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            &hooks,
            &mut emit_updated,
            |plan| {
                ensure_correction_worktree(&workspace_dir(&app, &workspace_id)?, &dir, &review_id)?;
                app.emit(CORRECTION_DISPATCH_EVENT, plan)
                    .map_err(|err| err.to_string())
            },
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn report_correction_dispatch(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    outcome: DispatchOutcome,
    message: Option<String>,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        report_dispatch_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            outcome,
            message,
            |record| emit_correction_updated(&app, record),
            |alerte| emit_correction_alert(&app, &review_id, alerte),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn report_dev_dispatch_refusal(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    motif: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        report_dev_dispatch_refusal_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            motif,
            |record| emit_correction_updated(&app, record),
            |alerte| emit_correction_alert(&app, &review_id, alerte),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn report_late_commit(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    task_id: String,
    commit_sha: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        report_late_commit_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            &task_id,
            &commit_sha,
            |record| emit_correction_updated(&app, record),
            |alerte| emit_correction_alert(&app, &review_id, alerte),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn record_control_review_outcome(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    outcome: ControlReviewOutcome,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        let emit_updated = |record: &CorrectionRecord| emit_correction_updated(&app, record);
        let emit_alert = |alerte: &Alerte| emit_correction_alert(&app, &review_id, alerte);
        let gated = outcome.clone();
        let (record, fresh) = record_control_review_outcome_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            outcome,
            &emit_updated,
        )?;
        if fresh {
            let control = PathBuf::from(&gated.review_folder);
            if let Err(err) = resolve_validated_threads_in(
                &dir,
                &workspace_id,
                &review_id,
                &locks,
                &control,
                &emit_updated,
                &emit_alert,
            ) {
                eprintln!("fils de revue non résolus : {err}");
            }
        }
        if !fresh && !is_still_gated(&record, &gated) {
            return Ok(record);
        }
        let settings = match workspace_dir(&app, &workspace_id).and_then(|root| launch_settings(&dir, &root)) {
            Ok(settings) => settings,
            Err(message) => {
                return stop_launch_with_blocage(
                    &dir,
                    &workspace_id,
                    &review_id,
                    &locks,
                    message,
                    |record| emit_correction_updated(&app, record),
                    &emit_alert,
                );
            }
        };
        let decision = workspace_dir(&app, &workspace_id)
            .and_then(|root| control_merge_gate(&dir, &root, &gated));
        let emit_dispatch = |plan: &DispatchPlan| {
            app.emit(CORRECTION_DISPATCH_EVENT, plan)
                .map_err(|err| err.to_string())
        };
        let emit_control = |event: &ControlReviewEvent| emit_control_review(&app, event);
        let emitters = CorrectionEmitters {
            updated: &emit_updated,
            alert: &emit_alert,
            control: &emit_control,
            dispatch: &emit_dispatch,
            retry_delay_ms: settings.retry_delay_ms,
        };
        apply_control_gate_decision(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            &gated,
            decision,
            &emitters,
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn record_task_result(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    result: TaskResult,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        let emit_control = |event: &ControlReviewEvent| emit_control_review(&app, event);
        let emit_alert = |alerte: &Alerte| emit_correction_alert(&app, &review_id, alerte);
        let root_and_settings = workspace_dir(&app, &workspace_id)
            .and_then(|root| launch_settings(&dir, &root).map(|settings| (root, settings)));
        let (root, settings) = match root_and_settings {
            Ok(pair) => pair,
            Err(message) => {
                return stop_launch_with_blocage(
                    &dir,
                    &workspace_id,
                    &review_id,
                    &locks,
                    message,
                    |record| emit_correction_updated(&app, record),
                    &emit_alert,
                );
            }
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: settings.retry_delay_ms,
            emit_control: &emit_control,
            emit_alert: &emit_alert,
        };
        let result = checked_task_result(result, |sha| verify_task_commit_pushed(&dir, &root, sha));
        let current = read_correction_in(&dir)?
            .ok_or_else(|| "Aucune correction pour cette review".to_string())?;
        // Répondre avant `record_task_result_with` : son `finish_cycle` lance la revue de contrôle, qui doit voir les réponses.
        let accepted = result.state == TaskState::Done
            && current
                .tasks
                .iter()
                .any(|task| task.id == result.task_id && task.state == TaskState::Running);
        if accepted {
            log_emit_failure(
                "résolution des fils",
                reply_task_threads_in(
                    &dir,
                    &workspace_id,
                    &review_id,
                    &locks,
                    &result,
                    &current,
                    |record| emit_correction_updated(&app, record),
                    &emit_alert,
                ),
            );
        }
        let record = record_task_result_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            &result,
            &hooks,
            |record| emit_correction_updated(&app, record),
        )?;
        Ok(record)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn record_dev_failures(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    agent: String,
    task_ids: Vec<String>,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        let emit_control = |event: &ControlReviewEvent| emit_control_review(&app, event);
        let emit_alert = |alerte: &Alerte| emit_correction_alert(&app, &review_id, alerte);
        let settings = match workspace_dir(&app, &workspace_id).and_then(|root| launch_settings(&dir, &root)) {
            Ok(settings) => settings,
            Err(message) => {
                return stop_launch_with_blocage(
                    &dir,
                    &workspace_id,
                    &review_id,
                    &locks,
                    message,
                    |record| emit_correction_updated(&app, record),
                    &emit_alert,
                );
            }
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: settings.retry_delay_ms,
            emit_control: &emit_control,
            emit_alert: &emit_alert,
        };
        record_dev_failures_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            &agent,
            &task_ids,
            &hooks,
            |record| emit_correction_updated(&app, record),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn report_control_review_failure(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    motif: String,
    occurrence: Option<String>,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        let emit_alert = |alerte: &Alerte| emit_correction_alert(&app, &review_id, alerte);
        report_control_review_failure_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            motif,
            occurrence,
            &emit_alert,
            |record| emit_correction_updated(&app, record),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub fn read_review_blocking_count(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    control_review_id: String,
) -> Result<u32, String> {
    control_blocking_count(&review_dir(&app, &workspace_id, &review_id)?, &control_review_id)
}

#[tauri::command]
pub fn read_control_block_motif(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    control_review_id: String,
) -> Result<Option<ControlBlocage>, String> {
    control_block_motif(&review_dir(&app, &workspace_id, &review_id)?, &control_review_id)
}

#[tauri::command]
pub fn read_test_result(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    person_id: String,
) -> Result<Option<TestResult>, String> {
    read_test_result_in(
        &review_dir(&app, &workspace_id, &review_id)?,
        &review_id,
        &person_id,
    )
}

/// Vrai si un test en échec ou non exécuté bloque le verdict de la review (FR-012, FR-020).
#[tauri::command]
pub fn test_failures_block_verdict(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<bool, String> {
    test_failures_block_verdict_in(&review_dir(&app, &workspace_id, &review_id)?, &review_id)
}

/// Compteurs GitHub de la PR (commentaires, réponses, résolutions) pour la carte d'avancement.
#[tauri::command]
pub async fn read_review_thread_counts(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<ReviewThreadCounts, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let pr = read_review_record(&dir)?.pr_ref;
        review_thread_counts(&pr, &published_comment_ids(&dir, &review_id)?)
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Commentaires inline publiés par la revue source et par ses revues de contrôle (`<review>-control-<n>`, frères du dossier).
fn published_comment_ids(dir: &Path, review_id: &str) -> Result<HashSet<String>, String> {
    let parent = dir.parent().ok_or("dossier de revue sans parent")?;
    let prefix = format!("{review_id}{CONTROL_REVIEW_SUFFIX}-");
    let mut folders = vec![dir.to_path_buf()];
    for entry in fs::read_dir(parent).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        if entry.file_name().to_string_lossy().starts_with(&prefix) {
            folders.push(entry.path());
        }
    }
    let mut ids = HashSet::new();
    for folder in folders {
        for entry in read_publications(&folder)?.publications.values() {
            if entry.state == ProposalState::Published {
                ids.extend(entry.comment_id.clone());
            }
        }
    }
    Ok(ids)
}

#[tauri::command]
pub async fn acknowledge_alert(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    cle: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        acknowledge_alert_with(&dir, &workspace_id, &review_id, &locks, &cle, |record| {
            emit_correction_updated(&app, record)
        })
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn answer_decision(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    alerte_id: String,
    option_id: String,
) -> Result<CorrectionRecord, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<CorrectionLocks>();
        let record = answer_decision_with(
            &dir,
            &workspace_id,
            &review_id,
            &locks,
            &alerte_id,
            &option_id,
            |record| emit_correction_updated(&app, record),
            |plan| {
                app.emit(CORRECTION_DISPATCH_EVENT, plan)
                    .map_err(|err| err.to_string())
            },
        )?;
        if record.state == CorrectionState::Alert {
            if let Some(alerte) = record.alertes.iter().rev().find(|alerte| {
                alerte.kind == AlerteKind::Decision && alerte.reponse.is_none()
            }) {
                log_emit_failure("alerte de décision", emit_correction_alert(&app, &review_id, alerte));
            }
        }
        Ok(record)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    use serde_json::Value;

    use super::{
        Alerte, AlerteKind, AlerteOption, AgentRole, CORRECTION_CONFIG_PATH, CORRECTION_FILE,
        CORRECTION_WORKTREE, CYCLE_LIMIT, Constat, INTERRUPTED_MESSAGE, RESULTS_DIR,
        ConstatEcarte, ConstatStatus, CorrectionEmitters, CorrectionLocks, CorrectionRecord,
        CorrectionSettings, CorrectionState, ControlReview, ControlReviewEvent, ControlReviewHooks,
        ControlReviewOutcome, ControlReviewStatus, ControlVerdict, DispatchAgent, DispatchOutcome,
        DEV_PLAN_FILE, DispatchKind, DispatchPlan,
        PrState, RETRY_DELAY_MS, TRIAGE_FILE, Tache, TaskState,
        TaskResult, apply_task_result, triage_after_task_result, base_correction_inputs, base_correction_settings,
        check_resume, clear_blocage_on_close,
        correction_lock_key, create_correction_worktree, control_blocking_count, control_folder,
        CONTROL_WORKTREE, control_block_motif, CONTROL_BLOCAGE_FILE,
        acknowledge_alert_with, fils_a_verifier, read_validated_constats,
        ensure_correction_worktree,
        control_review_id, correction_branch,
        complete_record, finish_merge, git_stdout, head_step, gate_head_step, checked_task_result, open_thread_alertes, GateStep,
        HeadStep, check_gated_head, ref_format_verdict, sticky_merge_applies, validate_head_ref_name,
        cycle_folder, dev_agents_for, dev_dispatch_plan_with, finish_cycle, import_control_constats, dev_plan_ready_in, ensure_cycle_briefs, parse_dev_plan, recycle_failed_constats, TriageOutcome,
        TEST_RESULT_FILE, TestEtat, TestResult, read_test_result_at, test_failures_block_verdict_in,
        initial_dispatch_plan, interrupt_running_corrections, is_still_gated, merge_decision_for,
        merge_target, MergeSnapshot, MergeTarget, order_tasks, push_fast_forward,
        parse_correction_config,
        parse_triage, pr_pre_merge_stop, read_base_correction_config, read_correction_record,
        read_triage, record_control_review_outcome_with,
        record_task_result_with, read_task_result_in, record_dev_failures_with, report_control_review_failure_with, stop_launch_with_blocage, stop_with_blocage, stop_with_blocage_occurrence,
        report_dev_dispatch_refusal_with, report_late_commit_with,
        report_dispatch_with, answer_decision_with, apply_control_gate_decision,
        raise_decision, open_task_decision, OPTION_ARRETER, TaskOutcome,
        resume_correction_with,
        retry_with_pause, start_correction_with, start_control_review, mark_task_running, start_task_with, triage_constats,
        validate_dispatch_plan, with_pr_lock,
        with_single_retry, write_correction_record,
    };
    use crate::review_comments::write_control_publication_source;
    use crate::review_merge::{MergeDecision, StepOutcome, StopReason, ThreadFailure, ThreadStep};

    use crate::reviews::{PrRef, Severity};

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

    fn review_in(root: &TempDir) -> PathBuf {
        let review = root.0.join("rev-1");
        fs::create_dir_all(&review).unwrap();
        review
    }

    /// Passe de contrôle `runs` : la correction a une tête réelle, et le dossier de la passe relit cette tête.
    fn seed_control_pass(review: &Path, runs: u32) {
        let head = correction_worktree_head(review);
        let folder = control_folder(review, &control_review_id("rev-1", runs));
        fs::create_dir_all(&folder).unwrap();
        write_control_publication_source(&folder, &pr_ref(), &head, "rev-1").unwrap();
    }

    /// Worktree de correction réel, avec un commit : `finish_cycle` lit sa tête.
    fn correction_worktree_head(review: &Path) -> String {
        let worktree = review.join(CORRECTION_WORKTREE);
        fs::create_dir_all(&worktree).unwrap();
        git_stdout(&worktree, &["init", "-q"]).unwrap();
        git_stdout(
            &worktree,
            &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "correction"],
        )
        .unwrap();
        git_stdout(&worktree, &["rev-parse", "HEAD"]).unwrap().trim().to_string()
    }

    fn no_emit_control(_: &ControlReviewEvent) -> Result<(), String> {
        Ok(())
    }

    fn no_emit_alert(_: &Alerte) -> Result<(), String> {
        Ok(())
    }

    fn quiet_hooks() -> ControlReviewHooks<'static> {
        ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &no_emit_control,
            emit_alert: &no_emit_alert,
        }
    }

    fn dev_done() -> TaskResult {
        TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: None,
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
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        });
        record.triage.push(Constat {
            id: "c2".into(),
            severity: None,
            path: "src/b.ts".into(),
            line: 9,
            comment_id: None,
            status: ConstatStatus::Rejected,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        });
        record.tasks.push(Tache {
            id: "t1".into(),
            constat_ids: vec!["c1".into()],
            agent: "dev".into(),
            state: TaskState::Failed,
            commit_sha: None,
            fichiers: vec!["src/a.ts".into()],
            depends_on: vec!["t0".into()],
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
        assert_eq!(json["tasks"][0]["fichiers"][0], "src/a.ts");
        assert_eq!(json["tasks"][0]["dependsOn"][0], "t0");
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
        assert!(CorrectionState::Pending.can_move_to(CorrectionState::Stopped));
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
        let cache = base_pr_cache(
            &dir,
            &[
                (
                    "package.json",
                    r#"{"scripts":{"build":"vite build","test":"vitest"}}"#,
                ),
                (
                    CORRECTION_CONFIG_PATH,
                    r#"{"version":1,"build":"make all","test":"make test","retryDelayMs":500}"#,
                ),
            ],
            &[],
        );
        assert_eq!(
            base_correction_settings(&cache, "base").unwrap(),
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
    fn commands_are_detected_from_the_base_branch() {
        let dir = TempDir::new("detect");
        let cache = base_pr_cache(&dir, &[], &[]);
        assert_eq!(
            base_correction_settings(&cache, "base").unwrap(),
            CorrectionSettings {
                build: None,
                test: None,
                retry_delay_ms: RETRY_DELAY_MS,
            }
        );

        let detected = TempDir::new("detect-base");
        let cache = base_pr_cache(
            &detected,
            &[
                (
                    "package.json",
                    r#"{"scripts":{"build":"vite build","test":"vitest"}}"#,
                ),
                ("src-tauri/Cargo.toml", "[package]\n"),
            ],
            &[],
        );
        let settings = base_correction_settings(&cache, "base").unwrap();
        assert_eq!(settings.build.as_deref(), Some("npm run build"));
        assert_eq!(
            settings.test.as_deref(),
            Some("npm test && cargo test --manifest-path src-tauri/Cargo.toml")
        );

        let placeholder = TempDir::new("detect-placeholder");
        let cache = base_pr_cache(
            &placeholder,
            &[(
                "package.json",
                r#"{"scripts":{"test":"echo \"Error: no test specified\" && exit 1"}}"#,
            )],
            &[],
        );
        assert_eq!(base_correction_settings(&cache, "base").unwrap().test, None);
    }

    #[test]
    fn detection_ignores_files_that_only_the_pr_branch_has() {
        let dir = TempDir::new("detect-pr-only");
        let cache = base_pr_cache(
            &dir,
            &[],
            &[
                (
                    "package.json",
                    r#"{"scripts":{"build":"vite build","test":"vitest"}}"#,
                ),
                ("src-tauri/Cargo.toml", "[package]\n"),
            ],
        );
        assert_eq!(
            base_correction_settings(&cache, "base").unwrap(),
            CorrectionSettings {
                build: None,
                test: None,
                retry_delay_ms: RETRY_DELAY_MS,
            }
        );
    }


    #[test]
    fn persisted_alerts_round_trip_in_camel_case() {
        let dir = TempDir::new("alerts-round-trip");
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1_000);
        record.state = CorrectionState::Stopped;
        record.alertes.push(Alerte {
            kind: AlerteKind::Blocage,
            message: "Limite atteinte".into(),
            agent: Some("dev-1".into()),
            question: None,
            options: Vec::new(),
            reponse: None,
            id: None,
            occurrence: None,
        });

        write_correction_record(&dir.0, &record).unwrap();
        let json: Value =
            serde_json::from_str(&fs::read_to_string(dir.0.join(CORRECTION_FILE)).unwrap())
                .unwrap();
        assert_eq!(json["alertes"][0]["kind"], "blocage");
        assert_eq!(json["alertes"][0]["agent"], "dev-1");
        assert!(json["alertes"][0].get("question").is_none());
        assert_eq!(read_correction_record(&dir.0).unwrap(), record);
    }

    #[test]
    fn correction_json_without_alertes_still_loads() {
        let dir = TempDir::new("alerts-legacy");
        write_correction_record(&dir.0, &CorrectionRecord::new("rev-1", "abc123", 1)).unwrap();
        let body = fs::read_to_string(dir.0.join(CORRECTION_FILE)).unwrap();
        assert!(!body.contains("alertes"));

        let record = read_correction_record(&dir.0).unwrap();
        assert!(record.alertes.is_empty());
    }

    #[test]
    fn resume_is_accepted_only_from_stopped_alert_or_interrupted() {
        let mut record = CorrectionRecord::new("rev-4", "abc", 1);
        for state in [
            CorrectionState::Pending,
            CorrectionState::Stopped,
            CorrectionState::Alert,
            CorrectionState::Interrupted,
        ] {
            record.state = state;
            assert!(check_resume(&record, &[]).is_ok(), "{state:?}");
        }
        for state in [CorrectionState::Running, CorrectionState::Done] {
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
        let err = read_base_correction_config(".", "--output=x").unwrap_err();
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
            id: None,
            occurrence: None,
        };
        assert!(check_resume(&record, std::slice::from_ref(&open)).is_err());
        let answered = Alerte {
            reponse: Some("a".into()),
            ..open
        };
        assert!(check_resume(&record, &[answered]).is_ok());
    }

    fn constat(id: &str, severity: Option<Severity>, path: &str) -> Constat {
        Constat {
            id: id.into(),
            severity,
            path: path.into(),
            line: 1,
            comment_id: None,
            status: ConstatStatus::ToProcess,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        }
    }

    fn review_json_with_commit() -> String {
        REVIEW_JSON.replace(
            "\"dismissed\": false",
            "\"dismissed\": false,\n  \"reviewedCommit\": \"abc123\"",
        )
    }

    fn dispatch_agent(role: AgentRole, name: &str) -> DispatchAgent {
        DispatchAgent {
            role,
            name: name.into(),
            brief: format!("briefs/{name}.md"),
        }
    }

    fn dev_plan_outcome() -> TriageOutcome {
        let constats = vec![
            constat("c1", Some(Severity::Bloquant), "src/a.ts"),
            constat("c2", Some(Severity::Majeur), "src/b.ts"),
        ];
        let triage = parse_triage(
            r#"{"decisions":[
                {"constatId":"c1","decision":"retenu"},
                {"constatId":"c2","decision":"retenu"}
            ]}"#,
        )
        .unwrap();
        triage_constats(&constats, &triage).unwrap()
    }

    fn write_briefs(dir: &Path, names: &[&str]) {
        fs::create_dir_all(dir.join("briefs")).unwrap();
        for name in names {
            fs::write(dir.join("briefs").join(format!("{name}.md")), "brief").unwrap();
        }
    }

    fn write_test_result(folder: &Path, person: &str, body: &str) {
        let person_dir = folder.join("status").join(person);
        fs::create_dir_all(&person_dir).unwrap();
        fs::write(person_dir.join(TEST_RESULT_FILE), body).unwrap();
    }

    #[test]
    fn dev_plan_persists_each_tasks_dev_and_emits_a_dev_dispatch() {
        let root = TempDir::new("dev-plan-dispatch");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1", "dev-2"]);
        fs::write(
            dir.join(TRIAGE_FILE),
            r#"{"decisions":[
                {"constatId":"c1","decision":"retenu"},
                {"constatId":"c2","decision":"retenu"}
            ]}"#,
        )
        .unwrap();
        fs::write(
            dir.join(DEV_PLAN_FILE),
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}},
                {"name":"add_correction_agent","args":{"dev":"dev-2","taskIds":["tache-c2"]}}
            ]}"#,
        )
        .unwrap();
        let task = |constat: &str| Tache {
            id: format!("tache-{constat}"),
            constat_ids: vec![constat.into()],
            agent: String::new(),
            state: TaskState::Pending,
            commit_sha: None,
            fichiers: vec![],
            depends_on: vec![],
        };
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.triage = vec![
            constat("c1", Some(Severity::Bloquant), "src/a.ts"),
            constat("c2", Some(Severity::Majeur), "src/b.ts"),
        ];
        record.tasks = vec![task("c1"), task("c2")];
        write_correction_record(&dir, &record).unwrap();
        let locks = CorrectionLocks::default();

        let mut emitted = Vec::new();
        let plan = dev_dispatch_plan_with(&dir, "ws-1", "rev-1", &locks, RETRY_DELAY_MS, "feat/x", |plan| {
            emitted.push(plan.kind);
            Ok(())
        }, |_| Ok(()), |_| Ok(()))
        .unwrap();

        assert_eq!(plan.kind, DispatchKind::Dev);
        assert_eq!(emitted, [DispatchKind::Dev]);
        assert_eq!(
            plan.worktree.as_deref(),
            Some(dir.join("correction").to_string_lossy().as_ref())
        );
        assert_eq!(
            plan.agents.iter().map(|agent| agent.name.as_str()).collect::<Vec<_>>(),
            ["dev-1", "dev-2"]
        );
        let saved = read_correction_record(&dir).unwrap();
        assert_eq!(
            saved.tasks.iter().map(|task| task.agent.as_str()).collect::<Vec<_>>(),
            ["dev-1", "dev-2"]
        );

        record.state = CorrectionState::Pending;
        write_correction_record(&dir, &record).unwrap();
        let mut refused_emits = 0;
        let err = dev_dispatch_plan_with(&dir, "ws-1", "rev-1", &locks, RETRY_DELAY_MS, "feat/x", |_| {
            refused_emits += 1;
            Ok(())
        }, |_| Ok(()), |_| Ok(()))
        .unwrap_err();
        assert!(err.contains("non attendu"), "{err}");
        assert_eq!(refused_emits, 0);
    }

    #[test]
    fn dev_plan_creates_the_tasks_from_the_triage_when_none_exist() {
        let root = TempDir::new("dev-plan-apply-triage");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1"]);
        fs::write(
            dir.join(TRIAGE_FILE),
            r#"{"decisions":[
                {"constatId":"c1","decision":"retenu"},
                {"constatId":"c2","decision":"ecarte","justification":"hors périmètre"}
            ]}"#,
        )
        .unwrap();
        fs::write(
            dir.join(DEV_PLAN_FILE),
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}}
            ]}"#,
        )
        .unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.triage = vec![
            constat("c1", Some(Severity::Bloquant), "src/a.ts"),
            constat("c2", Some(Severity::Majeur), "src/b.ts"),
        ];
        write_correction_record(&dir, &record).unwrap();

        dev_dispatch_plan_with(
            &dir,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            RETRY_DELAY_MS,
            "feat/x",
            |_| Ok(()),
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        let saved = read_correction_record(&dir).unwrap();
        assert_eq!(saved.tasks.len(), 1);
        assert_eq!(saved.tasks[0].id, "tache-c1");
        assert_eq!(saved.tasks[0].agent, "dev-1");
        assert_eq!(saved.rejected.len(), 1);
        assert_eq!(saved.rejected[0].constat_id, "c2");
        assert_eq!(saved.triage[1].status, ConstatStatus::Rejected);
    }

    #[test]
    fn refused_dev_plan_stops_the_correction_with_a_visible_blocage() {
        let root = TempDir::new("dev-plan-refused");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1"]);
        fs::write(
            dir.join(TRIAGE_FILE),
            r#"{"decisions":[{"constatId":"c1","decision":"retenu"}]}"#,
        )
        .unwrap();
        fs::write(
            dir.join(DEV_PLAN_FILE),
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-inconnue"]}}
            ]}"#,
        )
        .unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.triage = vec![constat("c1", Some(Severity::Bloquant), "src/a.ts")];
        record.tasks = vec![Tache {
            id: "tache-c1".into(),
            constat_ids: vec!["c1".into()],
            agent: String::new(),
            state: TaskState::Pending,
            commit_sha: None,
            fichiers: vec![],
            depends_on: vec![],
        }];
        write_correction_record(&dir, &record).unwrap();
        let locks = CorrectionLocks::default();

        let mut emitted = 0;
        let mut blocages = 0;
        let err = dev_dispatch_plan_with(
            &dir,
            "ws-1",
            "rev-1",
            &locks,
            RETRY_DELAY_MS,
            "feat/x",
            |_| {
                emitted += 1;
                Ok(())
            },
            |_| Ok(()),
            |alerte| {
                if matches!(alerte.kind, AlerteKind::Blocage) {
                    blocages += 1;
                    assert!(alerte.agent.is_some());
                }
                Ok(())
            },
        )
        .unwrap_err();

        assert!(err.contains("Plan dev refusé"), "{err}");
        assert_eq!(emitted, 0);
        assert_eq!(blocages, 1);
        let saved = read_correction_record(&dir).unwrap();
        assert_eq!(saved.state, CorrectionState::Stopped);
        assert!(matches!(saved.alertes.as_slice(), [alerte] if matches!(alerte.kind, AlerteKind::Blocage)));
        assert_eq!(saved.tasks[0].agent, "");
    }

    #[test]
    fn dev_plan_relaunches_tasks_left_running_by_a_partial_start() {
        let root = TempDir::new("dev-plan-orphan");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1"]);
        fs::write(
            dir.join(TRIAGE_FILE),
            r#"{"decisions":[{"constatId":"c1","decision":"retenu"}]}"#,
        )
        .unwrap();
        fs::write(
            dir.join(DEV_PLAN_FILE),
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}}
            ]}"#,
        )
        .unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.triage = vec![constat("c1", Some(Severity::Bloquant), "src/a.ts")];
        record.tasks = vec![Tache {
            id: "tache-c1".into(),
            constat_ids: vec!["c1".into()],
            agent: "dev-1".into(),
            state: TaskState::Running,
            commit_sha: None,
            fichiers: vec![],
            depends_on: vec![],
        }];
        write_correction_record(&dir, &record).unwrap();
        let locks = CorrectionLocks::default();

        let mut updated = 0;
        let plan = dev_dispatch_plan_with(
            &dir,
            "ws-1",
            "rev-1",
            &locks,
            RETRY_DELAY_MS,
            "feat/x",
            |_| Ok(()),
            |_| {
                updated += 1;
                Ok(())
            },
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(updated, 1);
        assert_eq!(plan.kind, DispatchKind::Dev);
        assert_eq!(
            plan.agents.iter().map(|agent| agent.name.as_str()).collect::<Vec<_>>(),
            ["dev-1"]
        );
        let saved = read_correction_record(&dir).unwrap();
        assert_eq!(saved.tasks[0].state, TaskState::Pending);
        assert_eq!(saved.tasks[0].agent, "dev-1");
    }

    #[test]
    fn dev_plan_gives_each_task_to_exactly_one_dev_with_a_brief() {
        let root = TempDir::new("dev-plan-tasks");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1", "dev-2"]);
        let outcome = dev_plan_outcome();
        let refused = |body: &str| {
            dev_agents_for(&dir, &outcome.tasks, &parse_dev_plan(body).unwrap()).unwrap_err()
        };

        let agents = dev_agents_for(
            &dir,
            &outcome.tasks,
            &parse_dev_plan(
                r#"{"version":1,"actions":[
                    {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}},
                    {"name":"add_correction_agent","args":{"dev":"dev-2","taskIds":["tache-c2"]}}
                ]}"#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(
            agents.iter().map(|agent| agent.name.as_str()).collect::<Vec<_>>(),
            ["dev-1", "dev-2"]
        );
        assert!(agents.iter().all(|agent| agent.role == AgentRole::Dev));

        assert!(refused(
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}}
            ]}"#
        )
        .contains("sans dev"));
        assert!(refused(
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1","tache-c2"]}},
                {"name":"add_correction_agent","args":{"dev":"dev-2","taskIds":["tache-c2"]}}
            ]}"#
        )
        .contains("plusieurs devs"));
        assert!(refused(
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-3","taskIds":["tache-c1","tache-c2"]}}
            ]}"#
        )
        .contains("brief manquant"));
    }

    #[test]
    fn dev_plan_recruits_testers_and_others_within_the_cap() {
        let root = TempDir::new("dev-plan-recruits");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1", "test-1", "autre-1", "test-2", "test-3"]);
        let outcome = dev_plan_outcome();
        let plan = |recruits: &str| {
            parse_dev_plan(&format!(
                r#"{{"version":1,"actions":[
                    {{"name":"add_correction_agent","args":{{"dev":"dev-1","taskIds":["tache-c1","tache-c2"]}}}}
                    {recruits}
                ]}}"#
            ))
            .unwrap()
        };

        let agents = dev_agents_for(
            &dir,
            &outcome.tasks,
            &plan(r#",{"name":"add_test_agent","args":{"name":"test-1","role":"testeur"}}
                    ,{"name":"add_test_agent","args":{"name":"autre-1","role":"autre"}}"#),
        )
        .unwrap();
        assert_eq!(
            agents.iter().map(|agent| agent.role).collect::<Vec<_>>(),
            [AgentRole::Dev, AgentRole::Testeur, AgentRole::Autre]
        );
        assert!(Path::new(&agents[1].brief).ends_with(Path::new("briefs").join("test-1.md")));

        let refused = |recruits: &str| {
            dev_agents_for(&dir, &outcome.tasks, &plan(recruits)).unwrap_err()
        };
        assert!(refused(r#",{"name":"add_test_agent","args":{"name":"dev-1","role":"testeur"}}"#)
            .contains("en double"));
        assert!(refused(
            r#",{"name":"add_test_agent","args":{"name":"test-1","role":"testeur"}},
                {"name":"add_test_agent","args":{"name":"test-1","role":"autre"}}"#
        )
        .contains("en double"));
        assert!(refused(
            r#",{"name":"add_test_agent","args":{"name":"test-1","role":"testeur"}},
                {"name":"add_test_agent","args":{"name":"test-2","role":"testeur"}},
                {"name":"add_test_agent","args":{"name":"test-3","role":"testeur"}}"#
        )
        .contains("maximum 2"));
        assert!(refused(r#",{"name":"add_test_agent","args":{"name":"test-4","role":"testeur"}}"#)
            .contains("brief manquant"));
    }

    #[test]
    fn dev_plan_refuses_recruits_named_like_the_orchestrateur_or_architecte() {
        let root = TempDir::new("dev-plan-reserved");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1", "architecte", "Orchestrateur"]);
        let outcome = dev_plan_outcome();
        let plan = |recruit: &str| {
            parse_dev_plan(&format!(
                r#"{{"version":1,"actions":[
                    {{"name":"add_correction_agent","args":{{"dev":"dev-1","taskIds":["tache-c1","tache-c2"]}}}},
                    {{"name":"add_test_agent","args":{{"name":"{recruit}","role":"testeur"}}}}
                ]}}"#
            ))
            .unwrap()
        };

        assert!(dev_agents_for(&dir, &outcome.tasks, &plan("architecte"))
            .unwrap_err()
            .contains("réservé"));
        assert!(dev_agents_for(&dir, &outcome.tasks, &plan("Orchestrateur"))
            .unwrap_err()
            .contains("réservé"));
    }

    #[test]
    fn dev_plan_refuses_a_reserved_dev_name() {
        let root = TempDir::new("dev-plan-reserved-dev");
        let dir = review_in(&root);
        write_briefs(&dir, &["architecte", "Orchestrateur"]);
        let outcome = dev_plan_outcome();
        for dev in ["architecte", "Orchestrateur"] {
            let plan = parse_dev_plan(&format!(
                r#"{{"version":1,"actions":[
                    {{"name":"add_correction_agent","args":{{"dev":"{dev}","taskIds":["tache-c1","tache-c2"]}}}}
                ]}}"#
            ))
            .unwrap();
            assert!(dev_agents_for(&dir, &outcome.tasks, &plan)
                .unwrap_err()
                .contains("réservé"));
        }
    }

    #[test]
    fn dispatch_clears_the_test_result_of_the_plan_testers_in_the_current_cycle_only() {
        let root = TempDir::new("dev-plan-fresh-results");
        let dir = review_in(&root);
        let current = control_folder(&dir, &control_review_id("rev-1", 1));
        write_briefs(&current, &["dev-1", "testeur-1"]);
        fs::write(
            current.join(DEV_PLAN_FILE),
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}},
                {"name":"add_test_agent","args":{"name":"testeur-1","role":"testeur"}}
            ]}"#,
        )
        .unwrap();
        write_test_result(&current, "testeur-1", r#"{"etat":"echec","motif":"ancien"}"#);
        write_test_result(&dir, "testeur-1", r#"{"etat":"echec","motif":"ancien"}"#);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.control_runs = 1;
        record.tasks = vec![Tache {
            id: "tache-c1".into(),
            constat_ids: vec!["c1".into()],
            agent: String::new(),
            state: TaskState::Pending,
            commit_sha: None,
            fichiers: vec![],
            depends_on: vec![],
        }];
        write_correction_record(&dir, &record).unwrap();
        let locks = CorrectionLocks::default();

        dev_dispatch_plan_with(&dir, "ws-1", "rev-1", &locks, RETRY_DELAY_MS, "feat/x", |_| Ok(()), |_| Ok(()), |_| Ok(()))
            .unwrap();

        assert!(!current.join("status").join("testeur-1").join(TEST_RESULT_FILE).exists());
        assert!(dir.join("status").join("testeur-1").join(TEST_RESULT_FILE).is_file());
    }

    #[test]
    fn verdict_is_not_blocked_without_test_results() {
        let root = TempDir::new("verdict-none");
        let dir = review_in(&root);
        write_correction_record(&dir, &CorrectionRecord::new("rev-1", "abc123", 1)).unwrap();
        fs::create_dir_all(dir.join("status").join("sans-resultat")).unwrap();
        assert_eq!(test_failures_block_verdict_in(&dir, "rev-1"), Ok(false));
    }

    #[test]
    fn verdict_follows_the_latest_result_of_each_tester() {
        let root = TempDir::new("verdict-latest");
        let dir = review_in(&root);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        write_correction_record(&dir, &record).unwrap();
        let cycle_one = control_folder(&dir, &control_review_id("rev-1", 1));
        write_test_result(&dir, "testeur-1", r#"{"etat":"echec","motif":"1 test rouge"}"#);
        write_test_result(&cycle_one, "testeur-1", r#"{"etat":"reussi"}"#);
        assert_eq!(test_failures_block_verdict_in(&dir, "rev-1"), Ok(false));

        write_test_result(&cycle_one, "testeur-1", r#"{"etat":"non_execute","motif":"pas de script"}"#);
        assert_eq!(test_failures_block_verdict_in(&dir, "rev-1"), Ok(true));
    }

    #[test]
    fn verdict_is_blocked_by_an_unreadable_test_result() {
        let root = TempDir::new("verdict-invalid");
        let dir = review_in(&root);
        write_correction_record(&dir, &CorrectionRecord::new("rev-1", "abc123", 1)).unwrap();
        write_test_result(&dir, "testeur-1", "{");
        assert_eq!(test_failures_block_verdict_in(&dir, "rev-1"), Ok(true));
    }

    #[test]
    fn test_result_states_are_read_with_their_motif_rules() {
        let root = TempDir::new("test-result-states");
        let folder = review_in(&root);
        write_test_result(&folder, "testeur-1", r#"{"etat":"reussi"}"#);
        assert!(matches!(
            read_test_result_at(&folder, "testeur-1"),
            Ok(Some(TestResult { etat: TestEtat::Reussi, .. }))
        ));
        write_test_result(&folder, "testeur-1", r#"{"etat":"echec","motif":"1 test rouge"}"#);
        assert!(matches!(
            read_test_result_at(&folder, "testeur-1"),
            Ok(Some(TestResult { etat: TestEtat::Echec, .. }))
        ));
        write_test_result(&folder, "testeur-1", r#"{"etat":"non_execute","motif":"pas de script"}"#);
        assert!(matches!(
            read_test_result_at(&folder, "testeur-1"),
            Ok(Some(TestResult { etat: TestEtat::NonExecute, .. }))
        ));
        assert!(matches!(read_test_result_at(&folder, "absent"), Ok(None)));
    }

    #[test]
    fn test_result_rejects_inconsistent_motif_and_unknown_states() {
        let root = TempDir::new("test-result-invalid");
        let folder = review_in(&root);
        for body in [
            r#"{"etat":"reussi","motif":"tout va bien"}"#,
            r#"{"etat":"echec"}"#,
            r#"{"etat":"non_execute","motif":"   "}"#,
            r#"{"etat":"ok"}"#,
            r#"{"etat":"Reussi"}"#,
            r#"{}"#,
        ] {
            write_test_result(&folder, "testeur-1", body);
            assert!(
                read_test_result_at(&folder, "testeur-1").is_err(),
                "doit être rejeté : {body}"
            );
        }
    }

    #[test]
    fn dev_plan_accepts_only_testeur_or_autre_as_test_role() {
        let plan = parse_dev_plan(
            r#"{"version":1,"actions":[
                {"name":"add_test_agent","args":{"name":"test-1","role":"testeur"}},
                {"name":"add_test_agent","args":{"name":"autre-1","role":"autre"}}
            ]}"#,
        );
        assert!(plan.is_ok());
        assert!(parse_dev_plan(
            r#"{"version":1,"actions":[{"name":"add_test_agent","args":{"name":"x","role":"architecte"}}]}"#
        )
        .is_err());
    }

    #[test]
    fn dev_plan_keeps_dependent_tasks_with_the_same_dev() {
        let root = TempDir::new("dev-plan-deps");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1", "dev-2"]);
        let constats = vec![
            constat("c1", Some(Severity::Majeur), "src/a.ts"),
            constat("c2", Some(Severity::Majeur), "src/a.ts"),
        ];
        let triage = parse_triage(
            r#"{"decisions":[
                {"constatId":"c1","decision":"retenu"},
                {"constatId":"c2","decision":"retenu"}
            ]}"#,
        )
        .unwrap();
        let outcome = triage_constats(&constats, &triage).unwrap();
        let plan = |first: &str, second: &str| {
            parse_dev_plan(&format!(
                r#"{{"version":1,"actions":[
                    {{"name":"add_correction_agent","args":{{"dev":"{first}","taskIds":["tache-c1"]}}}},
                    {{"name":"add_correction_agent","args":{{"dev":"{second}","taskIds":["tache-c2"]}}}}
                ]}}"#
            ))
            .unwrap()
        };

        let split = dev_agents_for(&dir, &outcome.tasks, &plan("dev-1", "dev-2")).unwrap_err();
        assert!(split.contains("réparties entre devs"), "{split}");
        let together = parse_dev_plan(
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1","tache-c2"]}}
            ]}"#,
        )
        .unwrap();
        assert!(dev_agents_for(&dir, &outcome.tasks, &together).is_ok());
    }

    #[test]
    fn dev_plan_leaves_finished_tasks_out_of_the_open_ones() {
        let root = TempDir::new("dev-plan-finished");
        let dir = review_in(&root);
        write_briefs(&dir, &["dev-1", "dev-2"]);
        let mut tasks = dev_plan_outcome().tasks;
        tasks.iter_mut().find(|task| task.id == "tache-c1").unwrap().state = TaskState::Done;
        tasks.iter_mut().find(|task| task.id == "tache-c2").unwrap().depends_on = vec!["tache-c1".into()];

        let only_open = parse_dev_plan(
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-2","taskIds":["tache-c2"]}}
            ]}"#,
        )
        .unwrap();
        let agents = dev_agents_for(&dir, &tasks, &only_open).unwrap();
        assert_eq!(agents.iter().map(|agent| agent.name.as_str()).collect::<Vec<_>>(), ["dev-2"]);

        let lists_finished = parse_dev_plan(
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}},
                {"name":"add_correction_agent","args":{"dev":"dev-2","taskIds":["tache-c2"]}}
            ]}"#,
        )
        .unwrap();
        let refused = dev_agents_for(&dir, &tasks, &lists_finished).unwrap_err();
        assert!(refused.contains("déjà terminée"), "{refused}");
    }

    #[test]
    fn dev_plan_with_nothing_retained_finishes_the_correction_without_agents() {
        let root = TempDir::new("dev-plan-nothing-retained");
        let dir = review_in(&root);
        fs::write(
            dir.join(TRIAGE_FILE),
            r#"{"decisions":[
                {"constatId":"c1","decision":"ecarte","justification":"hors périmètre"}
            ]}"#,
        )
        .unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.triage = vec![constat("c1", Some(Severity::Majeur), "src/a.ts")];
        write_correction_record(&dir, &record).unwrap();

        let mut emitted = 0;
        let mut updated = 0;
        let plan = dev_dispatch_plan_with(
            &dir,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            RETRY_DELAY_MS,
            "feat/x",
            |_| {
                emitted += 1;
                Ok(())
            },
            |_| {
                updated += 1;
                Ok(())
            },
            |_| Ok(()),
        )
        .unwrap();

        assert!(plan.agents.is_empty());
        assert!(plan.worktree.is_none());
        assert_eq!(emitted, 0);
        assert_eq!(updated, 1);
        let saved = read_correction_record(&dir).unwrap();
        assert_eq!(saved.state, CorrectionState::Done);
        assert!(saved.tasks.is_empty());
        assert!(saved.alertes.is_empty());
    }

    #[test]
    fn dev_plan_ready_waits_for_the_triage_and_then_the_plan() {
        let root = TempDir::new("dev-plan-ready");
        let dir = review_in(&root);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.triage = vec![constat("c1", Some(Severity::Bloquant), "src/a.ts")];
        write_correction_record(&dir, &record).unwrap();
        assert!(!dev_plan_ready_in(&dir, "rev-1").unwrap());

        fs::write(
            dir.join(TRIAGE_FILE),
            r#"{"decisions":[{"constatId":"c1","decision":"retenu"}]}"#,
        )
        .unwrap();
        assert!(!dev_plan_ready_in(&dir, "rev-1").unwrap());

        fs::write(
            dir.join(DEV_PLAN_FILE),
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"dev-1","taskIds":["tache-c1"]}}
            ]}"#,
        )
        .unwrap();
        write_briefs(&dir, &["dev-1"]);
        assert!(dev_plan_ready_in(&dir, "rev-1").unwrap());

        record.state = CorrectionState::Pending;
        write_correction_record(&dir, &record).unwrap();
        assert!(!dev_plan_ready_in(&dir, "rev-1").unwrap());
    }

    #[test]
    fn dev_plan_refuses_unknown_actions_and_versions() {
        assert!(parse_dev_plan(
            r#"{"version":1,"actions":[{"name":"add_reviewer","args":{"reviewer":"x"}}]}"#
        )
        .is_err());
        let plan = parse_dev_plan(r#"{"version":2,"actions":[]}"#).unwrap();
        assert!(dev_agents_for(Path::new("."), &dev_plan_outcome().tasks, &plan)
            .unwrap_err()
            .contains("version"));
    }

    #[test]
    fn dev_plan_refuses_invalid_dev_names() {
        let root = TempDir::new("dev-plan-names");
        let dir = review_in(&root);
        let plan = parse_dev_plan(
            r#"{"version":1,"actions":[
                {"name":"add_correction_agent","args":{"dev":"../dev","taskIds":["tache-c1","tache-c2"]}}
            ]}"#,
        )
        .unwrap();
        assert!(dev_agents_for(&dir, &dev_plan_outcome().tasks, &plan)
            .unwrap_err()
            .contains("nom de dev invalide"));
    }

    #[test]
    fn triage_keeps_blocking_and_minor_constats_for_decision() {
        let constats = vec![
            constat("c1", Some(Severity::Bloquant), "src/a.ts"),
            constat("c2", Some(Severity::Majeur), "src/b.ts"),
            constat("c3", Some(Severity::Mineur), "src/c.ts"),
            constat("c4", Some(Severity::Information), "src/d.ts"),
            constat("c5", None, "src/e.ts"),
        ];
        let triage = parse_triage(
            r#"{"decisions":[
                {"constatId":"c1","decision":"retenu"},
                {"constatId":"c2","decision":"retenu"}
            ],"architecteAvis":"Traiter c1 avant c2"}"#,
        )
        .unwrap();

        let outcome = triage_constats(&constats, &triage).unwrap();

        let task_ids: Vec<&str> = outcome
            .tasks
            .iter()
            .map(|task| task.constat_ids[0].as_str())
            .collect();
        assert_eq!(task_ids, ["c1", "c2", "c3"]);
        assert!(outcome
            .tasks
            .iter()
            .all(|task| task.state == TaskState::Pending && task.agent.is_empty()));
        let rejected: Vec<(&str, &str)> = outcome
            .rejected
            .iter()
            .map(|entry| (entry.constat_id.as_str(), entry.justification.as_str()))
            .collect();
        assert_eq!(
            rejected,
            [
                ("c4", "hors périmètre"),
                ("c5", "gravité absente")
            ]
        );
        assert_eq!(outcome.constats[3].status, ConstatStatus::Rejected);
        assert_eq!(outcome.architecte_avis.as_deref(), Some("Traiter c1 avant c2"));
    }


    #[test]
    fn triage_refuses_missing_or_inconsistent_decisions() {
        let constats = vec![
            constat("c1", Some(Severity::Majeur), "src/a.ts"),
            constat("c2", Some(Severity::Mineur), "src/b.ts"),
        ];
        let refused = |body: &str| {
            triage_constats(&constats, &parse_triage(body).unwrap())
                .unwrap_err()
        };

        assert!(refused(r#"{"decisions":[]}"#).contains("c1"));
        assert!(
            refused(r#"{"decisions":[{"constatId":"c1","decision":"ecarte","justification":"  "}]}"#)
                .contains("justification")
        );
        assert!(
            refused(r#"{"decisions":[{"constatId":"c1","decision":"retenu"},{"constatId":"zz","decision":"retenu"}]}"#)
                .contains("inconnu")
        );
        assert!(
            refused(r#"{"decisions":[{"constatId":"c1","decision":"retenu"},{"constatId":"c1","decision":"retenu"}]}"#)
                .contains("double")
        );
    }

    #[test]
    fn triage_retains_minor_constats_without_decision_and_ignores_their_refusal() {
        let constats = vec![
            constat("c1", Some(Severity::Majeur), "src/a.ts"),
            constat("c2", Some(Severity::Mineur), "src/b.ts"),
        ];
        let outcome = triage_constats(
            &constats,
            &parse_triage(
                r#"{"decisions":[{"constatId":"c1","decision":"retenu"},{"constatId":"c2","decision":"ecarte","justification":"hors sujet"}]}"#,
            )
            .unwrap(),
        )
        .unwrap();

        assert_eq!(
            outcome.tasks.iter().map(|task| task.id.as_str()).collect::<Vec<_>>(),
            vec!["tache-c1", "tache-c2"]
        );
        assert!(outcome.rejected.is_empty());
        assert_eq!(outcome.constats[1].status, ConstatStatus::ToProcess);
    }

    #[test]
    fn triage_json_with_unknown_field_or_verdict_is_refused() {
        let dir = TempDir::new("triage-shape");
        assert!(read_triage(&dir.0).is_err());
        assert!(parse_triage(r#"{"decisions":[],"extra":1}"#).is_err());
        assert!(parse_triage(r#"{"decisions":[{"constatId":"c1","decision":"peut-etre"}]}"#).is_err());
        assert!(
            parse_triage(r#"{"decisions":[{"constatId":"c1","decision":"retenu","raison":"x"}]}"#)
                .is_err()
        );
    }

    #[test]
    fn tasks_touching_the_same_file_are_sequenced_and_files_less_tasks_wait_for_all() {
        let constats = vec![
            constat("c1", Some(Severity::Majeur), "src/a.ts"),
            constat("c2", Some(Severity::Majeur), "src/b.ts"),
            constat("c3", Some(Severity::Bloquant), "src/a.ts"),
            constat("c4", Some(Severity::Bloquant), ""),
        ];
        let triage = parse_triage(
            r#"{"decisions":[
                {"constatId":"c1","decision":"retenu"},
                {"constatId":"c2","decision":"retenu"},
                {"constatId":"c3","decision":"retenu"},
                {"constatId":"c4","decision":"retenu"}
            ]}"#,
        )
        .unwrap();

        let tasks = triage_constats(&constats, &triage).unwrap().tasks;

        let deps: Vec<Vec<&str>> = tasks
            .iter()
            .map(|task| task.depends_on.iter().map(String::as_str).collect())
            .collect();
        assert_eq!(
            deps,
            [
                vec![],
                vec![],
                vec!["tache-c1"],
                vec!["tache-c1", "tache-c2", "tache-c3"],
            ]
        );
    }

    #[test]
    fn order_tasks_keeps_independent_tasks_parallel() {
        let task = |id: &str, file: &str| Tache {
            id: id.into(),
            constat_ids: vec![id.into()],
            agent: String::new(),
            state: TaskState::Pending,
            commit_sha: None,
            fichiers: vec![file.into()],
            depends_on: Vec::new(),
        };

        let ordered = order_tasks(vec![task("t1", "src/a.ts"), task("t2", "src/b.ts")]);

        assert!(ordered.iter().all(|task| task.depends_on.is_empty()));
    }

    #[test]
    fn dispatch_plan_caps_devs_at_three_and_architects_at_one() {
        let accepted = [
            dispatch_agent(AgentRole::Orchestrateur, "orchestrateur"),
            dispatch_agent(AgentRole::Architecte, "architecte"),
            dispatch_agent(AgentRole::Dev, "dev-1"),
            dispatch_agent(AgentRole::Dev, "dev-2"),
            dispatch_agent(AgentRole::Dev, "dev-3"),
        ];
        assert!(validate_dispatch_plan(&accepted).is_ok());

        let four_devs: Vec<DispatchAgent> = (1..=4)
            .map(|n| dispatch_agent(AgentRole::Dev, &format!("dev-{n}")))
            .collect();
        assert!(validate_dispatch_plan(&four_devs).unwrap_err().contains("dev"));

        let two_architects = [
            dispatch_agent(AgentRole::Architecte, "architecte-1"),
            dispatch_agent(AgentRole::Architecte, "architecte-2"),
        ];
        assert!(validate_dispatch_plan(&two_architects)
            .unwrap_err()
            .contains("architecte"));
    }

    #[test]
    fn start_emits_the_plan_and_stays_pending_until_the_front_reports() {
        let dir = TempDir::new("start-dispatch");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();

        let failed = start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| {
            Err("boom".into())
        }, |_| Ok(()), |_| Ok(()), || Ok(()));

        assert!(failed.unwrap_err().contains("boom"));
        let pending = read_correction_record(&dir.0).unwrap();
        assert_eq!(pending.state, CorrectionState::Pending);
        assert_eq!(pending.head_sha, "");
        assert_eq!(pending.cycles, 0);

        let emitted_agents = Cell::new(0);
        let started = start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |plan| {
            emitted_agents.set(plan.agents.len());
            Ok(())
        }, |_| Ok(()), |_| Ok(()), || Ok(()))
        .unwrap();

        assert_eq!(emitted_agents.get(), 2);
        assert_eq!(started.state, CorrectionState::Pending);
        assert_eq!(started.cycles, 0);
        assert_eq!(read_correction_record(&dir.0).unwrap(), started);
    }

    fn write_comments(dir: &Path, entries: &[serde_json::Value]) {
        let body = serde_json::json!({ "version": 1, "comments": entries });
        fs::write(dir.join("commentaires.json"), body.to_string()).unwrap();
    }

    fn comment(reviewer: &str, line: u64, body: &str, severity: &str) -> serde_json::Value {
        serde_json::json!({
            "reviewer": reviewer,
            "path": "src/lib.rs",
            "line": line,
            "body": body,
            "severity": severity,
        })
    }

    #[test]
    fn start_builds_constats_from_valid_comments_without_duplicates_or_unknown_reviewers() {
        let dir = TempDir::new("start-constats");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        fs::write(
            dir.0.join("reviewers.json"),
            serde_json::json!({ "version": 1, "reviewers": ["securite", "perf"] }).to_string(),
        )
        .unwrap();
        let blocking = comment("securite", 3, "faille", "bloquant");
        write_comments(
            &dir.0,
            &[
                blocking.clone(),
                comment("perf", 9, "lent", "mineur"),
                blocking,
                comment("intrus", 4, "hors liste", "mineur"),
            ],
        );
        let locks = CorrectionLocks::default();

        let record = start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(()))
            .unwrap();

        let security = crate::review_comments::proposal_id("securite", "src/lib.rs", 3, "faille");
        let perf = crate::review_comments::proposal_id("perf", "src/lib.rs", 9, "lent");
        let ids: Vec<&str> = record.triage.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec![security.as_str(), perf.as_str()]);
        assert_eq!(record.triage[0].severity, Some(Severity::Bloquant));
        assert!(record.triage.iter().all(|c| c.status == ConstatStatus::ToProcess));
        assert_eq!(read_correction_record(&dir.0).unwrap().triage, record.triage);
    }

    #[test]
    fn start_leaves_out_comments_a_human_rejected() {
        let dir = TempDir::new("start-rejected");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        fs::write(
            dir.0.join("reviewers.json"),
            serde_json::json!({ "version": 1, "reviewers": ["securite"] }).to_string(),
        )
        .unwrap();
        write_comments(
            &dir.0,
            &[comment("securite", 3, "faille", "bloquant"), comment("securite", 5, "style", "mineur")],
        );
        let rejected_id = crate::review_comments::proposal_id("securite", "src/lib.rs", 5, "style");
        let publications = serde_json::json!({
            "version": 1,
            "publications": {
                rejected_id: { "state": "rejetée", "reviewedCommit": "", "updatedAt": 1 }
            }
        });
        fs::write(dir.0.join("publications.json"), publications.to_string()).unwrap();
        let locks = CorrectionLocks::default();

        let record = start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(()))
            .unwrap();

        assert_eq!(record.triage.len(), 1);
        assert_eq!(record.triage[0].line, 3);
    }

    #[test]
    fn start_blocks_when_comments_exist_but_the_reviewers_list_is_missing() {
        let dir = TempDir::new("start-no-reviewers");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        write_comments(&dir.0, &[comment("securite", 3, "faille", "bloquant")]);
        let locks = CorrectionLocks::default();

        let err = start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(()))
            .unwrap_err();

        assert!(err.contains("reviewers.json absent"), "{err}");
        let saved = read_correction_record(&dir.0).unwrap();
        assert_eq!(saved.state, CorrectionState::Stopped);
        assert!(saved.alertes.iter().any(|a| a.kind == AlerteKind::Blocage));
    }

    #[test]
    fn started_report_runs_the_cycle_and_only_a_pending_correction_takes_a_report() {
        let dir = TempDir::new("report-started");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(())).unwrap();

        let running = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| panic!("un dispatch démarré n'émet pas d'alerte"),
        )
        .unwrap();

        assert_eq!(running.state, CorrectionState::Running);
        assert_eq!(running.head_sha, "abc123");
        assert_eq!(running.cycles, 1);
        assert_eq!(read_correction_record(&dir.0).unwrap(), running);
        assert!(report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| Ok(()),
        )
        .is_err());
    }

    #[test]
    fn refused_report_stops_the_correction_and_raises_a_blocage_alert() {
        let dir = TempDir::new("report-refused");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(())).unwrap();
        let alerts = RefCell::new(Vec::new());
        let updates = Cell::new(0);

        let stopped = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Refused,
            Some("  Pas de terminal disponible  ".into()),
            |_| {
                updates.set(updates.get() + 1);
                Ok(())
            },
            |alerte| {
                alerts
                    .borrow_mut()
                    .push((alerte.kind, alerte.message.clone()));
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(stopped.state, CorrectionState::Stopped);
        assert_eq!(updates.get(), 1);
        assert_eq!(read_correction_record(&dir.0).unwrap(), stopped);
        let alerts = alerts.borrow();
        assert_eq!(alerts.len(), 1);
        assert_eq!(alerts[0].0, AlerteKind::Blocage);
        assert_eq!(alerts[0].1, "Pas de terminal disponible");
    }

    #[test]
    fn refused_report_names_the_orchestrateur_on_its_blocage_alert() {
        let dir = TempDir::new("report-refused-agent");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(())).unwrap();
        let alerted_agent = RefCell::new(None);

        report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Refused,
            None,
            |_| Ok(()),
            |alerte| {
                *alerted_agent.borrow_mut() = alerte.agent.clone();
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(alerted_agent.borrow().as_deref(), Some("orchestrateur"));
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored.alertes[0].agent.as_deref(), Some("orchestrateur"));
    }

    #[test]
    fn refused_report_without_message_uses_the_default_blocage_text() {
        let dir = TempDir::new("report-refused-default");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(())).unwrap();
        let message = RefCell::new(String::new());

        report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Refused,
            Some("   ".into()),
            |_| Ok(()),
            |alerte| {
                *message.borrow_mut() = alerte.message.clone();
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(message.borrow().as_str(), "Dispatch de la correction refusé.");
    }

    #[test]
    fn resume_from_pending_emits_the_plan_again() {
        let dir = TempDir::new("resume-pending");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        start_correction_with(&dir.0, "ws-1", "rev-1", &locks, |_| Ok(()), |_| Ok(()), |_| Ok(()), || Ok(())).unwrap();
        let emitted = Cell::new(0);

        let resumed = resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |plan| {
                emitted.set(plan.agents.len());
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(resumed.state, CorrectionState::Pending);
        assert_eq!(emitted.get(), 2);
    }

    #[test]
    fn cycle_limit_stops_the_correction_with_a_blocage_alert() {
        let dir = TempDir::new("start-cycle-blocage");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Pending;
        record.cycles = CYCLE_LIMIT;
        write_correction_record(&dir.0, &record).unwrap();
        let locks = CorrectionLocks::default();
        let alerts = RefCell::new(Vec::new());
        let updates = Cell::new(0);

        let refused = start_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            |_| panic!("un plan ne doit pas partir au-delà de la limite de cycles"),
            |_| {
                updates.set(updates.get() + 1);
                Ok(())
            },
            |alerte| {
                alerts.borrow_mut().push((alerte.kind, alerte.message.clone()));
                Ok(())
            },
            || Ok(()),
        );

        let error = refused.unwrap_err();
        assert!(error.contains("limite"));
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored.state, CorrectionState::Stopped);
        assert_eq!(stored.alertes.len(), 1);
        assert_eq!(stored.alertes[0].kind, AlerteKind::Blocage);
        assert_eq!(stored.alertes[0].message, error);
        assert_eq!(stored.alertes[0].agent, None);
        assert_eq!(updates.get(), 1);
        let alerts = alerts.borrow();
        assert_eq!(alerts.len(), 1);
        assert_eq!(alerts[0].1, error);
    }

    #[test]
    fn started_report_at_the_cycle_limit_also_stops_with_a_blocage_alert() {
        let dir = TempDir::new("report-started-cycle-limit");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Pending;
        record.cycles = CYCLE_LIMIT;
        write_correction_record(&dir.0, &record).unwrap();
        let locks = CorrectionLocks::default();
        let alerts = Cell::new(0);

        let refused = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| {
                alerts.set(alerts.get() + 1);
                Ok(())
            },
        );

        assert!(refused.unwrap_err().contains("limite"));
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored.state, CorrectionState::Stopped);
        assert_eq!(stored.alertes.len(), 1);
        assert_eq!(alerts.get(), 1);
    }

    #[test]
    fn finished_task_adds_no_alert() {
        let dir = TempDir::new("alerts-success");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        correction_worktree_head(&review);
        write_correction_record(&review, &running_with_task()).unwrap();
        let locks = CorrectionLocks::default();
        let result = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: None,
        };

        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            &result,
            &quiet_hooks(),
            |_| Ok(()),
        )
        .unwrap();

        assert!(record.alertes.is_empty());
        let body = fs::read_to_string(review.join(CORRECTION_FILE)).unwrap();
        assert!(!body.contains("alertes"));
    }

    #[test]
    fn launch_failure_on_an_interrupted_correction_reports_its_cause() {
        let dir = TempDir::new("launch-interrompue");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Interrupted;
        write_correction_record(&dir.0, &record).unwrap();

        let refused = stop_launch_with_blocage(
            &dir.0,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            "branche de base invalide : test/base".to_string(),
            |_| Ok(()),
            |_| Ok(()),
        );

        assert_eq!(refused.unwrap_err(), "branche de base invalide : test/base");
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored.state, CorrectionState::Interrupted);
        assert!(stored.alertes.is_empty());
    }

    #[test]
    fn blocage_alert_survives_a_refused_resume_and_an_accepted_one_removes_it() {
        let dir = TempDir::new("resume-blocage");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.alertes.push(blocage("Terminal perdu"));
        write_correction_record(&dir.0, &record).unwrap();

        let refused = resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |_| panic!("une reprise refusée n'émet pas de plan"),
        );

        assert!(refused.is_err());
        assert_eq!(
            read_correction_record(&dir.0).unwrap().alertes,
            record.alertes
        );

        record.state = CorrectionState::Stopped;
        write_correction_record(&dir.0, &record).unwrap();
        let emits = Cell::new(0);
        let resumed = resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |_| {
                emits.set(emits.get() + 1);
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(emits.get(), 1);
        assert_eq!(resumed.state, CorrectionState::Pending);
        assert!(resumed.alertes.is_empty());
        assert_eq!(read_correction_record(&dir.0).unwrap(), resumed);
    }

    #[test]
    fn startup_sweep_interrupts_a_running_correction_once_and_leaves_done_ones() {
        let root = TempDir::new("startup-sweep");
        let running_dir = root.0.join("ws-1").join("reviews").join("rev-1");
        let done_dir = root.0.join("ws-1").join("reviews").join("rev-2");
        fs::create_dir_all(&running_dir).unwrap();
        fs::create_dir_all(&done_dir).unwrap();
        let running = running_with_task();
        write_correction_record(&running_dir, &running).unwrap();
        let mut done = running_with_task();
        done.state = CorrectionState::Done;
        write_correction_record(&done_dir, &done).unwrap();
        let done_body = fs::read_to_string(done_dir.join(CORRECTION_FILE)).unwrap();

        interrupt_running_corrections(&root.0);

        let swept = read_correction_record(&running_dir).unwrap();
        assert_eq!(swept.state, CorrectionState::Interrupted);
        assert_eq!(swept.triage, running.triage);
        assert_eq!(swept.tasks, running.tasks);
        assert_eq!(swept.cycles, running.cycles);
        assert_eq!(swept.head_sha, running.head_sha);
        assert_eq!(swept.alertes.len(), 1);
        assert_eq!(swept.alertes[0].kind, AlerteKind::Blocage);
        assert_eq!(swept.alertes[0].agent.as_deref(), Some("orchestrateur"));

        interrupt_running_corrections(&root.0);

        assert_eq!(read_correction_record(&running_dir).unwrap(), swept);
        assert_eq!(
            fs::read_to_string(done_dir.join(CORRECTION_FILE)).unwrap(),
            done_body
        );
    }

    #[test]
    fn startup_sweep_interrupts_a_pending_correction_without_relaunching() {
        let root = TempDir::new("startup-sweep-pending");
        let pending_dir = root.0.join("ws-1").join("reviews").join("rev-1");
        fs::create_dir_all(&pending_dir).unwrap();
        let pending = CorrectionRecord::new("rev-1", "abc123", 1);
        write_correction_record(&pending_dir, &pending).unwrap();

        interrupt_running_corrections(&root.0);

        let swept = read_correction_record(&pending_dir).unwrap();
        assert_eq!(swept.state, CorrectionState::Interrupted);
        assert_eq!(swept.alertes.len(), 1);
        assert_eq!(swept.alertes[0].kind, AlerteKind::Blocage);
        assert_eq!(swept.alertes[0].message, INTERRUPTED_MESSAGE);
    }

    #[test]
    fn closing_a_review_clears_its_blocage_and_keeps_the_open_decision() {
        let dir = TempDir::new("close-clears-blocage");
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Alert;
        let decision = Alerte {
            kind: AlerteKind::Decision,
            message: "Choisir une option".into(),
            agent: None,
            question: Some("Quelle option ?".into()),
            options: vec![AlerteOption {
                id: "a".into(),
                libelle: "Option A".into(),
            }],
            reponse: None,
            id: None,
            occurrence: None,
        };
        record.alertes.push(blocage("Terminal perdu"));
        record.alertes.push(decision.clone());
        write_correction_record(&dir.0, &record).unwrap();

        clear_blocage_on_close(&dir.0, "ws-1", "rev-1", &locks).unwrap();

        let closed = read_correction_record(&dir.0).unwrap();
        assert_eq!(closed.alertes, vec![decision]);
        assert_ne!(closed.updated_at, record.updated_at);
    }

    #[test]
    fn closing_a_review_without_correction_is_a_no_op() {
        let dir = TempDir::new("close-without-correction");

        clear_blocage_on_close(&dir.0, "ws-1", "rev-1", &CorrectionLocks::default()).unwrap();

        assert!(!dir.0.join(CORRECTION_FILE).exists());
    }

    #[test]
    fn resume_from_interrupted_emits_the_plan_once_and_removes_the_blocage() {
        let dir = TempDir::new("resume-interrupted");
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Interrupted;
        record.alertes.push(blocage("Correction interrompue"));
        write_correction_record(&dir.0, &record).unwrap();
        let plans = RefCell::new(Vec::new());

        let resumed = resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |plan| {
                plans.borrow_mut().push(plan.clone());
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(
            *plans.borrow(),
            vec![initial_dispatch_plan("ws-1", "rev-1", &dir.0)]
        );
        assert_eq!(resumed.state, CorrectionState::Pending);
        assert!(resumed.alertes.is_empty());
        assert_eq!(read_correction_record(&dir.0).unwrap(), resumed);
    }

    #[test]
    fn failed_plan_emit_stops_the_interrupted_record_as_a_blocage() {
        let dir = TempDir::new("resume-emit-failure");
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Interrupted;
        record.alertes.push(blocage("Correction interrompue"));
        write_correction_record(&dir.0, &record).unwrap();

        let resumed = resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |_| Err("émission impossible".to_string()),
        );

        let stopped = resumed.unwrap();
        assert_eq!(stopped.state, CorrectionState::Stopped);
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored, stopped);
        let alerte = stored.alertes.last().unwrap();
        assert_eq!(alerte.kind, AlerteKind::Blocage);
        assert_eq!(alerte.message, "Reprise impossible : émission impossible");
        assert!(alerte.agent.is_some());
    }

    #[test]
    fn failed_plan_emit_keeps_a_stopped_record_stopped_with_its_alerts() {
        let dir = TempDir::new("resume-stopped-emit-failure");
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Stopped;
        record.alertes.push(blocage("Cycles épuisés"));
        write_correction_record(&dir.0, &record).unwrap();

        let resumed = resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |_| Err("émission impossible".to_string()),
        )
        .unwrap();

        assert_eq!(resumed.state, CorrectionState::Stopped);
        assert_eq!(resumed.alertes.len(), 2);
        assert_eq!(resumed.alertes[0].message, "Cycles épuisés");
        assert_eq!(resumed.alertes[1].kind, AlerteKind::Blocage);
        assert_eq!(read_correction_record(&dir.0).unwrap(), resumed);
    }

    #[test]
    fn finish_cycle_sends_the_worktree_head_when_the_listed_last_task_finished_first() {
        let dir = TempDir::new("finish-cycle-head");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        let worktree = review.join(CORRECTION_WORKTREE);
        fs::create_dir_all(&worktree).unwrap();
        git_stdout(&worktree, &["init", "-q"]).unwrap();
        let commit = |message: &str| {
            git_stdout(
                &worktree,
                &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", message],
            )
            .unwrap();
            git_stdout(&worktree, &["rev-parse", "HEAD"]).unwrap().trim().to_string()
        };
        let older = commit("[dev: dev-1] premier");
        let head = commit("[dev: dev-2] second");
        let mut record = running_with_task();
        record.tasks = vec![
            Tache { commit_sha: Some(head.clone()), ..dev_task("tache-a", "dev-2", TaskState::Done) },
            Tache { commit_sha: Some(older), ..dev_task("tache-b", "dev-1", TaskState::Done) },
        ];
        let heads = RefCell::new(Vec::new());
        let emit_control = |event: &ControlReviewEvent| {
            heads.borrow_mut().push(event.head_sha.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &no_emit_alert,
        };

        finish_cycle(&review, "ws-1", "rev-1", &mut record, &hooks, &mut |_| Ok(())).unwrap();

        assert_eq!(heads.into_inner(), [head]);
    }

    fn interrupted_control_pending_in(
        review: &Path,
        head_sha: Option<&str>,
        task_commit: &str,
    ) -> CorrectionRecord {
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        let mut record = running_with_task();
        record.tasks[0].state = TaskState::Done;
        record.tasks[0].commit_sha = Some(task_commit.into());
        record.state = CorrectionState::Interrupted;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: head_sha.map(str::to_string),
        });
        record.alertes.push(blocage("Correction interrompue"));
        write_correction_record(review, &record).unwrap();
        record
    }

    #[test]
    fn resume_relaunches_a_pending_control_review_instead_of_the_dev_plan() {
        let dir = TempDir::new("resume-control-relaunch");
        let review = review_in(&dir);
        let head = correction_worktree_head(&review);
        let record = interrupted_control_pending_in(&review, Some(&head), &head);
        let events = RefCell::new(Vec::new());
        let emit_control = |event: &ControlReviewEvent| {
            events.borrow_mut().push(event.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &no_emit_alert,
        };
        let plans = Cell::new(0);

        let resumed = resume_correction_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &hooks,
            &mut |_| Ok(()),
            |_| {
                plans.set(plans.get() + 1);
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(plans.get(), 0);
        let events = events.into_inner();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].control_review_id, "rev-1-control-1");
        assert_eq!(events[0].head_sha, head);
        assert_eq!(resumed.state, CorrectionState::Running);
        assert_eq!(resumed.control_runs, 1);
        assert_eq!(resumed.cycles, record.cycles);
        assert!(resumed
            .alertes
            .iter()
            .all(|alerte| alerte.kind != AlerteKind::Blocage));
    }

    #[test]
    fn resume_control_pass_without_recorded_head_falls_back_to_the_last_task_commit() {
        let dir = TempDir::new("resume-control-head-fallback");
        let review = review_in(&dir);
        let head = correction_worktree_head(&review);
        interrupted_control_pending_in(&review, None, &head);
        let heads = RefCell::new(Vec::new());
        let emit_control = |event: &ControlReviewEvent| {
            heads.borrow_mut().push(event.head_sha.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &no_emit_alert,
        };

        resume_correction_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &hooks,
            &mut |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(heads.into_inner(), [head]);
    }

    #[test]
    fn failed_control_relaunch_stops_with_its_own_blocage() {
        let dir = TempDir::new("resume-control-relaunch-fails");
        let review = review_in(&dir);
        interrupted_control_pending_in(&review, Some("abc"), "def456");
        let emit_control = |_: &ControlReviewEvent| -> Result<(), String> {
            Err("émission impossible".to_string())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &no_emit_alert,
        };

        let stopped = resume_correction_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &hooks,
            &mut |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(stopped.state, CorrectionState::Stopped);
        assert!(stopped.control_review.is_none());
        let blocages: Vec<&Alerte> = stopped
            .alertes
            .iter()
            .filter(|alerte| alerte.kind == AlerteKind::Blocage)
            .collect();
        assert_eq!(blocages.len(), 1);
        assert!(blocages[0].message.contains("revue de contrôle non lancée"));
    }

    #[test]
    fn persisted_open_decision_still_refuses_resume() {
        let dir = TempDir::new("resume-decision");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Alert;
        record.alertes.push(Alerte {
            kind: AlerteKind::Decision,
            message: "Choisir une option".into(),
            agent: None,
            question: Some("Quelle option ?".into()),
            options: vec![AlerteOption {
                id: "a".into(),
                libelle: "Option A".into(),
            }],
            reponse: None,
            id: None,
            occurrence: None,
        });
        record.alertes.push(blocage("Terminal perdu"));
        write_correction_record(&dir.0, &record).unwrap();

        let refused = resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |_| panic!("une décision ouverte n'émet pas de plan"),
        );

        assert!(refused.unwrap_err().contains("décision"));
        assert_eq!(
            read_correction_record(&dir.0).unwrap().alertes,
            record.alertes
        );
    }

    const DECISION_BODY: &str = r#"{
  "question": "Quelle option ?",
  "explication": "Deux correctifs possibles.",
  "options": [
    { "id": "a", "libelle": "Option A" },
    { "id": "b", "libelle": "Option B" }
  ]
}"#;

    fn decision_from(body: &str) -> Result<super::DecisionRequest, String> {
        let block: super::DecisionBlock =
            serde_json::from_str(body).map_err(|err| err.to_string())?;
        super::validate_decision_block(block)
    }

    fn decision_request() -> super::DecisionRequest {
        decision_from(DECISION_BODY).unwrap()
    }

    #[test]
    fn decision_block_validates_the_agent_payload() {
        let request = decision_request();
        assert_eq!(request.question, "Quelle option ?");
        assert_eq!(request.explication, "Deux correctifs possibles.");
        assert_eq!(request.options.len(), 2);
    }

    #[test]
    fn malformed_decision_blocks_are_refused() {
        let one_option = r#"{"question":"Q","explication":"","options":[{"id":"a","libelle":"A"}]}"#;
        assert!(decision_from(one_option).is_err());
        let duplicate = r#"{"question":"Q","explication":"","options":[{"id":"a","libelle":"A"},{"id":" a ","libelle":"B"}]}"#;
        assert!(decision_from(duplicate).is_err());
        let unknown_key = r#"{"question":"Q","explication":"","options":[{"id":"a","libelle":"A"},{"id":"b","libelle":"B"}],"extra":1}"#;
        assert!(decision_from(unknown_key).is_err());
        let reserved = r#"{"question":"Q","explication":"","options":[{"id":"a","libelle":"A"},{"id":"arreter","libelle":"B"}]}"#;
        assert!(decision_from(reserved).is_err());
        let reserved_extension = r#"{"question":"Q","explication":"","options":[{"id":"a","libelle":"A"},{"id":"prolonger","libelle":"B"}]}"#;
        assert!(decision_from(reserved_extension).is_err());
    }

    #[test]
    fn raise_decision_opens_one_alert_and_keeps_the_task_running() {
        let mut record = running_with_task();
        let alerte = raise_decision(&mut record, decision_request(), "orchestrateur", 5).unwrap();

        assert_eq!(record.state, CorrectionState::Alert);
        assert_eq!(record.tasks[0].state, TaskState::Running);
        assert_eq!(record.updated_at, 5);
        assert_eq!(alerte.kind, AlerteKind::Decision);
        assert_eq!(alerte.message, "Deux correctifs possibles.");
        assert_eq!(alerte.question.as_deref(), Some("Quelle option ?"));
        assert_eq!(alerte.options.len(), 2);
        assert_eq!(alerte.agent.as_deref(), Some("orchestrateur"));
        assert_eq!(alerte.reponse, None);
        assert_eq!(record.alertes, vec![alerte]);

        record.state = CorrectionState::Running;
        let second = raise_decision(&mut record, decision_request(), "orchestrateur", 6);
        assert!(second.unwrap_err().contains("attend"));
        assert_eq!(record.alertes.len(), 1);
    }

    #[test]
    fn raise_decision_is_refused_outside_a_running_correction() {
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Stopped;
        assert!(raise_decision(&mut record, decision_request(), "orchestrateur", 5).is_err());
        assert!(record.alertes.is_empty());
    }

    fn extension_request() -> super::DecisionRequest {
        super::DecisionRequest {
            question: "Un constat bloquant reste après deux cycles : lancer un cycle de plus ?".into(),
            explication: String::new(),
            options: vec![
                AlerteOption {
                    id: "prolonger".into(),
                    libelle: "Oui, un cycle de plus".into(),
                },
                AlerteOption {
                    id: "arreter".into(),
                    libelle: "Arrêter la correction et le signaler à l'utilisateur".into(),
                },
            ],
        }
    }

    fn alert_waiting_for_answer() -> CorrectionRecord {
        let mut record = running_with_task();
        raise_decision(&mut record, decision_request(), "orchestrateur", 2).unwrap();
        record
    }

    fn write_brief(dir: &Path, agent: &str) -> PathBuf {
        let briefs = dir.join("briefs");
        fs::create_dir_all(&briefs).unwrap();
        let brief = briefs.join(format!("{agent}.md"));
        fs::write(&brief, "# Brief\n").unwrap();
        brief
    }

    const DECISION_ID: &str = "decision-2-0";
    const DECISION_SECTION: &str =
        "\n## Décision de l'utilisateur\nQuestion : Quelle option ?\nChoix : Option B\n";

    #[test]
    fn answer_refuses_an_unknown_option_then_records_one_answer() {
        let dir = TempDir::new("decision-answer");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        write_brief(&dir.0, "orchestrateur");

        let unknown =
            answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "z", |_| Ok(()), |_| Ok(()));
        assert!(unknown.unwrap_err().contains("option inconnue"));
        assert_eq!(
            read_correction_record(&dir.0).unwrap().state,
            CorrectionState::Alert
        );

        let emitted = Cell::new(0);
        let answered = answer_decision_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DECISION_ID,
            "b",
            |_| Ok(()),
            |_| {
                emitted.set(emitted.get() + 1);
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(emitted.get(), 1);
        assert_eq!(answered.state, CorrectionState::Pending);
        assert_eq!(answered.alertes[0].reponse.as_deref(), Some("b"));
        assert_eq!(read_correction_record(&dir.0).unwrap(), answered);

        let second =
            answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "a", |_| Ok(()), |_| Ok(()));
        assert!(second.is_err());
        assert_eq!(
            read_correction_record(&dir.0).unwrap().alertes[0].reponse.as_deref(),
            Some("b")
        );
    }

    #[test]
    fn valid_answer_relaunches_the_decider_with_the_choice_in_its_brief() {
        let dir = TempDir::new("decision-relaunch");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        let brief = write_brief(&dir.0, "orchestrateur");
        let plans = RefCell::new(Vec::new());

        answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |plan| {
            plans.borrow_mut().push(plan.clone());
            Ok(())
        })
        .unwrap();

        assert_eq!(plans.borrow().len(), 1);
        assert_eq!(
            plans.borrow()[0],
            initial_dispatch_plan("ws-1", "rev-1", &dir.0)
        );
        assert_eq!(
            fs::read_to_string(&brief).unwrap(),
            format!("# Brief\n{DECISION_SECTION}")
        );
    }

    #[test]
    fn unknown_option_leaves_the_record_and_the_brief_unchanged() {
        let dir = TempDir::new("decision-bad-option");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        let brief = write_brief(&dir.0, "orchestrateur");
        let emitted = Cell::new(0);

        let refused = answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "z", |_| Ok(()), |_| {
            emitted.set(emitted.get() + 1);
            Ok(())
        });
        assert!(refused.unwrap_err().contains("option inconnue"));
        assert_eq!(emitted.get(), 0);
        assert_eq!(
            read_correction_record(&dir.0).unwrap(),
            alert_waiting_for_answer()
        );
        assert_eq!(fs::read_to_string(&brief).unwrap(), "# Brief\n");
    }

    fn thread_decision_waiting_for_answer() -> CorrectionRecord {
        let mut record = running_with_task();
        let request = super::DecisionRequest {
            question: "Faut-il continuer la correction ?".into(),
            explication: "Un fil reste ouvert.".into(),
            options: vec![
                super::AlerteOption { id: "continuer".into(), libelle: "Continuer".into() },
                super::AlerteOption { id: OPTION_ARRETER.into(), libelle: "Arrêter".into() },
            ],
        };
        raise_decision(&mut record, request, "orchestrateur", 2).unwrap();
        record
    }

    #[test]
    fn answer_arreter_stops_the_correction_and_signals_a_blocage() {
        let dir = TempDir::new("decision-arreter");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &thread_decision_waiting_for_answer()).unwrap();
        let brief = write_brief(&dir.0, "orchestrateur");
        let dispatched = Cell::new(0);

        let stopped = answer_decision_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DECISION_ID,
            OPTION_ARRETER,
            |_| Ok(()),
            |_| {
                dispatched.set(dispatched.get() + 1);
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(stopped.state, CorrectionState::Stopped);
        assert!(!stopped.relance_decision);
        assert_eq!(stopped.alertes.last().unwrap().kind, AlerteKind::Blocage);
        assert_eq!(dispatched.get(), 0);
        assert_eq!(fs::read_to_string(&brief).unwrap(), "# Brief\n");
        assert_eq!(read_correction_record(&dir.0).unwrap(), stopped);
    }

    #[test]
    fn answer_with_a_stale_decision_id_is_refused_and_changes_nothing() {
        let dir = TempDir::new("decision-stale-id");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        let brief = write_brief(&dir.0, "orchestrateur");

        let refused =
            answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, "decision-1-0", "b", |_| Ok(()), |_| {
                panic!("une réponse refusée n'émet pas de plan")
            });
        assert!(refused.unwrap_err().contains("n'est plus ouverte"));
        assert_eq!(read_correction_record(&dir.0).unwrap(), alert_waiting_for_answer());
        assert_eq!(fs::read_to_string(&brief).unwrap(), "# Brief\n");
    }

    #[test]
    fn second_answer_after_a_valid_one_is_refused_and_adds_no_section() {
        let dir = TempDir::new("decision-second");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        let brief = write_brief(&dir.0, "orchestrateur");
        let first =
            answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |_| Ok(()))
                .unwrap();
        let brief_after_first = fs::read_to_string(&brief).unwrap();
        let emitted = Cell::new(0);

        let second = answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "a", |_| Ok(()), |_| {
            emitted.set(emitted.get() + 1);
            Ok(())
        });
        assert!(second.unwrap_err().contains("n'est pas en alerte"));
        assert_eq!(emitted.get(), 0);
        assert_eq!(fs::read_to_string(&brief).unwrap(), brief_after_first);
        assert_eq!(read_correction_record(&dir.0).unwrap(), first);
    }

    #[test]
    fn acknowledging_an_alert_stores_its_key_once_and_leaves_the_alerts_alone() {
        let dir = TempDir::new("alert-acknowledge");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        let emitted = Cell::new(0);

        let first = acknowledge_alert_with(&dir.0, "ws-1", "rev-1", &locks, "cle-1", |_| {
            emitted.set(emitted.get() + 1);
            Ok(())
        })
        .unwrap();
        let again = acknowledge_alert_with(&dir.0, "ws-1", "rev-1", &locks, "cle-1", |_| Ok(())).unwrap();

        assert_eq!(first.alertes_acquittees, vec!["cle-1".to_string()]);
        assert_eq!(again.alertes_acquittees, vec!["cle-1".to_string()]);
        assert_eq!(emitted.get(), 1);
        assert_eq!(read_correction_record(&dir.0).unwrap(), again);
        assert_eq!(again.alertes, alert_waiting_for_answer().alertes);
        assert!(acknowledge_alert_with(&dir.0, "ws-1", "rev-1", &locks, "  ", |_| Ok(())).is_err());
    }

    #[test]
    fn answer_fails_without_the_decider_brief_and_keeps_the_alert_open() {
        let dir = TempDir::new("decision-no-brief");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        let emitted = Cell::new(0);

        let refused = answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |_| {
            emitted.set(emitted.get() + 1);
            Ok(())
        });
        assert!(refused.unwrap_err().contains("brief de l'agent illisible"));
        assert_eq!(emitted.get(), 0);
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored.state, CorrectionState::Alert);
        assert_eq!(stored.alertes[0].reponse, None);
    }

    #[test]
    fn answer_rolls_back_when_the_dispatch_emit_fails() {
        let dir = TempDir::new("decision-emit-fails");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &alert_waiting_for_answer()).unwrap();
        let brief = write_brief(&dir.0, "orchestrateur");

        let refused = answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |_| {
            Err("émission refusée".into())
        });

        assert_eq!(refused.unwrap_err(), "émission refusée");
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored.state, CorrectionState::Alert);
        assert_eq!(stored.alertes[0].reponse, None);
        assert!(!stored.relance_decision);
        assert_eq!(stored, alert_waiting_for_answer());
        assert_eq!(fs::read_to_string(&brief).unwrap(), "# Brief\n");
    }

    #[test]
    fn decision_relaunch_on_the_same_head_continues_the_cycle() {
        let dir = TempDir::new("decision-continue");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let mut record = alert_waiting_for_answer();
        record.cycles = 1;
        write_correction_record(&dir.0, &record).unwrap();
        write_brief(&dir.0, "orchestrateur");
        answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |_| Ok(())).unwrap();

        let running = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| panic!("un dispatch démarré n'émet pas d'alerte"),
        )
        .unwrap();

        assert_eq!(running.cycles, 1);
        assert_eq!(running.state, CorrectionState::Running);
        assert!(!running.relance_decision);
    }

    #[test]
    fn prolonger_answer_at_the_cycle_limit_opens_a_counted_cycle() {
        let dir = TempDir::new("decision-prolonger-limit");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let mut record = running_with_task();
        record.cycles = CYCLE_LIMIT;
        raise_decision(&mut record, extension_request(), "orchestrateur", 2).unwrap();
        write_correction_record(&dir.0, &record).unwrap();
        write_brief(&dir.0, "orchestrateur");
        answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "prolonger", |_| Ok(()), |_| Ok(())).unwrap();

        let running = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| panic!("un cycle de plus accordé n'ouvre pas de blocage"),
        )
        .unwrap();

        assert_eq!(running.state, CorrectionState::Running);
        assert_eq!(running.cycles, CYCLE_LIMIT + 1);
    }

    #[test]
    fn mid_cycle_decision_at_the_cycle_limit_asks_for_an_extension() {
        let dir = TempDir::new("decision-ask-limit");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let mut record = alert_waiting_for_answer();
        record.cycles = CYCLE_LIMIT;
        write_correction_record(&dir.0, &record).unwrap();
        answer_decision_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DECISION_ID,
            "b",
            |_| Ok(()),
            |_| panic!("une décision à la limite ne relance pas la correction"),
        )
        .unwrap();

        let asked = read_correction_record(&dir.0).unwrap();
        assert_eq!(asked.state, CorrectionState::Alert);
        assert_eq!(asked.cycles, CYCLE_LIMIT);
        assert_eq!(asked.alertes.len(), 2);
        assert_eq!(asked.alertes[0].reponse.as_deref(), Some("b"));
        let open = &asked.alertes[1];
        assert_eq!(open.kind, AlerteKind::Decision);
        assert_eq!(open.reponse, None);
        assert_eq!(open.agent.as_deref(), Some("orchestrateur"));
        let ids: Vec<&str> = open.options.iter().map(|option| option.id.as_str()).collect();
        assert_eq!(ids, vec!["prolonger", "arreter"]);
    }

    #[test]
    fn normal_resume_after_the_decision_relaunch_consumes_a_cycle() {
        let dir = TempDir::new("decision-then-resume");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let mut record = alert_waiting_for_answer();
        record.cycles = 1;
        write_correction_record(&dir.0, &record).unwrap();
        write_brief(&dir.0, "orchestrateur");
        answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |_| Ok(())).unwrap();
        report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();
        let mut stopped = read_correction_record(&dir.0).unwrap();
        stopped.state = CorrectionState::Stopped;
        write_correction_record(&dir.0, &stopped).unwrap();
        resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        let running = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(running.cycles, 2);
        assert_eq!(running.state, CorrectionState::Running);
    }

    #[test]
    fn refused_relaunch_consumes_the_decision_flag_before_the_next_resume() {
        let dir = TempDir::new("decision-refused-then-resume");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let mut record = alert_waiting_for_answer();
        record.cycles = 1;
        write_correction_record(&dir.0, &record).unwrap();
        write_brief(&dir.0, "orchestrateur");
        answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |_| Ok(())).unwrap();
        let stopped = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Refused,
            None,
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();
        assert!(!stopped.relance_decision);
        resume_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            &quiet_hooks(),
            &mut |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        let running = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(running.cycles, 2);
        assert_eq!(running.state, CorrectionState::Running);
    }

    #[test]
    fn decision_relaunch_on_a_new_head_resets_the_count_without_counting_the_cycle() {
        let dir = TempDir::new("decision-new-head");
        let locks = CorrectionLocks::default();
        let mut record = alert_waiting_for_answer();
        record.cycles = 1;
        write_correction_record(&dir.0, &record).unwrap();
        write_brief(&dir.0, "orchestrateur");
        answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "b", |_| Ok(()), |_| Ok(())).unwrap();
        fs::write(
            dir.0.join("review.json"),
            REVIEW_JSON.replace(
                "\"dismissed\": false",
                "\"dismissed\": false,\n  \"reviewedCommit\": \"def456\"",
            ),
        )
        .unwrap();

        let running = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Started,
            None,
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(running.head_sha, "def456");
        assert_eq!(running.cycles, 0);
        assert_eq!(running.state, CorrectionState::Running);
    }

    #[test]
    fn answer_is_refused_without_an_open_decision() {
        let dir = TempDir::new("decision-none");
        let locks = CorrectionLocks::default();
        write_correction_record(&dir.0, &running_with_task()).unwrap();

        let refused =
            answer_decision_with(&dir.0, "ws-1", "rev-1", &locks, DECISION_ID, "a", |_| Ok(()), |_| Ok(()));
        assert!(refused.is_err());
        assert!(read_correction_record(&dir.0).unwrap().alertes.is_empty());
    }

    #[test]
    fn retry_step_runs_once_more_after_a_failure_and_keeps_the_second_result() {
        let calls = Cell::new(0);
        let pauses = RefCell::new(Vec::new());
        let result = retry_with_pause(
            RETRY_DELAY_MS,
            || {
                calls.set(calls.get() + 1);
                if calls.get() == 1 {
                    TaskState::Failed
                } else {
                    TaskState::Done
                }
            },
            |state| *state == TaskState::Failed,
            |ms| pauses.borrow_mut().push(ms),
        );
        assert_eq!(result, TaskState::Done);
        assert_eq!(calls.get(), 2);
        assert_eq!(*pauses.borrow(), vec![RETRY_DELAY_MS]);

        calls.set(0);
        let result = retry_with_pause(
            RETRY_DELAY_MS,
            || {
                calls.set(calls.get() + 1);
                TaskState::Failed
            },
            |state| *state == TaskState::Failed,
            |_| {},
        );
        assert_eq!(result, TaskState::Failed);
        assert_eq!(calls.get(), 2);
    }

    fn blocage(message: &str) -> Alerte {
        Alerte {
            kind: AlerteKind::Blocage,
            message: message.into(),
            agent: Some("dev-1".into()),
            question: None,
            options: Vec::new(),
            reponse: None,
            id: None,
            occurrence: None,
        }
    }

    #[test]
    fn initial_plan_lists_orchestrator_and_architect_with_their_briefs() {
        let dir = Path::new("review-dir");
        let plan = initial_dispatch_plan("ws-1", "rev-1", dir);

        let names: Vec<&str> = plan.agents.iter().map(|agent| agent.name.as_str()).collect();
        assert_eq!(names, ["orchestrateur", "architecte"]);
        assert!(plan.agents[0].brief.ends_with("orchestrateur.md"));
        assert_eq!(plan.agents[0].role, AgentRole::Orchestrateur);
    }

    #[test]
    fn cycle_briefs_are_regenerated_before_dispatch() {
        let dir = TempDir::new("cycle-briefs");
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.triage = vec![constat("c1", Some(Severity::Majeur), "src/a.ts")];
        fs::create_dir_all(dir.0.join("briefs")).unwrap();
        fs::write(dir.0.join("briefs").join("architecte.md"), "brief périmé").unwrap();
        fs::write(
            dir.0.join("briefs").join("orchestrateur.md"),
            format!("ancien brief : écris {}", dir.0.join("plan.json").display()),
        )
        .unwrap();

        ensure_cycle_briefs(&dir.0, "ws-1", "rev-1", &record).unwrap();

        let orchestrator = fs::read_to_string(dir.0.join("briefs").join("orchestrateur.md")).unwrap();
        assert!(orchestrator.contains("`c1` · majeur · src/a.ts:1"));
        assert!(orchestrator.contains("triage.json"));
        assert!(orchestrator.contains("plan-dev.json"));
        assert!(!orchestrator.contains(&dir.0.join("plan.json").display().to_string()));
        let architect = fs::read_to_string(dir.0.join("briefs").join("architecte.md")).unwrap();
        assert!(architect.contains("avis-architecte.md"));
    }

    #[test]
    fn relaunch_after_triage_clears_stale_orchestrator_outputs() {
        let dir = TempDir::new("cycle-relaunch");
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.triage = vec![constat("c1", Some(Severity::Majeur), "src/a.ts")];
        let briefs = dir.0.join("briefs");
        fs::create_dir_all(&briefs).unwrap();
        fs::write(dir.0.join("reviewers.json"), r#"{"version":1,"reviewers":["correction"]}"#).unwrap();
        fs::write(dir.0.join(TRIAGE_FILE), "{}").unwrap();
        fs::write(dir.0.join(DEV_PLAN_FILE), "{}").unwrap();
        fs::write(briefs.join("dev-percent.md"), "brief dev").unwrap();
        fs::write(briefs.join("correction.md"), "brief reviewer").unwrap();
        fs::write(briefs.join("architecte.md"), "avis déjà écrit").unwrap();
        fs::write(dir.0.join("avis-architecte.md"), "avis").unwrap();

        ensure_cycle_briefs(&dir.0, "ws-1", "rev-1", &record).unwrap();

        assert!(!dir.0.join(TRIAGE_FILE).exists());
        assert!(!dir.0.join(DEV_PLAN_FILE).exists());
        assert!(!briefs.join("dev-percent.md").exists());
        assert!(briefs.join("orchestrateur.md").is_file());
        assert_eq!(fs::read_to_string(briefs.join("correction.md")).unwrap(), "brief reviewer");
        assert!(fs::read_to_string(briefs.join("architecte.md")).unwrap().contains("avis-architecte.md"));
        assert_eq!(fs::read_to_string(dir.0.join("avis-architecte.md")).unwrap(), "avis");
    }

    fn pending_task_in_running_correction() -> CorrectionRecord {
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.triage = vec![constat("c1", None, "src/a.ts"), constat("c2", None, "src/b.ts")];
        record.tasks.push(Tache {
            id: "t1".into(),
            constat_ids: vec!["c1".into()],
            agent: "dev".into(),
            state: TaskState::Pending,
            commit_sha: None,
            fichiers: vec![],
            depends_on: vec![],
        });
        record
    }

    fn running_with_task() -> CorrectionRecord {
        let mut record = pending_task_in_running_correction();
        mark_task_running(&mut record, "t1", 1).unwrap();
        record
    }

    #[test]
    fn start_task_with_moves_a_pending_task_to_running_and_persists_it() {
        let dir = TempDir::new("task-start");
        write_correction_record(&dir.0, &pending_task_in_running_correction()).unwrap();
        let locks = CorrectionLocks::default();

        let mut emitted = Vec::new();
        let record = start_task_with(&dir.0, "ws-1", "rev-1", &locks, "t1", |record| {
            emitted.push(record.tasks[0].state);
            Ok(())
        })
        .unwrap();

        assert_eq!(record.tasks[0].state, TaskState::Running);
        assert_eq!(read_correction_record(&dir.0).unwrap(), record);
        assert_eq!(emitted, [TaskState::Running]);
    }

    #[test]
    fn start_task_refuses_a_task_that_is_not_pending() {
        for state in [TaskState::Running, TaskState::Done, TaskState::Failed] {
            let mut record = running_with_task();
            record.tasks[0].state = state;
            assert!(mark_task_running(&mut record, "t1", 42).is_err(), "{state:?}");
            assert_eq!(record.tasks[0].state, state);
            assert_eq!(record.updated_at, 1);
        }

        let mut idle = pending_task_in_running_correction();
        idle.state = CorrectionState::Pending;
        assert!(mark_task_running(&mut idle, "t1", 42).is_err());
        assert_eq!(idle.tasks[0].state, TaskState::Pending);
    }

    #[test]
    fn start_task_waits_for_a_pending_dependency_to_start() {
        let mut record = pending_task_in_running_correction();
        record.tasks.push(Tache {
            id: "t2".into(),
            constat_ids: vec!["c2".into()],
            agent: "dev".into(),
            state: TaskState::Pending,
            commit_sha: None,
            fichiers: vec![],
            depends_on: vec!["t1".into()],
        });

        let refused = mark_task_running(&mut record, "t2", 1).unwrap_err();
        assert!(refused.contains("t1"), "{refused}");
        assert_eq!(record.tasks[1].state, TaskState::Pending);

        mark_task_running(&mut record, "t1", 1).unwrap();
        mark_task_running(&mut record, "t2", 1).unwrap();
        assert_eq!(record.tasks[1].state, TaskState::Running);
    }

    #[test]
    fn a_task_started_through_the_real_path_takes_its_result() {
        let dir = TempDir::new("task-start-result");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        write_correction_record(&review, &pending_task_in_running_correction()).unwrap();
        let locks = CorrectionLocks::default();
        start_task_with(&review, "ws-1", "rev-1", &locks, "t1", |_| Ok(())).unwrap();
        let result = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: None,
        };

        record_task_result_with(&review, "ws-1", "rev-1", &locks, &result, &quiet_hooks(), |_| Ok(()))
            .unwrap();

        let record = read_correction_record(&review).unwrap();
        assert_eq!(record.tasks[0].state, TaskState::Done);
        assert_eq!(record.triage[0].status, ConstatStatus::Fixed);
    }

    fn write_task_result(dir: &Path, result: &TaskResult) {
        fs::create_dir_all(dir.join(RESULTS_DIR)).unwrap();
        let json = serde_json::to_string(result).unwrap();
        fs::write(dir.join(RESULTS_DIR).join(format!("{}.json", result.task_id)), json).unwrap();
    }

    #[test]
    fn read_task_result_accepts_a_verified_commit_and_refuses_the_rest() {
        let dir = TempDir::new("read-task-result");
        let worktree = dir.0.join(CORRECTION_WORKTREE);
        fs::create_dir_all(&worktree).unwrap();
        git_stdout(&worktree, &["init", "-q"]).unwrap();
        git_stdout(&worktree, &["config", "user.email", "dev@example.com"]).unwrap();
        git_stdout(&worktree, &["config", "user.name", "Dev"]).unwrap();
        fs::write(worktree.join("a.txt"), "un\n").unwrap();
        git_stdout(&worktree, &["add", "-A"]).unwrap();
        git_stdout(&worktree, &["commit", "-q", "-m", "[dev: dev-1] corrige la marge"]).unwrap();
        let sha = git_stdout(&worktree, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        let done = |agent: &str, commit: &str| TaskResult {
            task_id: "tache-c1".into(),
            agent: agent.into(),
            state: TaskState::Done,
            commit_sha: Some(commit.into()),
            motif: None,
            reponse: None,
        };

        assert_eq!(read_task_result_in(&dir.0, &dir.0, "tache-c1").unwrap(), None);

        write_task_result(&dir.0, &done("dev-1", &sha));
        assert_eq!(
            read_task_result_in(&dir.0, &dir.0, "tache-c1").unwrap(),
            Some(TaskOutcome::Result(done("dev-1", &sha)))
        );

        fs::write(worktree.join("b.txt"), "sale\n").unwrap();
        assert!(read_task_result_in(&dir.0, &dir.0, "tache-c1").unwrap_err().contains("non propre"));
        fs::remove_file(worktree.join("b.txt")).unwrap();

        write_task_result(&dir.0, &done("dev-2", &sha));
        assert_eq!(
            read_task_result_in(&dir.0, &dir.0, "tache-c1").unwrap(),
            Some(TaskOutcome::Result(done("dev-2", &sha)))
        );

        write_task_result(&dir.0, &done("dev-2", "deadbeef"));
        assert!(read_task_result_in(&dir.0, &dir.0, "tache-c1").unwrap_err().contains("historique"));

        assert!(read_task_result_in(&dir.0, &dir.0, "../x").unwrap_err().contains("invalide"));
    }

    #[test]
    fn a_task_commit_behind_head_is_accepted_but_a_sibling_commit_is_not() {
        let dir = TempDir::new("read-task-result-ancestor");
        let worktree = dir.0.join(CORRECTION_WORKTREE);
        fs::create_dir_all(&worktree).unwrap();
        git_stdout(&worktree, &["init", "-q"]).unwrap();
        git_stdout(&worktree, &["config", "user.email", "dev@example.com"]).unwrap();
        git_stdout(&worktree, &["config", "user.name", "Dev"]).unwrap();
        let commit = |file: &str, message: &str| {
            fs::write(worktree.join(file), "x\n").unwrap();
            git_stdout(&worktree, &["add", "-A"]).unwrap();
            git_stdout(&worktree, &["commit", "-q", "-m", message]).unwrap();
            git_stdout(&worktree, &["rev-parse", "HEAD"]).unwrap().trim().to_string()
        };
        let first = commit("a.txt", "[dev: dev-1] corrige la marge");
        commit("b.txt", "[dev: dev-1] corrige le total");
        git_stdout(&worktree, &["checkout", "-q", "-b", "side", &first]).unwrap();
        let sibling = commit("c.txt", "[dev: dev-1] branche parallèle");
        git_stdout(&worktree, &["checkout", "-q", "-"]).unwrap();
        let done = |commit_sha: &str| TaskResult {
            task_id: "tache-c1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some(commit_sha.into()),
            motif: None,
            reponse: None,
        };

        write_task_result(&dir.0, &done(&first));
        assert_eq!(
            read_task_result_in(&dir.0, &dir.0, "tache-c1").unwrap(),
            Some(TaskOutcome::Result(done(&first)))
        );

        write_task_result(&dir.0, &done(&sibling));
        assert!(read_task_result_in(&dir.0, &dir.0, "tache-c1").unwrap_err().contains("historique"));
    }

    #[test]
    fn a_task_result_is_read_from_the_cycle_folder_not_the_review_root() {
        let dir = TempDir::new("read-task-result-cycle");
        let cycle = dir.0.join("cycle-control-1");
        let failed = |motif: &str| TaskResult {
            task_id: "tache-c4".into(),
            agent: "dev-1".into(),
            state: TaskState::Failed,
            commit_sha: None,
            motif: Some(motif.into()),
            reponse: None,
        };
        write_task_result(&dir.0, &failed("ancien cycle"));
        write_task_result(&cycle, &failed("cycle courant"));

        assert_eq!(
            read_task_result_in(&dir.0, &cycle, "tache-c4").unwrap(),
            Some(TaskOutcome::Result(failed("cycle courant")))
        );
    }

    #[test]
    fn a_failed_task_result_needs_no_commit() {
        let dir = TempDir::new("read-failed-result");
        write_task_result(
            &dir.0,
            &TaskResult {
                task_id: "tache-c2".into(),
                agent: "dev-1".into(),
                state: TaskState::Failed,
                commit_sha: None,
                motif: None,
                reponse: None,
            },
        );

        let outcome = read_task_result_in(&dir.0, &dir.0, "tache-c2").unwrap();
        assert!(matches!(
            outcome,
            Some(TaskOutcome::Result(TaskResult { state: TaskState::Failed, .. }))
        ));
    }

    fn write_task_decision(dir: &Path, task_id: &str, decision: &str) {
        fs::create_dir_all(dir.join(RESULTS_DIR)).unwrap();
        let json = format!(
            r#"{{"taskId":"{task_id}","agent":"dev-1","state":"décision","decision":{decision}}}"#
        );
        fs::write(dir.join(RESULTS_DIR).join(format!("{task_id}.json")), json).unwrap();
    }

    #[test]
    fn a_decision_file_reads_as_a_decision_and_is_validated() {
        let dir = TempDir::new("read-task-decision");
        write_task_decision(&dir.0, "tache-c3", DECISION_BODY);
        assert_eq!(
            read_task_result_in(&dir.0, &dir.0, "tache-c3").unwrap(),
            Some(TaskOutcome::Decision {
                task_id: "tache-c3".into(),
                agent: "dev-1".into(),
                request: decision_request(),
            })
        );

        write_task_decision(
            &dir.0,
            "tache-c3",
            r#"{"question":"Q","explication":"","options":[{"id":"a","libelle":"A"}]}"#,
        );
        assert!(read_task_result_in(&dir.0, &dir.0, "tache-c3").is_err());
    }

    #[test]
    fn a_task_decision_needs_a_running_task_of_the_same_agent() {
        let mut record = pending_task_in_running_correction();
        assert!(open_task_decision(&mut record, "t1", decision_request(), "dev", 3).is_err());
        mark_task_running(&mut record, "t1", 1).unwrap();
        assert!(open_task_decision(&mut record, "t1", decision_request(), "autre", 3).is_err());
        assert!(open_task_decision(&mut record, "inconnue", decision_request(), "dev", 3).is_err());
        assert!(record.alertes.is_empty());

        let alerte = open_task_decision(&mut record, "t1", decision_request(), "dev", 3).unwrap();
        assert_eq!(record.state, CorrectionState::Alert);
        assert_eq!(record.tasks[0].state, TaskState::Running);
        assert_eq!(alerte.agent.as_deref(), Some("dev"));
    }

    #[test]
    fn task_result_marks_its_task_and_constats_and_refuses_repeats() {
        let mut record = running_with_task();
        let done = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: None,
        };
        apply_task_result(&mut record, &done, 42).unwrap();
        assert_eq!(record.tasks[0].state, TaskState::Done);
        assert_eq!(record.tasks[0].agent, "dev-1");
        assert_eq!(record.tasks[0].commit_sha.as_deref(), Some("def456"));
        assert_eq!(record.triage[0].status, ConstatStatus::Fixed);
        assert_eq!(record.triage[1].status, ConstatStatus::ToProcess);
        assert_eq!(record.updated_at, 42);
        assert!(apply_task_result(&mut record, &done, 43)
            .unwrap_err()
            .contains("déjà terminée"));

        let mut without_commit = running_with_task();
        let no_sha = TaskResult { commit_sha: None, ..done.clone() };
        assert!(apply_task_result(&mut without_commit, &no_sha, 42).is_err());

        let mut idle = running_with_task();
        idle.state = CorrectionState::Pending;
        assert!(apply_task_result(&mut idle, &done, 42).is_err());

        let mut failed = running_with_task();
        let failure = TaskResult {
            state: TaskState::Failed,
            commit_sha: None,
            ..done
        };
        apply_task_result(&mut failed, &failure, 42).unwrap();
        assert_eq!(failed.tasks[0].state, TaskState::Failed);
        assert_eq!(failed.triage[0].status, ConstatStatus::Failed);
    }

    #[test]
    fn a_done_task_keeps_its_reply_on_covered_constats_only() {
        let mut record = running_with_task();
        let done = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: Some("  Ajout de la borne.  ".into()),
        };
        apply_task_result(&mut record, &done, 42).unwrap();
        assert_eq!(record.triage[0].reponse.as_deref(), Some("Ajout de la borne."));
        assert_eq!(record.triage[1].reponse, None);

        let mut blank = running_with_task();
        let blank_reply = TaskResult { reponse: Some("   ".into()), ..done.clone() };
        apply_task_result(&mut blank, &blank_reply, 42).unwrap();
        assert_eq!(blank.triage[0].reponse, None);

        let mut failed = running_with_task();
        let failure = TaskResult {
            state: TaskState::Failed,
            commit_sha: None,
            ..done
        };
        apply_task_result(&mut failed, &failure, 42).unwrap();
        assert_eq!(failed.triage[0].reponse, None);
    }

    #[test]
    fn task_result_refuses_a_task_that_never_started() {
        let mut record = running_with_task();
        record.tasks[0].state = TaskState::Pending;
        let before_updated_at = record.updated_at;
        let done = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: None,
        };

        let err = apply_task_result(&mut record, &done, 42).unwrap_err();

        assert!(err.contains("n'est pas en cours"));
        assert_eq!(record.tasks[0].state, TaskState::Pending);
        assert_eq!(record.tasks[0].commit_sha, None);
        assert_eq!(record.triage[0].status, ConstatStatus::ToProcess);
        assert_eq!(record.updated_at, before_updated_at);
    }

    #[test]
    fn record_task_result_persists_under_the_lock_and_emits_once() {
        let dir = TempDir::new("task-result");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        write_correction_record(&review, &running_with_task()).unwrap();
        let locks = CorrectionLocks::default();
        let result = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: None,
        };

        let mut emitted = Vec::new();
        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            &result,
            &quiet_hooks(),
            |record| {
                emitted.push(record.tasks[0].state);
                Ok(())
            },
        )
        .unwrap();

        assert_eq!(record.tasks[0].state, TaskState::Done);
        assert_eq!(read_correction_record(&review).unwrap(), record);
        assert_eq!(emitted, [TaskState::Done]);
    }

    #[test]
    fn task_result_stays_durable_when_the_emit_fails() {
        let dir = TempDir::new("task-result-emit");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        write_correction_record(&review, &running_with_task()).unwrap();
        let locks = CorrectionLocks::default();
        let result = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Done,
            commit_sha: Some("def456".into()),
            motif: None,
            reponse: None,
        };

        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            &result,
            &quiet_hooks(),
            |_| Err("événement perdu".to_string()),
        )
        .unwrap();

        assert_eq!(record.tasks[0].state, TaskState::Done);
        assert_eq!(read_correction_record(&review).unwrap().tasks[0].state, TaskState::Done);
    }

    #[test]
    fn finished_cycle_persists_a_pending_control_review_before_emitting() {
        let dir = TempDir::new("control-launch");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        let head = correction_worktree_head(&review);
        let mut running = running_with_task();
        running.cycles = 1;
        write_correction_record(&review, &running).unwrap();
        let events = RefCell::new(Vec::new());
        let pending_at_emit = RefCell::new(None);
        let emit_control = |event: &ControlReviewEvent| {
            pending_at_emit
                .replace(read_correction_record(&review).ok().and_then(|r| r.control_review));
            events.borrow_mut().push(event.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &no_emit_alert,
        };

        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &dev_done(),
            &hooks,
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(record.state, CorrectionState::Running);
        assert_eq!(
            record.control_review,
            Some(ControlReview {
                status: ControlReviewStatus::Pending,
                outcome: None,
                head_sha: Some(head.clone()),
            })
        );
        assert!(matches!(
            pending_at_emit.borrow().as_ref(),
            Some(ControlReview {
                status: ControlReviewStatus::Pending,
                outcome: None,
                head_sha: Some(_),
            })
        ));
        let events = events.into_inner();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].workspace_id, "ws-1");
        assert_eq!(events[0].review_id, "rev-1");
        assert_eq!(events[0].control_review_id, "rev-1-control-1");
        assert_eq!(events[0].branch, correction_branch("rev-1"));
        assert_eq!(events[0].head_sha, head);
        assert!(dir.0.join("rev-1-control-1").join("briefs").is_dir());
        assert!(dir.0.join("rev-1-control-1").join("findings").is_dir());
    }

    #[test]
    fn control_review_that_never_launches_stops_the_correction_as_a_blocage() {
        let dir = TempDir::new("control-stop");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        correction_worktree_head(&review);
        write_correction_record(&review, &running_with_task()).unwrap();
        let attempts = Cell::new(0);
        let alerts = RefCell::new(Vec::new());
        let emit_control = |_: &ControlReviewEvent| {
            attempts.set(attempts.get() + 1);
            Err("émission refusée".to_string())
        };
        let emit_alert = |alert: &Alerte| {
            alerts.borrow_mut().push(alert.message.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &emit_alert,
        };

        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &dev_done(),
            &hooks,
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(attempts.get(), 2);
        assert_eq!(record.state, CorrectionState::Stopped);
        assert!(record.control_review.is_none());
        let blocages: Vec<&Alerte> = record
            .alertes
            .iter()
            .filter(|alert| alert.kind == AlerteKind::Blocage)
            .collect();
        assert_eq!(blocages.len(), 1);
        assert_eq!(blocages[0].agent.as_deref(), Some("orchestrateur"));
        assert!(blocages[0].message.contains("émission refusée"));
        assert_eq!(alerts.borrow().len(), 1);
        assert_eq!(read_correction_record(&review).unwrap(), record);
    }

    #[test]
    fn failed_task_with_nothing_else_running_stops_the_correction_as_a_blocage() {
        let dir = TempDir::new("task-failed-stop");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        write_correction_record(&review, &running_with_task()).unwrap();
        let alerts = RefCell::new(Vec::new());
        let emit_alert = |alert: &Alerte| {
            alerts.borrow_mut().push(alert.message.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &no_emit_control,
            emit_alert: &emit_alert,
        };
        let result = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Failed,
            commit_sha: None,
            motif: Some("écriture refusée sur src/percent.mjs par la règle write".into()),
            reponse: None,
        };

        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &result,
            &hooks,
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(record.state, CorrectionState::Stopped);
        assert_eq!(record.alertes.len(), 1);
        assert!(record.alertes[0].kind == AlerteKind::Blocage);
        assert!(record.alertes[0].message.contains("écriture refusée sur src/percent.mjs"));
        assert_eq!(record.alertes[0].agent.as_deref(), Some("dev-1"));
        assert_eq!(alerts.borrow().len(), 1);
        assert_eq!(read_correction_record(&review).unwrap(), record);
    }

    #[test]
    fn failed_task_waits_while_another_task_still_runs() {
        let dir = TempDir::new("task-failed-wait");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        let mut running = running_with_task();
        running.tasks.push(Tache {
            id: "t2".into(),
            constat_ids: vec!["c2".into()],
            agent: "dev".into(),
            state: TaskState::Pending,
            commit_sha: None,
            fichiers: vec![],
            depends_on: vec![],
        });
        mark_task_running(&mut running, "t2", 1).unwrap();
        write_correction_record(&review, &running).unwrap();
        let alerts = RefCell::new(Vec::new());
        let emit_alert = |alert: &Alerte| {
            alerts.borrow_mut().push(alert.message.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &no_emit_control,
            emit_alert: &emit_alert,
        };
        let result = TaskResult {
            task_id: "t1".into(),
            agent: "dev-1".into(),
            state: TaskState::Failed,
            commit_sha: None,
            motif: None,
            reponse: None,
        };

        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &result,
            &hooks,
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(record.state, CorrectionState::Running);
        assert_eq!(record.tasks[0].state, TaskState::Failed);
        assert_eq!(record.tasks[1].state, TaskState::Running);
        assert!(record.alertes.is_empty());
        assert!(alerts.borrow().is_empty());
    }

    #[test]
    fn control_launch_whose_record_cannot_be_written_still_stops_the_correction() {
        let dir = TempDir::new("control-write-fails");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        let mut record = running_with_task();
        write_correction_record(&review, &record).unwrap();
        fs::remove_file(review.join(CORRECTION_FILE)).unwrap();
        fs::create_dir(review.join(CORRECTION_FILE)).unwrap();
        let alerts = RefCell::new(Vec::new());
        let emit_alert = |alert: &Alerte| {
            alerts.borrow_mut().push(alert.message.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &no_emit_control,
            emit_alert: &emit_alert,
        };
        let mut emit = |_: &CorrectionRecord| -> Result<(), String> { Ok(()) };

        let head = correction_worktree_head(&review);
        let launched = start_control_review(
            &review,
            "ws-1",
            "rev-1",
            &mut record,
            &head,
            &hooks,
            &mut emit,
        );

        assert!(launched.is_err());
        assert_eq!(record.state, CorrectionState::Stopped);
        assert!(record.control_review.is_none());
        assert!(record.alertes.iter().any(|alert| alert.kind == AlerteKind::Blocage
            && alert.message.contains("écriture de la correction impossible")));
    }

    #[test]
    fn dismissed_review_finishes_the_cycle_without_a_control_review() {
        let dir = TempDir::new("control-dismissed");
        let review = review_in(&dir);
        let dismissed = review_json_with_commit().replace("\"dismissed\": false", "\"dismissed\": true");
        fs::write(review.join("review.json"), dismissed).unwrap();
        write_correction_record(&review, &running_with_task()).unwrap();
        let launched = Cell::new(0);
        let emit_control = |_: &ControlReviewEvent| {
            launched.set(launched.get() + 1);
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &no_emit_alert,
        };

        let record = record_task_result_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &dev_done(),
            &hooks,
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(record.state, CorrectionState::Done);
        assert!(record.control_review.is_none());
        assert_eq!(launched.get(), 0);
    }

    #[test]
    fn control_review_outcome_is_recorded_and_keeps_the_correction_running() {
        let dir = TempDir::new("control-outcome");
        let review = review_in(&dir);
        seed_control_pass(&review, 1);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        record.state = CorrectionState::Running;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let outcome = ControlReviewOutcome {
            verdict: ControlVerdict::Red,
            blocking_findings: 2,
            review_folder: control_folder(&review, "rev-1-control-1")
                .to_string_lossy()
                .into_owned(),
        };
        let emitted = Cell::new(0);

        let (updated, fresh) = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            outcome.clone(),
            |_| {
                emitted.set(emitted.get() + 1);
                Ok(())
            },
        )
        .unwrap();

        assert!(fresh);
        assert_eq!(updated.state, CorrectionState::Running);
        let control = updated.control_review.clone().unwrap();
        assert_eq!(control.status, ControlReviewStatus::Done);
        assert_eq!(control.outcome, Some(outcome));
        assert_eq!(read_correction_record(&review).unwrap(), updated);
        assert_eq!(emitted.get(), 1);
    }

    #[test]
    fn control_review_outcome_is_refused_when_inconsistent_or_not_pending() {
        let dir = TempDir::new("control-refusals");
        let review = review_in(&dir);
        let locks = CorrectionLocks::default();
        let outcome = |verdict: ControlVerdict, blocking_findings: u32| ControlReviewOutcome {
            verdict,
            blocking_findings,
            review_folder: control_folder(&review, "rev-1-control-1")
                .to_string_lossy()
                .into_owned(),
        };
        seed_control_pass(&review, 1);
        let mut pending = CorrectionRecord::new("rev-1", "abc123", 1);
        pending.control_runs = 1;
        pending.state = CorrectionState::Running;
        pending.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &pending).unwrap();

        for refused in [
            outcome(ControlVerdict::Green, 1),
            outcome(ControlVerdict::Red, 0),
        ] {
            assert!(
                record_control_review_outcome_with(&review, "ws-1", "rev-1", &locks, refused, |_| Ok(()))
                    .is_err()
            );
        }
        let blank = ControlReviewOutcome {
            verdict: ControlVerdict::Green,
            blocking_findings: 0,
            review_folder: " ".into(),
        };
        assert!(
            record_control_review_outcome_with(&review, "ws-1", "rev-1", &locks, blank, |_| Ok(()))
                .is_err()
        );
        let stored = read_correction_record(&review).unwrap();
        assert_eq!(stored.control_review.unwrap().status, ControlReviewStatus::Pending);

        let mut none = CorrectionRecord::new("rev-1", "abc123", 1);
        none.state = CorrectionState::Running;
        write_correction_record(&review, &none).unwrap();
        let err = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            outcome(ControlVerdict::Green, 0),
            |_| Ok(()),
        )
        .unwrap_err();
        assert!(err.contains("en attente"));
    }

    #[test]
    fn done_correction_cannot_be_stopped() {
        let dir = TempDir::new("done-not-stoppable");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Done;
        write_correction_record(&review, &record).unwrap();

        let err = stop_with_blocage(
            &review,
            &mut record,
            "trop tard".into(),
            None,
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap_err();

        assert!(err.contains("arrêt refusé"));
        let stored = read_correction_record(&review).unwrap();
        assert_eq!(stored.state, CorrectionState::Done);
        assert!(stored.alertes.is_empty());
    }

    #[test]
    fn control_review_failure_stops_the_running_correction_as_a_blocage() {
        let dir = TempDir::new("control-failure");
        let review = review_in(&dir);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();

        let stopped = report_control_review_failure_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            "orchestrateur absent".into(),
            None,
            &no_emit_alert,
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(stopped.state, CorrectionState::Stopped);
        assert!(stopped.control_review.is_none());
        let stored = read_correction_record(&review).unwrap();
        let alerte = stored.alertes.last().unwrap();
        assert_eq!(alerte.kind, AlerteKind::Blocage);
        assert_eq!(alerte.message, "orchestrateur absent");
        assert!(alerte.agent.is_some());

        let refused = report_control_review_failure_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            "encore".into(),
            None,
            &no_emit_alert,
            |_| Ok(()),
        );
        assert!(refused.is_err());
    }

    #[test]
    fn control_review_failure_stores_the_blocage_occurrence() {
        let dir = TempDir::new("control-failure-occurrence");
        let review = review_in(&dir);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();

        report_control_review_failure_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            "orchestrateur absent".into(),
            Some("2026-12-11T10:42:00Z".into()),
            &no_emit_alert,
            |_| Ok(()),
        )
        .unwrap();

        let stored = read_correction_record(&review).unwrap();
        let alerte = stored.alertes.last().unwrap();
        assert_eq!(alerte.occurrence.as_deref(), Some("2026-12-11T10:42:00Z"));
    }

    #[test]
    fn dev_refusal_stops_the_running_correction_as_a_blocage_naming_the_orchestrator() {
        let dir = TempDir::new("dev-refusal");
        let review = review_in(&dir);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        write_correction_record(&review, &record).unwrap();

        let stopped = report_dev_dispatch_refusal_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            "Plan de correction refusé : aucune tâche".into(),
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(stopped.state, CorrectionState::Stopped);
        let alerte = stopped.alertes.last().unwrap();
        assert_eq!(alerte.kind, AlerteKind::Blocage);
        assert_eq!(alerte.message, "Plan de correction refusé : aucune tâche");
        assert!(alerte.agent.is_some());
        assert_eq!(read_correction_record(&review).unwrap(), stopped);
    }

    #[test]
    fn dev_refusal_outside_a_running_correction_is_refused_and_writes_nothing() {
        let dir = TempDir::new("dev-refusal-pending");
        let review = review_in(&dir);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Pending;
        write_correction_record(&review, &record).unwrap();

        let refused = report_dev_dispatch_refusal_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            "motif".into(),
            |_| Ok(()),
            |_| Ok(()),
        );

        assert!(refused.is_err());
        assert_eq!(read_correction_record(&review).unwrap(), record);
    }

    fn dev_task(id: &str, agent: &str, state: TaskState) -> Tache {
        Tache {
            id: id.into(),
            constat_ids: Vec::new(),
            agent: agent.into(),
            state,
            commit_sha: None,
            fichiers: Vec::new(),
            depends_on: Vec::new(),
        }
    }

    #[test]
    fn dev_failures_fail_every_open_task_of_the_dev_with_one_blocage() {
        let dir = TempDir::new("dev-failures");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.tasks = vec![
            dev_task("t1", "dev-a", TaskState::Running),
            dev_task("t2", "dev-a", TaskState::Pending),
            dev_task("t3", "dev-a", TaskState::Done),
        ];
        write_correction_record(&review, &record).unwrap();

        let stopped = record_dev_failures_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            "dev-a",
            &["t1".to_string(), "t2".to_string(), "t3".to_string()],
            &quiet_hooks(),
            |_| Ok(()),
        )
        .unwrap();

        let states: Vec<TaskState> = stopped.tasks.iter().map(|task| task.state.clone()).collect();
        assert_eq!(states, vec![TaskState::Failed, TaskState::Failed, TaskState::Done]);
        assert_eq!(stopped.state, CorrectionState::Stopped);
        assert_eq!(stopped.alertes.len(), 1);
        assert_eq!(stopped.alertes[0].kind, AlerteKind::Blocage);
        assert_eq!(stopped.alertes[0].agent.as_deref(), Some("dev-a"));
        assert_eq!(read_correction_record(&review).unwrap(), stopped);
    }

    #[test]
    fn dev_failures_are_refused_when_the_correction_is_not_running_and_write_nothing() {
        let dir = TempDir::new("dev-failures-stopped");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Stopped;
        record.tasks = vec![dev_task("t1", "dev-a", TaskState::Running)];
        write_correction_record(&review, &record).unwrap();

        let refused = record_dev_failures_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            "dev-a",
            &["t1".to_string()],
            &quiet_hooks(),
            |_| Ok(()),
        );

        assert!(refused.is_err());
        assert_eq!(read_correction_record(&review).unwrap(), record);
    }

    #[test]
    fn dev_failures_refuse_a_task_of_another_dev_and_write_nothing() {
        let dir = TempDir::new("dev-failures-foreign");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.tasks = vec![dev_task("t1", "dev-b", TaskState::Running)];
        write_correction_record(&review, &record).unwrap();

        let refused = record_dev_failures_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            "dev-a",
            &["t1".to_string()],
            &quiet_hooks(),
            |_| Ok(()),
        );

        assert!(refused.is_err());
        assert_eq!(read_correction_record(&review).unwrap(), record);
    }

    #[test]
    fn late_commit_on_a_failed_task_raises_a_blocage_and_keeps_the_task_failed() {
        let dir = TempDir::new("late-commit");
        let review = review_in(&dir);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Stopped;
        record.tasks.push(Tache {
            id: "t1".into(),
            constat_ids: Vec::new(),
            agent: "dev-a".into(),
            state: TaskState::Failed,
            commit_sha: None,
            fichiers: Vec::new(),
            depends_on: Vec::new(),
        });
        write_correction_record(&review, &record).unwrap();

        let reported = report_late_commit_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            "t1",
            "abcdef1",
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(reported.state, CorrectionState::Stopped);
        assert_eq!(reported.tasks[0].state, TaskState::Failed);
        let alerte = reported.alertes.last().unwrap();
        assert_eq!(alerte.kind, AlerteKind::Blocage);
        assert_eq!(alerte.agent.as_deref(), Some("dev-a"));
        assert_eq!(read_correction_record(&review).unwrap(), reported);
    }

    #[test]
    fn late_commit_on_a_task_that_is_not_failed_is_refused_and_writes_nothing() {
        let dir = TempDir::new("late-commit-refused");
        let review = review_in(&dir);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.tasks.push(Tache {
            id: "t1".into(),
            constat_ids: Vec::new(),
            agent: "dev-a".into(),
            state: TaskState::Done,
            commit_sha: Some("abcdef1".into()),
            fichiers: Vec::new(),
            depends_on: Vec::new(),
        });
        write_correction_record(&review, &record).unwrap();

        let refused = report_late_commit_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            "t1",
            "abcdef1",
            |_| Ok(()),
            |_| Ok(()),
        );

        assert!(refused.is_err());
        assert_eq!(read_correction_record(&review).unwrap(), record);
    }

    #[test]
    fn repeated_control_review_outcome_with_the_same_verdict_writes_nothing() {
        let dir = TempDir::new("control-outcome-repeat");
        let review = review_in(&dir);
        seed_control_pass(&review, 1);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        record.state = CorrectionState::Running;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let outcome = |verdict: ControlVerdict, blocking_findings: u32| ControlReviewOutcome {
            verdict,
            blocking_findings,
            review_folder: control_folder(&review, "rev-1-control-1")
                .to_string_lossy()
                .into_owned(),
        };
        let emitted = Cell::new(0);
        let count = |_: &CorrectionRecord| {
            emitted.set(emitted.get() + 1);
            Ok(())
        };

        record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            outcome(ControlVerdict::Green, 0),
            count,
        )
        .unwrap();
        let (replay, fresh) = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            outcome(ControlVerdict::Green, 0),
            count,
        )
        .unwrap();

        assert!(!fresh);
        assert_eq!(replay.state, CorrectionState::Running);
        assert_eq!(emitted.get(), 1);
        assert!(
            record_control_review_outcome_with(
                &review,
                "ws-1",
                "rev-1",
                &locks,
                outcome(ControlVerdict::Red, 1),
                |_| Ok(()),
            )
            .is_err()
        );
    }

    #[test]
    fn replay_of_a_recorded_verdict_survives_a_dev_commit_that_moves_head() {
        let dir = TempDir::new("control-replay-after-commit");
        let review = review_in(&dir);
        seed_control_pass(&review, 1);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        record.state = CorrectionState::Running;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let locks = CorrectionLocks::default();
        let outcome = || ControlReviewOutcome {
            verdict: ControlVerdict::Green,
            blocking_findings: 0,
            review_folder: control_folder(&review, "rev-1-control-1")
                .to_string_lossy()
                .into_owned(),
        };
        let (_, fresh) = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            outcome(),
            |_| Ok(()),
        )
        .unwrap();
        assert!(fresh);
        let before = read_correction_record(&review).unwrap();
        git_stdout(
            &review.join(CORRECTION_WORKTREE),
            &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "dev"],
        )
        .unwrap();

        let emitted = Cell::new(0);
        let (replay, fresh) = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &locks,
            outcome(),
            |_| {
                emitted.set(emitted.get() + 1);
                Ok(())
            },
        )
        .unwrap();

        assert!(!fresh);
        assert_eq!(emitted.get(), 0);
        assert_eq!(replay, before);
        assert_eq!(read_correction_record(&review).unwrap(), before);
    }

    #[test]
    fn replay_regates_only_while_the_same_outcome_is_still_running() {
        let dir = TempDir::new("control-replay-gate");
        let review = review_in(&dir);
        seed_control_pass(&review, 1);
        let locks = CorrectionLocks::default();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        record.state = CorrectionState::Running;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let outcome = ControlReviewOutcome {
            verdict: ControlVerdict::Green,
            blocking_findings: 0,
            review_folder: control_folder(&review, "rev-1-control-1")
                .to_string_lossy()
                .into_owned(),
        };
        let record_outcome = || {
            record_control_review_outcome_with(
                &review,
                "ws-1",
                "rev-1",
                &locks,
                outcome.clone(),
                |_| Ok(()),
            )
            .unwrap()
        };

        let (_, fresh) = record_outcome();
        assert!(fresh);
        let (replay, fresh) = record_outcome();
        assert!(!fresh);
        assert!(is_still_gated(&replay, &outcome));

        let mut stopped = replay;
        stopped.state = CorrectionState::Stopped;
        write_correction_record(&review, &stopped).unwrap();
        let (replay, fresh) = record_outcome();
        assert!(!fresh);
        assert!(!is_still_gated(&replay, &outcome));
    }

    fn outcome_of(success: bool) -> StepOutcome {
        StepOutcome {
            success,
            tail: String::new(),
        }
    }

    #[test]
    fn pr_pre_merge_stop_only_passes_an_open_same_repo_pr_at_the_reviewed_head() {
        let pr = |state: &str, cross: bool, head: &str| PrState {
            state: state.into(),
            is_cross_repository: cross,
            head_ref_oid: head.into(),
            head_ref_name: "feat".into(),
            base_ref_name: "main".into(),
        };
        assert_eq!(pr_pre_merge_stop(&pr("OPEN", false, "ABC123")), None);
        assert_eq!(
            pr_pre_merge_stop(&pr("CLOSED", false, "abc123")).as_deref(),
            Some("la PR n'est plus ouverte")
        );
        assert_eq!(
            pr_pre_merge_stop(&pr("OPEN", true, "abc123")).as_deref(),
            Some("la PR vient d'un fork")
        );
        assert_eq!(pr_pre_merge_stop(&pr("OPEN", false, "def456")), None);
    }

    #[test]
    fn head_step_keeps_a_matching_head_and_rebases_a_moved_one_once() {
        assert_eq!(head_step("ABC123", "abc123", false), HeadStep::Keep);
        assert_eq!(head_step("abc123", "abc123", true), HeadStep::Keep);
        assert_eq!(head_step("def456", "abc123", false), HeadStep::Rebase);
        assert_eq!(head_step("ghi789", "abc123", true), HeadStep::MovedAgain);
    }

    #[test]
    fn gate_head_step_keeps_the_head_the_devs_pushed() {
        assert_eq!(gate_head_step("def456", "def456", "abc123", false), HeadStep::Keep);
        assert_eq!(gate_head_step("DEF456", "def456", "abc123", true), HeadStep::Keep);
        assert_eq!(gate_head_step("ghi789", "def456", "abc123", false), HeadStep::Rebase);
    }

    #[test]
    fn checked_task_result_fails_a_done_result_whose_commit_is_not_pushed() {
        let failing = TaskResult {
            state: TaskState::Failed,
            commit_sha: None,
            motif: Some("tests rouges".into()),
            ..dev_done()
        };
        let kept = checked_task_result(failing, |_| unreachable!("un échec ne se vérifie pas"));
        assert_eq!(kept.state, TaskState::Failed);
        assert_eq!(kept.motif.as_deref(), Some("tests rouges"));

        let checked = checked_task_result(dev_done(), |_| Err("pas de dépôt".into()));
        assert_eq!(checked.state, TaskState::Failed);
        assert_eq!(checked.commit_sha, None);
        assert_eq!(checked.reponse, None);
        assert!(checked
            .motif
            .as_deref()
            .is_some_and(|motif| motif.starts_with("commit non poussé sur la PR")));
    }

    #[test]
    fn checked_task_result_keeps_a_done_result_when_the_retry_finds_the_push() {
        let calls = Cell::new(0);
        let checked = checked_task_result(dev_done(), |_| {
            calls.set(calls.get() + 1);
            if calls.get() == 1 {
                Err("pas encore visible".into())
            } else {
                Ok(())
            }
        });
        assert_eq!(checked.state, TaskState::Done);
        assert_eq!(checked.commit_sha.as_deref(), Some("def456"));
        assert_eq!(calls.get(), 2);
    }

    #[test]
    fn a_thread_left_open_opens_a_decision_for_the_orchestrator() {
        let failure = ThreadFailure {
            constat_id: "c1".into(),
            path: "src/a.rs".into(),
            line: 7,
            step: ThreadStep::Resolve,
            reason: "403".into(),
        };
        let mut record = running_with_task();
        let alerte = open_thread_alertes(&mut record, std::slice::from_ref(&failure), Some("orchestrateur-1".into()), 9)
            .pop()
            .unwrap();
        assert_eq!(alerte.kind, AlerteKind::Decision);
        assert_eq!(alerte.options.len(), 2);
        assert_eq!(record.state, CorrectionState::Alert);
        assert_eq!(record.alertes, vec![alerte]);
    }

    #[test]
    fn a_thread_left_open_without_a_decision_stays_a_blocage() {
        let failure = ThreadFailure {
            constat_id: "c1".into(),
            path: "src/a.rs".into(),
            line: 7,
            step: ThreadStep::Resolve,
            reason: "403".into(),
        };
        let mut record = running_with_task();
        record.state = CorrectionState::Pending;
        let alertes = open_thread_alertes(&mut record, std::slice::from_ref(&failure), Some("orchestrateur-1".into()), 9);
        assert_eq!(alertes.len(), 1);
        assert_eq!(alertes[0].kind, AlerteKind::Blocage);
        assert_eq!(record.alertes, alertes);
        assert_eq!(record.state, CorrectionState::Pending);
    }

    #[test]
    fn merge_target_pushes_a_moved_correction_and_recognises_an_already_pushed_one() {
        assert_eq!(merge_target("abc", "abc", "def"), MergeTarget::Push);
        assert_eq!(merge_target("def", "abc", "def"), MergeTarget::AlreadyMerged);
        assert_eq!(merge_target("abc", "abc", "abc"), MergeTarget::Push);
        assert_eq!(merge_target("xyz", "abc", "def"), MergeTarget::Moved);
        assert_eq!(merge_target("xyz", "abc", "abc"), MergeTarget::Moved);
    }

    /// Dépôt distant bare avec `feat` au commit de base, et un clone de travail qui suit `origin`.
    fn pr_branch_fixture(root: &Path) -> (PathBuf, PathBuf) {
        let remote = root.join("remote.git");
        git_stdout(root, &["init", "-q", "--bare", remote.to_str().unwrap()]).unwrap();
        let work = root.join("work");
        fs::create_dir_all(&work).unwrap();
        git_stdout(&work, &["init", "-q"]).unwrap();
        git_stdout(&work, &["config", "user.email", "dev@example.com"]).unwrap();
        git_stdout(&work, &["config", "user.name", "Dev"]).unwrap();
        git_stdout(&work, &["remote", "add", "origin", remote.to_str().unwrap()]).unwrap();
        fs::write(work.join("a.txt"), "v1\n").unwrap();
        git_stdout(&work, &["add", "-A"]).unwrap();
        git_stdout(&work, &["commit", "-q", "-m", "base"]).unwrap();
        git_stdout(&work, &["push", "-q", "origin", "HEAD:refs/heads/feat"]).unwrap();
        (remote, work)
    }

    #[test]
    fn push_fast_forward_moves_the_pr_branch_to_the_correction_head() {
        let dir = TempDir::new("merge-push");
        let (remote, work) = pr_branch_fixture(&dir.0);
        fs::write(work.join("a.txt"), "v2\n").unwrap();
        git_stdout(&work, &["commit", "-q", "-am", "correction"]).unwrap();
        let head = git_stdout(&work, &["rev-parse", "HEAD"]).unwrap().trim().to_string();

        push_fast_forward(&work, "origin", "feat", &head).unwrap();

        assert_eq!(
            git_in_cache(&remote, &["rev-parse", "refs/heads/feat"]).trim(),
            head
        );
    }

    #[test]
    fn push_fast_forward_pushes_the_verified_sha_even_if_head_moved_after_the_gate() {
        let dir = TempDir::new("merge-verified-sha");
        let (remote, work) = pr_branch_fixture(&dir.0);
        fs::write(work.join("a.txt"), "v2\n").unwrap();
        git_stdout(&work, &["commit", "-q", "-am", "verified"]).unwrap();
        let verified = git_stdout(&work, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        fs::write(work.join("a.txt"), "v3\n").unwrap();
        git_stdout(&work, &["commit", "-q", "-am", "unverified"]).unwrap();
        let moved_head = git_stdout(&work, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        assert_ne!(verified, moved_head);

        push_fast_forward(&work, "origin", "feat", &verified).unwrap();

        assert_eq!(
            git_in_cache(&remote, &["rev-parse", "refs/heads/feat"]).trim(),
            verified
        );
    }

    #[test]
    fn push_fast_forward_refuses_a_diverged_pr_branch_without_forcing() {
        let dir = TempDir::new("merge-diverged");
        let (remote, work) = pr_branch_fixture(&dir.0);
        let base = git_stdout(&work, &["rev-parse", "HEAD"]).unwrap();
        fs::write(work.join("a.txt"), "v3\n").unwrap();
        git_stdout(&work, &["commit", "-q", "-am", "poussé ailleurs"]).unwrap();
        git_stdout(&work, &["push", "-q", "origin", "HEAD:refs/heads/feat"]).unwrap();
        let remote_head = git_in_cache(&remote, &["rev-parse", "refs/heads/feat"]);
        git_stdout(&work, &["reset", "-q", "--hard", base.trim()]).unwrap();
        fs::write(work.join("a.txt"), "v2\n").unwrap();
        git_stdout(&work, &["commit", "-q", "-am", "correction"]).unwrap();

        let verified = git_stdout(&work, &["rev-parse", "HEAD"]).unwrap().trim().to_string();
        let err = push_fast_forward(&work, "origin", "feat", &verified).unwrap_err();

        assert!(err.starts_with("Git a refusé le fast-forward ("));
        assert_eq!(
            git_in_cache(&remote, &["rev-parse", "refs/heads/feat"]),
            remote_head
        );
    }

    #[test]
    fn fill_comment_ids_takes_the_published_id_and_alerts_a_fixed_constat_without_one() {
        let constat = |id: &str, status| Constat {
            id: id.into(),
            severity: Some(Severity::Majeur),
            path: "src/a.mjs".into(),
            line: 3,
            comment_id: None,
            status,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        };
        let mut triage = vec![
            constat("a", ConstatStatus::Fixed),
            constat("b", ConstatStatus::Fixed),
            constat("c", ConstatStatus::Rejected),
        ];

        let failures =
            super::fill_comment_ids(&mut triage, |id| (id == "a").then(|| "11".to_string()));

        assert_eq!(triage[0].comment_id.as_deref(), Some("11"));
        assert_eq!(triage[1].comment_id, None);
        assert_eq!(triage[2].comment_id, None);
        assert_eq!(failures.len(), 1);
        assert_eq!(failures[0].constat_id, "b");
        assert_eq!(failures[0].step, crate::review_merge::ThreadStep::Lookup);
    }

    #[test]
    fn fill_published_comment_ids_gives_fixed_constats_the_thread_the_reply_needs() {
        let constat = |id: &str, status| Constat {
            id: id.into(),
            severity: Some(Severity::Majeur),
            path: "src/a.mjs".into(),
            line: 3,
            comment_id: None,
            status,
            reponse: Some("Ajout de la borne.".into()),
            duplicate_comment_ids: Vec::new(),
        };
        let proposal = |id: &str, comment_id: Option<&str>| crate::review_comments::Proposal {
            id: id.into(),
            reviewer: "correctness".into(),
            path: "src/a.mjs".into(),
            line: 3,
            body: "Corps".into(),
            placement: crate::review_comments::Placement::Inline,
            state: crate::review_comments::ProposalState::Published,
            reason: None,
            link: None,
            reviewed_commit: "c0ffee".into(),
            severity: Some(Severity::Majeur),
            comment_id: comment_id.map(str::to_string),
        };
        let mut triage = vec![
            constat("a", ConstatStatus::Fixed),
            constat("b", ConstatStatus::Rejected),
        ];
        let published = vec![proposal("a", Some("11")), proposal("b", None)];

        super::fill_published_comment_ids(&mut triage, &published);

        assert_eq!(triage[0].comment_id.as_deref(), Some("11"));
        assert_eq!(triage[1].comment_id, None);
        let targets = crate::review_merge::task_thread_targets(&triage, &["a".to_string()], "dev");
        assert_eq!(targets.len(), 1);
    }

    #[test]
    fn rejected_targets_at_dispatch_take_the_published_comment_id() {
        let triage = vec![Constat {
            id: "c1".into(),
            severity: Some(Severity::Majeur),
            path: "src/a.mjs".into(),
            line: 3,
            comment_id: None,
            status: ConstatStatus::Rejected,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        }];
        let rejected = vec![ConstatEcarte {
            constat_id: "c1".into(),
            justification: "hors périmètre".into(),
        }];
        let proposal = |comment_id: Option<&str>| crate::review_comments::Proposal {
            id: "c1".into(),
            reviewer: "correctness".into(),
            path: "src/a.mjs".into(),
            line: 3,
            body: "Corps".into(),
            placement: crate::review_comments::Placement::Inline,
            state: crate::review_comments::ProposalState::Published,
            reason: None,
            link: None,
            reviewed_commit: "c0ffee".into(),
            severity: Some(Severity::Majeur),
            comment_id: comment_id.map(str::to_string),
        };

        let targets = super::rejected_dispatch_targets(&triage, &rejected, &[proposal(Some("777"))]);

        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].comment_id, "777");
        assert_eq!(targets[0].reply, "Écarté : hors périmètre");
        assert!(super::rejected_dispatch_targets(&triage, &rejected, &[proposal(None)]).is_empty());
    }

    #[test]
    fn control_resolution_takes_the_published_id_a_fixed_constat_was_saved_without() {
        let triage = vec![Constat {
            id: "58e".into(),
            severity: Some(Severity::Mineur),
            path: "src/percent.mjs".into(),
            line: 1,
            comment_id: None,
            status: ConstatStatus::Fixed,
            reponse: Some("Style corrigé.".into()),
            duplicate_comment_ids: Vec::new(),
        }];
        let published = vec![crate::review_comments::Proposal {
            id: "58e".into(),
            reviewer: "correctness".into(),
            path: "src/percent.mjs".into(),
            line: 1,
            body: "Corps".into(),
            placement: crate::review_comments::Placement::Inline,
            state: crate::review_comments::ProposalState::Published,
            reason: None,
            link: None,
            reviewed_commit: "c0ffee".into(),
            severity: Some(Severity::Mineur),
            comment_id: Some("4840014926".into()),
        }];

        let resolution = super::triage_for_resolution(&triage, &published);
        let targets =
            crate::review_merge::validated_thread_targets(&resolution, &["58e".to_string()]);

        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].comment_id, "4840014926");
    }

    #[test]
    fn the_dev_reply_targets_the_constats_the_result_has_just_fixed() {
        let mut task = dev_task("t1", "dev-a", TaskState::Running);
        task.constat_ids = vec!["a".into()];
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.tasks = vec![task];
        record.triage = vec![Constat {
            id: "a".into(),
            severity: Some(Severity::Majeur),
            path: "src/a.mjs".into(),
            line: 3,
            comment_id: Some("11".into()),
            status: ConstatStatus::ToProcess,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        }];
        let result = TaskResult {
            task_id: "t1".into(),
            agent: "dev-a".into(),
            state: TaskState::Done,
            commit_sha: Some("c0ffee".into()),
            motif: None,
            reponse: Some("Ajout de la borne.".into()),
        };

        let triage = triage_after_task_result(&record, &result, &[]).unwrap();
        let targets = crate::review_merge::task_thread_targets(&triage, &["a".to_string()], "dev-a");

        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].comment_id, "11");
    }

    #[test]
    fn finish_merge_on_an_already_pushed_correction_completes_the_record_without_pushing() {
        let dir = TempDir::new("merge-sticky");
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        write_correction_record(&dir.0, &record).unwrap();
        let snapshot = MergeSnapshot {
            pr: pr_ref(),
            state: PrState {
                state: "OPEN".into(),
                is_cross_repository: false,
                head_ref_oid: "def456".into(),
                head_ref_name: "feat".into(),
                base_ref_name: "main".into(),
            },
            target: "abc123".into(),
            rebased: false,
            correction_head: "def456".into(),
        };

        finish_merge(&dir.0, &snapshot, "def456").unwrap();
        let done = complete_record(&dir.0, record, |_| Ok(())).unwrap();

        assert_eq!(done.state, CorrectionState::Done);
        assert_eq!(read_correction_record(&dir.0).unwrap().state, CorrectionState::Done);
    }

    #[test]
    fn sticky_merge_applies_only_to_an_open_or_merged_pr_at_the_correction_head() {
        let pr = |state: &str, head: &str| PrState {
            state: state.into(),
            is_cross_repository: false,
            head_ref_oid: head.into(),
            head_ref_name: "feat".into(),
            base_ref_name: "main".into(),
        };
        assert!(sticky_merge_applies(&pr("OPEN", "def"), "abc", "def"));
        assert!(!sticky_merge_applies(&pr("CLOSED", "def"), "abc", "def"));
        assert!(sticky_merge_applies(&pr("MERGED", "def"), "abc", "def"));
        assert!(!sticky_merge_applies(&pr("OPEN", "xyz"), "abc", "def"));
    }

    #[test]
    fn finish_merge_refuses_a_closed_pr_already_at_the_correction_head() {
        let dir = TempDir::new("merge-closed");
        let snapshot = MergeSnapshot {
            pr: pr_ref(),
            state: PrState {
                state: "CLOSED".into(),
                is_cross_repository: false,
                head_ref_oid: "def456".into(),
                head_ref_name: "feat".into(),
                base_ref_name: "main".into(),
            },
            target: "abc123".into(),
            rebased: false,
            correction_head: "def456".into(),
        };

        assert_eq!(
            finish_merge(&dir.0, &snapshot, "def456").unwrap_err(),
            "la PR n'est plus ouverte"
        );
    }

    #[test]
    fn gated_head_must_match_the_correction_read_under_the_lock() {
        assert_eq!(check_gated_head("abc", "abc"), Ok(()));
        assert_eq!(check_gated_head("ABC", "abc"), Ok(()));
        assert_eq!(
            check_gated_head("abc", "def").unwrap_err(),
            "la correction a changé pendant la porte"
        );
    }

    #[test]
    fn only_a_refused_check_ref_format_names_an_invalid_branch() {
        assert_eq!(ref_format_verdict(Ok(true), "feat"), Ok(()));
        assert_eq!(
            ref_format_verdict(Ok(false), "feat..x").unwrap_err(),
            "nom de branche de la PR invalide : feat..x"
        );
        let spawn_error = std::io::Error::new(std::io::ErrorKind::NotFound, "absent");
        assert!(
            ref_format_verdict(Err(spawn_error), "feat")
                .unwrap_err()
                .starts_with("git introuvable : ")
        );
    }

    #[test]
    fn validate_head_ref_name_refuses_a_name_git_rejects() {
        let dir = TempDir::new("merge-ref-name");
        let (_remote, work) = pr_branch_fixture(&dir.0);

        assert_eq!(validate_head_ref_name(&work, "feat/x"), Ok(()));
        assert_eq!(
            validate_head_ref_name(&work, "feat..x").unwrap_err(),
            "nom de branche de la PR invalide : feat..x"
        );
    }

    #[test]
    fn merge_gate_retries_a_red_build_once_and_stops_without_detected_tests() {
        let settings = CorrectionSettings {
            build: Some("build".into()),
            test: Some("test".into()),
            retry_delay_ms: 0,
        };
        let builds = Cell::new(0);
        let decision = merge_decision_for(
            &settings,
            |command| {
                if command == "build" {
                    builds.set(builds.get() + 1);
                }
                outcome_of(command != "build")
            },
            |_| {},
            || Ok(Vec::new()),
            0,
        )
        .unwrap();
        assert_eq!(decision, MergeDecision::Stop(StopReason::BuildRed));
        assert_eq!(builds.get(), 2);

        let no_tests = CorrectionSettings {
            build: Some("build".into()),
            test: None,
            retry_delay_ms: 0,
        };
        let decision =
            merge_decision_for(&no_tests, |_| outcome_of(true), |_| {}, || Ok(Vec::new()), 0)
                .unwrap();
        assert_eq!(decision, MergeDecision::Stop(StopReason::TestsNotGreen));
    }

    #[test]
    fn merge_gate_stops_on_sensitive_files_and_blocking_findings_and_fails_closed_on_unreadable_diff() {
        let settings = CorrectionSettings {
            build: None,
            test: Some("test".into()),
            retry_delay_ms: 0,
        };
        let decide = |sensitive: Vec<String>, blocking: usize| {
            merge_decision_for(
                &settings,
                |_| outcome_of(true),
                |_| {},
                || Ok(sensitive),
                blocking,
            )
            .unwrap()
        };
        assert_eq!(
            decide(vec!["package.json".into()], 0),
            MergeDecision::Stop(StopReason::SensitiveZone(vec!["package.json".into()]))
        );
        assert_eq!(
            decide(Vec::new(), 2),
            MergeDecision::Stop(StopReason::BlockingRemaining(2))
        );
        assert_eq!(decide(Vec::new(), 0), MergeDecision::Merge);
        assert!(
            merge_decision_for(
                &settings,
                |_| outcome_of(true),
                |_| {},
                || Err("diff illisible".to_string()),
                0,
            )
            .is_err()
        );
    }

    #[test]
    fn blocking_remaining_after_cycle_one_relaunches_the_dispatch_without_push_or_alert() {
        let dir = TempDir::new("gate-relaunch");
        let review = review_in(&dir);
        let outcome = ControlReviewOutcome {
            verdict: ControlVerdict::Red,
            blocking_findings: 2,
            review_folder: control_folder(&review, "rev-1-control-1")
                .to_string_lossy()
                .into_owned(),
        };
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.cycles = 1;
        record.control_runs = 1;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Done,
            outcome: Some(outcome.clone()),
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let updates = Cell::new(0);
        let alerts = Cell::new(0);
        let dispatched = RefCell::new(Vec::<DispatchPlan>::new());
        let emit_updated = |_: &CorrectionRecord| -> Result<(), String> {
            updates.set(updates.get() + 1);
            Ok(())
        };
        let emit_alert = |_: &Alerte| -> Result<(), String> {
            alerts.set(alerts.get() + 1);
            Ok(())
        };
        let emit_dispatch = |plan: &DispatchPlan| -> Result<(), String> {
            dispatched.borrow_mut().push(plan.clone());
            Ok(())
        };
        let emit_control = |_: &ControlReviewEvent| -> Result<(), String> { Ok(()) };
        let emitters = CorrectionEmitters {
            updated: &emit_updated,
            alert: &emit_alert,
            control: &emit_control,
            dispatch: &emit_dispatch,
            retry_delay_ms: 0,
        };

        let relaunched = apply_control_gate_decision(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &outcome,
            Ok(GateStep::Decide(MergeDecision::Stop(StopReason::BlockingRemaining(2)), "head".into())),
            &emitters,
        )
        .unwrap();

        assert_eq!(relaunched.state, CorrectionState::Pending);
        assert_eq!(relaunched.cycles, 1);
        assert!(relaunched.alertes.is_empty());
        assert_eq!(read_correction_record(&review).unwrap(), relaunched);
        assert_eq!(updates.get(), 1);
        assert_eq!(alerts.get(), 0);
        let plans = dispatched.borrow();
        assert_eq!(plans.len(), 1);
        let control_briefs = control_folder(&review, "rev-1-control-1").join("briefs");
        let briefs: Vec<String> = plans[0].agents.iter().map(|agent| agent.brief.clone()).collect();
        assert_eq!(
            briefs,
            vec![
                control_briefs.join("orchestrateur.md").to_string_lossy().into_owned(),
                control_briefs.join("architecte.md").to_string_lossy().into_owned(),
            ]
        );
    }

    #[test]
    fn blocking_remaining_after_cycle_two_asks_the_human_before_stopping() {
        let dir = TempDir::new("gate-stop");
        let review = review_in(&dir);
        let outcome = ControlReviewOutcome {
            verdict: ControlVerdict::Red,
            blocking_findings: 1,
            review_folder: "rev-1-control-2".into(),
        };
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.cycles = CYCLE_LIMIT;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Done,
            outcome: Some(outcome.clone()),
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let dispatched = Cell::new(0);
        let emit_updated = |_: &CorrectionRecord| -> Result<(), String> { Ok(()) };
        let alerts = RefCell::new(Vec::<Alerte>::new());
        let emit_alert = |alerte: &Alerte| -> Result<(), String> {
            alerts.borrow_mut().push(alerte.clone());
            Ok(())
        };
        let emit_dispatch = |_: &DispatchPlan| -> Result<(), String> {
            dispatched.set(dispatched.get() + 1);
            Ok(())
        };
        let emit_control = |_: &ControlReviewEvent| -> Result<(), String> { Ok(()) };
        let emitters = CorrectionEmitters {
            updated: &emit_updated,
            alert: &emit_alert,
            control: &emit_control,
            dispatch: &emit_dispatch,
            retry_delay_ms: 0,
        };

        let asked = apply_control_gate_decision(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            &outcome,
            Ok(GateStep::Decide(MergeDecision::Stop(StopReason::BlockingRemaining(1)), "head".into())),
            &emitters,
        )
        .unwrap();

        assert_eq!(asked.state, CorrectionState::Alert);
        assert_eq!(asked.cycles, CYCLE_LIMIT);
        assert_eq!(dispatched.get(), 0);
        assert_eq!(read_correction_record(&review).unwrap(), asked);
        let alerts = alerts.borrow();
        assert_eq!(alerts.len(), 1);
        assert_eq!(alerts[0].kind, AlerteKind::Decision);
        assert_eq!(alerts[0].agent.as_deref(), Some("orchestrateur"));
        let ids: Vec<&str> = alerts[0].options.iter().map(|option| option.id.as_str()).collect();
        assert_eq!(ids, vec!["prolonger", "arreter"]);
    }

    #[test]
    fn running_can_relaunch_to_pending_but_a_finished_correction_cannot() {
        assert!(CorrectionState::Running.can_move_to(CorrectionState::Pending));
        assert!(!CorrectionState::Done.can_move_to(CorrectionState::Pending));
    }

    fn base_pr_cache(dir: &TempDir, base_files: &[(&str, &str)], pr_files: &[(&str, &str)]) -> String {
        let source = dir.0.join("source");
        fs::create_dir_all(&source).unwrap();
        git_stdout(&source, &["init", "-q"]).unwrap();
        git_stdout(&source, &["config", "user.email", "dev@example.com"]).unwrap();
        git_stdout(&source, &["config", "user.name", "Dev"]).unwrap();
        git_stdout(&source, &["checkout", "-q", "-b", "base"]).unwrap();
        write_repo_files(&source, base_files);
        git_stdout(&source, &["add", "-A"]).unwrap();
        git_stdout(&source, &["commit", "-q", "--allow-empty", "-m", "base"]).unwrap();
        git_stdout(&source, &["checkout", "-q", "-b", "pr"]).unwrap();
        write_repo_files(&source, pr_files);
        git_stdout(&source, &["add", "-A"]).unwrap();
        git_stdout(&source, &["commit", "-q", "--allow-empty", "-m", "pr"]).unwrap();
        let cache = dir.0.join("cache.git");
        git_stdout(
            &source,
            &["clone", "-q", "--bare", ".", cache.to_str().unwrap()],
        )
        .unwrap();
        cache.to_str().unwrap().to_string()
    }

    fn write_repo_files(root: &Path, files: &[(&str, &str)]) {
        for (path, body) in files {
            let file = root.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, body).unwrap();
        }
    }

    #[test]
    fn base_correction_config_is_read_from_the_base_branch_not_the_pr_branch() {
        let dir = TempDir::new("base-config");
        let cache = base_pr_cache(
            &dir,
            &[(
                CORRECTION_CONFIG_PATH,
                r#"{"version":1,"build":"base-build"}"#,
            )],
            &[(
                CORRECTION_CONFIG_PATH,
                r#"{"version":1,"build":"pr-build"}"#,
            )],
        );

        let base = base_correction_inputs(&cache, "base").unwrap().0.unwrap();
        assert_eq!(base.build.as_deref(), Some("base-build"));
        assert!(base_correction_inputs(&cache, "feat/x").is_err());
    }

    #[test]
    fn launch_settings_take_the_retry_delay_from_the_base_config() {
        let dir = TempDir::new("base-retry");
        let cache = base_pr_cache(
            &dir,
            &[(CORRECTION_CONFIG_PATH, r#"{"version":1,"retryDelayMs":7}"#)],
            &[],
        );
        assert_eq!(
            base_correction_settings(&cache, "base")
                .unwrap()
                .retry_delay_ms,
            7
        );

        let invalid = TempDir::new("base-retry-invalid");
        let cache = base_pr_cache(&invalid, &[(CORRECTION_CONFIG_PATH, "{not json")], &[]);
        assert!(base_correction_settings(&cache, "base").is_err());
    }

    #[test]
    fn each_control_launch_gets_its_own_review_id_and_folder() {
        let dir = TempDir::new("control-per-cycle");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        let mut record = running_with_task();
        record.cycles = 1;
        write_correction_record(&review, &record).unwrap();
        let hooks = quiet_hooks();
        let mut emit = |_: &CorrectionRecord| -> Result<(), String> { Ok(()) };
        let head = correction_worktree_head(&review);

        start_control_review(&review, "ws-1", "rev-1", &mut record, &head, &hooks, &mut emit).unwrap();
        assert_eq!(record.control_runs, 1);
        assert!(dir.0.join("rev-1-control-1").join("briefs").is_dir());

        start_control_review(&review, "ws-1", "rev-1", &mut record, &head, &hooks, &mut emit).unwrap();
        assert_eq!(record.control_runs, 2);
        assert_eq!(record.cycles, 1);
        assert!(dir.0.join("rev-1-control-1").is_dir());
        assert!(dir.0.join("rev-1-control-2").join("briefs").is_dir());
    }

    #[test]
    fn control_launch_checks_out_the_reviewed_head_inside_its_folder() {
        let dir = TempDir::new("control-worktree");
        let review = review_in(&dir);
        fs::write(review.join("review.json"), review_json_with_commit()).unwrap();
        let head = correction_worktree_head(&review);
        let mut record = running_with_task();
        record.cycles = 1;
        write_correction_record(&review, &record).unwrap();
        let events = RefCell::new(Vec::new());
        let emit_control = |event: &ControlReviewEvent| -> Result<(), String> {
            events.borrow_mut().push(event.clone());
            Ok(())
        };
        let hooks = ControlReviewHooks {
            retry_delay_ms: 0,
            emit_control: &emit_control,
            emit_alert: &no_emit_alert,
        };
        let mut emit = |_: &CorrectionRecord| -> Result<(), String> { Ok(()) };

        start_control_review(&review, "ws-1", "rev-1", &mut record, &head, &hooks, &mut emit).unwrap();

        let worktree = dir.0.join("rev-1-control-1").join(CONTROL_WORKTREE);
        assert_eq!(git_stdout(&worktree, &["rev-parse", "HEAD"]).unwrap().trim(), head);
        let events = events.into_inner();
        assert_eq!(events[0].worktree, worktree.to_string_lossy().into_owned());
    }

    #[test]
    fn red_verdict_from_a_folder_outside_the_control_pass_is_refused() {
        let dir = TempDir::new("control-misplaced");
        let review = review_in(&dir);
        seed_control_pass(&review, 1);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        record.state = CorrectionState::Running;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let misplaced = dir.0.join("ailleurs").join("rev-1-control-1");

        let err = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            ControlReviewOutcome {
                verdict: ControlVerdict::Red,
                blocking_findings: 1,
                review_folder: misplaced.to_string_lossy().into_owned(),
            },
            |_| Ok(()),
        )
        .unwrap_err();
        assert!(err.contains("autre passe"));
        let kept = read_correction_record(&review).unwrap();
        assert_eq!(kept.control_review.unwrap().status, ControlReviewStatus::Pending);
    }

    #[test]
    fn control_verdict_of_an_earlier_pass_is_refused_after_a_relaunch() {
        let dir = TempDir::new("control-stale-pass");
        let review = review_in(&dir);
        seed_control_pass(&review, 1);
        seed_control_pass(&review, 2);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.control_runs = 2;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();
        let verdict = |folder: &str| ControlReviewOutcome {
            verdict: ControlVerdict::Green,
            blocking_findings: 0,
            review_folder: folder.into(),
        };

        let err = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            verdict(&control_folder(&review, "rev-1-control-1").to_string_lossy()),
            |_| Ok(()),
        )
        .unwrap_err();
        assert!(err.contains("autre passe"));
        let kept = read_correction_record(&review).unwrap();
        assert_eq!(kept.control_review.unwrap().status, ControlReviewStatus::Pending);

        let (_, fresh) = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            verdict(&control_folder(&review, "rev-1-control-2").to_string_lossy()),
            |_| Ok(()),
        )
        .unwrap();
        assert!(fresh);
    }

    #[test]
    fn control_verdict_on_a_head_other_than_the_reviewed_one_is_refused() {
        let dir = TempDir::new("control-moved-head");
        let review = review_in(&dir);
        seed_control_pass(&review, 1);
        let worktree = review.join(CORRECTION_WORKTREE);
        git_stdout(
            &worktree,
            &["-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "moved"],
        )
        .unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        record.control_runs = 1;
        record.control_review = Some(ControlReview {
            status: ControlReviewStatus::Pending,
            outcome: None,
            head_sha: None,
        });
        write_correction_record(&review, &record).unwrap();

        let err = record_control_review_outcome_with(
            &review,
            "ws-1",
            "rev-1",
            &CorrectionLocks::default(),
            ControlReviewOutcome {
                verdict: ControlVerdict::Green,
                blocking_findings: 0,
                review_folder: control_folder(&review, "rev-1-control-1")
                    .to_string_lossy()
                    .into_owned(),
            },
            |_| Ok(()),
        )
        .unwrap_err();
        assert!(err.contains("pas celle relue"));
        let kept = read_correction_record(&review).unwrap();
        assert_eq!(kept.control_review.unwrap().status, ControlReviewStatus::Pending);
    }

    #[test]
    fn control_blocking_count_reads_the_correctable_comments_of_the_control_folder() {
        let dir = TempDir::new("control-count");
        let review = review_in(&dir);
        let control = dir.0.join("rev-1-control-1");
        fs::create_dir_all(&control).unwrap();
        assert!(control_blocking_count(&review, "rev-1-control-1").is_err());

        fs::write(
            control.join("commentaires.json"),
            r#"{"version":1,"comments":[{"severity":"bloquant"},{"severity":"mineur"},{"severity":"bloquant"}]}"#,
        )
        .unwrap();
        assert_eq!(control_blocking_count(&review, "rev-1-control-1").unwrap(), 3);
    }

    #[test]
    fn control_block_motif_reads_the_blocage_written_by_the_control_reviewer() {
        let dir = TempDir::new("control-blocage");
        let review = review_in(&dir);
        let control = dir.0.join("rev-1-control-1");
        fs::create_dir_all(&control).unwrap();
        assert!(control_block_motif(&review, "rev-1-control-1").unwrap().is_none());

        fs::write(
            control.join(CONTROL_BLOCAGE_FILE),
            r#"{"motif":"worktree illisible","occurrence":"2026-12-11T10:42:00Z"}"#,
        )
        .unwrap();
        let blocage = control_block_motif(&review, "rev-1-control-1").unwrap().unwrap();
        assert_eq!(blocage.motif, "worktree illisible");
        assert_eq!(blocage.occurrence, "2026-12-11T10:42:00Z");

        fs::write(control.join(CONTROL_BLOCAGE_FILE), r#"{"motif":"ancienne forme"}"#).unwrap();
        let blocage = control_block_motif(&review, "rev-1-control-1").unwrap().unwrap();
        assert_eq!(blocage.motif, "ancienne forme");
        assert_eq!(blocage.occurrence, "");

        fs::write(control.join(CONTROL_BLOCAGE_FILE), "pas du json").unwrap();
        assert!(control_block_motif(&review, "rev-1-control-1").is_err());
    }

    #[test]
    fn fils_a_verifier_lists_the_fixed_constats_that_have_a_thread() {
        let constat = |id: &str, status: ConstatStatus, comment_id: Option<&str>| Constat {
            id: id.into(),
            severity: None,
            path: "src/a.rs".into(),
            line: 4,
            comment_id: comment_id.map(String::from),
            status,
            reponse: Some(format!("réponse {id}")),
            duplicate_comment_ids: Vec::new(),
        };
        let triage = vec![
            constat("fixed-thread", ConstatStatus::Fixed, Some("c1")),
            constat("fixed-no-thread", ConstatStatus::Fixed, None),
            constat("todo-thread", ConstatStatus::ToProcess, Some("c2")),
        ];

        let ids: Vec<String> = fils_a_verifier(&triage)
            .fils
            .into_iter()
            .map(|fil| fil.constat_id)
            .collect();
        assert_eq!(ids, vec!["fixed-thread".to_string()]);
    }

    #[test]
    fn read_validated_constats_keeps_only_the_fixes_the_control_validated() {
        let dir = TempDir::new("fils-verdict");
        assert_eq!(read_validated_constats(&dir.0).unwrap(), Vec::<String>::new());

        fs::write(
            dir.0.join("fils.json"),
            r#"{"fils":[{"constatId":"a","corrige":true,"motif":"ok"},{"constatId":"b","corrige":false,"motif":"absent"}]}"#,
        )
        .unwrap();
        assert_eq!(read_validated_constats(&dir.0).unwrap(), vec!["a".to_string()]);

        fs::write(
            dir.0.join("fils.json"),
            r#"{"fils":[{"constatId":"a","corrige":"oui","motif":"ok"}]}"#,
        )
        .unwrap();
        assert!(read_validated_constats(&dir.0).is_err());
    }

    #[test]
    fn relaunch_imports_the_control_constats_once_under_their_pass_suffix() {
        let dir = TempDir::new("control-import");
        let review = review_in(&dir);
        let control = dir.0.join("rev-1-control-1");
        fs::create_dir_all(&control).unwrap();
        fs::write(
            control.join("reviewers.json"),
            serde_json::json!({ "version": 1, "reviewers": ["securite"] }).to_string(),
        )
        .unwrap();
        write_comments(&control, &[comment("securite", 3, "faille", "bloquant")]);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        record.triage.push(Constat {
            id: "old".to_string(),
            severity: None,
            path: "src/a.rs".to_string(),
            line: 1,
            comment_id: None,
            status: ConstatStatus::Fixed,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        });

        assert!(import_control_constats(&review, "rev-1", &mut record).unwrap());
        assert_eq!(record.triage.len(), 2);
        assert!(record.triage.iter().any(|c| c.id == "old" && c.status == ConstatStatus::Fixed));
        assert!(record
            .triage
            .iter()
            .any(|c| c.id.ends_with("-r1") && c.status == ConstatStatus::ToProcess));

        assert!(!import_control_constats(&review, "rev-1", &mut record).unwrap());
        assert_eq!(record.triage.len(), 2);
    }

    #[test]
    fn control_constat_on_a_known_line_reopens_it_and_keeps_its_thread_as_duplicate() {
        let dir = TempDir::new("control-dedupe");
        let review = review_in(&dir);
        let control = dir.0.join("rev-1-control-1");
        fs::create_dir_all(&control).unwrap();
        fs::write(
            control.join("reviewers.json"),
            serde_json::json!({ "version": 1, "reviewers": ["securite"] }).to_string(),
        )
        .unwrap();
        write_comments(&control, &[comment("securite", 3, "faille", "bloquant")]);
        let proposal = crate::review_comments::proposal_id("securite", "src/lib.rs", 3, "faille");
        let publications = serde_json::json!({
            "version": 1,
            "publications": {
                proposal: { "state": "publiée", "reviewedCommit": "", "commentId": "777", "updatedAt": 1 }
            }
        });
        fs::write(control.join("publications.json"), publications.to_string()).unwrap();
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.control_runs = 1;
        record.triage.push(Constat {
            id: "source".to_string(),
            severity: None,
            path: "src/lib.rs".to_string(),
            line: 3,
            comment_id: Some("555".to_string()),
            status: ConstatStatus::Fixed,
            reponse: Some("corrigé".to_string()),
            duplicate_comment_ids: Vec::new(),
        });

        assert!(import_control_constats(&review, "rev-1", &mut record).unwrap());
        assert_eq!(record.triage.len(), 1);
        let constat = &record.triage[0];
        assert!(matches!(constat.status, ConstatStatus::ToProcess));
        assert_eq!(constat.reponse, None);
        assert_eq!(constat.comment_id.as_deref(), Some("555"));
        assert_eq!(constat.duplicate_comment_ids, vec!["777".to_string()]);
    }

    #[test]
    fn recycle_puts_failed_constats_back_to_triage_once() {
        let constat = |id: &str, status| Constat {
            id: id.to_string(),
            severity: None,
            path: "src/a.rs".to_string(),
            line: 1,
            comment_id: None,
            status,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        };
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.triage.push(constat("failed", ConstatStatus::Failed));
        record.triage.push(constat("fixed", ConstatStatus::Fixed));

        assert!(recycle_failed_constats(&mut record));
        assert!(matches!(record.triage[0].status, ConstatStatus::ToProcess));
        assert!(matches!(record.triage[1].status, ConstatStatus::Fixed));
        assert!(!recycle_failed_constats(&mut record));
    }

    #[test]
    fn cycle_folder_is_the_last_control_pass_once_one_has_run() {
        let dir = TempDir::new("cycle-folder");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        assert_eq!(cycle_folder(&review, "rev-1", &record), review);

        record.control_runs = 2;
        assert_eq!(cycle_folder(&review, "rev-1", &record), dir.0.join("rev-1-control-2"));
    }

    #[test]
    fn refused_dispatch_stays_stopped_when_the_alert_fails_to_emit() {
        let dir = TempDir::new("refused-emit");
        write_correction_record(&dir.0, &CorrectionRecord::new("rev-1", "abc123", 1)).unwrap();
        let locks = CorrectionLocks::default();

        let record = report_dispatch_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            DispatchOutcome::Refused,
            None,
            |_| Ok(()),
            |_| Err("alerte perdue".to_string()),
        )
        .unwrap();

        assert_eq!(record.state, CorrectionState::Stopped);
        assert_eq!(read_correction_record(&dir.0).unwrap().state, CorrectionState::Stopped);
    }

    #[test]
    fn correction_worktree_refuses_an_existing_directory_without_touching_the_record() {
        let dir = TempDir::new("correction-worktree");
        fs::create_dir_all(dir.0.join("correction")).unwrap();

        let err = create_correction_worktree(&dir.0, &dir.0, "rev-1", &pr_ref()).unwrap_err();

        assert!(err.contains("existe déjà"));
        assert!(!dir.0.join(CORRECTION_FILE).exists());
    }

    fn pr_ref() -> PrRef {
        PrRef {
            owner: "jm-parent".into(),
            repo: "Swarmify".into(),
            number: 123,
        }
    }

    /// Cache bare `repos/jm-parent/Swarmify.git` ; le head compte deux commits, `a.txt` vaut `v1` puis `v2`.
    /// Renvoie le workspace et le sha du premier commit (la review).
    fn cache_with_two_commits(root: &Path) -> (PathBuf, String) {
        let source = root.join("source");
        fs::create_dir_all(&source).unwrap();
        git_stdout(&source, &["init", "-q"]).unwrap();
        git_stdout(&source, &["config", "user.email", "dev@example.com"]).unwrap();
        git_stdout(&source, &["config", "user.name", "Dev"]).unwrap();
        fs::write(source.join("a.txt"), "v1\n").unwrap();
        git_stdout(&source, &["add", "-A"]).unwrap();
        git_stdout(&source, &["commit", "-q", "-m", "premier"]).unwrap();
        let reviewed = git_stdout(&source, &["rev-parse", "HEAD"])
            .unwrap()
            .trim()
            .to_string();
        fs::write(source.join("a.txt"), "v2\n").unwrap();
        git_stdout(&source, &["commit", "-q", "-am", "second"]).unwrap();

        let ws = root.join("ws");
        let cache = ws.join("repos").join("jm-parent").join("Swarmify.git");
        fs::create_dir_all(cache.parent().unwrap()).unwrap();
        git_stdout(
            &source,
            &["clone", "-q", "--bare", ".", cache.to_str().unwrap()],
        )
        .unwrap();
        (ws, reviewed)
    }

    fn cache_path(ws: &Path) -> PathBuf {
        ws.join("repos").join("jm-parent").join("Swarmify.git")
    }

    /// Commande git sur le dépôt bare désigné par `--git-dir`, comme le fait le code de production.
    fn git_in_cache(cache: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .arg("--git-dir")
            .arg(cache)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    fn write_review(root: &Path, reviewed: &str) -> PathBuf {
        let review = root.join("review");
        fs::create_dir_all(&review).unwrap();
        fs::write(
            review.join("review.json"),
            review_json_with_commit().replace("abc123", reviewed),
        )
        .unwrap();
        fs::write(review.join("pr.md"), "corps de PR\n").unwrap();
        fs::write(review.join("pr.diff"), "diff relu\n").unwrap();
        review
    }

    #[test]
    fn correction_worktree_branches_from_the_reviewed_commit_and_keeps_the_evidence() {
        let dir = TempDir::new("correction-branch");
        let (ws, reviewed) = cache_with_two_commits(&dir.0);
        let review = write_review(&dir.0, &reviewed);
        let evidence = ["review.json", "pr.md", "pr.diff"];
        let before: Vec<Vec<u8>> = evidence
            .iter()
            .map(|name| fs::read(review.join(name)).unwrap())
            .collect();

        let worktree = create_correction_worktree(&ws, &review, "rev-1", &pr_ref()).unwrap();

        let worktree = Path::new(&worktree);
        assert_eq!(
            git_stdout(worktree, &["rev-parse", "--abbrev-ref", "HEAD"])
                .unwrap()
                .trim(),
            "swarmify/correction-rev-1"
        );
        assert_eq!(
            fs::read_to_string(worktree.join("a.txt")).unwrap().trim(),
            "v1"
        );
        assert_eq!(
            git_in_cache(
                &cache_path(&ws),
                &["rev-parse", "refs/heads/swarmify/correction-rev-1"]
            )
            .trim(),
            reviewed
        );
        let after: Vec<Vec<u8>> = evidence
            .iter()
            .map(|name| fs::read(review.join(name)).unwrap())
            .collect();
        assert_eq!(before, after);
    }

    #[test]
    fn correction_worktree_is_removed_when_the_branch_cannot_be_created() {
        let dir = TempDir::new("correction-branch-conflict");
        let (ws, reviewed) = cache_with_two_commits(&dir.0);
        let cache = cache_path(&ws);
        git_in_cache(
            &cache,
            &["branch", "swarmify/correction-rev-1", &reviewed],
        );
        let review = write_review(&dir.0, &reviewed);

        let err = create_correction_worktree(&ws, &review, "rev-1", &pr_ref()).unwrap_err();

        assert!(!err.is_empty());
        assert!(!review.join(CORRECTION_WORKTREE).exists());
        let worktrees = git_in_cache(&cache, &["worktree", "list", "--porcelain"]);
        assert_eq!(
            worktrees.lines().filter(|l| l.starts_with("worktree ")).count(),
            1
        );
    }

    #[test]
    fn correction_worktree_refuses_a_review_without_reviewed_commit() {
        let dir = TempDir::new("correction-no-commit");
        let review = dir.0.join("review");
        fs::create_dir_all(&review).unwrap();
        let mut record: Value = serde_json::from_str(&review_json_with_commit()).unwrap();
        record.as_object_mut().unwrap().remove("reviewedCommit");
        fs::write(review.join("review.json"), record.to_string()).unwrap();

        let err = create_correction_worktree(&dir.0, &review, "rev-1", &pr_ref()).unwrap_err();

        assert!(err.contains("reviewedCommit absent"));
        assert!(!review.join(CORRECTION_WORKTREE).exists());
    }

    #[test]
    fn ensure_correction_worktree_creates_it_once_and_reuses_it_on_later_cycles() {
        let dir = TempDir::new("correction-ensure");
        let (ws, reviewed) = cache_with_two_commits(&dir.0);
        let review = write_review(&dir.0, &reviewed);

        ensure_correction_worktree(&ws, &review, "rev-1").unwrap();
        assert!(review.join(CORRECTION_WORKTREE).join("a.txt").exists());

        ensure_correction_worktree(&ws, &review, "rev-1").unwrap();
    }

    #[test]
    fn a_failed_worktree_at_start_stops_the_correction_with_a_visible_blocage() {
        let dir = TempDir::new("start-worktree-failure");
        fs::write(dir.0.join("review.json"), review_json_with_commit()).unwrap();
        let locks = CorrectionLocks::default();
        let alerts = RefCell::new(Vec::new());

        let err = start_correction_with(
            &dir.0,
            "ws-1",
            "rev-1",
            &locks,
            |_| panic!("pas de plan dev sans worktree de correction"),
            |_| Ok(()),
            |alerte| {
                alerts.borrow_mut().push((alerte.kind, alerte.message.clone()));
                Ok(())
            },
            || ensure_correction_worktree(&dir.0, &dir.0, "rev-1"),
        )
        .unwrap_err();

        assert!(err.contains("worktree de correction impossible"));
        let stored = read_correction_record(&dir.0).unwrap();
        assert_eq!(stored.state, CorrectionState::Stopped);
        assert_eq!(stored.alertes.len(), 1);
        assert_eq!(stored.alertes[0].kind, AlerteKind::Blocage);
        assert_eq!(alerts.borrow().len(), 1);
    }

    #[test]
    fn merge_outcome_is_optional_and_serialized_as_camel_case() {
        let mut record = CorrectionRecord::new("rev-1", "sha-1", 1);
        let legacy = serde_json::to_value(&record).unwrap();
        assert!(legacy.get("mergeOutcome").is_none());
        let parsed: CorrectionRecord = serde_json::from_value(legacy).unwrap();
        assert_eq!(parsed.merge_outcome, None);

        record.merge_outcome = Some(super::MergeOutcome {
            result: super::MergeResult::Refused,
            reason: Some("stop phrase".into()),
        });
        let value = serde_json::to_value(&record).unwrap();
        assert_eq!(
            value["mergeOutcome"],
            serde_json::json!({ "result": "refused", "reason": "stop phrase" })
        );
        let back: CorrectionRecord = serde_json::from_value(value).unwrap();
        assert_eq!(back.merge_outcome, record.merge_outcome);
    }

    #[test]
    fn merged_merge_outcome_round_trips_through_json() {
        let mut record = CorrectionRecord::new("rev-1", "sha-1", 1);
        record.merge_outcome = Some(super::MergeOutcome {
            result: super::MergeResult::Merged,
            reason: None,
        });
        let json = serde_json::to_string(&record).unwrap();
        assert!(json.contains(r#""mergeOutcome":{"result":"merged"}"#));
        let back: CorrectionRecord = serde_json::from_str(&json).unwrap();
        assert_eq!(back, record);
    }

    #[test]
    fn blocages_of_the_same_cause_get_distinct_occurrences() {
        let dir = TempDir::new("occurrence-distinct");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        write_correction_record(&review, &record).unwrap();

        for _ in 0..2 {
            record.state = CorrectionState::Running;
            stop_with_blocage(&review, &mut record, "même cause".into(), None, |_| Ok(()), |_| Ok(())).unwrap();
        }

        let first = record.alertes[0].occurrence.clone().unwrap();
        let second = record.alertes[1].occurrence.clone().unwrap();
        assert!(!first.is_empty() && !second.is_empty());
        assert_ne!(first, second);
    }

    #[test]
    fn stop_with_blocage_occurrence_keeps_the_given_occurrence() {
        let dir = TempDir::new("occurrence-given");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        write_correction_record(&review, &record).unwrap();

        stop_with_blocage_occurrence(
            &review,
            &mut record,
            "motif".into(),
            None,
            Some("x".into()),
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        assert_eq!(record.alertes[0].occurrence.as_deref(), Some("x"));
    }

    #[test]
    fn stop_with_blocage_occurrence_mints_one_for_an_empty_occurrence() {
        let dir = TempDir::new("occurrence-empty");
        let review = review_in(&dir);
        let mut record = CorrectionRecord::new("rev-1", "abc123", 1);
        record.state = CorrectionState::Running;
        write_correction_record(&review, &record).unwrap();

        stop_with_blocage_occurrence(
            &review,
            &mut record,
            "motif".into(),
            None,
            Some(String::new()),
            |_| Ok(()),
            |_| Ok(()),
        )
        .unwrap();

        let occurrence = record.alertes[0].occurrence.clone().unwrap();
        assert!(!occurrence.is_empty());
    }
}
