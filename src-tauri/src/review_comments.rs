//! Publication validée des commentaires de review sur GitHub (spec 011).

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State};

use crate::github::{is_valid_name, run_gh, run_gh_stdin};
use crate::hooks::{now_ms, write_atomic};
use crate::review_dispatch::{
    gh_failure, is_confined_relative, read_review_reviewers, validate_pr_ref,
};
use crate::reviews::{
    PrRef, ReviewLocks, ReviewState, Severity, read_review_record, review_dir, with_review_lock,
};

const COMMENTS_FILE: &str = "commentaires.json";
const COMMENTS_VERSION: u64 = 1;
const PR_DIFF_FILE: &str = "pr.diff";
const MAX_BODY_CHARS: usize = 65_536;
const PUBLICATIONS_FILE: &str = "publications.json";
const PUBLICATIONS_VERSION: u32 = 1;
const PUBLICATION_SOURCE_FILE: &str = "publication-source.json";
const PUBLICATION_SOURCE_VERSION: u32 = 1;
const FNV_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProposalState {
    #[serde(rename = "en attente")]
    Pending,
    #[serde(rename = "en cours")]
    InFlight,
    #[serde(rename = "publiée")]
    Published,
    #[serde(rename = "rejetée")]
    Rejected,
    #[serde(rename = "échec")]
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Placement {
    Inline,
    General,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub id: String,
    pub reviewer: String,
    pub path: String,
    pub line: u64,
    pub body: String,
    pub placement: Placement,
    pub state: ProposalState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    pub reviewed_commit: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub severity: Option<Severity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RejectedEntry {
    pub index: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reviewer: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CommentsStatus {
    Absent,
    Ok,
    Illisible,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCommentsView {
    pub status: CommentsStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_reason: Option<String>,
    pub proposals: Vec<Proposal>,
    pub rejected: Vec<RejectedEntry>,
    /// Problèmes non bloquants (pr.diff, publications.json, review.json) : la lecture continue.
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicationEntry {
    pub state: ProposalState,
    pub reviewed_commit: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_id: Option<String>,
    /// Placement effectivement publié ; absent tant que la publication n'a pas réussi.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement: Option<Placement>,
    pub updated_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicationsFile {
    pub version: u32,
    #[serde(default)]
    pub publications: BTreeMap<String, PublicationEntry>,
}

impl PublicationsFile {
    fn empty() -> Self {
        Self {
            version: PUBLICATIONS_VERSION,
            publications: BTreeMap::new(),
        }
    }
}

fn fnv1a_64(input: &str) -> u64 {
    input.bytes().fold(FNV_OFFSET_BASIS, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(FNV_PRIME)
    })
}

pub(crate) fn proposal_id(reviewer: &str, path: &str, line: u64, body: &str) -> String {
    let line = line.to_string();
    format!(
        "{:016x}",
        fnv1a_64(&[reviewer, path, line.as_str(), body].join("\0"))
    )
}

fn hunk_new_start(header: &str) -> Option<u64> {
    let new_range = header
        .split_whitespace()
        .find(|token| token.starts_with('+'))?;
    new_range[1..].split(',').next()?.parse().ok()
}

// `/dev/null` (fichier supprimé) et les chemins entre guillemets n'ont pas de ligne reconnue.
fn new_side_path(target: &str) -> Option<&str> {
    let target = target.trim_end_matches('\t');
    if target.starts_with('"') {
        return None;
    }
    target.strip_prefix("b/")
}

/// Lignes du côté nouveau de `pr.diff`, par chemin (R4).
pub(crate) fn new_side_lines(diff: &str) -> HashMap<String, HashSet<u64>> {
    let mut lines: HashMap<String, HashSet<u64>> = HashMap::new();
    let mut path: Option<&str> = None;
    let mut next_line: Option<u64> = None;
    let mut in_hunk = false;
    for line in diff.lines() {
        if line.starts_with("diff --git ") {
            path = None;
            next_line = None;
            in_hunk = false;
        } else if in_hunk && line.starts_with([' ', '+', '-', '\\']) {
            // Une ligne `-` ou `\ No newline` n'existe pas dans le côté nouveau.
            if !line.starts_with(['-', '\\']) {
                if let (Some(path), Some(number)) = (path, next_line) {
                    lines.entry(path.to_string()).or_default().insert(number);
                }
                next_line = next_line.map(|number| number + 1);
            }
        } else if line.starts_with("@@") {
            in_hunk = true;
            next_line = hunk_new_start(line);
        } else if let Some(target) = line.strip_prefix("+++ ") {
            path = new_side_path(target);
        }
    }
    lines
}

pub(crate) fn read_publications(dir: &Path) -> Result<PublicationsFile, String> {
    let body = match fs::read_to_string(dir.join(PUBLICATIONS_FILE)) {
        Ok(body) => body,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(PublicationsFile::empty()),
        Err(err) => return Err(format!("publications.json illisible : {err}")),
    };
    let file: PublicationsFile =
        serde_json::from_str(&body).map_err(|err| format!("publications.json invalide : {err}"))?;
    if file.version != PUBLICATIONS_VERSION {
        return Err(format!(
            "version de publications.json non prise en charge : {}",
            file.version
        ));
    }
    Ok(file)
}

/// Lit, modifie puis écrit `publications.json` sous le verrou de la review. Un fichier illisible
/// n'est jamais écrasé : la mise à jour échoue et le fichier reste tel quel.
pub(crate) fn update_publications<T>(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    mutate: impl FnOnce(&mut PublicationsFile) -> Result<T, String>,
) -> Result<T, String> {
    with_review_lock(locks, review_id, || {
        let mut file = read_publications(dir)?;
        let before = file.clone();
        let result = mutate(&mut file)?;
        if file != before {
            write_publications(dir, &file)?;
        }
        Ok(result)
    })
}

fn write_publications(dir: &Path, file: &PublicationsFile) -> Result<(), String> {
    let mut body = serde_json::to_string_pretty(file).map_err(|err| err.to_string())?;
    body.push('\n');
    write_atomic(&dir.join(PUBLICATIONS_FILE), &body)
}

enum CommentsFile {
    Absent,
    Readable(Vec<Value>),
    Unreadable(String),
}

#[derive(Deserialize)]
struct RawCommentsFile {
    version: Option<u64>,
    comments: Option<Vec<Value>>,
}

fn read_comments_file(dir: &Path) -> CommentsFile {
    let body = match fs::read_to_string(dir.join(COMMENTS_FILE)) {
        Ok(body) => body,
        Err(err) if err.kind() == ErrorKind::NotFound => return CommentsFile::Absent,
        Err(err) => {
            return CommentsFile::Unreadable(format!("commentaires.json illisible : {err}"));
        }
    };
    let file: RawCommentsFile = match serde_json::from_str(&body) {
        Ok(file) => file,
        Err(err) => return CommentsFile::Unreadable(format!("commentaires.json invalide : {err}")),
    };
    if file.version != Some(COMMENTS_VERSION) {
        let version = file
            .version
            .map_or("absente".to_string(), |v| v.to_string());
        return CommentsFile::Unreadable(format!(
            "version de commentaires.json non prise en charge : {version}"
        ));
    }
    match file.comments {
        Some(comments) => CommentsFile::Readable(comments),
        None => CommentsFile::Unreadable("commentaires.json : champ comments absent".to_string()),
    }
}

/// Nombre de commentaires à corriger (`bloquant`, `majeur`, `mineur`) de `commentaires.json`, lus tels quels (FR-002). Un fichier absent ou illisible est une erreur.
pub(crate) fn blocking_comment_count(dir: &Path) -> Result<u32, String> {
    match read_comments_file(dir) {
        CommentsFile::Readable(comments) => {
            let count = comments
                .iter()
                .filter(|entry| {
                    matches!(
                        entry.get("severity").and_then(Value::as_str),
                        Some("bloquant" | "majeur" | "mineur")
                    )
                })
                .count();
            u32::try_from(count).map_err(|err| err.to_string())
        }
        CommentsFile::Absent => Err("commentaires.json absent".to_string()),
        CommentsFile::Unreadable(err) => Err(err),
    }
}

struct CheckedComment {
    reviewer: String,
    path: String,
    line: u64,
    body: String,
    severity: Option<Severity>,
}

/// Règles de `contracts/commentaires-json.md`. Une ligne hors diff n'est pas refusée : elle
/// devient un commentaire général au placement.
fn check_comment(entry: &Value, known: &[String]) -> Result<CheckedComment, String> {
    if !entry.is_object() {
        return Err("entrée qui n'est pas un objet".into());
    }
    let reviewer = entry
        .get("reviewer")
        .and_then(Value::as_str)
        .ok_or("reviewer absent ou non textuel")?;
    if !known.iter().any(|name| name == reviewer) {
        return Err(format!("reviewer inconnu : {reviewer}"));
    }
    let path = entry
        .get("path")
        .and_then(Value::as_str)
        .ok_or("path absent ou non textuel")?;
    if !is_confined_relative(path) {
        return Err(format!("chemin refusé : {path}"));
    }
    let line = entry
        .get("line")
        .and_then(Value::as_u64)
        .filter(|line| *line >= 1)
        .ok_or("line doit être un entier supérieur ou égal à 1")?;
    let body = entry
        .get("body")
        .and_then(Value::as_str)
        .ok_or("body absent ou non textuel")?;
    if body.trim().is_empty() {
        return Err("body vide".into());
    }
    if body.chars().count() > MAX_BODY_CHARS {
        return Err(format!(
            "body trop long (maximum {MAX_BODY_CHARS} caractères)"
        ));
    }
    // Absente dans les constats écrits avant la spec 012, ou nulle : elle reste None, jamais devinée.
    let severity = match entry.get("severity") {
        None | Some(Value::Null) => None,
        Some(value) => Some(
            serde_json::from_value::<Severity>(value.clone())
                .map_err(|_| format!("gravité inconnue : {value}"))?,
        ),
    };
    Ok(CheckedComment {
        reviewer: reviewer.to_string(),
        path: path.to_string(),
        line,
        body: body.to_string(),
        severity,
    })
}

fn read_side_lines(dir: &Path, warnings: &mut Vec<String>) -> HashMap<String, HashSet<u64>> {
    match fs::read_to_string(dir.join(PR_DIFF_FILE)) {
        Ok(diff) => new_side_lines(&diff),
        Err(err) => {
            warnings.push(format!(
                "pr.diff illisible, toutes les propositions sont générales : {err}"
            ));
            HashMap::new()
        }
    }
}

/// Relit `publications.json` sous verrou et normalise les publications interrompues (R7). Un fichier
/// illisible n'est jamais écrasé : il donne un avertissement et aucune publication n'est affichée.
fn settle_publications(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    warnings: &mut Vec<String>,
) -> PublicationsFile {
    with_review_lock(locks, review_id, || {
        let mut file = match read_publications(dir) {
            Ok(file) => file,
            Err(err) => {
                warnings.push(format!("{err} ; aucune publication n'est affichée"));
                return PublicationsFile::empty();
            }
        };
        if mark_interrupted(review_id, &mut file)
            && let Err(err) = write_publications(dir, &file)
        {
            warnings.push(err);
        }
        file
    })
}

/// Un `en cours` qui n'est pas en vol dans ce processus est une publication interrompue : il devient
/// `échec` « interrompue », et seul un clic sur « Réessayer » le republie. Retourne `true` si `file`
/// a changé.
fn mark_interrupted(review_id: &str, file: &mut PublicationsFile) -> bool {
    let active = in_flight();
    let mut changed = false;
    for (id, entry) in file.publications.iter_mut() {
        let key: InFlightKey = (review_id.to_string(), id.clone());
        if entry.state == ProposalState::InFlight && !active.contains(&key) {
            entry.state = ProposalState::Failed;
            entry.reason = Some("interrompue".into());
            entry.updated_at = now_ms();
            changed = true;
        }
    }
    changed
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SourceKind {
    Review,
    Control,
}

/// PR et commit relu d'un dossier de publication.
struct PublicationSource {
    pr_ref: PrRef,
    reviewed_commit: String,
    kind: SourceKind,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublicationSourceFile {
    version: u32,
    pr_ref: PrRef,
    reviewed_commit: String,
}

/// `publication-source.json` pour une revue de contrôle, sinon `review.json` de la review source.
fn publication_source(dir: &Path) -> Result<PublicationSource, String> {
    match fs::read_to_string(dir.join(PUBLICATION_SOURCE_FILE)) {
        Ok(text) => {
            let file: PublicationSourceFile = serde_json::from_str(&text)
                .map_err(|err| format!("{PUBLICATION_SOURCE_FILE} illisible : {err}"))?;
            if file.version != PUBLICATION_SOURCE_VERSION {
                return Err(format!(
                    "{PUBLICATION_SOURCE_FILE} : version {} non prise en charge",
                    file.version
                ));
            }
            Ok(PublicationSource {
                pr_ref: file.pr_ref,
                reviewed_commit: file.reviewed_commit,
                kind: SourceKind::Control,
            })
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {
            let record = read_review_record(dir)?;
            Ok(PublicationSource {
                pr_ref: record.pr_ref,
                // Absent avant la spec 011 : la publication refusera la proposition.
                reviewed_commit: record.reviewed_commit.unwrap_or_default(),
                kind: SourceKind::Review,
            })
        }
        Err(err) => Err(format!("{PUBLICATION_SOURCE_FILE} illisible : {err}")),
    }
}

/// Écrit `publication-source.json` dans le dossier d'une revue de contrôle, pour qu'elle publie
/// sous les règles de la review source (spec 012, FR-013).
pub(crate) fn write_control_publication_source(
    dir: &Path,
    pr_ref: &PrRef,
    reviewed_commit: &str,
    source_review_id: &str,
) -> Result<(), String> {
    let body = json!({
        "version": PUBLICATION_SOURCE_VERSION,
        "prRef": pr_ref,
        "reviewedCommit": reviewed_commit,
        "sourceReviewId": source_review_id,
    });
    write_atomic(&dir.join(PUBLICATION_SOURCE_FILE), &body.to_string())
}

/// Commit relu par la revue de contrôle du dossier `dir` : refuse un dossier qui n'est pas une revue de contrôle.
pub(crate) fn control_reviewed_commit(dir: &Path) -> Result<String, String> {
    match publication_source(dir)? {
        PublicationSource {
            reviewed_commit,
            kind: SourceKind::Control,
            ..
        } => Ok(reviewed_commit),
        _ => Err(format!("{PUBLICATION_SOURCE_FILE} absent du dossier de la revue de contrôle")),
    }
}

fn read_publication_source(dir: &Path, warnings: &mut Vec<String>) -> Option<PublicationSource> {
    match publication_source(dir) {
        Ok(source) => Some(source),
        Err(err) => {
            warnings.push(format!("{err} ; le commit relu est inconnu"));
            None
        }
    }
}

fn to_proposal(
    comment: CheckedComment,
    side_lines: &HashMap<String, HashSet<u64>>,
    publications: &PublicationsFile,
    reviewed_commit: &str,
) -> Proposal {
    let id = proposal_id(
        &comment.reviewer,
        &comment.path,
        comment.line,
        &comment.body,
    );
    let publication = publications.publications.get(&id);
    // Un placement publié prime : une revue de contrôle n'a pas de diff à relire.
    let placement = publication
        .and_then(|entry| entry.placement)
        .unwrap_or_else(|| {
            if side_lines
                .get(&comment.path)
                .is_some_and(|lines| lines.contains(&comment.line))
            {
                Placement::Inline
            } else {
                Placement::General
            }
        });
    Proposal {
        state: publication.map_or(ProposalState::Pending, |entry| entry.state),
        reason: publication.and_then(|entry| entry.reason.clone()),
        link: publication.and_then(|entry| entry.link.clone()),
        comment_id: publication.and_then(|entry| entry.comment_id.clone()),
        severity: comment.severity,
        reviewed_commit: reviewed_commit.to_string(),
        id,
        reviewer: comment.reviewer,
        path: comment.path,
        line: comment.line,
        body: comment.body,
        placement,
    }
}

/// Lit la vue de la review et normalise d'abord les publications interrompues, sous le verrou.
/// Ne jamais l'appeler sous le verrou de cette review : il n'est pas réentrant.
fn read_review_comments_in(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    known: &[String],
) -> Result<ReviewCommentsView, String> {
    if !dir.is_dir() {
        return Err("Dossier de la review introuvable.".into());
    }
    let mut warnings = Vec::new();
    let publications = settle_publications(locks, review_id, dir, &mut warnings);
    Ok(comments_view(dir, known, &publications, warnings))
}

/// Vue calculée à partir des publications déjà chargées : appelable sous le verrou de la review.
fn comments_view(
    dir: &Path,
    known: &[String],
    publications: &PublicationsFile,
    mut warnings: Vec<String>,
) -> ReviewCommentsView {
    let entries = match read_comments_file(dir) {
        CommentsFile::Absent => {
            return ReviewCommentsView {
                status: CommentsStatus::Absent,
                status_reason: None,
                proposals: Vec::new(),
                rejected: Vec::new(),
                warnings,
            };
        }
        CommentsFile::Unreadable(reason) => {
            return ReviewCommentsView {
                status: CommentsStatus::Illisible,
                status_reason: Some(reason),
                proposals: Vec::new(),
                rejected: Vec::new(),
                warnings,
            };
        }
        CommentsFile::Readable(entries) => entries,
    };
    let source = read_publication_source(dir, &mut warnings);
    // Une revue de contrôle n'a pas de diff : toutes ses propositions sont générales.
    let side_lines = match &source {
        Some(PublicationSource {
            kind: SourceKind::Control,
            ..
        }) => HashMap::new(),
        _ => read_side_lines(dir, &mut warnings),
    };
    let reviewed_commit = source
        .map(|source| source.reviewed_commit)
        .unwrap_or_default();

    let mut proposals = Vec::new();
    let mut rejected = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        match check_comment(entry, known) {
            Ok(comment) => proposals.push(to_proposal(
                comment,
                &side_lines,
                publications,
                &reviewed_commit,
            )),
            Err(reason) => rejected.push(RejectedEntry {
                index,
                reviewer: entry
                    .get("reviewer")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                reason,
            }),
        }
    }
    ReviewCommentsView {
        status: CommentsStatus::Ok,
        status_reason: None,
        proposals,
        rejected,
        warnings,
    }
}

// Propositions valides d'une review, lues sans effet de bord (pas de `settle_publications`) : la correction
// s'en sert à son démarrage. Un `commentaires.json` absent donne zéro proposition ; illisible, c'est une erreur.
pub(crate) fn validated_proposals(dir: &Path) -> Result<Vec<Proposal>, String> {
    if let CommentsFile::Absent = read_comments_file(dir) {
        return Ok(Vec::new());
    }
    let known = read_review_reviewers(dir)?;
    let publications = read_publications(dir)?;
    let view = comments_view(dir, &known, &publications, Vec::new());
    match view.status {
        CommentsStatus::Ok => Ok(view.proposals),
        CommentsStatus::Absent => Ok(Vec::new()),
        CommentsStatus::Illisible => Err(view
            .status_reason
            .unwrap_or_else(|| "commentaires.json illisible.".into())),
    }
}

#[tauri::command]
pub fn read_review_comments(
    app: AppHandle,
    locks: State<'_, ReviewLocks>,
    workspace_id: String,
    review_id: String,
    known_reviewers: Vec<String>,
) -> Result<ReviewCommentsView, String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    read_review_comments_in(&locks, &review_id, &dir, &known_reviewers)
}

type InFlightKey = (String, String);

// En mémoire : un double clic dans ce processus ne renvoie pas un second POST. Au redémarrage,
// seul l'état « en cours » persisté reste, et il bloque aussi la nouvelle publication.
static IN_FLIGHT: Mutex<BTreeSet<InFlightKey>> = Mutex::new(BTreeSet::new());

fn in_flight() -> MutexGuard<'static, BTreeSet<InFlightKey>> {
    IN_FLIGHT.lock().unwrap_or_else(|err| err.into_inner())
}

enum Claim {
    // Déjà en cours ou publiée : la proposition courante est renvoyée, aucun appel GitHub.
    Current(Proposal),
    Started {
        proposal: Proposal,
        source: PublicationSource,
    },
}

/// État de la PR tel que renvoyé par `gh pr view` (R8).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPrView {
    state: String,
    head_ref_oid: String,
    is_cross_repository: bool,
}

/// Lecture de la PR. `headMoved` n'est qu'un avertissement : la publication reste sur `reviewedCommit` (FR-015).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewTarget {
    pub state: String,
    pub is_cross_repository: bool,
    pub head_ref_oid: String,
    pub reviewed_commit: String,
    pub head_moved: bool,
}

/// `view` reçoit les arguments de `gh` (sans le binaire) et renvoie sa sortie JSON.
fn check_target_in(
    pr: &PrRef,
    reviewed_commit: &str,
    view: impl FnOnce(&[&str]) -> Result<String, String>,
) -> Result<ReviewTarget, String> {
    validate_pr_ref(&pr.owner, &pr.repo, pr.number)?;
    if reviewed_commit.is_empty() {
        return Err(
            "Review antérieure à la publication par commentaires : commit relu inconnu, publication refusée."
                .into(),
        );
    }
    let number = pr.number.to_string();
    let repo = format!("{}/{}", pr.owner, pr.repo);
    let stdout = view(&[
        "pr",
        "view",
        &number,
        "--repo",
        &repo,
        "--json",
        "state,headRefOid,isCrossRepository",
    ])?;
    let raw: RawPrView = serde_json::from_str(&stdout)
        .map_err(|err| format!("Réponse GitHub illisible pour la PR : {err}"))?;
    match raw.state.as_str() {
        "OPEN" => {}
        "CLOSED" => {
            return Err("PR fermée : publication refusée, rien n'a été envoyé à GitHub.".into());
        }
        "MERGED" => {
            return Err("PR fusionnée : publication refusée, rien n'a été envoyé à GitHub.".into());
        }
        other => return Err(format!("PR non ouverte ({other}) : publication refusée.")),
    }
    if raw.is_cross_repository {
        return Err("PR de fork ou dépôt source inconnu : hors périmètre de la review.".into());
    }
    Ok(ReviewTarget {
        state: raw.state,
        is_cross_repository: false,
        head_moved: raw.head_ref_oid != reviewed_commit,
        head_ref_oid: raw.head_ref_oid,
        reviewed_commit: reviewed_commit.to_string(),
    })
}

/// Contrôle de la PR pour l'affichage de la carte (lecture seule, FR-013, FR-015, FR-016).
#[tauri::command]
pub fn check_review_target(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<ReviewTarget, String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    let record = read_review_record(&dir)?;
    check_target_in(
        &record.pr_ref,
        record.reviewed_commit.as_deref().unwrap_or(""),
        |args| run_gh(args).map_err(gh_failure),
    )
}

/// État GitHub (OPEN, CLOSED ou MERGED) de chaque PR, pour marquer « PR fermée » sur le tableau de bord.
#[tauri::command]
pub async fn read_pr_states(prs: Vec<PrRef>) -> Result<Vec<PrStateEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pr_states_in(&prs, |args| run_gh(args).map_err(gh_failure))
    })
    .await
    .map_err(|err| err.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrStateEntry {
    pub pr: PrRef,
    pub state: String,
}

// Nombre maximal d'appels `gh` simultanés pour l'état des PR.
const PR_STATE_CONCURRENCY: usize = 4;

// Une PR en erreur est ignorée : elle n'apparaît pas dans le résultat, sans faire échouer les autres.
fn pr_states_in(
    prs: &[PrRef],
    run: impl Fn(&[&str]) -> Result<String, String> + Sync,
) -> Vec<PrStateEntry> {
    let mut states = Vec::with_capacity(prs.len());
    for batch in prs.chunks(PR_STATE_CONCURRENCY) {
        std::thread::scope(|scope| {
            let run = &run;
            let handles: Vec<_> = batch
                .iter()
                .map(|pr| scope.spawn(move || pr_state_of(pr, run)))
                .collect();
            states.extend(
                handles
                    .into_iter()
                    .filter_map(|handle| handle.join().ok().flatten()),
            );
        });
    }
    states
}

fn pr_state_of(
    pr: &PrRef,
    run: &impl Fn(&[&str]) -> Result<String, String>,
) -> Option<PrStateEntry> {
    validate_pr_ref(&pr.owner, &pr.repo, pr.number).ok()?;
    let number = pr.number.to_string();
    let repo = format!("{}/{}", pr.owner, pr.repo);
    let stdout = run(&["pr", "view", &number, "--repo", &repo, "--json", "state"]).ok()?;
    let state = parse_pr_state(&stdout).ok()?;
    Some(PrStateEntry {
        pr: pr.clone(),
        state,
    })
}

fn parse_pr_state(stdout: &str) -> Result<String, String> {
    let value: Value = serde_json::from_str(stdout).map_err(|err| err.to_string())?;
    let state = value
        .get("state")
        .and_then(Value::as_str)
        .ok_or("état de PR absent")?;
    match state {
        "OPEN" | "CLOSED" | "MERGED" => Ok(state.to_owned()),
        other => Err(format!("état de PR inconnu : {other}")),
    }
}

fn html_url(stdout: &str) -> Option<String> {
    serde_json::from_str::<Value>(stdout)
        .ok()?
        .get("html_url")?
        .as_str()
        .map(str::to_owned)
}

/// Identifiant du commentaire créé par GitHub, renvoyé en nombre par l'API REST.
fn comment_id(stdout: &str) -> Option<String> {
    serde_json::from_str::<Value>(stdout)
        .ok()?
        .get("id")?
        .as_u64()
        .map(|id| id.to_string())
}

/// Endpoint et corps JSON d'une publication. Hors diff, la proposition devient un commentaire
/// général de la PR, avec le fichier et la ligne en tête du texte (FR-003, R2).
fn publication_request(
    source: &PublicationSource,
    proposal: &Proposal,
    placement: Placement,
) -> (String, String) {
    let PrRef {
        owner,
        repo,
        number,
    } = &source.pr_ref;
    match placement {
        Placement::Inline => (
            format!("repos/{owner}/{repo}/pulls/{number}/comments"),
            json!({
                "body": proposal.body,
                "commit_id": proposal.reviewed_commit,
                "path": proposal.path,
                "line": proposal.line,
                "side": "RIGHT",
            })
            .to_string(),
        ),
        Placement::General => {
            let text = match source.kind {
                SourceKind::Review => {
                    format!("{}:{} — {}", proposal.path, proposal.line, proposal.body)
                }
                SourceKind::Control => format!(
                    "{}:{} (commit {}) — {}",
                    proposal.path, proposal.line, source.reviewed_commit, proposal.body
                ),
            };
            (
                format!("repos/{owner}/{repo}/issues/{number}/comments"),
                json!({ "body": text }).to_string(),
            )
        }
    }
}

/// Placement d'une proposition de contrôle au moment de la publication (FR-013) : inline seulement si
/// la PR est toujours sur le commit relu et si la ligne est dans son diff. Un diff illisible donne un
/// commentaire général et un avertissement ; il ne refuse jamais la publication.
fn control_placement(
    pr: &PrRef,
    proposal: &Proposal,
    head_ref_oid: &str,
    view: impl FnOnce(&[&str]) -> Result<String, String>,
) -> (Placement, Option<String>) {
    if head_ref_oid != proposal.reviewed_commit {
        return (Placement::General, None);
    }
    let number = pr.number.to_string();
    let repo = format!("{}/{}", pr.owner, pr.repo);
    match view(&["pr", "diff", &number, "--repo", &repo]) {
        Ok(diff) => {
            let in_diff = new_side_lines(&diff)
                .get(&proposal.path)
                .is_some_and(|lines| lines.contains(&proposal.line));
            let placement = if in_diff {
                Placement::Inline
            } else {
                Placement::General
            };
            (placement, None)
        }
        Err(err) => (
            Placement::General,
            Some(format!(
                "diff de la PR illisible, commentaire général : {err}"
            )),
        ),
    }
}

/// (R8) ; `gh` reçoit l'endpoint et le corps JSON. Ni l'un ni l'autre n'est appelé sous le verrou.
fn publish_in(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    known: &[String],
    id: &str,
    view: impl Fn(&[&str]) -> Result<String, String>,
    gh: impl FnOnce(&str, &str) -> Result<String, String>,
) -> Result<Proposal, String> {
    let key: InFlightKey = (review_id.to_string(), id.to_string());
    let mut claimed = false;
    let claim = update_publications(locks, review_id, dir, |file| {
        let source = publication_source(dir)?;
        if source.kind == SourceKind::Review {
            let record = read_review_record(dir)?;
            if record.state != ReviewState::Done {
                return Err("La review n'est pas terminée : publication impossible.".into());
            }
            if !is_valid_name(&record.pr_ref.owner) || !is_valid_name(&record.pr_ref.repo) {
                return Err("Dépôt de la review invalide : publication impossible.".into());
            }
        }
        mark_interrupted(review_id, file);
        let view = comments_view(dir, known, file, Vec::new());
        if view.status != CommentsStatus::Ok {
            return Err(view
                .status_reason
                .unwrap_or_else(|| "commentaires.json absent.".into()));
        }
        let proposal = view
            .proposals
            .into_iter()
            .find(|proposal| proposal.id == id)
            .ok_or("Proposition introuvable.")?;

        if in_flight().contains(&key)
            || matches!(
                proposal.state,
                ProposalState::InFlight | ProposalState::Published
            )
        {
            return Ok(Claim::Current(proposal));
        }
        if proposal.state == ProposalState::Rejected {
            return Err("Proposition rejetée : elle ne peut pas être publiée.".into());
        }
        if proposal.reviewed_commit.is_empty() {
            return Err(
                "Review antérieure à la publication par commentaires : commit relu inconnu, publication refusée."
                    .into(),
            );
        }

        file.publications.insert(
            id.to_string(),
            PublicationEntry {
                state: ProposalState::InFlight,
                reviewed_commit: proposal.reviewed_commit.clone(),
                link: None,
                reason: None,
                comment_id: None,
                placement: None,
                updated_at: now_ms(),
            },
        );
        in_flight().insert(key.clone());
        claimed = true;
        Ok(Claim::Started { proposal, source })
    });
    let claim = match claim {
        Ok(claim) => claim,
        Err(err) => {
            if claimed {
                in_flight().remove(&key);
            }
            return Err(err);
        }
    };
    let (proposal, source) = match claim {
        Claim::Current(proposal) => return Ok(proposal),
        Claim::Started { proposal, source } => (proposal, source),
    };

    // Un refus de la PR (fermée, fusionnée, fork) reste une échec enregistrée : rien n'est envoyé.
    let mut warning = None;
    let mut placement = proposal.placement;
    let outcome = match check_target_in(&source.pr_ref, &proposal.reviewed_commit, &view) {
        Ok(target) => {
            placement = match source.kind {
                SourceKind::Review => proposal.placement,
                SourceKind::Control => {
                    let (placement, lookup_warning) =
                        control_placement(&source.pr_ref, &proposal, &target.head_ref_oid, &view);
                    warning = lookup_warning;
                    placement
                }
            };
            let (endpoint, body) = publication_request(&source, &proposal, placement);
            gh(&endpoint, &body)
        }
        Err(reason) => Err(reason),
    };
    let entry = match &outcome {
        Ok(stdout) => PublicationEntry {
            state: ProposalState::Published,
            reviewed_commit: proposal.reviewed_commit.clone(),
            link: html_url(stdout),
            reason: warning,
            // Seul un commentaire inline ouvre un fil (FR-021) : un commentaire général de la PR n'en a pas.
            comment_id: comment_id(stdout).filter(|_| placement == Placement::Inline),
            placement: Some(placement),
            updated_at: now_ms(),
        },
        Err(reason) => PublicationEntry {
            state: ProposalState::Failed,
            reviewed_commit: proposal.reviewed_commit.clone(),
            link: None,
            reason: Some(reason.clone()),
            comment_id: None,
            placement: None,
            updated_at: now_ms(),
        },
    };
    let written = update_publications(locks, review_id, dir, |file| {
        file.publications.insert(id.to_string(), entry.clone());
        Ok(())
    });
    in_flight().remove(&key);
    if let Err(err) = written {
        return Err(match outcome {
            Ok(_) => format!("publication envoyée sur GitHub mais état non enregistré : {err}"),
            Err(_) => err,
        });
    }

    let mut proposal = proposal;
    proposal.state = entry.state;
    proposal.link = entry.link;
    proposal.reason = entry.reason;
    proposal.comment_id = entry.comment_id;
    proposal.placement = entry.placement.unwrap_or(proposal.placement);
    Ok(proposal)
}

/// Pauses entre les tentatives d'une publication en `échec` : 3 tentatives au plus.
pub(crate) const RETRY_DELAYS_MS: [u64; 2] = [2000, 4000];

/// Relance tant que la publication reste en `échec`. Une erreur ou un autre état arrête la boucle.
fn publish_with_retry(
    attempt: impl Fn() -> Result<Proposal, String>,
    pause: impl Fn(u64),
) -> Result<Proposal, String> {
    let mut result = attempt();
    for delay in RETRY_DELAYS_MS {
        if !matches!(&result, Ok(proposal) if proposal.state == ProposalState::Failed) {
            break;
        }
        pause(delay);
        result = attempt();
    }
    result
}

fn publish_with_gh_retry(
    app: &AppHandle,
    workspace_id: &str,
    review_id: &str,
    known: &[String],
    id: &str,
) -> Result<Proposal, String> {
    let dir = review_dir(app, workspace_id, review_id)?;
    let locks = app.state::<ReviewLocks>();
    publish_with_retry(
        || {
            publish_in(
                &locks,
                review_id,
                &dir,
                known,
                id,
                |args| run_gh(args).map_err(gh_failure),
                |endpoint, body| {
                    run_gh_stdin(&["api", "--method", "POST", endpoint, "--input", "-"], body)
                        .map_err(|err| err.message)
                },
            )
        },
        |ms| std::thread::sleep(std::time::Duration::from_millis(ms)),
    )
}

#[tauri::command]
pub async fn publish_review_comment(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    known_reviewers: Vec<String>,
    id: String,
) -> Result<Proposal, String> {
    tauri::async_runtime::spawn_blocking(move || {
        publish_with_gh_retry(&app, &workspace_id, &review_id, &known_reviewers, &id)
    })
    .await
    .map_err(|err| err.to_string())?
}

fn pending_ids(view: &ReviewCommentsView) -> Vec<String> {
    view.proposals
        .iter()
        .filter(|proposal| proposal.state == ProposalState::Pending)
        .map(|proposal| proposal.id.clone())
        .collect()
}

fn publish_each(
    app: &AppHandle,
    workspace_id: &str,
    review_id: &str,
    known: &[String],
    ids: Vec<String>,
) {
    for id in ids {
        if let Err(err) = publish_with_gh_retry(app, workspace_id, review_id, known, &id) {
            eprintln!("publication impossible pour {id} : {err}");
        }
    }
}

/// Publication synchrone des propositions `en attente`. Rend la main une fois toutes tentées : la
/// résolution des fils et l'import du cycle suivant lisent les identifiants publiés (FR-013).
#[tauri::command]
pub async fn publish_review_comments_now(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    known_reviewers: Vec<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let locks = app.state::<ReviewLocks>();
        let view = read_review_comments_in(&locks, &review_id, &dir, &known_reviewers)?;
        publish_each(
            &app,
            &workspace_id,
            &review_id,
            &known_reviewers,
            pending_ids(&view),
        );
        Ok(())
    })
    .await
    .map_err(|err| err.to_string())?
}

