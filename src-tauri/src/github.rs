use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

pub(crate) const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const GH_TIMEOUT: Duration = Duration::from_secs(15);
const POLL: Duration = Duration::from_millis(50);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoRef {
    pub owner: String,
    pub repo: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubItem {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub author: String,
    pub updated_at: String,
    pub url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GithubErrorKind {
    NotConnected,
    GhMissing,
    RepoNotFound,
    Offline,
    RateLimited,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubError {
    pub kind: GithubErrorKind,
    pub message: String,
}

pub fn validate_list_params(
    kind: &str,
    owner: &str,
    repo: &str,
    state: &str,
) -> Result<(), GithubError> {
    let valid = is_valid_name(owner)
        && is_valid_name(repo)
        && matches!(kind, "issues" | "pulls")
        && matches!(state, "open" | "closed" | "all");
    if valid {
        Ok(())
    } else {
        Err(unknown("Paramètres GitHub invalides.".into()))
    }
}

pub(crate) fn is_valid_name(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

pub fn parse_github_remote(url: &str) -> Option<RepoRef> {
    let url = url.trim();
    let path = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("ssh://git@github.com/"))
        .or_else(|| url.strip_prefix("git@github.com:"))?;
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, repo) = path.split_once('/')?;
    if repo.contains('/') || !is_valid_name(owner) || !is_valid_name(repo) {
        return None;
    }
    Some(RepoRef {
        owner: owner.into(),
        repo: repo.into(),
    })
}

pub(crate) fn origin_url(folder: &str) -> Option<String> {
    let output = Command::new("git")
        .args(["-C", folder, "remote", "get-url", "origin"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command]
pub fn github_detect_repo(folder: String) -> Option<RepoRef> {
    parse_github_remote(&origin_url(&folder)?)
}

pub fn run_gh(args: &[&str]) -> Result<String, GithubError> {
    let mut child = Command::new("gh")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                GithubError {
                    kind: GithubErrorKind::GhMissing,
                    message:
                        "GitHub CLI (gh) est introuvable. Installe-le pour utiliser ce module."
                            .into(),
                }
            } else {
                unknown(e.to_string())
            }
        })?;

    // Lues en parallèle : un pipe plein bloquerait `gh` et donc la boucle d'attente.
    let stdout = read_in_background(child.stdout.take());
    let stderr = read_in_background(child.stderr.take());

    let deadline = Instant::now() + GH_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(POLL),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(GithubError {
                    kind: GithubErrorKind::Offline,
                    message: "GitHub ne répond pas.".into(),
                });
            }
            Err(e) => return Err(unknown(e.to_string())),
        }
    };

    let stdout = stdout.join().unwrap_or_default();
    let stderr = stderr.join().unwrap_or_default();
    if status.success() {
        Ok(String::from_utf8_lossy(&stdout).into_owned())
    } else {
        let text = String::from_utf8_lossy(&stderr);
        let first_line = text.lines().next().unwrap_or("").trim();
        let message = if first_line.is_empty() {
            "GitHub CLI (gh) a échoué sans message.".to_string()
        } else {
            first_line.to_string()
        };
        Err(unknown(message))
    }
}

