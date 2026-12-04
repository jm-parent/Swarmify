use std::fs;
use std::io::ErrorKind;
use std::os::windows::process::CommandExt;
use std::path::{Component, Path};
use std::process::{Command, Stdio};

use serde::Deserialize;
use tauri::AppHandle;

use crate::github::{
    CREATE_NO_WINDOW, GithubError, GithubErrorKind, classify_gh_error, github_detect_repo,
    is_valid_name, run_gh,
};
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

#[tauri::command]
pub fn prepare_review_worktree(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
    folder: String,
    owner: String,
    repo: String,
    number: u64,
) -> Result<String, String> {
    let worktree = review_dir(&app, &workspace_id, &review_id)?.join("worktree");
    prepare_worktree(&folder, &worktree, &owner, &repo, number)
}

fn prepare_worktree(
    folder: &str,
    worktree: &Path,
    owner: &str,
    repo: &str,
    number: u64,
) -> Result<String, String> {
    if !is_valid_name(owner) || !is_valid_name(repo) || number == 0 {
        return Err("Référence de PR invalide.".into());
    }
    if worktree.exists() {
        return Err(format!(
            "Le worktree de la review existe déjà : {}",
            worktree.display()
        ));
    }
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

    let local_matches = github_detect_repo(folder.to_string()).is_some_and(|local| {
        local.owner.eq_ignore_ascii_case(owner) && local.repo.eq_ignore_ascii_case(repo)
    });
    if !local_matches {
        return Err(format!(
            "L'origine du dépôt local ne pointe pas sur {repo_full}."
        ));
    }

    run_git(folder, &["fetch", "origin", &head.ref_name])?;
    run_git(
        folder,
        &["worktree", "add", "--detach", worktree, &head.oid],
    )?;
    Ok(worktree.to_string())
}

fn gh_failure(err: GithubError) -> String {
    if err.kind == GithubErrorKind::Unknown {
        classify_gh_error(&err.message).message
    } else {
        err.message
    }
}

fn run_git(folder: &str, args: &[&str]) -> Result<(), String> {
    let output = Command::new("git")
        .args(["-C", folder])
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("git introuvable : {err}"))?;
    if output.status.success() {
        return Ok(());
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

    use super::{PrHead, parse_pr_head, read_review_plan_in, review_files_exist_in};
    use serde_json::{Value, json};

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
}