/// Fin de review : publie sur GitHub les propositions `en attente`, en tâche de fond. Les rejetées,
/// publiées, en cours et en échec ne sont jamais renvoyées automatiquement.
#[tauri::command]
pub fn publish_review_comments_auto(
    app: AppHandle,
    locks: State<'_, ReviewLocks>,
    workspace_id: String,
    review_id: String,
    known_reviewers: Vec<String>,
) -> Result<(), String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    let view = read_review_comments_in(&locks, &review_id, &dir, &known_reviewers)?;
    let ids = pending_ids(&view);
    if ids.is_empty() {
        return Ok(());
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        publish_each(&handle, &workspace_id, &review_id, &known_reviewers, ids)
    });
    Ok(())
}

/// Rejet définitif : `en attente` (sans entrée de publication) ou `échec` devient `rejetée`.
fn reject_in(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    known: &[String],
    id: &str,
) -> Result<Proposal, String> {
    let key: InFlightKey = (review_id.to_string(), id.to_string());
    update_publications(locks, review_id, dir, |file| {
        mark_interrupted(review_id, file);
        let view = comments_view(dir, known, file, Vec::new());
        if view.status != CommentsStatus::Ok {
            return Err(view
                .status_reason
                .unwrap_or_else(|| "commentaires.json absent.".into()));
        }
        let mut proposal = view
            .proposals
            .into_iter()
            .find(|proposal| proposal.id == id)
            .ok_or("Proposition introuvable.")?;

        if in_flight().contains(&key) || proposal.state == ProposalState::InFlight {
            return Err("Publication en cours : rejet impossible.".into());
        }
        if proposal.state == ProposalState::Published {
            return Err("Proposition déjà publiée : rejet impossible.".into());
        }
        if proposal.state == ProposalState::Rejected {
            return Ok(proposal);
        }

        file.publications.insert(
            id.to_string(),
            PublicationEntry {
                state: ProposalState::Rejected,
                reviewed_commit: proposal.reviewed_commit.clone(),
                link: None,
                reason: None,
                comment_id: None,
                placement: None,
                updated_at: now_ms(),
            },
        );
        proposal.state = ProposalState::Rejected;
        proposal.reason = None;
        Ok(proposal)
    })
}