// Corps passé sur stdin (`gh api --input -`) : un Markdown multiligne ne traverse pas les arguments (R3).
pub fn run_gh_stdin(args: &[&str], body: &str) -> Result<String, GithubError> {
    let mut child = Command::new("gh")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                GithubError {
                    kind: GithubErrorKind::GhMissing,
                    message:
                        "GitHub CLI (gh) est introuvable. Installe-le pour utiliser ce module."
                            .into(),
                }
            } else {
                unknown(e.to_string())
            }
        })?;

    // Écrit en arrière-plan ; fermer stdin à la fin de l'écriture signale la fin du corps à gh.
    let stdin = child.stdin.take();
    let body = body.to_owned();
    let writer = thread::spawn(move || {
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(body.as_bytes());
        }
    });
    let stdout = read_in_background(child.stdout.take());
    let stderr = read_in_background(child.stderr.take());

    let deadline = Instant::now() + GH_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(POLL),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(GithubError {
                    kind: GithubErrorKind::Offline,
                    message: "GitHub ne répond pas.".into(),
                });
            }
            Err(e) => return Err(unknown(e.to_string())),
        }
    };

    let _ = writer.join();
    let stdout = stdout.join().unwrap_or_default();
    let stderr = stderr.join().unwrap_or_default();
    if status.success() {
        Ok(String::from_utf8_lossy(&stdout).into_owned())
    } else {
        let text = String::from_utf8_lossy(&stderr);
        let first_line = text.lines().next().unwrap_or("").trim();
        let message = if first_line.is_empty() {
            "GitHub CLI (gh) a échoué sans message.".to_string()
        } else {
            first_line.to_string()
        };
        Err(unknown(message))
    }
}

fn read_in_background<R: Read + Send + 'static>(pipe: Option<R>) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut buf);
        }
        buf
    })
}

fn unknown(message: String) -> GithubError {
    GithubError {
        kind: GithubErrorKind::Unknown,
        message,
    }
}

const ITEM_LIMIT: usize = 30;
const ITEM_FIELDS: &str = "number,title,state,author,updatedAt,url";

fn list_args(kind: &str, owner: &str, repo: &str, state: &str) -> Vec<String> {
    let subcommand = if kind == "pulls" { "pr" } else { "issue" };
    vec![
        subcommand.into(),
        "list".into(),
        "-R".into(),
        format!("{owner}/{repo}"),
        "--state".into(),
        state.into(),
        "--search".into(),
        "sort:updated-desc".into(),
        "--limit".into(),
        ITEM_LIMIT.to_string(),
        "--json".into(),
        ITEM_FIELDS.into(),
    ]
}

#[tauri::command]
pub fn github_list_items(
    kind: String,
    owner: String,
    repo: String,
    state: String,
) -> Result<Vec<GithubItem>, GithubError> {
    validate_list_params(&kind, &owner, &repo, &state)?;
    let args = list_args(&kind, &owner, &repo, &state);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let stdout = run_gh(&refs).map_err(|e| {
        if e.kind == GithubErrorKind::Unknown {
            classify_gh_error(&e.message)
        } else {
            e
        }
    })?;
    parse_items(&stdout)
}

