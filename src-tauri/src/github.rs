use std::io::Read;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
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

fn is_valid_name(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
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
}