#[tauri::command]
pub fn reject_review_comment(
    app: AppHandle,
    locks: State<'_, ReviewLocks>,
    workspace_id: String,
    review_id: String,
    known_reviewers: Vec<String>,
    id: String,
) -> Result<Proposal, String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    reject_in(&locks, &review_id, &dir, &known_reviewers, &id)
}

/// Fil de revue GitHub : id GraphQL, état de résolution et corps des 100 premiers commentaires (spec 012, U19).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ReviewThread {
    pub(crate) id: String,
    pub(crate) resolved: bool,
    pub(crate) bodies: Vec<String>,
}

const REVIEW_THREADS_QUERY: &str = "query($owner:String!,$name:String!,$number:Int!,$after:String){ repository(owner:$owner,name:$name){ pullRequest(number:$number){ reviewThreads(first:100, after:$after){ pageInfo{hasNextPage endCursor} nodes{ id isResolved comments(first:100){ totalCount nodes{ fullDatabaseId body } } } } } } }";

const RESOLVE_THREAD_MUTATION: &str = "mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread{ id isResolved } } }";

/// Fil dont le premier commentaire porte `comment_id`, cherché sur toutes les pages de `reviewThreads`.
pub(crate) fn find_review_thread(pr: &PrRef, comment_id: &str) -> Result<Option<ReviewThread>, String> {
    find_review_thread_with(pr, comment_id, |body| {
        run_gh_stdin(&["api", "graphql", "--input", "-"], body).map_err(|err| err.message)
    })
}

