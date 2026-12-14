use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::github::{
    CREATE_NO_WINDOW, GithubError, GithubErrorKind, classify_gh_error, is_valid_name, origin_url,
    parse_github_remote, run_gh,
};
use crate::hooks::write_atomic;
use crate::reviews::{
    ReviewLocks, record_pr_title, record_reviewed_commit, review_dir, is_valid_reviewer_name,
};
use crate::workspaces::workspace_dir;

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
pub fn clear_review_plan(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<(), String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    clear_review_plan_in(&dir)
}

fn clear_review_plan_in(dir: &Path) -> Result<(), String> {
    match fs::remove_file(dir.join("plan.json")) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("plan.json non supprimable : {err}")),
    }
}

const REVIEWERS_FILE: &str = "reviewers.json";
const REVIEWERS_VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
struct ReviewersFile {
    version: u32,
    reviewers: Vec<String>,
}

// Écrit par le front une fois le plan des reviewers validé, avant le lancement de la revue : la correction
// s'en sert pour accepter ou refuser les commentaires de `commentaires.json`.
#[tauri::command]
pub fn record_review_reviewers(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    reviewers: Vec<String>,
) -> Result<(), String> {
    let dir = review_dir(&app, &workspace_id, &review_id)?;
    record_review_reviewers_in(&dir, &reviewers)
}

fn record_review_reviewers_in(dir: &Path, reviewers: &[String]) -> Result<(), String> {
    if reviewers.is_empty() {
        return Err("Aucun reviewer à enregistrer.".into());
    }
    let mut seen = HashSet::new();
    for name in reviewers {
        if !is_valid_reviewer_name(name) {
            return Err(format!("Nom de reviewer invalide : {name}"));
        }
        if !seen.insert(name.as_str()) {
            return Err(format!("Reviewer en double : {name}"));
        }
    }
    let file = ReviewersFile {
        version: REVIEWERS_VERSION,
        reviewers: reviewers.to_vec(),
    };
    let body = serde_json::to_string_pretty(&file).map_err(|err| err.to_string())?;
    write_atomic(&dir.join(REVIEWERS_FILE), &body)
}