#[derive(Deserialize)]
struct RawItem {
    number: u64,
    title: String,
    state: String,
    author: RawAuthor,
    #[serde(rename = "updatedAt")]
    updated_at: String,
    url: String,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum RawAuthor {
    Login { login: String },
    Name(String),
}

impl RawAuthor {
    fn into_login(self) -> String {
        match self {
            RawAuthor::Login { login } => login,
            RawAuthor::Name(name) => name,
        }
    }
}

fn parse_items(json: &str) -> Result<Vec<GithubItem>, GithubError> {
    let raw: Vec<RawItem> = serde_json::from_str(json)
        .map_err(|_| unknown("Réponse GitHub illisible.".into()))?;
    Ok(raw
        .into_iter()
        .map(|item| GithubItem {
            number: item.number,
            title: item.title,
            state: item.state,
            author: item.author.into_login(),
            updated_at: item.updated_at,
            url: item.url,
        })
        .collect())
}

pub(crate) fn classify_gh_error(stderr: &str) -> GithubError {
    let text = stderr.to_lowercase();
    let (kind, message) = if text.contains("bad credentials") || text.contains("gh auth login") {
        (
            GithubErrorKind::NotConnected,
            "Connecte-toi à GitHub sur cette machine (`gh auth login`).",
        )
    } else if text.contains("could not resolve to a repository") {
        (
            GithubErrorKind::RepoNotFound,
            "Repo introuvable ou inaccessible avec ta connexion GitHub.",
        )
    } else if text.contains("api rate limit exceeded") {
        (
            GithubErrorKind::RateLimited,
            "Quota GitHub atteint. Rechargement automatique suspendu.",
        )
    } else if text.contains("error connecting to api.github.com") {
        (
            GithubErrorKind::Offline,
            "GitHub est injoignable. Vérifie ta connexion.",
        )
    } else {
        let first_line = stderr
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("GitHub CLI (gh) a échoué sans message.");
        return unknown(first_line.into());
    };
    GithubError {
        kind,
        message: message.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validation_accepts_valid_params() {
        let cases = [
            ("issues", "octo-cat", "hello.world_1", "open"),
            ("pulls", "a", "b", "closed"),
            ("issues", "X.Y_z-9", "repo", "all"),
        ];
        for (kind, owner, repo, state) in cases {
            assert!(
                validate_list_params(kind, owner, repo, state).is_ok(),
                "attendu valide : {kind} {owner}/{repo} {state}"
            );
        }
    }

    #[test]
    fn validation_rejects_invalid_params() {
        let cases = [
            ("issues", "", "repo", "open"),
            ("issues", "owner", "", "open"),
            ("issues", "own er", "repo", "open"),
            ("issues", "owner", "re/po", "open"),
            ("issues", "owner;rm", "repo", "open"),
            ("issues", "owner\n", "repo", "open"),
            ("issues", "é", "repo", "open"),
            ("issue", "owner", "repo", "open"),
            ("PULLS", "owner", "repo", "open"),
            ("issues", "owner", "repo", "OPEN"),
            ("issues", "owner", "repo", "merged"),
            ("issues", "owner", "repo", ""),
        ];
        for (kind, owner, repo, state) in cases {
            let err = validate_list_params(kind, owner, repo, state).expect_err(&format!(
                "attendu invalide : {kind} {owner:?}/{repo:?} {state:?}"
            ));
            assert_eq!(err.kind, GithubErrorKind::Unknown);
            assert!(!err.message.is_empty());
        }
    }

    fn repo(owner: &str, repo: &str) -> Option<RepoRef> {
        Some(RepoRef {
            owner: owner.into(),
            repo: repo.into(),
        })
    }

    #[test]
    fn parse_remote_accepts_https_with_or_without_git_suffix() {
        assert_eq!(
            parse_github_remote("https://github.com/octo-cat/hello.world"),
            repo("octo-cat", "hello.world")
        );
        assert_eq!(
            parse_github_remote("https://github.com/octo-cat/hello.world.git\n"),
            repo("octo-cat", "hello.world")
        );
    }

    #[test]
    fn parse_remote_accepts_ssh_forms() {
        assert_eq!(
            parse_github_remote("git@github.com:octo-cat/hello.world.git"),
            repo("octo-cat", "hello.world")
        );
        assert_eq!(
            parse_github_remote("ssh://git@github.com/octo-cat/hello-world"),
            repo("octo-cat", "hello-world")
        );
    }

    #[test]
    fn parse_remote_rejects_other_hosts_and_malformed_urls() {
        let cases = [
            "https://gitlab.com/octo-cat/hello.world.git",
            "git@gitlab.com:octo-cat/hello.world.git",
            "https://github.com/octo-cat",
            "https://github.com/octo-cat/repo/extra",
            "https://github.com/octo-cat/.git",
            "https://github.com/own er/repo",
            "",
        ];
        for url in cases {
            assert_eq!(parse_github_remote(url), None, "attendu None : {url:?}");
        }
    }

    #[test]
    fn parse_items_reads_gh_issue_list_json() {
        let json = r#"[{"number":42,"title":"Crash au démarrage","state":"OPEN","author":{"login":"octo-cat"},"updatedAt":"2026-11-30T10:00:00Z","url":"https://github.com/octo-cat/hello/issues/42"}]"#;
        let items = parse_items(json).expect("JSON valide");
        assert_eq!(
            items,
            vec![GithubItem {
                number: 42,
                title: "Crash au démarrage".into(),
                state: "OPEN".into(),
                author: "octo-cat".into(),
                updated_at: "2026-11-30T10:00:00Z".into(),
                url: "https://github.com/octo-cat/hello/issues/42".into(),
            }]
        );
        assert!(parse_items("pas du json").is_err());
    }

    #[test]
    fn classify_maps_known_gh_errors() {
        let cases = [
            (
                "HTTP 401: Bad credentials (https://api.github.com/user)",
                GithubErrorKind::NotConnected,
            ),
            (
                "To get started with GitHub CLI, please run:  gh auth login",
                GithubErrorKind::NotConnected,
            ),
            (
                "GraphQL: Could not resolve to a Repository with the name 'octo-cat/nope'. (repository)",
                GithubErrorKind::RepoNotFound,
            ),
            (
                "API rate limit exceeded for user ID 1.",
                GithubErrorKind::RateLimited,
            ),
            (
                "error connecting to api.github.com",
                GithubErrorKind::Offline,
            ),
        ];
        for (stderr, kind) in cases {
            assert_eq!(classify_gh_error(stderr).kind, kind, "stderr : {stderr:?}");
        }
        assert_eq!(
            classify_gh_error("HTTP 401: Bad credentials").message,
            "Connecte-toi à GitHub sur cette machine (`gh auth login`)."
        );
    }

    #[test]
    fn classify_unknown_keeps_first_stderr_line() {
        assert_eq!(
            classify_gh_error("boom happened\nsecond line"),
            GithubError {
                kind: GithubErrorKind::Unknown,
                message: "boom happened".into(),
            }
        );
        assert_eq!(classify_gh_error("").kind, GithubErrorKind::Unknown);
    }

    #[test]
    fn list_args_builds_gh_issue_and_pr_commands() {
        assert_eq!(
            list_args("issues", "octo-cat", "hello", "open"),
            [
                "issue",
                "list",
                "-R",
                "octo-cat/hello",
                "--state",
                "open",
                "--search",
                "sort:updated-desc",
                "--limit",
                "30",
                "--json",
                "number,title,state,author,updatedAt,url",
            ]
            .map(String::from)
        );
        assert_eq!(
            list_args("pulls", "octo-cat", "hello", "all")[..2],
            ["pr".to_string(), "list".to_string()]
        );
    }

    #[test]
    fn list_args_pulls_matches_issue_options() {
        assert_eq!(
            list_args("pulls", "octo-cat", "hello", "open"),
            [
                "pr",
                "list",
                "-R",
                "octo-cat/hello",
                "--state",
                "open",
                "--search",
                "sort:updated-desc",
                "--limit",
                "30",
                "--json",
                "number,title,state,author,updatedAt,url",
            ]
            .map(String::from)
        );
    }

    #[test]
    fn parse_items_reads_merged_pull_request_with_author_object() {
        let json = r#"[{"number":9,"title":"Ajoute le filtre","state":"MERGED","author":{"login":"octo-cat"},"updatedAt":"2026-11-29T08:00:00Z","url":"https://github.com/octo-cat/hello/pull/9"}]"#;
        let items = parse_items(json).expect("JSON valide");
        assert_eq!(
            items,
            vec![GithubItem {
                number: 9,
                title: "Ajoute le filtre".into(),
                state: "MERGED".into(),
                author: "octo-cat".into(),
                updated_at: "2026-11-29T08:00:00Z".into(),
                url: "https://github.com/octo-cat/hello/pull/9".into(),
            }]
        );
    }

    #[test]
    fn parse_items_accepts_author_as_plain_login_and_empty_list() {
        let json = r#"[{"number":7,"title":"Bug","state":"OPEN","author":"octo-cat","updatedAt":"2026-11-30T10:00:00Z","url":"https://github.com/octo-cat/hello/pull/7"}]"#;
        let items = parse_items(json).expect("JSON valide");
        assert_eq!(items[0].author, "octo-cat");
        assert_eq!(parse_items("[]"), Ok(Vec::new()));
    }

    #[test]
    fn detect_repo_returns_none_when_folder_is_not_a_repo() {
        assert_eq!(
            github_detect_repo("dossier-inexistant-pour-le-test".into()),
            None
        );
    }
}