fn find_review_thread_with(
    pr: &PrRef,
    comment_id: &str,
    run: impl Fn(&str) -> Result<String, String>,
) -> Result<Option<ReviewThread>, String> {
    let mut after = Value::Null;
    loop {
        let body = json!({
            "query": REVIEW_THREADS_QUERY,
            "variables": { "owner": pr.owner, "name": pr.repo, "number": pr.number, "after": after },
        })
        .to_string();
        let data = graphql_data(&run(&body)?)?;
        let threads = &data["repository"]["pullRequest"]["reviewThreads"];
        let nodes = threads["nodes"]
            .as_array()
            .ok_or("réponse GraphQL sans reviewThreads")?;
        for node in nodes {
            if id_matches(&node["comments"]["nodes"][0]["fullDatabaseId"], comment_id) {
                let id = node["id"].as_str().ok_or("fil sans id")?.to_string();
                let resolved = node["isResolved"].as_bool().unwrap_or(false);
                let bodies = node["comments"]["nodes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|comment| comment["body"].as_str().map(str::to_string))
                    .collect();
                return Ok(Some(ReviewThread { id, resolved, bodies }));
            }
        }
        let page = &threads["pageInfo"];
        if !page["hasNextPage"].as_bool().unwrap_or(false) {
            return Ok(None);
        }
        let cursor = page["endCursor"]
            .as_str()
            .ok_or("pagination des fils sans curseur")?;
        after = Value::String(cursor.to_string());
    }
}

/// `fullDatabaseId` est un BigInt : GitHub le sérialise en chaîne, mais un nombre reste accepté.
fn id_matches(value: &Value, comment_id: &str) -> bool {
    match value {
        Value::String(id) => id == comment_id,
        Value::Number(id) => id.to_string() == comment_id,
        _ => false,
    }
}

/// Fils ouverts par Swarmify sur la PR, pour la carte d'avancement : `comments` commentaires publiés,
/// `replies` fils avec au moins une réponse, `resolved` fils résolus.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReviewThreadCounts {
    pub(crate) comments: u32,
    pub(crate) replies: u32,
    pub(crate) resolved: u32,
}

/// Compte, sur toutes les pages de `reviewThreads`, les fils dont le premier commentaire est dans `ours`.
pub(crate) fn review_thread_counts(
    pr: &PrRef,
    ours: &HashSet<String>,
) -> Result<ReviewThreadCounts, String> {
    review_thread_counts_with(pr, ours, |body| {
        run_gh_stdin(&["api", "graphql", "--input", "-"], body).map_err(|err| err.message)
    })
}

fn review_thread_counts_with(
    pr: &PrRef,
    ours: &HashSet<String>,
    run: impl Fn(&str) -> Result<String, String>,
) -> Result<ReviewThreadCounts, String> {
    let mut counts = ReviewThreadCounts {
        comments: u32::try_from(ours.len()).map_err(|err| err.to_string())?,
        replies: 0,
        resolved: 0,
    };
    let mut after = Value::Null;
    loop {
        let body = json!({
            "query": REVIEW_THREADS_QUERY,
            "variables": { "owner": pr.owner, "name": pr.repo, "number": pr.number, "after": after },
        })
        .to_string();
        let data = graphql_data(&run(&body)?)?;
        let threads = &data["repository"]["pullRequest"]["reviewThreads"];
        let nodes = threads["nodes"]
            .as_array()
            .ok_or("réponse GraphQL sans reviewThreads")?;
        for node in nodes {
            let first = &node["comments"]["nodes"][0]["fullDatabaseId"];
            if !ours.iter().any(|id| id_matches(first, id)) {
                continue;
            }
            if node["comments"]["totalCount"].as_u64().unwrap_or(0) > 1 {
                counts.replies += 1;
            }
            if node["isResolved"].as_bool().unwrap_or(false) {
                counts.resolved += 1;
            }
        }
        let page = &threads["pageInfo"];
        if !page["hasNextPage"].as_bool().unwrap_or(false) {
            return Ok(counts);
        }
        let cursor = page["endCursor"]
            .as_str()
            .ok_or("pagination des fils sans curseur")?;
        after = Value::String(cursor.to_string());
    }
}

/// Renvoie `data` d'une réponse GraphQL ; un champ `errors` est un échec, même si `data` est présent.
fn graphql_data(stdout: &str) -> Result<Value, String> {
    let response: Value = serde_json::from_str(stdout)
        .map_err(|err| format!("réponse GraphQL illisible : {err}"))?;
    if let Some(errors) = response.get("errors") {
        return Err(format!("GraphQL a refusé la requête : {errors}"));
    }
    response
        .get("data")
        .cloned()
        .ok_or_else(|| "réponse GraphQL sans data".to_string())
}

/// Répond dans le fil d'un commentaire REST : l'endpoint porte owner et repo de la PR explicitement.
pub(crate) fn reply_to_review_comment(pr: &PrRef, comment_id: &str, body: &str) -> Result<(), String> {
    if comment_id.is_empty() || !comment_id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(format!("identifiant de commentaire invalide : {comment_id}"));
    }
    let PrRef {
        owner,
        repo,
        number,
    } = pr;
    let endpoint = format!("repos/{owner}/{repo}/pulls/{number}/comments/{comment_id}/replies");
    let payload = json!({ "body": body }).to_string();
    run_gh_stdin(&["api", "--method", "POST", &endpoint, "--input", "-"], &payload)
        .map(|_| ())
        .map_err(|err| err.message)
}