// Une liste absente ou illisible est une erreur : sans elle, les commentaires ne peuvent pas être vérifiés.
pub(crate) fn read_review_reviewers(dir: &Path) -> Result<Vec<String>, String> {
    let raw = match fs::read_to_string(dir.join(REVIEWERS_FILE)) {
        Ok(raw) => raw,
        Err(err) if err.kind() == ErrorKind::NotFound => {
            return Err("reviewers.json absent : liste des reviewers inconnue.".into());
        }
        Err(err) => return Err(format!("reviewers.json illisible : {err}")),
    };
    let file: ReviewersFile =
        serde_json::from_str(&raw).map_err(|err| format!("reviewers.json invalide : {err}"))?;
    if file.version != REVIEWERS_VERSION {
        return Err(format!(
            "version de reviewers.json non prise en charge : {}",
            file.version
        ));
    }
    Ok(file.reviewers)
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

pub(crate) fn is_confined_relative(raw: &str) -> bool {
    !raw.is_empty()
        && !raw.starts_with(['/', '\\'])
        && Path::new(raw)
            .components()
            .all(|component| matches!(component, Component::Normal(_)))
}

// Sérialise les opérations git sur les caches bare (verrous git par dépôt).
pub(crate) static CACHE_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
pub async fn prepare_review_worktree(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    folder: String,
    owner: String,
    repo: String,
    number: u64,
) -> Result<String, String> {
    let worktree = review_dir(&app, &workspace_id, &review_id)?.join("worktree");
    let workspace_root = workspace_dir(&app, &workspace_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let locks = app.state::<ReviewLocks>();
        prepare_worktree(
            &folder,
            &workspace_root,
            &worktree,
            &owner,
            &repo,
            number,
            &review_id,
            &locks,
        )
    })
    .await
    .map_err(|err| format!("Préparation du worktree interrompue : {err}"))?
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn prepare_worktree(
    folder: &str,
    workspace_root: &Path,
    worktree: &Path,
    owner: &str,
    repo: &str,
    number: u64,
    review_id: &str,
    locks: &ReviewLocks,
) -> Result<String, String> {
    validate_pr_ref(owner, repo, number)?;
    if worktree.exists() {
        return Err(format!(
            "Le worktree de la review existe déjà : {}",
            worktree.display()
        ));
    }
    let review_dir = worktree
        .parent()
        .ok_or("Dossier de la review introuvable.")?;
    let worktree = worktree.to_str().ok_or("Chemin du worktree non UTF-8.")?;

    let repo_full = format!("{owner}/{repo}");
    let json = run_gh(&[
        "pr",
        "view",
        &number.to_string(),
        "--repo",
        &repo_full,
        "--json",
        "headRefName,headRefOid,headRepositoryOwner,isCrossRepository",
    ])
    .map_err(gh_failure)?;
    let head = parse_pr_head(&json, owner)?;
    record_reviewed_commit(locks, review_id, review_dir, &head.oid)?;

    // Lecture seule : le clone de l'utilisateur n'est jamais écrit (FR-012).
    let origin = origin_url(folder)
        .filter(|url| remote_points_to(url, owner, repo))
        .ok_or_else(|| format!("L'origine du dépôt local ne pointe pas sur {repo_full}."))?;

    let title = write_pr_context(review_dir, &repo_full, number)?;
    record_pr_title(locks, review_id, review_dir, &title)?;

    let cache = bare_cache_path(workspace_root, owner, repo);
    let cache_str = path_str(&cache)?;
    let _guard = CACHE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    sync_bare_cache(&origin, &cache, &head.ref_name)?;
    add_detached_worktree(cache_str, Path::new(worktree), &head.oid)?;
    Ok(worktree.to_string())
}

// Le verrou `CACHE_LOCK` doit être tenu par l'appelant : le cache bare est partagé entre les reviews d'un même dépôt.
pub(crate) fn add_detached_worktree(git_dir: &str, worktree: &Path, sha: &str) -> Result<(), String> {
    run_git_bare(git_dir, &["worktree", "add", "--detach", path_str(worktree)?, sha])
}

pub(crate) fn remove_detached_worktree(git_dir: &str, worktree: &Path) -> Result<(), String> {
    run_git_bare(git_dir, &["worktree", "remove", "--force", path_str(worktree)?])
}

// Le reviewer n'a pas de shell : le contexte de la PR est posé à côté du worktree, hors du dépôt.
fn write_pr_context(review_dir: &Path, repo_full: &str, number: u64) -> Result<String, String> {
    let number = number.to_string();
    let details = run_gh(&[
        "pr",
        "view",
        &number,
        "--repo",
        repo_full,
        "--json",
        "title,body,url,baseRefName,headRefName,changedFiles,additions,deletions",
    ])
    .map_err(gh_failure)?;
    let diff = run_gh(&["pr", "diff", &number, "--repo", repo_full]).map_err(gh_failure)?;
    let markdown = pr_markdown(&details)?;
    let title = pr_title(&details)?;

    fs::create_dir_all(review_dir)
        .map_err(|err| format!("Dossier de la review inaccessible : {err}"))?;
    write_atomic(&review_dir.join("pr.md"), &markdown)
        .map_err(|err| format!("Écriture de pr.md impossible : {err}"))?;
    write_atomic(&review_dir.join("pr.diff"), &diff)
        .map_err(|err| format!("Écriture de pr.diff impossible : {err}"))?;
    Ok(title)
}

// Lecture seule : n'écrit aucun fichier ; `record_review_outcome` seul écrit `review.json`.
#[tauri::command]
pub async fn check_review_worktree(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<Vec<String>, String> {
    let worktree = review_dir(&app, &workspace_id, &review_id)?.join("worktree");
    tauri::async_runtime::spawn_blocking(move || check_worktree_in(&worktree))
        .await
        .map_err(|err| format!("Lecture du worktree interrompue : {err}"))?
}

// `--no-optional-locks` empêche `status` de rafraîchir l'index du worktree.
fn check_worktree_in(worktree: &Path) -> Result<Vec<String>, String> {
    if !worktree.exists() {
        return Err("Worktree de la review introuvable.".into());
    }
    let output = run_git_stdout(
        path_str(worktree)?,
        &[
            "--no-optional-locks",
            "status",
            "--porcelain",
            "-z",
            "--untracked-files=no",
        ],
    )?;
    Ok(parse_porcelain_paths(&output))
}

// Porcelain `-z` : entrées `XY chemin` terminées par NUL, jamais entre guillemets. Un renommage ou une
// copie est suivi du champ source, sauté ici : le chemin utile est la destination.
fn parse_porcelain_paths(output: &str) -> Vec<String> {
    let mut fields = output.split('\0');
    let mut paths = Vec::new();
    while let Some(entry) = fields.next() {
        let (Some(status), Some(path)) = (entry.get(..2), entry.get(3..)) else {
            continue;
        };
        if status == "??" {
            continue;
        }
        if status.contains(['R', 'C']) {
            fields.next();
        }
        paths.push(path.to_string());
    }
    paths
}

pub(crate) fn validate_pr_ref(owner: &str, repo: &str, number: u64) -> Result<(), String> {
    let valid_part = |part: &str| is_valid_name(part) && part != "." && part != "..";
    if !valid_part(owner) || !valid_part(repo) || number == 0 {
        return Err("Référence de PR invalide.".into());
    }
    Ok(())
}

fn remote_points_to(url: &str, owner: &str, repo: &str) -> bool {
    parse_github_remote(url).is_some_and(|remote| {
        remote.owner.eq_ignore_ascii_case(owner) && remote.repo.eq_ignore_ascii_case(repo)
    })
}

pub(crate) fn bare_cache_path(workspace_root: &Path, owner: &str, repo: &str) -> PathBuf {
    workspace_root
        .join("repos")
        .join(owner)
        .join(format!("{repo}.git"))
}

fn sync_bare_cache(origin: &str, cache: &Path, ref_name: &str) -> Result<(), String> {
    let cache_str = path_str(cache)?;
    if cache.exists() {
        run_git_bare(cache_str, &["remote", "set-url", "origin", origin])?;
        return run_git_bare(cache_str, &["fetch", "origin", ref_name]);
    }
    clone_bare_cache(origin, cache)
}

// Le clone part dans `<cache>.partial` puis est renommé : un clone interrompu ne laisse jamais un `<cache>` qui bloquerait les reviews suivantes.
fn clone_bare_cache(origin: &str, cache: &Path) -> Result<(), String> {
    let parent = cache.parent().ok_or("Chemin du cache invalide.")?;
    let partial = partial_cache_path(cache)?;
    fs::create_dir_all(parent)
        .map_err(|err| format!("Dossier du cache git inaccessible : {err}"))?;
    remove_leftover(&partial)?;
    if let Err(err) = run_git(
        path_str(parent)?,
        &["clone", "--bare", origin, path_str(&partial)?],
    ) {
        let _ = fs::remove_dir_all(&partial);
        return Err(err);
    }
    fs::rename(&partial, cache)
        .map_err(|err| format!("Installation du cache git impossible : {err}"))
}

fn partial_cache_path(cache: &Path) -> Result<PathBuf, String> {
    let name = cache
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("Chemin du cache invalide.")?;
    Ok(cache.with_file_name(format!("{name}.partial")))
}

fn remove_leftover(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    fs::remove_dir_all(path).map_err(|err| format!("Nettoyage du clone partiel impossible : {err}"))
}

pub(crate) fn path_str(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| format!("Chemin non UTF-8 : {}", path.display()))
}

pub(crate) fn gh_failure(err: GithubError) -> String {
    if err.kind == GithubErrorKind::Unknown {
        classify_gh_error(&err.message).message
    } else {
        err.message
    }
}

fn run_git(folder: &str, args: &[&str]) -> Result<(), String> {
    run_git_stdout(folder, args).map(|_| ())
}

// Un dépôt nu n'est pas découvert par `-C` quand git tourne avec `safe.bareRepository=explicit` : on le désigne par `--git-dir`.
fn run_git_bare(git_dir: &str, args: &[&str]) -> Result<(), String> {
    run_git_scoped(&["--git-dir", git_dir], args).map(|_| ())
}

fn run_git_stdout(folder: &str, args: &[&str]) -> Result<String, String> {
    run_git_scoped(&["-C", folder], args)
}

pub(crate) fn run_git_scoped(scope: &[&str], args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .args(scope)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("git introuvable : {err}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let first_line = stderr
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("git a échoué sans message.");
    Err(first_line.to_string())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPrHead {
    head_ref_name: String,
    head_ref_oid: String,
    head_repository_owner: Option<RawLogin>,
    is_cross_repository: bool,
}

#[derive(Deserialize)]
struct RawLogin {
    login: String,
}

#[derive(Deserialize)]
struct RawPrDetails {
    title: String,
    body: Option<String>,
    url: String,
    #[serde(rename = "baseRefName")]
    base_ref_name: String,
    #[serde(rename = "headRefName")]
    head_ref_name: String,
    #[serde(rename = "changedFiles")]
    changed_files: u64,
    additions: u64,
    deletions: u64,
}

fn pr_markdown(json: &str) -> Result<String, String> {
    let raw: RawPrDetails = serde_json::from_str(json)
        .map_err(|_| "Réponse GitHub illisible pour les détails de la PR.".to_string())?;
    Ok(format!(
        "# {title}\n\n- URL : {url}\n- Branche : {head} → {base}\n- Fichiers modifiés : {files} (+{additions} / -{deletions})\n\n## Description\n\n{body}\n",
        title = raw.title,
        url = raw.url,
        head = raw.head_ref_name,
        base = raw.base_ref_name,
        files = raw.changed_files,
        additions = raw.additions,
        deletions = raw.deletions,
        body = raw.body.unwrap_or_default().trim(),
    ))
}

fn pr_title(json: &str) -> Result<String, String> {
    let raw: RawPrDetails = serde_json::from_str(json)
        .map_err(|_| "Réponse GitHub illisible pour les détails de la PR.".to_string())?;
    Ok(raw.title)
}

#[derive(Debug, PartialEq, Eq)]
struct PrHead {
    ref_name: String,
    oid: String,
}

fn parse_pr_head(json: &str, owner: &str) -> Result<PrHead, String> {
    let raw: RawPrHead = serde_json::from_str(json)
        .map_err(|_| "Réponse GitHub illisible pour la PR.".to_string())?;
    let same_owner = raw
        .head_repository_owner
        .is_some_and(|head| head.login.eq_ignore_ascii_case(owner));
    if raw.is_cross_repository || !same_owner {
        return Err("PR de fork ou dépôt source inconnu : hors périmètre de la review.".into());
    }
    if !is_valid_head_ref(&raw.head_ref_name) {
        return Err("Nom de branche de la PR absent ou invalide.".into());
    }
    if !is_valid_oid(&raw.head_ref_oid) {
        return Err("Commit de la PR invalide.".into());
    }
    Ok(PrHead {
        ref_name: raw.head_ref_name,
        oid: raw.head_ref_oid,
    })
}

fn is_valid_head_ref(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'_' | b'-'))
}

fn is_valid_oid(oid: &str) -> bool {
    oid.len() == 40 && oid.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use super::{
        PrHead, bare_cache_path, check_worktree_in, parse_porcelain_paths, parse_pr_head,
        clear_review_plan_in, partial_cache_path, pr_markdown, read_review_plan_in,
        read_review_reviewers,
        record_review_reviewers_in, remote_points_to, review_files_exist_in, validate_pr_ref,
    };
    use serde_json::{Value, json};
    use std::process::Command;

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
    fn reviewers_round_trip_through_reviewers_file() {
        let dir = TempDir::new("reviewers-round-trip");
        let names = vec!["securite".to_string(), "perf".to_string()];
        record_review_reviewers_in(&dir.0, &names).unwrap();
        assert_eq!(read_review_reviewers(&dir.0), Ok(names));
    }

    #[test]
    fn reviewers_are_refused_when_empty_duplicated_or_invalid() {
        let dir = TempDir::new("reviewers-refused");
        assert!(record_review_reviewers_in(&dir.0, &[]).is_err());
        let duplicated = vec!["perf".to_string(), "perf".to_string()];
        assert!(record_review_reviewers_in(&dir.0, &duplicated).is_err());
        let invalid = vec!["../evil".to_string()];
        assert!(record_review_reviewers_in(&dir.0, &invalid).is_err());
        assert!(!dir.0.join("reviewers.json").exists());
    }

    #[test]
    fn reading_reviewers_fails_when_the_file_is_missing() {
        let dir = TempDir::new("reviewers-missing");
        assert!(read_review_reviewers(&dir.0).unwrap_err().contains("absent"));
    }

    #[test]
    fn read_review_plan_returns_err_when_plan_is_unreadable() {
        let dir = TempDir::new("unreadable");
        fs::create_dir(dir.0.join("plan.json")).unwrap();
        assert!(read_review_plan_in(&dir.0).is_err());
    }

    #[test]
    fn clear_review_plan_removes_an_existing_plan() {
        let dir = TempDir::new("clear-present");
        fs::write(dir.0.join("plan.json"), "{}").unwrap();
        assert_eq!(clear_review_plan_in(&dir.0), Ok(()));
        assert!(!dir.0.join("plan.json").exists());
    }

    #[test]
    fn clear_review_plan_succeeds_when_plan_is_absent() {
        let dir = TempDir::new("clear-absent");
        assert_eq!(clear_review_plan_in(&dir.0), Ok(()));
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

    const OID: &str = "0123456789abcdef0123456789abcdef01234567";

    fn pr_view(ref_name: &str, oid: &str) -> Value {
        json!({
            "headRefName": ref_name,
            "headRefOid": oid,
            "headRepositoryOwner": {"login": "octo-cat"},
            "isCrossRepository": false,
        })
    }

    #[test]
    fn parse_pr_head_accepts_same_repository_pr() {
        let json = pr_view("feature/x", OID).to_string();
        assert_eq!(
            parse_pr_head(&json, "octo-cat"),
            Ok(PrHead {
                ref_name: "feature/x".into(),
                oid: OID.into(),
            })
        );
    }

    #[test]
    fn parse_pr_head_refuses_fork_pr() {
        let mut cross = pr_view("feature/x", OID);
        cross["isCrossRepository"] = json!(true);
        assert!(parse_pr_head(&cross.to_string(), "octo-cat").is_err());

        let mut other_owner = pr_view("feature/x", OID);
        other_owner["headRepositoryOwner"] = json!({"login": "someone"});
        assert!(parse_pr_head(&other_owner.to_string(), "octo-cat").is_err());
    }

    #[test]
    fn parse_pr_head_refuses_missing_fields() {
        for field in [
            "headRefName",
            "headRefOid",
            "headRepositoryOwner",
            "isCrossRepository",
        ] {
            let mut value = pr_view("feature/x", OID);
            value.as_object_mut().unwrap().remove(field);
            assert!(
                parse_pr_head(&value.to_string(), "octo-cat").is_err(),
                "champ absent : {field}"
            );
        }
    }

    #[test]
    fn parse_pr_head_refuses_empty_or_unsafe_ref_and_bad_oid() {
        let cases = [
            ("", OID),
            ("-upload-pack=x", OID),
            ("feat/../x", OID),
            ("feature x", OID),
            ("feature/x;rm", OID),
            ("feature/x", "abc"),
            ("feature/x", "0123456789abcdef0123456789abcdef012345678"),
            ("feature/x", "g123456789abcdef0123456789abcdef01234567"),
        ];
        for (ref_name, oid) in cases {
            let json = pr_view(ref_name, oid).to_string();
            assert!(
                parse_pr_head(&json, "octo-cat").is_err(),
                "attendu refusé : {ref_name:?} {oid:?}"
            );
        }
    }

    #[test]
    fn pr_markdown_keeps_title_refs_stats_and_body() {
        let json = r#"{
            "title": "Ajoute le cache",
            "body": "  Corps de la PR.  ",
            "url": "https://github.com/octo-cat/hello/pull/7",
            "baseRefName": "main",
            "headRefName": "feature/x",
            "changedFiles": 2,
            "additions": 30,
            "deletions": 4
        }"#;
        let md = pr_markdown(json).unwrap();
        assert!(md.starts_with("# Ajoute le cache\n"));
        assert!(md.contains("feature/x → main"));
        assert!(md.contains("2 (+30 / -4)"));
        assert!(md.contains("Corps de la PR.\n"));
    }

    #[test]
    fn pr_markdown_accepts_empty_body_and_refuses_garbage() {
        let json = r#"{"title":"t","body":null,"url":"u","baseRefName":"main","headRefName":"h","changedFiles":0,"additions":0,"deletions":0}"#;
        assert!(pr_markdown(json).unwrap().ends_with("## Description\n\n\n"));
        assert!(pr_markdown("{}").is_err());
    }

    #[test]
    fn validate_pr_ref_accepts_plain_names_and_positive_number() {
        assert_eq!(validate_pr_ref("octo-cat", "hello.world", 1), Ok(()));
    }

    #[test]
    fn validate_pr_ref_refuses_bad_owner_repo_or_number() {
        let cases = [
            ("", "hello", 1),
            ("..", "hello", 1),
            ("octo-cat", ".", 1),
            ("octo cat", "hello", 1),
            ("octo/cat", "hello", 1),
            ("octo-cat", "hello", 0),
        ];
        for (owner, repo, number) in cases {
            assert!(
                validate_pr_ref(owner, repo, number).is_err(),
                "attendu refusé : {owner:?} {repo:?} {number}"
            );
        }
    }

    #[test]
    fn bare_cache_lives_under_workspace_and_never_under_user_folder() {
        let root = Path::new("workspace-root");
        let user_folder = Path::new("user-clone");
        let cache = bare_cache_path(root, "octo-cat", "hello");
        assert_eq!(cache, root.join("repos").join("octo-cat").join("hello.git"));
        assert!(cache.starts_with(root));
        assert!(!cache.starts_with(user_folder));
    }

    #[test]
    fn partial_cache_path_is_a_sibling_of_the_cache() {
        let cache = Path::new("workspace-root")
            .join("repos")
            .join("octo-cat")
            .join("hello.git");
        assert_eq!(
            partial_cache_path(&cache),
            Ok(Path::new("workspace-root")
                .join("repos")
                .join("octo-cat")
                .join("hello.git.partial"))
        );
    }

    #[test]
    fn remote_points_to_matches_owner_and_repo_ignoring_case() {
        assert!(remote_points_to(
            "https://github.com/Octo-Cat/Hello.git",
            "octo-cat",
            "hello"
        ));
        assert!(remote_points_to(
            "git@github.com:octo-cat/hello.git",
            "octo-cat",
            "hello"
        ));
        assert!(!remote_points_to(
            "git@github.com:octo-cat/other.git",
            "octo-cat",
            "hello"
        ));
        assert!(!remote_points_to(
            "https://gitlab.com/octo-cat/hello.git",
            "octo-cat",
            "hello"
        ));
    }

    #[test]
    fn parse_porcelain_paths_keeps_tracked_changes_and_skips_untracked() {
        let output = " M a.txt\0M  b.txt\0?? c.txt\0R  new.txt\0old.txt\0M  caf\u{e9} notes.md\0R  renamed.md\0old -> source.md\0";
        assert_eq!(
            parse_porcelain_paths(output),
            vec!["a.txt", "b.txt", "new.txt", "caf\u{e9} notes.md", "renamed.md"]
        );
    }

    fn git(dir: &Path, args: &[&str]) {
        let status = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=test", "-c", "user.email=test@example.com"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?} a échoué");
    }

    #[test]
    fn check_worktree_lists_modified_tracked_file_and_ignores_untracked() {
        let dir = TempDir::new("check-worktree");
        git(&dir.0, &["init"]);
        fs::write(dir.0.join("tracked.txt"), "v1").unwrap();
        git(&dir.0, &["add", "tracked.txt"]);
        git(&dir.0, &["commit", "-m", "init"]);
        fs::write(dir.0.join("tracked.txt"), "v2").unwrap();
        fs::write(dir.0.join("untracked.txt"), "new").unwrap();
        assert_eq!(
            check_worktree_in(&dir.0),
            Ok(vec!["tracked.txt".to_string()])
        );
    }

    #[test]
    fn check_worktree_errors_when_worktree_is_missing() {
        let dir = TempDir::new("missing-worktree");
        assert_eq!(
            check_worktree_in(&dir.0.join("worktree")),
            Err("Worktree de la review introuvable.".to_string())
        );
    }
}