/// Résout un fil ; GitHub doit confirmer `isResolved`.
pub(crate) fn resolve_review_thread(thread_id: &str) -> Result<(), String> {
    let payload = json!({ "query": RESOLVE_THREAD_MUTATION, "variables": { "id": thread_id } }).to_string();
    let stdout = run_gh_stdin(&["api", "graphql", "--input", "-"], &payload).map_err(|err| err.message)?;
    let resolved = graphql_data(&stdout)?["resolveReviewThread"]["thread"]["isResolved"].as_bool();
    if resolved == Some(true) {
        Ok(())
    } else {
        Err("GitHub n'a pas confirmé la résolution du fil".to_string())
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::collections::HashSet;
    use std::fs;
    use std::path::{Path, PathBuf};

    use serde_json::{Value, json};

    use super::{
        COMMENTS_FILE, CommentsStatus, MAX_BODY_CHARS, PR_DIFF_FILE, PUBLICATION_SOURCE_FILE,
        PUBLICATIONS_FILE, Placement, Proposal, ProposalState, PublicationEntry, PublicationsFile,
        ReviewCommentsView, Severity, SourceKind, check_comment, check_target_in, comments_view,
        fnv1a_64, in_flight, new_side_lines, parse_pr_state, pending_ids, pr_states_in, proposal_id, publication_source,
        publish_in, publish_with_retry, read_publications, read_review_comments_in, reject_in,
        update_publications, write_control_publication_source, write_publications,
    };
    use crate::review_correction::{Constat, ConstatStatus};
    use crate::review_merge::corrected_threads;
    use crate::reviews::{PrRef, ReviewLocks};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join(format!(
                    "test-review-comments-{name}-{}",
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
    fn proposal_id_is_stable_and_depends_on_every_field() {
        // Vecteur FNV-1a 64 bits publié : l'id est persisté, son algorithme ne doit pas changer.
        assert_eq!(fnv1a_64("a"), 0xaf63_dc4c_8601_ec8c);
        let base = proposal_id("security", "src/a.ts", 12, "Corps");
        assert_eq!(base, proposal_id("security", "src/a.ts", 12, "Corps"));
        for (reviewer, path, line, body) in [
            ("perf", "src/a.ts", 12, "Corps"),
            ("security", "src/b.ts", 12, "Corps"),
            ("security", "src/a.ts", 13, "Corps"),
            ("security", "src/a.ts", 12, "Autre"),
        ] {
            assert_ne!(base, proposal_id(reviewer, path, line, body));
        }
        assert_ne!(
            proposal_id("ab", "c", 1, "x"),
            proposal_id("a", "bc", 1, "x")
        );
    }

    #[test]
    fn new_side_lines_follows_hunk_counters() {
        let diff = r#"diff --git a/src/a.rs b/src/a.rs
index 1111111..2222222 100644
--- a/src/a.rs
+++ b/src/a.rs
@@ -1,3 +1,3 @@
 keep
-old
+new
 tail
@@ -10,1 +10,3 @@ fn x()
 ctx
+added
+++ lit
diff --git a/gone.rs b/gone.rs
deleted file mode 100644
--- a/gone.rs
+++ /dev/null
@@ -1,2 +0,0 @@
-a
-b
diff --git "a/x y.rs" "b/x y.rs"
--- "a/x y.rs"
+++ "b/x y.rs"
@@ -1 +1 @@
+z
"#;
        let lines = new_side_lines(diff);
        assert_eq!(lines.len(), 1);
        assert_eq!(
            lines["src/a.rs"],
            HashSet::<u64>::from([1, 2, 3, 10, 11, 12])
        );
    }

    #[test]
    fn publications_are_written_and_read_back() {
        let dir = TempDir::new("roundtrip");
        let locks = ReviewLocks::default();
        assert!(read_publications(&dir.0).unwrap().publications.is_empty());
        update_publications(&locks, "rev-1", &dir.0, |file| {
            file.publications.insert(
                "abc".into(),
                PublicationEntry {
                    state: ProposalState::Published,
                    reviewed_commit: "c0ffee".into(),
                    link: Some("https://example.test/1".into()),
                    reason: None,
                    comment_id: None,
                    placement: None,
                    updated_at: 1,
                },
            );
            Ok(())
        })
        .unwrap();
        let file = read_publications(&dir.0).unwrap();
        assert_eq!(file.version, 1);
        assert_eq!(file.publications["abc"].state, ProposalState::Published);
    }

    #[test]
    fn publications_update_refuses_to_overwrite_an_unreadable_file() {
        let dir = TempDir::new("unreadable");
        fs::write(dir.0.join(PUBLICATIONS_FILE), "{ pas du json").unwrap();
        let result = update_publications(&ReviewLocks::default(), "rev-1", &dir.0, |_| Ok(()));
        assert!(result.is_err());
        assert_eq!(
            fs::read_to_string(dir.0.join(PUBLICATIONS_FILE)).unwrap(),
            "{ pas du json"
        );
    }

    fn known() -> Vec<String> {
        vec!["security".to_string(), "perf".to_string()]
    }

    fn entry(reviewer: &str, path: &str, line: Value, body: &str) -> Value {
        json!({ "reviewer": reviewer, "path": path, "line": line, "body": body })
    }

    #[test]
    fn check_comment_refuses_unknown_or_missing_reviewer() {
        let unknown = entry("intrus", "src/a.ts", json!(1), "Corps");
        assert!(check_comment(&unknown, &known()).is_err());
        let missing = json!({ "path": "src/a.ts", "line": 1, "body": "Corps" });
        assert!(check_comment(&missing, &known()).is_err());
        assert!(check_comment(&entry("perf", "src/a.ts", json!(1), "Corps"), &known()).is_ok());
    }

    #[test]
    fn check_comment_refuses_unsafe_paths_and_accepts_spaces_and_quotes() {
        for path in ["../x", "/abs", "a/../b", ""] {
            assert!(
                check_comment(&entry("perf", path, json!(1), "Corps"), &known()).is_err(),
                "{path} doit être refusé"
            );
        }
        for path in ["src/a b.ts", "src/\"q\".ts"] {
            assert!(
                check_comment(&entry("perf", path, json!(1), "Corps"), &known()).is_ok(),
                "{path} doit être accepté"
            );
        }
    }

    #[test]
    fn check_comment_requires_an_integer_line_of_at_least_one() {
        for line in [json!(0), json!("12"), json!(1.5), json!(-1)] {
            assert!(
                check_comment(&entry("perf", "src/a.ts", line.clone(), "Corps"), &known()).is_err(),
                "{line} doit être refusé"
            );
        }
        assert!(check_comment(&entry("perf", "src/a.ts", json!(1), "Corps"), &known()).is_ok());
    }

    #[test]
    fn check_comment_requires_a_body_within_the_limit() {
        assert!(check_comment(&entry("perf", "src/a.ts", json!(1), "  \n "), &known()).is_err());
        let too_long = "x".repeat(MAX_BODY_CHARS + 1);
        assert!(check_comment(&entry("perf", "src/a.ts", json!(1), &too_long), &known()).is_err());
        let at_limit = "x".repeat(MAX_BODY_CHARS);
        assert!(check_comment(&entry("perf", "src/a.ts", json!(1), &at_limit), &known()).is_ok());
    }

    #[test]
    fn check_comment_reads_each_severity_value() {
        for (raw, expected) in [
            ("bloquant", Severity::Bloquant),
            ("majeur", Severity::Majeur),
            ("mineur", Severity::Mineur),
            ("information", Severity::Information),
        ] {
            let mut with_severity = entry("perf", "src/a.ts", json!(1), "Corps");
            with_severity["severity"] = json!(raw);
            let comment = check_comment(&with_severity, &known()).unwrap();
            assert_eq!(comment.severity, Some(expected));
        }
    }

    #[test]
    fn check_comment_rejects_an_unknown_or_non_textual_severity() {
        for severity in [json!("critique"), json!("Majeur"), json!(2)] {
            let mut unknown = entry("perf", "src/a.ts", json!(1), "Corps");
            unknown["severity"] = severity.clone();
            assert!(
                check_comment(&unknown, &known()).is_err(),
                "{severity} doit être refusée"
            );
        }
    }

    #[test]
    fn old_constat_without_severity_is_still_read() {
        let comment =
            check_comment(&entry("perf", "src/a.ts", json!(1), "Corps"), &known()).unwrap();
        assert_eq!(comment.severity, None);
    }

    #[test]
    fn null_severity_is_read_as_none() {
        let mut null_severity = entry("perf", "src/a.ts", json!(1), "Corps");
        null_severity["severity"] = Value::Null;
        let comment = check_comment(&null_severity, &known()).unwrap();
        assert_eq!(comment.severity, None);
    }

    #[test]
    fn publication_without_comment_id_is_read_and_a_comment_id_is_kept() {
        let old: PublicationsFile = serde_json::from_str(
            r#"{"version": 1, "publications": {"abc": {"state": "publiée", "reviewedCommit": "c0ffee", "updatedAt": 1}}}"#,
        )
        .unwrap();
        assert_eq!(old.publications["abc"].comment_id, None);

        let mut file = old;
        file.publications.get_mut("abc").unwrap().comment_id = Some("42".into());
        let body = serde_json::to_string(&file).unwrap();
        let reread: PublicationsFile = serde_json::from_str(&body).unwrap();
        assert_eq!(reread.publications["abc"].comment_id.as_deref(), Some("42"));
    }

    #[test]
    fn absent_comments_file_means_no_proposal_and_no_error() {
        let dir = TempDir::new("absent");
        let view = read_review_comments_in(&ReviewLocks::default(), "rev-absent", &dir.0, &known())
            .unwrap();
        assert_eq!(view.status, CommentsStatus::Absent);
        assert!(view.proposals.is_empty() && view.rejected.is_empty());
    }

    #[test]
    fn unreadable_comments_file_gives_no_proposal_and_a_reason() {
        let dir = TempDir::new("unreadable-comments");
        for body in ["{ pas du json", r#"{"version": 2, "comments": []}"#] {
            fs::write(dir.0.join(COMMENTS_FILE), body).unwrap();
            let view = read_review_comments_in(
                &ReviewLocks::default(),
                "rev-unreadable",
                &dir.0,
                &known(),
            )
            .unwrap();
            assert!(view.status_reason.is_some());
            assert!(view.proposals.is_empty());
        }
    }

    #[test]
    fn comments_are_placed_checked_and_joined_with_publications() {
        let dir = TempDir::new("integrated");
        fs::write(
            dir.0.join(PR_DIFF_FILE),
            "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n keep\n+added\n",
        )
        .unwrap();
        fs::write(
            dir.0.join(COMMENTS_FILE),
            r#"{"version": 1, "comments": [
                {"reviewer": "security", "path": "src/a.ts", "line": 2, "body": "Inline"},
                {"reviewer": "perf", "path": "src/a.ts", "line": 99, "body": "Général"},
                {"reviewer": "intrus", "path": "src/a.ts", "line": 1, "body": "Rejeté"}
            ]}"#,
        )
        .unwrap();
        fs::write(
            dir.0.join("review.json"),
            r#"{
  "version": 1, "reviewId": "rev-1", "groupId": "node-42",
  "prRef": { "owner": "jm-parent", "repo": "Swarmify", "number": 123 },
  "state": "done", "startedAt": 1, "endedAt": null, "errorReason": null,
  "failedReviewers": [], "dismissed": false, "reviewedCommit": "c0ffee"
}"#,
        )
        .unwrap();
        let inline_id = proposal_id("security", "src/a.ts", 2, "Inline");
        let mut publications = PublicationsFile::empty();
        publications.publications.insert(
            inline_id.clone(),
            PublicationEntry {
                state: ProposalState::Published,
                reviewed_commit: "c0ffee".into(),
                link: Some("https://example.test/1".into()),
                reason: None,
                comment_id: None,
                placement: None,
                updated_at: 1,
            },
        );
        write_publications(&dir.0, &publications).unwrap();

        let view = read_review_comments_in(
            &ReviewLocks::default(),
            "rev-integrated",
            &dir.0,
            &known(),
        )
        .unwrap();
        assert_eq!(view.status, CommentsStatus::Ok);
        assert!(view.warnings.is_empty());
        assert_eq!(view.rejected.len(), 1);
        assert_eq!(view.rejected[0].index, 2);
        assert_eq!(view.proposals.len(), 2);
        let inline = &view.proposals[0];
        assert_eq!(inline.id, inline_id);
        assert_eq!(inline.placement, Placement::Inline);
        assert_eq!(inline.state, ProposalState::Published);
        assert_eq!(inline.link.as_deref(), Some("https://example.test/1"));
        assert_eq!(inline.reviewed_commit, "c0ffee");
        let general = &view.proposals[1];
        assert_eq!(general.placement, Placement::General);
        assert_eq!(general.state, ProposalState::Pending);
    }

    const GH_OK: &str =
        r#"{"id": 987654, "html_url": "https://github.test/pull/123#discussion_r1"}"#;
    const VIEW_OPEN: &str =
        r#"{"state": "OPEN", "headRefOid": "c0ffee", "isCrossRepository": false}"#;

    fn view_open(_: &[&str]) -> Result<String, String> {
        Ok(VIEW_OPEN.into())
    }

    /// Double de `gh` : compte les appels et répond `reply`.
    fn gh_double<'a>(
        calls: &'a Cell<u32>,
        reply: Result<&'static str, &'static str>,
    ) -> impl FnOnce(&str, &str) -> Result<String, String> + 'a {
        move |_, _| {
            calls.set(calls.get() + 1);
            reply.map(str::to_owned).map_err(str::to_owned)
        }
    }

    fn publish_fixture(name: &str, reviewed_commit: Option<&str>) -> TempDir {
        let dir = TempDir::new(name);
        fs::write(
            dir.0.join(PR_DIFF_FILE),
            "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n keep\n+added\n",
        )
        .unwrap();
        fs::write(
            dir.0.join(COMMENTS_FILE),
            r#"{"version": 1, "comments": [{"reviewer": "security", "path": "src/a.ts", "line": 2, "body": "Inline"}]}"#,
        )
        .unwrap();
        let commit = reviewed_commit.map_or(String::new(), |commit| {
            format!(r#", "reviewedCommit": "{commit}""#)
        });
        fs::write(
            dir.0.join("review.json"),
            format!(
                r#"{{
  "version": 1, "reviewId": "rev-1", "groupId": "node-42",
  "prRef": {{ "owner": "jm-parent", "repo": "Swarmify", "number": 123 }},
  "state": "done", "startedAt": 1, "endedAt": null, "errorReason": null,
  "failedReviewers": [], "dismissed": false{commit}
}}"#
            ),
        )
        .unwrap();
        dir
    }

    #[test]
    fn general_proposal_is_published_as_a_pr_comment_with_file_and_line_in_body() {
        let dir = publish_fixture("publish-general", Some("c0ffee"));
        fs::write(
            dir.0.join(COMMENTS_FILE),
            r#"{"version": 1, "comments": [{"reviewer": "security", "path": "src/a.ts", "line": 99, "body": "Général"}]}"#,
        )
        .unwrap();
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 99, "Général");
        let published = publish_in(
            &locks,
            "rev-general",
            &dir.0,
            &known(),
            &id,
            view_open,
            |endpoint, body| {
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/issues/123/comments");
                let sent: Value = serde_json::from_str(body).unwrap();
                assert_eq!(sent["body"], "src/a.ts:99 — Général");
                for field in ["commit_id", "path", "line", "side"] {
                    assert!(sent.get(field).is_none(), "{field} ne doit pas être envoyé");
                }
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(published.placement, Placement::General);
        assert_eq!(published.state, ProposalState::Published);
    }

    #[test]
    fn general_publication_comment_id_never_becomes_a_thread_target() {
        let dir = publish_fixture("publish-general-thread", Some("c0ffee"));
        fs::write(
            dir.0.join(COMMENTS_FILE),
            r#"{"version": 1, "comments": [{"reviewer": "security", "path": "src/a.ts", "line": 99, "body": "Général"}]}"#,
        )
        .unwrap();
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 99, "Général");
        let published = publish_in(
            &locks,
            "rev-general-thread",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| {
                Ok(r#"{"id": 555, "html_url": "https://github.test/pull/123#issuecomment-555"}"#
                    .into())
            },
        )
        .unwrap();
        assert_eq!(published.placement, Placement::General);
        assert_eq!(published.comment_id, None);
        let constat = Constat {
            id,
            severity: None,
            path: published.path,
            line: published.line,
            comment_id: published.comment_id,
            status: ConstatStatus::Fixed,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        };
        assert!(corrected_threads(&[constat]).is_empty());
    }

    #[test]
    fn double_publication_is_refused_without_a_second_gh_call() {
        let dir = publish_fixture("publish-double", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let calls = Cell::new(0);
        let first = publish_in(
            &locks,
            "rev-double",
            &dir.0,
            &known(),
            &id,
            view_open,
            |endpoint, body| {
                calls.set(calls.get() + 1);
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/pulls/123/comments");
                assert!(body.contains(r#""commit_id":"c0ffee""#));
                assert!(body.contains(r#""side":"RIGHT""#));
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(first.state, ProposalState::Published);
        assert_eq!(
            first.link.as_deref(),
            Some("https://github.test/pull/123#discussion_r1")
        );
        assert_eq!(first.comment_id.as_deref(), Some("987654"));
        assert_eq!(
            read_publications(&dir.0).unwrap().publications[&id]
                .comment_id
                .as_deref(),
            Some("987654")
        );

        let second = publish_in(
            &locks,
            "rev-double",
            &dir.0,
            &known(),
            &id,
            view_open,
            gh_double(&calls, Ok(GH_OK)),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(second.state, ProposalState::Published);
    }

    #[test]
    fn double_click_during_flight_is_refused_without_a_gh_call() {
        let dir = publish_fixture("publish-flight", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let mut nested = None;
        let first = publish_in(
            &locks,
            "rev-flight",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| {
                nested = Some(publish_in(
                    &locks,
                    "rev-flight",
                    &dir.0,
                    &known(),
                    &id,
                    view_open,
                    |_, _| panic!("second gh call during flight"),
                ));
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(first.state, ProposalState::Published);
        let nested = nested.unwrap().unwrap();
        assert_eq!(nested.state, ProposalState::InFlight);
    }

    #[test]
    fn refused_gh_call_marks_failed_releases_the_key_and_allows_retry() {
        let dir = publish_fixture("publish-refused", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let failed = publish_in(
            &locks,
            "rev-refused",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| Err("Validation Failed".into()),
        )
        .unwrap();
        assert_eq!(failed.state, ProposalState::Failed);
        assert_eq!(failed.reason.as_deref(), Some("Validation Failed"));
        assert!(!in_flight().contains(&("rev-refused".to_string(), id.clone())));
        let stored = read_publications(&dir.0).unwrap();
        assert_eq!(stored.publications[&id].state, ProposalState::Failed);

        let retried = publish_in(
            &locks,
            "rev-refused",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| Ok(GH_OK.into()),
        )
        .unwrap();
        assert_eq!(retried.state, ProposalState::Published);
    }

    #[test]
    fn interrupted_publication_loaded_without_flight_becomes_failed_and_stays_stored() {
        let dir = publish_fixture("interrupted-load", Some("c0ffee"));
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let mut publications = PublicationsFile::empty();
        publications.publications.insert(
            id.clone(),
            PublicationEntry {
                state: ProposalState::InFlight,
                reviewed_commit: "c0ffee".into(),
                link: None,
                reason: None,
                comment_id: None,
                placement: None,
                updated_at: 1,
            },
        );
        write_publications(&dir.0, &publications).unwrap();

        let view = read_review_comments_in(
            &ReviewLocks::default(),
            "rev-interrupted",
            &dir.0,
            &known(),
        )
        .unwrap();
        assert_eq!(view.proposals[0].state, ProposalState::Failed);
        assert_eq!(view.proposals[0].reason.as_deref(), Some("interrompue"));
        let stored = read_publications(&dir.0).unwrap();
        assert_eq!(stored.publications[&id].state, ProposalState::Failed);
        assert_eq!(
            stored.publications[&id].reason.as_deref(),
            Some("interrompue")
        );
    }

    #[test]
    fn read_during_flight_keeps_the_in_flight_state() {
        let dir = publish_fixture("read-in-flight", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let mut during = None;
        let published = publish_in(
            &locks,
            "rev-read-flight",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| {
                during = Some(read_review_comments_in(
                    &locks,
                    "rev-read-flight",
                    &dir.0,
                    &known(),
                ));
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        let view = during.unwrap().unwrap();
        assert_eq!(view.proposals[0].state, ProposalState::InFlight);
        assert_eq!(view.proposals[0].reason, None);
        assert_eq!(published.state, ProposalState::Published);
    }

    #[test]
    fn publishing_leaves_the_review_report_untouched() {
        let dir = publish_fixture("report-untouched", Some("c0ffee"));
        let report = "# Rapport\n\nContenu intact.\n";
        fs::write(dir.0.join("rapport.md"), report).unwrap();
        let calls = Cell::new(0);
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        publish_in(
            &ReviewLocks::default(),
            "rev-report",
            &dir.0,
            &known(),
            &id,
            view_open,
            gh_double(&calls, Ok(GH_OK)),
        )
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(fs::read_to_string(dir.0.join("rapport.md")).unwrap(), report);
    }

    #[test]
    fn proposal_without_reviewed_commit_is_refused_before_any_gh_call() {
        let dir = publish_fixture("publish-no-commit", None);
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let err = publish_in(
            &locks,
            "rev-no-commit",
            &dir.0,
            &known(),
            &id,
            |_| panic!("view must not be called without reviewedCommit"),
            |_, _| panic!("gh must not be called without reviewedCommit"),
        )
        .unwrap_err();
        assert!(err.contains("commit relu"), "{err}");
        assert!(!dir.0.join(PUBLICATIONS_FILE).exists());
    }

    #[test]
    fn reject_marks_a_pending_proposal_as_rejected() {
        let dir = publish_fixture("reject-pending", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let rejected = reject_in(&locks, "rev-reject", &dir.0, &known(), &id).unwrap();
        assert_eq!(rejected.state, ProposalState::Rejected);
        let stored = read_publications(&dir.0).unwrap();
        assert_eq!(stored.publications[&id].state, ProposalState::Rejected);
    }

    #[test]
    fn reject_marks_a_failed_proposal_as_rejected() {
        let dir = publish_fixture("reject-failed", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        publish_in(
            &locks,
            "rev-reject-failed",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| Err("Validation Failed".into()),
        )
        .unwrap();
        let rejected = reject_in(&locks, "rev-reject-failed", &dir.0, &known(), &id).unwrap();
        assert_eq!(rejected.state, ProposalState::Rejected);
        assert_eq!(rejected.reason, None);
    }

    #[test]
    fn reject_is_refused_while_in_flight_or_once_published() {
        let dir = publish_fixture("reject-refused", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let mut during_flight = None;
        let published = publish_in(
            &locks,
            "rev-reject-refused",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| {
                during_flight = Some(reject_in(
                    &locks,
                    "rev-reject-refused",
                    &dir.0,
                    &known(),
                    &id,
                ));
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(published.state, ProposalState::Published);
        let err = during_flight.unwrap().unwrap_err();
        assert!(err.contains("en cours"), "{err}");

        let err = reject_in(&locks, "rev-reject-refused", &dir.0, &known(), &id).unwrap_err();
        assert!(err.contains("déjà publiée"), "{err}");
        let stored = read_publications(&dir.0).unwrap();
        assert_eq!(stored.publications[&id].state, ProposalState::Published);
    }

    #[test]
    fn rejected_proposal_is_refused_by_publish_without_a_gh_call() {
        let dir = publish_fixture("publish-rejected", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        reject_in(&locks, "rev-publish-rejected", &dir.0, &known(), &id).unwrap();
        let calls = Cell::new(0);
        let err = publish_in(
            &locks,
            "rev-publish-rejected",
            &dir.0,
            &known(),
            &id,
            view_open,
            gh_double(&calls, Ok(GH_OK)),
        )
        .unwrap_err();
        assert_eq!(calls.get(), 0);
        assert!(err.contains("rejetée"), "{err}");
        let stored = read_publications(&dir.0).unwrap();
        assert_eq!(stored.publications[&id].state, ProposalState::Rejected);
    }

    #[test]
    fn review_thread_counts_only_our_threads_across_pages() {
        let pr = pr_ref();
        let ours = std::collections::HashSet::from(["11".to_string(), "42".to_string()]);
        let calls = Cell::new(0);
        let counts = super::review_thread_counts_with(&pr, &ours, |_| {
            let call = calls.get();
            calls.set(call + 1);
            let page = match call {
                0 => serde_json::json!({
                    "pageInfo": {"hasNextPage": true, "endCursor": "c1"},
                    "nodes": [
                        {"id": "T1", "isResolved": true,
                            "comments": {"totalCount": 2, "nodes": [{"fullDatabaseId": "11"}]}},
                        {"id": "T9", "isResolved": true,
                            "comments": {"totalCount": 3, "nodes": [{"fullDatabaseId": "99"}]}}
                    ]
                }),
                _ => serde_json::json!({
                    "pageInfo": {"hasNextPage": false, "endCursor": null},
                    "nodes": [{"id": "T2", "isResolved": false,
                        "comments": {"totalCount": 1, "nodes": [{"fullDatabaseId": 42}]}}]
                }),
            };
            Ok(serde_json::json!({"data": {"repository": {"pullRequest": {"reviewThreads": page}}}})
                .to_string())
        });
        assert_eq!(
            counts,
            Ok(super::ReviewThreadCounts {
                comments: 2,
                replies: 1,
                resolved: 1,
            })
        );
    }

    fn pr_ref() -> PrRef {
        PrRef {
            owner: "jm-parent".into(),
            repo: "Swarmify".into(),
            number: 123,
        }
    }

    #[test]
    fn closed_pr_is_refused_before_any_post_and_the_proposal_stays_pending() {
        let dir = publish_fixture("publish-closed", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let calls = Cell::new(0);
        let proposal = publish_in(
            &locks,
            "rev-closed",
            &dir.0,
            &known(),
            &id,
            |_| {
                Ok(r#"{"state": "CLOSED", "headRefOid": "c0ffee", "isCrossRepository": false}"#
                    .into())
            },
            gh_double(&calls, Ok(GH_OK)),
        )
        .unwrap();
        assert_eq!(proposal.state, ProposalState::Failed);
        assert!(proposal.reason.unwrap_or_default().contains("fermée"));
        assert_eq!(calls.get(), 0);
        let entry = read_publications(&dir.0)
            .unwrap()
            .publications
            .remove(&id)
            .unwrap();
        assert_eq!(entry.state, ProposalState::Failed);
        assert!(!in_flight().contains(&("rev-closed".to_string(), id.clone())));
    }

    fn failed_proposal() -> Proposal {
        Proposal {
            id: "p".into(),
            reviewer: "security".into(),
            path: "src/a.ts".into(),
            line: 2,
            body: "Corps".into(),
            placement: Placement::Inline,
            state: ProposalState::Failed,
            reason: Some("réseau".into()),
            link: None,
            reviewed_commit: "c0ffee".into(),
            severity: None,
            comment_id: None,
        }
    }

    #[test]
    fn retry_stops_at_the_first_published_attempt() {
        let attempts = Cell::new(0);
        let pauses = RefCell::new(Vec::new());
        let result = publish_with_retry(
            || {
                attempts.set(attempts.get() + 1);
                if attempts.get() == 1 {
                    Ok(failed_proposal())
                } else {
                    Ok(Proposal {
                        state: ProposalState::Published,
                        ..failed_proposal()
                    })
                }
            },
            |ms| pauses.borrow_mut().push(ms),
        )
        .unwrap();
        assert_eq!(result.state, ProposalState::Published);
        assert_eq!(attempts.get(), 2);
        assert_eq!(*pauses.borrow(), vec![2000]);
    }

    #[test]
    fn retry_gives_up_after_three_failed_attempts_with_growing_pauses() {
        let attempts = Cell::new(0);
        let pauses = RefCell::new(Vec::new());
        let result = publish_with_retry(
            || {
                attempts.set(attempts.get() + 1);
                Ok(failed_proposal())
            },
            |ms| pauses.borrow_mut().push(ms),
        )
        .unwrap();
        assert_eq!(result.state, ProposalState::Failed);
        assert_eq!(attempts.get(), 3);
        assert_eq!(*pauses.borrow(), vec![2000, 4000]);
    }

    #[test]
    fn retry_does_not_repeat_a_technical_error() {
        let attempts = Cell::new(0);
        let result = publish_with_retry(
            || {
                attempts.set(attempts.get() + 1);
                Err("commentaires.json illisible".to_string())
            },
            |_| panic!("aucune pause attendue"),
        );
        assert!(result.is_err());
        assert_eq!(attempts.get(), 1);
    }

    #[test]
    fn only_pending_proposals_are_published_automatically() {
        let view = ReviewCommentsView {
            status: CommentsStatus::Ok,
            status_reason: None,
            proposals: vec![
                Proposal {
                    id: "a".into(),
                    state: ProposalState::Pending,
                    ..failed_proposal()
                },
                Proposal {
                    id: "b".into(),
                    state: ProposalState::Rejected,
                    ..failed_proposal()
                },
                Proposal {
                    id: "c".into(),
                    state: ProposalState::Failed,
                    ..failed_proposal()
                },
                Proposal {
                    id: "d".into(),
                    state: ProposalState::Published,
                    ..failed_proposal()
                },
            ],
            rejected: Vec::new(),
            warnings: Vec::new(),
        };
        assert_eq!(pending_ids(&view), vec!["a".to_string()]);
    }

    #[test]
    fn moved_head_only_warns_and_publishes_on_the_reviewed_commit() {
        let dir = publish_fixture("publish-moved", Some("c0ffee"));
        let locks = ReviewLocks::default();
        let id = proposal_id("security", "src/a.ts", 2, "Inline");
        let published = publish_in(
            &locks,
            "rev-moved",
            &dir.0,
            &known(),
            &id,
            |_| Ok(r#"{"state": "OPEN", "headRefOid": "f00d", "isCrossRepository": false}"#.into()),
            |endpoint, body| {
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/pulls/123/comments");
                let sent: Value = serde_json::from_str(body).unwrap();
                assert_eq!(sent["commit_id"], "c0ffee");
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(published.state, ProposalState::Published);
    }

    #[test]
    fn target_check_refuses_forks_and_flags_a_moved_head() {
        let fork = check_target_in(&pr_ref(), "c0ffee", |_| {
            Ok(r#"{"state": "OPEN", "headRefOid": "c0ffee", "isCrossRepository": true}"#.into())
        });
        assert!(fork.unwrap_err().contains("fork"));

        let moved = check_target_in(&pr_ref(), "c0ffee", |_| {
            Ok(r#"{"state": "OPEN", "headRefOid": "f00d", "isCrossRepository": false}"#.into())
        })
        .unwrap();
        assert!(moved.head_moved);
        assert_eq!(moved.reviewed_commit, "c0ffee");
    }

    const CONTROL_SHA: &str = "0123456789abcdef0123456789abcdef01234567";

    /// Dossier d'une revue de contrôle : `publication-source.json` et `commentaires.json`, sans
    /// `review.json` ni `pr.diff`.
    fn control_fixture(name: &str) -> TempDir {
        let dir = TempDir::new(name);
        fs::write(
            dir.0.join(PUBLICATION_SOURCE_FILE),
            format!(
                r#"{{"version": 1, "prRef": {{"owner": "jm-parent", "repo": "Swarmify", "number": 123}}, "reviewedCommit": "{CONTROL_SHA}", "sourceReviewId": "rev-1"}}"#
            ),
        )
        .unwrap();
        fs::write(
            dir.0.join(COMMENTS_FILE),
            r#"{"version": 1, "comments": [{"reviewer": "security", "path": "src/a.ts", "line": 2, "body": "Contrôle"}]}"#,
        )
        .unwrap();
        dir
    }

    #[test]
    fn control_comments_are_general_and_read_without_diff_or_review_record() {
        let dir = control_fixture("control-view");
        let view = comments_view(&dir.0, &known(), &PublicationsFile::empty(), Vec::new());
        assert_eq!(view.status, CommentsStatus::Ok);
        assert_eq!(view.proposals.len(), 1);
        assert_eq!(view.proposals[0].placement, Placement::General);
        assert_eq!(view.proposals[0].reviewed_commit, CONTROL_SHA);
        assert!(view.warnings.is_empty(), "{:?}", view.warnings);
    }

    #[test]
    fn control_comment_is_published_as_a_general_comment_naming_its_commit() {
        let dir = control_fixture("control-publish");
        let id = proposal_id("security", "src/a.ts", 2, "Contrôle");
        let diff_calls = Cell::new(0);
        let published = publish_in(
            &ReviewLocks::default(),
            "rev-control",
            &dir.0,
            &known(),
            &id,
            control_view(CONTROL_SHA, Ok(CONTROL_DIFF_WITHOUT_LINE_2), &diff_calls),
            |endpoint, body| {
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/issues/123/comments");
                let sent: Value = serde_json::from_str(body).unwrap();
                assert_eq!(
                    sent["body"],
                    format!("src/a.ts:2 (commit {CONTROL_SHA}) — Contrôle")
                );
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(diff_calls.get(), 1);
        assert_eq!(published.placement, Placement::General);
        assert_eq!(published.state, ProposalState::Published);
    }

    /// Diff de la PR corrigée : `src/a.ts` ligne 2 est ajoutée, donc dans le côté droit.
    const CONTROL_DIFF: &str = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,2 @@\n keep\n+added\n";
    /// Même fichier, sans la ligne 2 : le commentaire de contrôle n'est pas dans le diff.
    const CONTROL_DIFF_WITHOUT_LINE_2: &str = "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,1 @@\n keep\n";

    /// Double de `gh` pour une revue de contrôle : `pr diff` répond `diff` et compte ses appels,
    /// tout autre appel (`pr view`) répond une PR ouverte dont le head est `head`.
    fn control_view<'a>(
        head: &'a str,
        diff: Result<&'static str, &'static str>,
        diff_calls: &'a Cell<u32>,
    ) -> impl Fn(&[&str]) -> Result<String, String> + 'a {
        move |args: &[&str]| {
            if args.starts_with(&["pr", "diff"]) {
                diff_calls.set(diff_calls.get() + 1);
                return diff.map(str::to_owned).map_err(str::to_owned);
            }
            Ok(format!(
                r#"{{"state": "OPEN", "headRefOid": "{head}", "isCrossRepository": false}}"#
            ))
        }
    }

    #[test]
    fn control_comment_is_inline_when_head_is_the_reviewed_commit_and_the_line_is_in_the_diff() {
        let dir = control_fixture("control-inline");
        let id = proposal_id("security", "src/a.ts", 2, "Contrôle");
        let diff_calls = Cell::new(0);
        publish_in(
            &ReviewLocks::default(),
            "rev-control-inline",
            &dir.0,
            &known(),
            &id,
            control_view(CONTROL_SHA, Ok(CONTROL_DIFF), &diff_calls),
            |endpoint, body| {
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/pulls/123/comments");
                let sent: Value = serde_json::from_str(body).unwrap();
                assert_eq!(sent["commit_id"], CONTROL_SHA);
                assert_eq!(sent["side"], "RIGHT");
                assert_eq!(sent["path"], "src/a.ts");
                assert_eq!(sent["line"], 2);
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(diff_calls.get(), 1);
    }

    #[test]
    fn control_comment_is_general_without_reading_the_diff_when_the_head_moved() {
        let dir = control_fixture("control-head-moved");
        let id = proposal_id("security", "src/a.ts", 2, "Contrôle");
        let diff_calls = Cell::new(0);
        let published = publish_in(
            &ReviewLocks::default(),
            "rev-control-head-moved",
            &dir.0,
            &known(),
            &id,
            control_view("f00d", Ok(CONTROL_DIFF), &diff_calls),
            |endpoint, _| {
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/issues/123/comments");
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(published.state, ProposalState::Published);
        assert_eq!(diff_calls.get(), 0);
    }

    #[test]
    fn control_comment_is_general_when_its_line_is_not_in_the_diff() {
        let dir = control_fixture("control-outside-diff");
        let id = proposal_id("security", "src/a.ts", 2, "Contrôle");
        let diff_calls = Cell::new(0);
        publish_in(
            &ReviewLocks::default(),
            "rev-control-outside",
            &dir.0,
            &known(),
            &id,
            control_view(CONTROL_SHA, Ok(CONTROL_DIFF_WITHOUT_LINE_2), &diff_calls),
            |endpoint, body| {
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/issues/123/comments");
                let sent: Value = serde_json::from_str(body).unwrap();
                assert!(sent.get("commit_id").is_none());
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(diff_calls.get(), 1);
    }

    #[test]
    fn control_comment_is_general_with_a_warning_when_the_diff_cannot_be_read() {
        let dir = control_fixture("control-diff-error");
        let id = proposal_id("security", "src/a.ts", 2, "Contrôle");
        let diff_calls = Cell::new(0);
        let published = publish_in(
            &ReviewLocks::default(),
            "rev-control-diff-error",
            &dir.0,
            &known(),
            &id,
            control_view(CONTROL_SHA, Err("gh indisponible"), &diff_calls),
            |endpoint, _| {
                assert_eq!(endpoint, "repos/jm-parent/Swarmify/issues/123/comments");
                Ok(GH_OK.into())
            },
        )
        .unwrap();
        assert_eq!(published.state, ProposalState::Published);
        assert!(
            published
                .reason
                .as_deref()
                .is_some_and(|reason| reason.contains("illisible")),
            "{:?}",
            published.reason
        );
        assert_eq!(diff_calls.get(), 1);
    }

    #[test]
    fn control_diff_is_read_from_the_pr_repository() {
        let dir = control_fixture("control-diff-repo");
        let id = proposal_id("security", "src/a.ts", 2, "Contrôle");
        let diff_args = RefCell::new(Vec::new());
        publish_in(
            &ReviewLocks::default(),
            "rev-control-diff-repo",
            &dir.0,
            &known(),
            &id,
            |args| {
                if args.starts_with(&["pr", "diff"]) {
                    diff_args
                        .borrow_mut()
                        .extend(args.iter().map(|arg| arg.to_string()));
                    return Ok(CONTROL_DIFF.into());
                }
                Ok(format!(
                    r#"{{"state": "OPEN", "headRefOid": "{CONTROL_SHA}", "isCrossRepository": false}}"#
                ))
            },
            |_, _| Ok(GH_OK.into()),
        )
        .unwrap();
        assert_eq!(
            diff_args.into_inner(),
            ["pr", "diff", "123", "--repo", "jm-parent/Swarmify"]
        );
    }

    #[test]
    fn inline_control_placement_is_kept_after_reload() {
        let dir = control_fixture("control-inline-reload");
        let id = proposal_id("security", "src/a.ts", 2, "Contrôle");
        let diff_calls = Cell::new(0);
        let published = publish_in(
            &ReviewLocks::default(),
            "rev-control-reload",
            &dir.0,
            &known(),
            &id,
            control_view(CONTROL_SHA, Ok(CONTROL_DIFF), &diff_calls),
            |_, _| Ok(GH_OK.into()),
        )
        .unwrap();
        assert_eq!(published.placement, Placement::Inline);

        let publications = read_publications(&dir.0).unwrap();
        let view = comments_view(&dir.0, &known(), &publications, Vec::new());
        assert_eq!(view.proposals.len(), 1);
        assert_eq!(view.proposals[0].state, ProposalState::Published);
        assert_eq!(view.proposals[0].placement, Placement::Inline);
    }

    #[test]
    fn control_source_file_is_written_in_camel_case_without_kind_and_read_back() {
        let dir = TempDir::new("control-source-file");
        write_control_publication_source(&dir.0, &pr_ref(), CONTROL_SHA, "rev-1").unwrap();
        let text = fs::read_to_string(dir.0.join(PUBLICATION_SOURCE_FILE)).unwrap();
        let written: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(written["prRef"]["number"], 123);
        assert_eq!(written["reviewedCommit"], CONTROL_SHA);
        assert_eq!(written["sourceReviewId"], "rev-1");
        for key in ["kind", "pr_ref", "reviewed_commit", "source_review_id"] {
            assert!(written.get(key).is_none(), "{key} ne doit pas être écrit");
        }
        let source = publication_source(&dir.0).unwrap();
        assert_eq!(source.kind, SourceKind::Control);
        assert_eq!(source.reviewed_commit, CONTROL_SHA);
        assert_eq!(source.pr_ref.number, 123);
    }

    #[test]
    fn publication_without_source_file_is_refused_before_any_gh_call() {
        let dir = TempDir::new("publish-no-source");
        fs::write(
            dir.0.join(COMMENTS_FILE),
            r#"{"version": 1, "comments": [{"reviewer": "security", "path": "src/a.ts", "line": 2, "body": "Sans source"}]}"#,
        )
        .unwrap();
        let id = proposal_id("security", "src/a.ts", 2, "Sans source");
        let called = Cell::new(false);
        let result = publish_in(
            &ReviewLocks::default(),
            "rev-no-source",
            &dir.0,
            &known(),
            &id,
            view_open,
            |_, _| {
                called.set(true);
                Ok(GH_OK.into())
            },
        );
        assert!(result.is_err());
        assert!(!called.get());
    }

    #[test]
    fn find_review_thread_walks_every_page_until_the_comment_is_found() {
        let pr = PrRef {
            owner: "o".into(),
            repo: "r".into(),
            number: 7,
        };
        let calls = Cell::new(0);
        let found = super::find_review_thread_with(&pr, "42", |body| {
            let request: serde_json::Value = serde_json::from_str(body).unwrap();
            let call = calls.get();
            calls.set(call + 1);
            let page = match call {
                0 => {
                    assert!(request["variables"]["after"].is_null());
                    serde_json::json!({
                        "pageInfo": {"hasNextPage": true, "endCursor": "c1"},
                        "nodes": [{"id": "T1", "isResolved": false,
                            "comments": {"nodes": [{"fullDatabaseId": "11"}]}}]
                    })
                }
                _ => {
                    assert_eq!(request["variables"]["after"], "c1");
                    serde_json::json!({
                        "pageInfo": {"hasNextPage": false, "endCursor": null},
                        "nodes": [{"id": "T2", "isResolved": true,
                            "comments": {"nodes": [{"fullDatabaseId": "42", "body": "Écarté : doublon"}]}}]
                    })
                }
            };
            Ok(serde_json::json!({"data": {"repository": {"pullRequest": {"reviewThreads": page}}}})
                .to_string())
        });
        assert_eq!(
            found,
            Ok(Some(super::ReviewThread {
                id: "T2".into(),
                resolved: true,
                bodies: vec!["Écarté : doublon".into()],
            }))
        );
        assert_eq!(calls.get(), 2);
    }

    #[test]
    fn parse_pr_state_accepte_les_trois_etats_github() {
        assert_eq!(parse_pr_state(r#"{"state":"OPEN"}"#), Ok("OPEN".into()));
        assert_eq!(parse_pr_state(r#"{"state":"CLOSED"}"#), Ok("CLOSED".into()));
        assert_eq!(parse_pr_state(r#"{"state":"MERGED"}"#), Ok("MERGED".into()));
        assert!(parse_pr_state(r#"{"state":"DRAFT"}"#).is_err());
        assert!(parse_pr_state(r#"{"number":7}"#).is_err());
        assert!(parse_pr_state("pas du json").is_err());
    }

    #[test]
    fn pr_states_in_ignore_une_pr_en_erreur_sans_bloquer_les_autres() {
        let prs = vec![
            PrRef {
                owner: "acme".into(),
                repo: "app".into(),
                number: 7,
            },
            PrRef {
                owner: "acme".into(),
                repo: "app".into(),
                number: 8,
            },
        ];
        let states = pr_states_in(&prs, |args| {
            if args.contains(&"7") {
                Ok(r#"{"state":"CLOSED"}"#.into())
            } else {
                Err("pull request introuvable".into())
            }
        });

        assert_eq!(states.len(), 1);
        assert_eq!(states[0].pr.number, 7);
        assert_eq!(states[0].state, "CLOSED");
    }
}
