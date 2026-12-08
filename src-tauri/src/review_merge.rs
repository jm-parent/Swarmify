//! Contrôle et merge de la PR corrigée.

#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(windows)]
use crate::github::CREATE_NO_WINDOW;
use crate::review_comments::{
    RETRY_DELAYS_MS, ReviewThread, find_review_thread, reply_to_review_comment, resolve_review_thread,
};
use crate::review_correction::{
    Constat, ConstatEcarte, ConstatStatus, CorrectionSettings, with_single_retry,
};
use crate::reviews::PrRef;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Green,
    Red,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TestVerdict {
    NotDetected,
    /// Tests skipped because the build is red.
    NotRun,
    Passed,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeGate {
    pub build: Verdict,
    pub tests: TestVerdict,
    pub sensitive_files: Vec<String>,
    pub blocking_findings: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum StopReason {
    BuildRed,
    TestsNotGreen,
    SensitiveZone(Vec<String>),
    BlockingRemaining(usize),
    /// La rebase sur la nouvelle tête de la PR entre en conflit ; le texte porte cette tête.
    RebaseConflict(String),
}

#[derive(Debug, PartialEq, Eq)]
pub enum MergeDecision {
    Merge,
    Stop(StopReason),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChangedFile {
    pub path: String,
    pub deleted: bool,
    pub added_lines: Vec<String>,
}

pub fn should_merge(gate: &MergeGate) -> MergeDecision {
    if gate.build != Verdict::Green {
        return MergeDecision::Stop(StopReason::BuildRed);
    }
    if gate.tests != TestVerdict::Passed {
        return MergeDecision::Stop(StopReason::TestsNotGreen);
    }
    if !gate.sensitive_files.is_empty() {
        return MergeDecision::Stop(StopReason::SensitiveZone(gate.sensitive_files.clone()));
    }
    if gate.blocking_findings > 0 {
        return MergeDecision::Stop(StopReason::BlockingRemaining(gate.blocking_findings));
    }
    MergeDecision::Merge
}

const MANIFESTS: &[&str] = &[
    "package.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "cargo.toml",
    "cargo.lock",
    "requirements.txt",
    "pyproject.toml",
    "poetry.lock",
    "go.mod",
    "go.sum",
    "gemfile",
    "gemfile.lock",
    "composer.json",
    "composer.lock",
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
];

const SECRET_EXTENSIONS: &[&str] = &["pem", "key", "p12", "pfx"];

const DISABLING_MARKERS: &[&str] = &[
    ".skip(",
    "xit(",
    "xdescribe(",
    "pytest.mark.skip",
    "test.todo(",
    "@Disabled",
    "t.Skip(",
];

/// Returns the paths of the changed files that touch a sensitive zone, in input order.
///
/// Zones: CI workflows (`.github/workflows/`, `.circleci/`, `.gitlab-ci.yml`,
/// `azure-pipelines.yml`); dependency manifests and lockfiles by file name; config and
/// secrets (`.env*`, `.swarmify/`, `tauri.conf.json`, anything under `capabilities/`,
/// `.pem`/`.key`/`.p12`/`.pfx`, names containing `secret` or `credential`); test
/// suppression (a test file that is deleted or adds a disabling marker, such as `#[ignore]`,
/// `#[cfg_attr(..., ignore)]`, `@Disabled` or `test.todo(`. Matching is case-insensitive
/// and treats `\` as `/`.
pub fn sensitive_zones(files: &[ChangedFile]) -> Vec<String> {
    files
        .iter()
        .filter(|file| is_sensitive(file))
        .map(|file| file.path.clone())
        .collect()
}

fn is_sensitive(file: &ChangedFile) -> bool {
    let path = file.path.replace('\\', "/").to_lowercase();
    let name = path.rsplit('/').next().unwrap_or_default();
    let extension = name.rsplit_once('.').map(|(_, ext)| ext);
    is_ci_zone(&path, name)
        || MANIFESTS.contains(&name)
        || is_config_or_secret(&path, name, extension)
        || is_test_suppression(file, &path)
}

fn is_ci_zone(path: &str, name: &str) -> bool {
    path.starts_with(".github/workflows/")
        || path.starts_with(".circleci/")
        || name == ".gitlab-ci.yml"
        || name == "azure-pipelines.yml"
}

fn is_config_or_secret(path: &str, name: &str, extension: Option<&str>) -> bool {
    path.starts_with(".swarmify/")
        || path.ends_with("tauri.conf.json")
        || path
            .split('/')
            .rev()
            .skip(1)
            .any(|dir| dir == "capabilities")
        || name.starts_with(".env")
        || extension.is_some_and(|ext| SECRET_EXTENSIONS.contains(&ext))
        || name.contains("secret")
        || name.contains("credential")
}

fn is_test_suppression(file: &ChangedFile, path: &str) -> bool {
    let is_test = path.contains("test") || path.contains(".spec.");
    is_test
        && (file.deleted
            || file
                .added_lines
                .iter()
                .any(|line| has_disabling_marker(line)))
}

fn has_disabling_marker(line: &str) -> bool {
    has_ignore_attribute(line)
        || has_conditional_ignore(line)
        || DISABLING_MARKERS.iter().any(|marker| {
            line.match_indices(marker).any(|(index, _)| {
                // Word-like markers (`xit(`, `t.Skip(`) must not sit inside a longer identifier, e.g. `exit(`.
                let word_start = marker.starts_with(char::is_alphabetic);
                !word_start
                    || line[..index]
                        .chars()
                        .next_back()
                        .map_or(true, |before| !(before.is_alphanumeric() || before == '_'))
            })
        })
}

/// Matches `#[ignore]` and `#[ignore = "reason"]`, but not other attributes starting with `ignore`.
fn has_ignore_attribute(line: &str) -> bool {
    line.match_indices("#[ignore").any(|(index, marker)| {
        let rest = &line[index + marker.len()..];
        rest.starts_with(']') || rest.starts_with(" =")
    })
}

/// Matches a conditional `#[ignore]` such as `#[cfg_attr(windows, ignore)]`, not other `cfg_attr`s.
fn has_conditional_ignore(line: &str) -> bool {
    line.match_indices("cfg_attr(").any(|(start, _)| {
        line[start..]
            .match_indices(", ignore")
            .any(|(index, marker)| {
                let rest = &line[start + index + marker.len()..];
                rest.starts_with(')') || rest.starts_with(',') || rest.starts_with(" =")
            })
    })
}

const TAIL_LINES: usize = 20;

/// Outcome of one build or test command. `tail` keeps the last lines of stdout then stderr.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepOutcome {
    pub success: bool,
    pub tail: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verification {
    pub build: Verdict,
    pub tests: TestVerdict,
    pub build_tail: Option<String>,
    pub test_tail: Option<String>,
}

/// Parses `git diff -U0 --no-renames` output. Paths and deletions come from the header lines of each file
/// (before its first `@@`). A header with no `---`, `+++` or `rename to` line gets one entry per candidate path
/// (the text between `a/` and each ` b/`). Inside a hunk, a `+` line is added content even when it looks like `+++`.
pub fn parse_changed_files(diff: &str) -> Vec<ChangedFile> {
    let mut files: Vec<ChangedFile> = Vec::new();
    let mut current: Option<usize> = None;
    let mut in_header = false;
    let mut old_path: Option<String> = None;
    // Entry whose header no `---`, `+++` or `rename to` line has confirmed yet.
    let mut unconfirmed: Option<(usize, &str)> = None;
    // Ends that header: the entry takes the first candidate path, and each further candidate becomes an entry
    // with the same `deleted` flag. Candidates are the text between `a/` and each ` b/`, since either side can
    // contain ` b/`.
    let end_header = |files: &mut Vec<ChangedFile>, unconfirmed: &mut Option<(usize, &str)>| {
        let Some((index, header)) = unconfirmed.take() else {
            return;
        };
        let deleted = files[index].deleted;
        let candidates: Vec<String> = match header.strip_prefix("a/") {
            Some(rest) if !header.contains(" \"") => rest
                .match_indices(" b/")
                .map(|(split, _)| rest[..split].to_string())
                .collect(),
            _ => Vec::new(),
        };
        let mut candidates = if candidates.is_empty() {
            vec![path_from_git_header(header)]
        } else {
            candidates
        }
        .into_iter();
        if let Some(first) = candidates.next() {
            files[index].path = first;
        }
        files.extend(candidates.map(|path| ChangedFile {
            path,
            deleted,
            added_lines: Vec::new(),
        }));
    };
    for line in diff.lines() {
        if let Some(header) = line.strip_prefix("diff --git ") {
            end_header(&mut files, &mut unconfirmed);
            files.push(ChangedFile {
                path: path_from_git_header(header),
                deleted: false,
                added_lines: Vec::new(),
            });
            current = Some(files.len() - 1);
            unconfirmed = Some((files.len() - 1, header));
            in_header = true;
            old_path = None;
            continue;
        }
        let Some(index) = current else {
            continue;
        };
        if line.starts_with("@@") {
            end_header(&mut files, &mut unconfirmed);
            in_header = false;
        } else if !in_header {
            if let Some(added) = line.strip_prefix('+') {
                files[index].added_lines.push(added.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("--- ") {
            unconfirmed = None;
            old_path = side_path(rest);
        } else if let Some(rest) = line.strip_prefix("+++ ") {
            unconfirmed = None;
            match (side_path(rest), &old_path) {
                (Some(new_path), _) => files[index].path = new_path,
                (None, Some(old)) => files[index].path = old.clone(),
                (None, None) => {}
            }
        } else if line.starts_with("deleted file mode") {
            files[index].deleted = true;
        } else if let Some(from) = line.strip_prefix("rename from ") {
            // Fail closed: the old path of a rename is checked too, even though `--no-renames` avoids renames.
            files.push(ChangedFile {
                path: git_name(from),
                deleted: false,
                added_lines: Vec::new(),
            });
        } else if let Some(to) = line.strip_prefix("rename to ") {
            unconfirmed = None;
            files[index].path = git_name(to);
        }
    }
    end_header(&mut files, &mut unconfirmed);
    files
}

/// Splits a leading C-quoted name (`"..."`, as git writes it for unusual characters) from `text`.
/// Returns the decoded name and the text after the closing quote. Unquoted text is returned as is.
fn quoted_prefix(text: &str) -> (String, &str) {
    let bytes = text.as_bytes();
    if bytes.first() != Some(&b'"') {
        return (text.to_string(), "");
    }
    let mut decoded = Vec::new();
    let mut index = 1;
    while index < bytes.len() {
        match bytes[index] {
            b'"' => {
                return (
                    String::from_utf8_lossy(&decoded).into_owned(),
                    &text[index + 1..],
                );
            }
            b'\\' if index + 1 < bytes.len() => {
                let escaped = bytes[index + 1];
                if (b'0'..=b'7').contains(&escaped) {
                    let digits: Vec<u8> = bytes[index + 1..]
                        .iter()
                        .take(3)
                        .take_while(|digit| (b'0'..=b'7').contains(*digit))
                        .copied()
                        .collect();
                    let value = digits
                        .iter()
                        .fold(0u32, |acc, digit| acc * 8 + u32::from(digit - b'0'));
                    decoded.push(value as u8);
                    index += 1 + digits.len();
                } else {
                    decoded.push(match escaped {
                        b'a' => 7,
                        b'b' => 8,
                        b'f' => 12,
                        b'n' => b'\n',
                        b'r' => b'\r',
                        b't' => b'\t',
                        b'v' => 11,
                        other => other,
                    });
                    index += 2;
                }
            }
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    (String::from_utf8_lossy(&decoded).into_owned(), "")
}

/// Name from a `---`, `+++` or `rename` line. Git adds one trailing tab after a name that contains a space.
fn git_name(raw: &str) -> String {
    quoted_prefix(raw.strip_suffix('\t').unwrap_or(raw)).0
}

/// Path on one side of a `---` or `+++` line, without its `a/` or `b/` prefix. `None` for `/dev/null`.
fn side_path(rest: &str) -> Option<String> {
    let name = git_name(rest);
    if name == "/dev/null" {
        return None;
    }
    let path = name
        .strip_prefix("a/")
        .or_else(|| name.strip_prefix("b/"))
        .unwrap_or(name.as_str());
    Some(path.to_string())
}

/// New path from a `diff --git` line (`a/<old> b/<new>`, or quoted sides). For an unquoted path that contains
/// ` b/` this is only a placeholder: a `+++` or `rename to` line, or the candidate split points in `parse_changed_files`, replaces it.
fn path_from_git_header(header: &str) -> String {
    let new_side = if header.starts_with('"') {
        let (_, rest) = quoted_prefix(header);
        quoted_prefix(rest.trim_start_matches(' ')).0
    } else if let Some(index) = header.find(" \"") {
        // An unquoted old side has no `"`, so the first ` "` starts a quoted new side.
        quoted_prefix(&header[index + 1..]).0
    } else {
        return header
            .rsplit_once(" b/")
            .map_or(header, |(_, new_path)| new_path)
            .to_string();
    };
    new_side
        .strip_prefix("b/")
        .unwrap_or(new_side.as_str())
        .to_string()
}

/// Files changed between `reviewed_commit` and HEAD of the correction worktree.
pub fn changed_files(worktree: &Path, reviewed_commit: &str) -> Result<Vec<ChangedFile>, String> {
    if reviewed_commit.is_empty() || !reviewed_commit.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(format!("reviewedCommit invalide : {reviewed_commit}"));
    }
    // Keeps non-ASCII paths unquoted, so the header parser and the zone rules see the real name.
    // The fixed prefixes and `--no-renames` keep the header format even when the user's git config
    // sets diff.noprefix, diff.mnemonicPrefix or diff.renames.
    let diff = git_stdout(
        worktree,
        &[
            "-c",
            "core.quotePath=false",
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-renames",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "-U0",
            reviewed_commit,
            "HEAD",
        ],
    )?;
    Ok(parse_changed_files(&diff))
}

fn git_command(repo: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(repo)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

fn git_stdout(repo: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(repo, args)
        .output()
        .map_err(|err| format!("git introuvable : {err}"))?;
    if !output.status.success() {
        return Err(first_stderr_line(&output.stderr));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn first_stderr_line(stderr: &[u8]) -> String {
    String::from_utf8_lossy(stderr)
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("git a échoué sans message.")
        .to_string()
}

/// Exit 0 : ancêtre ; exit 1 : pas ancêtre ; autre code (objet absent, dépôt cassé) ou lancement impossible : erreur.
fn is_ancestor(repo: &Path, ancestor: &str, descendant: &str) -> Result<bool, String> {
    let output = git_command(repo, &["merge-base", "--is-ancestor", ancestor, descendant])
        .output()
        .map_err(|err| format!("git introuvable : {err}"))?;
    match output.status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(first_stderr_line(&output.stderr)),
    }
}

/// Runs one build or test command in `worktree` through the platform shell.
// ponytail: no timeout, so a hung build or test blocks the cycle. Upgrade: kill the child after a deadline.
pub fn run_step(worktree: &Path, command: &str) -> StepOutcome {
    let mut process = shell_command(command);
    process.current_dir(worktree).stdin(Stdio::null());
    let output = match process.output() {
        Ok(output) => output,
        Err(err) => {
            return StepOutcome {
                success: false,
                tail: format!("commande non lancée : {err}"),
            };
        }
    };
    StepOutcome {
        success: output.status.success(),
        tail: tail(&output.stdout, &output.stderr),
    }
}

/// `cmd.exe` does not read the `\"` escaping that `Command::arg` applies, so the command line is raw:
/// `/S` strips the outer quotes and the command keeps its own inner quotes.
#[cfg(windows)]
fn shell_command(command: &str) -> Command {
    let mut process = Command::new("cmd");
    process.raw_arg(format!("/S /C \"{command}\""));
    process.creation_flags(CREATE_NO_WINDOW);
    process
}

#[cfg(not(windows))]
fn shell_command(command: &str) -> Command {
    let mut process = Command::new("sh");
    process.arg("-c").arg(command);
    process
}

/// Last `TAIL_LINES` lines of stdout, then stderr.
fn tail(stdout: &[u8], stderr: &[u8]) -> String {
    let stdout = String::from_utf8_lossy(stdout);
    let stderr = String::from_utf8_lossy(stderr);
    let lines: Vec<&str> = stdout.lines().chain(stderr.lines()).collect();
    lines[lines.len().saturating_sub(TAIL_LINES)..].join("\n")
}

/// Build, then tests (FR-011). Each failing command runs again once after `settings.retry_delay_ms` (FR-035).
/// No build command is a green build; no test command is `NotDetected`; a red build skips the tests (`NotRun`).
pub fn verify(
    settings: &CorrectionSettings,
    run: impl Fn(&str) -> StepOutcome,
    pause: impl Fn(u64),
) -> Verification {
    let step = |command: &str| {
        with_single_retry(
            settings.retry_delay_ms,
            || run(command),
            |outcome: &StepOutcome| !outcome.success,
            &pause,
        )
    };
    let (build, build_tail) = match settings.build.as_deref() {
        None => (Verdict::Green, None),
        Some(command) => {
            let outcome = step(command);
            let verdict = if outcome.success {
                Verdict::Green
            } else {
                Verdict::Red
            };
            (verdict, Some(outcome.tail))
        }
    };
    if build == Verdict::Red {
        return Verification {
            build,
            tests: TestVerdict::NotRun,
            build_tail,
            test_tail: None,
        };
    }
    let (tests, test_tail) = match settings.test.as_deref() {
        None => (TestVerdict::NotDetected, None),
        Some(command) => {
            let outcome = step(command);
            let verdict = if outcome.success {
                TestVerdict::Passed
            } else {
                TestVerdict::Failed
            };
            (verdict, Some(outcome.tail))
        }
    };
    Verification {
        build,
        tests,
        build_tail,
        test_tail,
    }
}

/// Sensitive zones of the correction: the files it changes on top of the reviewed commit.
pub fn sensitive_files(worktree: &Path, reviewed_commit: &str) -> Result<Vec<String>, String> {
    Ok(sensitive_zones(&changed_files(worktree, reviewed_commit)?))
}

/// Rejoue `cible..HEAD` de la correction sur `new_head` (U18). Ne pousse jamais, sans `-X`.
/// `Err` externe : échec d'infrastructure. `Err` interne : conflit ; la rebase est annulée et le worktree reste à son HEAD (FR-016).
pub fn rebase_onto(
    worktree: &Path,
    cible: &str,
    new_head: &str,
) -> Result<Result<(), StopReason>, String> {
    // Déjà rebasée sur `new_head` (rejeu après une écriture perdue) : rejouer `cible..HEAD` dupliquerait les commits.
    // Si `new_head` est ancêtre de la cible, la PR a été réécrite et a retiré des commits de la cible : il faut rebaser.
    if is_ancestor(worktree, new_head, "HEAD")? && !is_ancestor(worktree, new_head, cible)? {
        return Ok(Ok(()));
    }
    let head_before = git_stdout(worktree, &["rev-parse", "HEAD"])?;
    let Err(rebase_err) = git_stdout(worktree, &["rebase", "--onto", new_head, cible]) else {
        return Ok(Ok(()));
    };
    // Sans rebase en cours, `--abort` échoue : la rebase n'a donc jamais démarré, ce n'est pas un conflit.
    if git_stdout(worktree, &["rebase", "--abort"]).is_err() {
        return Err(rebase_err);
    }
    let head_after = git_stdout(worktree, &["rev-parse", "HEAD"])?;
    let tracked = git_stdout(worktree, &["status", "--porcelain", "--untracked-files=no"])?;
    if head_after != head_before || !tracked.trim().is_empty() {
        return Err("rebase annulée sans retour à l'état initial du worktree".to_string());
    }
    Ok(Err(StopReason::RebaseConflict(new_head.to_string())))
}

/// Texte de la réponse posée dans chaque fil corrigé (FR-021).
const THREAD_REPLY: &str = "Corrigé : la correction a été poussée sur la branche de la PR.";

/// Fil à traiter : un constat corrigé dont le commentaire est publié (FR-021).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadTarget {
    pub constat_id: String,
    pub path: String,
    pub line: u64,
    pub comment_id: String,
    /// Réponse posée dans le fil : celle du dev, ou `THREAD_REPLY` à défaut.
    pub reply: String,
}

/// Seuls les constats `corrigé` avec un `comment_id` ciblent un fil ; les autres ne sont jamais touchés. Un constat cible aussi les fils que les revues de contrôle ont redits (`duplicate_comment_ids`).
pub fn corrected_threads(triage: &[Constat]) -> Vec<ThreadTarget> {
    triage
        .iter()
        .filter(|constat| constat.status == ConstatStatus::Fixed)
        .flat_map(|constat| {
            let reply = constat
                .reponse
                .clone()
                .unwrap_or_else(|| THREAD_REPLY.to_string());
            constat_threads(constat)
                .map(|comment_id| ThreadTarget {
                    constat_id: constat.id.clone(),
                    path: constat.path.clone(),
                    line: constat.line,
                    comment_id,
                    reply: reply.clone(),
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Réponse posée dans le fil d'un constat écarté : sa justification. Le fil est ensuite résolu.
pub fn rejected_threads(triage: &[Constat], rejected: &[ConstatEcarte]) -> Vec<ThreadTarget> {
    triage
        .iter()
        .filter(|constat| constat.status == ConstatStatus::Rejected)
        .flat_map(|constat| {
            let Some(ecarte) = rejected.iter().find(|ecarte| ecarte.constat_id == constat.id) else {
                return Vec::new();
            };
            let reply = format!("Écarté : {}", ecarte.justification);
            constat_threads(constat)
                .map(|comment_id| ThreadTarget {
                    constat_id: constat.id.clone(),
                    path: constat.path.clone(),
                    line: constat.line,
                    comment_id,
                    reply: reply.clone(),
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

fn constat_threads(constat: &Constat) -> impl Iterator<Item = String> + '_ {
    constat
        .comment_id
        .iter()
        .chain(constat.duplicate_comment_ids.iter())
        .cloned()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThreadStep {
    Lookup,
    Reply,
    Resolve,
}

impl ThreadStep {
    fn label(self) -> &'static str {
        match self {
            ThreadStep::Lookup => "lookup",
            ThreadStep::Reply => "reply",
            ThreadStep::Resolve => "resolve",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadFailure {
    pub constat_id: String,
    pub path: String,
    pub line: u64,
    pub step: ThreadStep,
    pub reason: String,
}

impl ThreadFailure {
    /// Message de l'alerte `blocage` : il nomme le fil, le constat et l'étape (FR-022).
    pub fn message(&self) -> String {
        format!(
            "Fil {}:{} (constat {}) non traité à l'étape {} : {}.",
            self.path,
            self.line,
            self.constat_id,
            self.step.label(),
            self.reason
        )
    }
}

/// Trois tentatives au plus, pauses de 011 (`RETRY_DELAYS_MS`). Une réussite arrête la boucle.
fn with_three_attempts(
    attempt: impl Fn() -> Result<(), String>,
    pause: &impl Fn(u64),
) -> Result<(), String> {
    let mut result = attempt();
    for delay in RETRY_DELAYS_MS {
        if result.is_ok() {
            break;
        }
        pause(delay);
        result = attempt();
    }
    result
}

impl ThreadTarget {
    fn failure(&self, step: ThreadStep, reason: String) -> ThreadFailure {
        ThreadFailure {
            constat_id: self.constat_id.clone(),
            path: self.path.clone(),
            line: self.line,
            step,
            reason,
        }
    }
}

/// Fil ouvert du constat, ou `None` s'il est déjà résolu. Un fil introuvable ou inaccessible est un échec de recherche.
fn open_thread(
    target: &ThreadTarget,
    lookup: &impl Fn(&ThreadTarget) -> Result<Option<ReviewThread>, String>,
) -> Result<Option<ReviewThread>, ThreadFailure> {
    let reason = match lookup(target) {
        Ok(Some(thread)) => return Ok((!thread.resolved).then_some(thread)),
        Ok(None) => "fil introuvable".to_string(),
        Err(reason) => reason,
    };
    Err(target.failure(ThreadStep::Lookup, reason))
}

/// Pour chaque fil ouvert : recherche, réponse, puis résolution (FR-021). Un fil déjà résolu est ignoré :
/// sa réponse a été posée au push du dev. Une réponse déjà présente dans le fil n'est pas reposée (reprise après un échec de résolution).
/// Un fil en échec n'arrête pas les autres. Renvoie un échec par fil en panne (FR-022).
pub fn reply_and_resolve_threads(
    targets: &[ThreadTarget],
    lookup: impl Fn(&ThreadTarget) -> Result<Option<ReviewThread>, String>,
    reply: impl Fn(&str, &str) -> Result<(), String>,
    resolve: impl Fn(&str) -> Result<(), String>,
    pause: impl Fn(u64),
) -> Vec<ThreadFailure> {
    let mut failures = Vec::new();
    for target in targets {
        let thread = match open_thread(target, &lookup) {
            Ok(Some(thread)) => thread,
            Ok(None) => continue,
            Err(failure) => {
                failures.push(failure);
                continue;
            }
        };
        if !thread.bodies.contains(&target.reply) {
            if let Err(reason) =
                with_three_attempts(|| reply(&target.comment_id, &target.reply), &pause)
            {
                failures.push(target.failure(ThreadStep::Reply, reason));
                continue;
            }
        }
        if let Err(reason) = with_three_attempts(|| resolve(&thread.id), &pause) {
            failures.push(target.failure(ThreadStep::Resolve, reason));
        }
    }
    failures
}

/// Pour chaque fil ouvert : recherche puis réponse, sans résolution (FR-021). La résolution revient à la revue de contrôle.
/// Un fil déjà résolu est ignoré. Un fil en échec n'arrête pas les autres. Renvoie un échec par fil en panne (FR-022).
pub fn reply_threads(
    targets: &[ThreadTarget],
    lookup: impl Fn(&ThreadTarget) -> Result<Option<ReviewThread>, String>,
    reply: impl Fn(&str, &str) -> Result<(), String>,
    pause: impl Fn(u64),
) -> Vec<ThreadFailure> {
    let mut failures = Vec::new();
    for target in targets {
        let thread = match open_thread(target, &lookup) {
            Ok(Some(thread)) => thread,
            Ok(None) => continue,
            Err(failure) => {
                failures.push(failure);
                continue;
            }
        };
        if thread.bodies.contains(&target.reply) {
            continue;
        }
        if let Err(reason) = with_three_attempts(|| reply(&target.comment_id, &target.reply), &pause)
        {
            failures.push(target.failure(ThreadStep::Reply, reason));
        }
    }
    failures
}

/// Pour chaque fil ouvert : résolution seule, sans réponse (la réponse est posée au push du dev).
/// Un fil déjà résolu est ignoré. Un fil en échec n'arrête pas les autres. Renvoie un échec par fil en panne (FR-022).
pub fn resolve_threads(
    targets: &[ThreadTarget],
    lookup: impl Fn(&ThreadTarget) -> Result<Option<ReviewThread>, String>,
    resolve: impl Fn(&str) -> Result<(), String>,
    pause: impl Fn(u64),
) -> Vec<ThreadFailure> {
    let mut failures = Vec::new();
    for target in targets {
        let thread = match open_thread(target, &lookup) {
            Ok(Some(thread)) => thread,
            Ok(None) => continue,
            Err(failure) => {
                failures.push(failure);
                continue;
            }
        };
        if let Err(reason) = with_three_attempts(|| resolve(&thread.id), &pause) {
            failures.push(target.failure(ThreadStep::Resolve, reason));
        }
    }
    failures
}

/// Résout les fils des constats corrigés que la revue de contrôle a validés (`fils.json`).
pub fn resolve_validated_threads(
    pr: &PrRef,
    triage: &[Constat],
    validated: &[String],
) -> Vec<ThreadFailure> {
    let targets = validated_thread_targets(triage, validated);
    resolve_threads(
        &targets,
        |target| find_review_thread(pr, &target.comment_id),
        resolve_review_thread,
        |ms| std::thread::sleep(std::time::Duration::from_millis(ms)),
    )
}

/// Fils des constats corrigés que le contrôle a validés. Les autres restent ouverts.
pub fn validated_thread_targets(triage: &[Constat], validated: &[String]) -> Vec<ThreadTarget> {
    corrected_threads(triage)
        .into_iter()
        .filter(|target| validated.contains(&target.constat_id))
        .collect()
}

/// Reprise au merge des fils des constats écartés (justification), avec les appels gh réels (T049).
/// Les fils déjà résolus au dispatch sont ignorés ; ce passage ne rattrape que ceux restés ouverts.
/// Les fils corrigés ne sont pas touchés : la revue de contrôle les résout une fois la correction validée (FR-021).
pub fn resolve_corrected_threads(
    pr: &PrRef,
    triage: &[Constat],
    rejected: &[ConstatEcarte],
) -> Vec<ThreadFailure> {
    let targets = merge_targets(triage, rejected);
    resolve_on_github(pr, &targets)
}

/// Fils touchés au merge : ceux des constats écartés uniquement.
pub fn merge_targets(triage: &[Constat], rejected: &[ConstatEcarte]) -> Vec<ThreadTarget> {
    rejected_threads(triage, rejected)
}

/// Pose la réponse du dev dans les fils des constats corrigés d'une seule tâche, dès que son push est vérifié.
/// Le fil n'est pas résolu : la revue de contrôle décide de sa résolution.
pub fn reply_task_threads(
    pr: &PrRef,
    triage: &[Constat],
    constat_ids: &[String],
    agent: &str,
) -> Vec<ThreadFailure> {
    let targets = task_thread_targets(triage, constat_ids, agent);
    reply_on_github(pr, &targets)
}

/// Fils des constats corrigés listés, avec la réponse du dev préfixée par son agent (`[dev: <agent>]`).
pub fn task_thread_targets(
    triage: &[Constat],
    constat_ids: &[String],
    agent: &str,
) -> Vec<ThreadTarget> {
    corrected_threads(triage)
        .into_iter()
        .filter(|target| constat_ids.contains(&target.constat_id))
        .map(|mut target| {
            target.reply = format!("[dev: {agent}] {}", target.reply);
            target
        })
        .collect()
}

fn reply_on_github(pr: &PrRef, targets: &[ThreadTarget]) -> Vec<ThreadFailure> {
    reply_threads(
        targets,
        |target| find_review_thread(pr, &target.comment_id),
        |comment_id, body| reply_to_review_comment(pr, comment_id, body),
        |ms| std::thread::sleep(std::time::Duration::from_millis(ms)),
    )
}

pub(crate) fn resolve_on_github(pr: &PrRef, targets: &[ThreadTarget]) -> Vec<ThreadFailure> {
    reply_and_resolve_threads(
        targets,
        |target| find_review_thread(pr, &target.comment_id),
        |comment_id, body| reply_to_review_comment(pr, comment_id, body),
        resolve_review_thread,
        |ms| std::thread::sleep(std::time::Duration::from_millis(ms)),
    )
}


#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::collections::VecDeque;
    use std::fs;
    use std::path::PathBuf;

    fn green_gate() -> MergeGate {
        MergeGate {
            build: Verdict::Green,
            tests: TestVerdict::Passed,
            sensitive_files: Vec::new(),
            blocking_findings: 0,
        }
    }

    fn file(path: &str) -> ChangedFile {
        ChangedFile {
            path: path.to_string(),
            deleted: false,
            added_lines: Vec::new(),
        }
    }

    fn file_with_added(path: &str, added: &[&str]) -> ChangedFile {
        ChangedFile {
            path: path.to_string(),
            deleted: false,
            added_lines: added.iter().map(|line| line.to_string()).collect(),
        }
    }

    #[test]
    fn merges_when_every_gate_is_green() {
        assert_eq!(should_merge(&green_gate()), MergeDecision::Merge);
    }

    #[test]
    fn stops_when_build_is_red() {
        let gate = MergeGate {
            build: Verdict::Red,
            ..green_gate()
        };
        assert_eq!(
            should_merge(&gate),
            MergeDecision::Stop(StopReason::BuildRed)
        );
    }

    #[test]
    fn stops_when_tests_failed() {
        let gate = MergeGate {
            tests: TestVerdict::Failed,
            ..green_gate()
        };
        assert_eq!(
            should_merge(&gate),
            MergeDecision::Stop(StopReason::TestsNotGreen)
        );
    }

    #[test]
    fn stops_when_no_tests_are_detected() {
        let gate = MergeGate {
            tests: TestVerdict::NotDetected,
            ..green_gate()
        };
        assert_eq!(
            should_merge(&gate),
            MergeDecision::Stop(StopReason::TestsNotGreen)
        );
    }

    #[test]
    fn stops_on_sensitive_zone_and_lists_the_files() {
        let gate = MergeGate {
            sensitive_files: vec![".github/workflows/ci.yml".to_string()],
            ..green_gate()
        };
        assert_eq!(
            should_merge(&gate),
            MergeDecision::Stop(StopReason::SensitiveZone(vec![
                ".github/workflows/ci.yml".to_string()
            ]))
        );
    }

    #[test]
    fn stops_when_a_blocking_finding_remains() {
        let gate = MergeGate {
            blocking_findings: 1,
            ..green_gate()
        };
        assert_eq!(
            should_merge(&gate),
            MergeDecision::Stop(StopReason::BlockingRemaining(1))
        );
    }

    #[test]
    fn reports_build_red_first_when_several_gates_fail() {
        let gate = MergeGate {
            build: Verdict::Red,
            tests: TestVerdict::Failed,
            sensitive_files: vec!["Cargo.toml".to_string()],
            blocking_findings: 2,
        };
        assert_eq!(
            should_merge(&gate),
            MergeDecision::Stop(StopReason::BuildRed)
        );
    }

    #[test]
    fn reports_sensitive_zone_before_blocking_findings() {
        let gate = MergeGate {
            sensitive_files: vec!["Cargo.toml".to_string()],
            blocking_findings: 1,
            ..green_gate()
        };
        assert_eq!(
            should_merge(&gate),
            MergeDecision::Stop(StopReason::SensitiveZone(vec!["Cargo.toml".to_string()]))
        );
    }

    #[test]
    fn flags_ci_workflow_files() {
        assert_eq!(
            sensitive_zones(&[file(".github/workflows/ci.yml")]),
            vec![".github/workflows/ci.yml"]
        );
    }

    #[test]
    fn flags_dependency_manifests() {
        assert_eq!(sensitive_zones(&[file("Cargo.toml")]), vec!["Cargo.toml"]);
    }

    #[test]
    fn flags_env_files() {
        assert_eq!(sensitive_zones(&[file(".env.local")]), vec![".env.local"]);
    }

    #[test]
    fn flags_config_and_secret_files() {
        let files = [
            file(".swarmify/config.toml"),
            file("certs/server.pem"),
            file("deploy/prod_secrets.json"),
        ];
        assert_eq!(
            sensitive_zones(&files),
            vec![
                ".swarmify/config.toml",
                "certs/server.pem",
                "deploy/prod_secrets.json"
            ]
        );
    }

    #[test]
    fn flags_tauri_config_and_capabilities() {
        let files = [
            file("src-tauri/tauri.conf.json"),
            file("src-tauri/capabilities/default.json"),
        ];
        assert_eq!(
            sensitive_zones(&files),
            vec![
                "src-tauri/tauri.conf.json",
                "src-tauri/capabilities/default.json"
            ]
        );
    }

    #[test]
    fn flags_deleted_test_files() {
        let deleted = ChangedFile {
            path: "tests/merge_gate.rs".to_string(),
            deleted: true,
            added_lines: Vec::new(),
        };
        assert_eq!(sensitive_zones(&[deleted]), vec!["tests/merge_gate.rs"]);
    }

    #[test]
    fn flags_disabling_marker_added_to_test_files() {
        let files = [file_with_added("tests/merge_gate.rs", &["#[ignore]"])];
        assert_eq!(sensitive_zones(&files), vec!["tests/merge_gate.rs"]);
    }

    #[test]
    fn flags_ignore_with_reason_added_to_test_files() {
        let files = [file_with_added("tests/foo.rs", &["#[ignore = \"flaky\"]"])];
        assert_eq!(sensitive_zones(&files), vec!["tests/foo.rs"]);
    }

    #[test]
    fn matches_backslash_paths_like_forward_slash_paths() {
        assert_eq!(
            sensitive_zones(&[file(".github\\workflows\\ci.yml")]),
            vec![".github\\workflows\\ci.yml"]
        );
    }

    #[test]
    fn ignores_disabling_marker_outside_test_files() {
        let files = [file_with_added("src/lib.rs", &["#[ignore]"])];
        assert!(sensitive_zones(&files).is_empty());
    }

    #[test]
    fn ignores_test_edits_without_a_disabling_marker() {
        let files = [file_with_added(
            "tests/merge_gate.rs",
            &[
                "assert_eq!(gate.blocking_findings, 0);",
                "std::process::exit(0);",
            ],
        )];
        assert!(sensitive_zones(&files).is_empty());
    }

    #[test]
    fn flags_disabling_markers_of_other_frameworks_added_to_test_files() {
        for line in [
            "@Disabled",
            "@Disabled(\"flaky\")",
            "test.todo(\"later\");",
            "pytestmark = pytest.mark.skip",
            "#[cfg_attr(windows, ignore)]",
            "#[cfg_attr(windows, ignore = \"flaky\")]",
        ] {
            let files = [file_with_added("tests/suite.test.ts", &[line])];
            assert_eq!(
                sensitive_zones(&files),
                vec!["tests/suite.test.ts"],
                "{line}"
            );
        }
    }

    #[test]
    fn ignores_conditional_attributes_that_do_not_disable_a_test() {
        for line in [
            "#[cfg_attr(unix, derive(Debug))]",
            "@unittest.skipIf(sys.platform == 'win32', 'x')",
        ] {
            let files = [file_with_added("tests/suite.py", &[line])];
            assert!(sensitive_zones(&files).is_empty(), "{line}");
        }
    }

    fn reply(success: bool, tail: &str) -> StepOutcome {
        StepOutcome {
            success,
            tail: tail.to_string(),
        }
    }

    fn settings_with(build: Option<&str>, test: Option<&str>) -> CorrectionSettings {
        CorrectionSettings {
            build: build.map(str::to_string),
            test: test.map(str::to_string),
            retry_delay_ms: 2000,
        }
    }

    /// Answers each command with the next scripted reply and records the commands it was given.
    struct ScriptedShell {
        replies: RefCell<VecDeque<StepOutcome>>,
        calls: RefCell<Vec<String>>,
    }

    impl ScriptedShell {
        fn new(replies: Vec<StepOutcome>) -> Self {
            Self {
                replies: RefCell::new(replies.into()),
                calls: RefCell::new(Vec::new()),
            }
        }

        fn run(&self, command: &str) -> StepOutcome {
            self.calls.borrow_mut().push(command.to_string());
            self.replies
                .borrow_mut()
                .pop_front()
                .expect("command run more often than scripted")
        }
    }

    #[test]
    fn parses_added_lines_and_skips_file_headers() {
        let diff = "diff --git a/src/a.rs b/src/a.rs\n\
index 1111111..2222222 100644\n\
--- a/src/a.rs\n\
+++ b/src/a.rs\n\
@@ -3,0 +4,2 @@ fn main() {\n\
+let x = 1;\n\
+++i;\n";
        assert_eq!(
            parse_changed_files(diff),
            vec![ChangedFile {
                path: "src/a.rs".to_string(),
                deleted: false,
                added_lines: vec!["let x = 1;".to_string(), "++i;".to_string()],
            }]
        );
    }

    #[test]
    fn marks_deleted_files() {
        let diff = "diff --git a/tests/old.rs b/tests/old.rs\n\
deleted file mode 100644\n\
index 3333333..0000000\n\
--- a/tests/old.rs\n\
+++ /dev/null\n\
@@ -1,2 +0,0 @@\n\
-fn old() {}\n\
-\n";
        let files = parse_changed_files(diff);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].path, "tests/old.rs");
        assert!(files[0].deleted);
        assert!(files[0].added_lines.is_empty());
    }

    #[test]
    fn keeps_the_order_of_changed_files() {
        let diff = "diff --git a/Cargo.toml b/Cargo.toml\n\
--- a/Cargo.toml\n\
+++ b/Cargo.toml\n\
@@ -1 +1 @@\n\
-version = \"0.1.0\"\n\
+version = \"0.2.0\"\n\
diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml\n\
--- a/.github/workflows/ci.yml\n\
+++ b/.github/workflows/ci.yml\n\
@@ -0,0 +1 @@\n\
+name: ci\n";
        let paths: Vec<String> = parse_changed_files(diff)
            .into_iter()
            .map(|file| file.path)
            .collect();
        assert_eq!(paths, vec!["Cargo.toml", ".github/workflows/ci.yml"]);
    }

    #[test]
    fn rename_header_yields_the_old_path_too() {
        let diff = "diff --git a/.github/workflows/ci.yml b/docs/ci.yml\n\
similarity index 100%\n\
rename from .github/workflows/ci.yml\n\
rename to docs/ci.yml\n";
        assert_eq!(
            sensitive_zones(&parse_changed_files(diff)),
            vec![".github/workflows/ci.yml"]
        );
    }

    #[test]
    fn mode_only_header_with_b_slash_path_flags_each_split_point() {
        let diff = "diff --git a/.github/workflows/foo b/bar.yml b/.github/workflows/foo b/bar.yml\n\
old mode 100644\n\
new mode 100755\n";
        let files = parse_changed_files(diff);
        assert!(files.iter().any(|file| file.path == ".github/workflows/foo"));
        assert!(
            sensitive_zones(&files)
                .iter()
                .any(|path| path.starts_with(".github/workflows/"))
        );
    }

    #[test]
    fn mode_only_header_yields_its_path() {
        let diff = "diff --git a/src/a.rs b/src/a.rs\n\
old mode 100644\n\
new mode 100755\n";
        assert_eq!(
            parse_changed_files(diff),
            vec![ChangedFile {
                path: "src/a.rs".to_string(),
                deleted: false,
                added_lines: Vec::new(),
            }]
        );
    }

    #[test]
    fn unquotes_c_style_paths_in_file_headers() {
        let diff =
            "diff --git \"a/.github/work\\146lows/ci.yml\" \"b/.github/work\\146lows/ci.yml\"\n\
--- \"a/.github/work\\146lows/ci.yml\"\n\
+++ \"b/.github/work\\146lows/ci.yml\"\n\
@@ -0,0 +1 @@\n\
+name: ci\n\
diff --git \"a/q\\\"uo\\\\te.rs\" \"b/q\\\"uo\\\\te.rs\"\n\
new file mode 100644\n\
--- /dev/null\n\
+++ \"b/q\\\"uo\\\\te.rs\"\n\
@@ -0,0 +1 @@\n\
+fn main() {}\n";
        let paths: Vec<String> = parse_changed_files(diff)
            .into_iter()
            .map(|file| file.path)
            .collect();
        assert_eq!(paths, vec![".github/workflows/ci.yml", "q\"uo\\te.rs"]);
    }

    #[test]
    fn takes_paths_containing_b_slash_from_the_file_headers() {
        let diff = "diff --git a/src/x b/y.rs b/src/x b/y.rs\n\
--- a/src/x b/y.rs\t\n\
+++ b/src/x b/y.rs\t\n\
@@ -1 +1 @@\n\
-a\n\
+b\n\
diff --git a/tests/x b/y.rs b/tests/x b/y.rs\n\
deleted file mode 100644\n\
--- a/tests/x b/y.rs\t\n\
+++ /dev/null\n\
@@ -1 +0,0 @@\n\
-fn a() {}\n";
        let files = parse_changed_files(diff);
        assert_eq!(files[0].path, "src/x b/y.rs");
        assert!(!files[0].deleted);
        assert_eq!(files[1].path, "tests/x b/y.rs");
        assert!(files[1].deleted);
    }

    #[test]
    fn ignores_file_header_lines_inside_a_hunk() {
        let diff = "diff --git a/src/a.rs b/src/a.rs\n\
--- a/src/a.rs\n\
+++ b/src/a.rs\n\
@@ -1 +1,2 @@\n\
+new\n\
+++ b/.github/workflows/evil.yml\n";
        assert_eq!(
            parse_changed_files(diff),
            vec![ChangedFile {
                path: "src/a.rs".to_string(),
                deleted: false,
                added_lines: vec![
                    "new".to_string(),
                    "++ b/.github/workflows/evil.yml".to_string(),
                ],
            }]
        );
    }

    #[test]
    fn tail_keeps_the_last_lines_of_stdout_then_stderr() {
        let stdout: String = (1..=25).map(|n| format!("out {n}\n")).collect();
        let lines: Vec<String> = tail(stdout.as_bytes(), b"err\n")
            .lines()
            .map(str::to_string)
            .collect();
        assert_eq!(lines.len(), TAIL_LINES);
        assert_eq!(lines.first().map(String::as_str), Some("out 7"));
        assert_eq!(lines.last().map(String::as_str), Some("err"));
    }

    #[test]
    fn run_step_reports_success_and_failure() {
        let worktree = Path::new(env!("CARGO_MANIFEST_DIR"));
        let passed = run_step(worktree, "echo step-output");
        assert!(passed.success);
        assert_eq!(passed.tail, "step-output");
        assert!(!run_step(worktree, "exit 3").success);
    }

    #[cfg(windows)]
    #[test]
    fn run_step_passes_double_quotes_to_cmd_unchanged() {
        let worktree = Path::new(env!("CARGO_MANIFEST_DIR"));
        let outcome = run_step(worktree, "echo \"quoted & more\"");
        assert_eq!(outcome.tail, "\"quoted & more\"");
    }

    #[test]
    fn verify_skips_tests_when_no_test_command_is_detected() {
        let shell = ScriptedShell::new(vec![reply(true, "built")]);
        let verification = verify(
            &settings_with(Some("npm run build"), None),
            |command| shell.run(command),
            |_| {},
        );
        assert_eq!(verification.build, Verdict::Green);
        assert_eq!(verification.tests, TestVerdict::NotDetected);
        assert_eq!(*shell.calls.borrow(), vec!["npm run build"]);
    }

    #[test]
    fn verify_retries_a_failed_build_once_after_the_delay() {
        let shell = ScriptedShell::new(vec![
            reply(false, "flaky"),
            reply(true, "built"),
            reply(true, "passed"),
        ]);
        let pauses = RefCell::new(Vec::new());
        let verification = verify(
            &settings_with(Some("npm run build"), Some("npm test")),
            |command| shell.run(command),
            |ms| pauses.borrow_mut().push(ms),
        );
        assert_eq!(verification.build, Verdict::Green);
        assert_eq!(verification.tests, TestVerdict::Passed);
        assert_eq!(verification.build_tail.as_deref(), Some("built"));
        assert_eq!(
            *shell.calls.borrow(),
            vec!["npm run build", "npm run build", "npm test"]
        );
        assert_eq!(pauses.into_inner(), vec![2000]);
    }

    #[test]
    fn verify_reports_failed_tests_with_the_last_tail() {
        let shell = ScriptedShell::new(vec![
            reply(true, "built"),
            reply(false, "first run"),
            reply(false, "second run"),
        ]);
        let pauses = RefCell::new(Vec::new());
        let verification = verify(
            &settings_with(Some("npm run build"), Some("npm test")),
            |command| shell.run(command),
            |ms| pauses.borrow_mut().push(ms),
        );
        assert_eq!(verification.build, Verdict::Green);
        assert_eq!(verification.tests, TestVerdict::Failed);
        assert_eq!(verification.test_tail.as_deref(), Some("second run"));
        assert_eq!(pauses.into_inner(), vec![2000]);
    }

    #[test]
    fn verify_without_build_command_runs_only_the_tests() {
        let shell = ScriptedShell::new(vec![reply(true, "passed")]);
        let verification = verify(
            &settings_with(None, Some("npm test")),
            |command| shell.run(command),
            |_| {},
        );
        assert_eq!(verification.build, Verdict::Green);
        assert_eq!(verification.build_tail, None);
        assert_eq!(verification.tests, TestVerdict::Passed);
        assert_eq!(*shell.calls.borrow(), vec!["npm test"]);
    }

    #[test]
    fn verify_skips_tests_when_the_build_stays_red() {
        let shell = ScriptedShell::new(vec![reply(false, "error"), reply(false, "error")]);
        let verification = verify(
            &settings_with(Some("npm run build"), Some("npm test")),
            |command| shell.run(command),
            |_| {},
        );
        assert_eq!(verification.build, Verdict::Red);
        assert_eq!(verification.tests, TestVerdict::NotRun);
        assert_eq!(verification.test_tail, None);
        assert_eq!(
            *shell.calls.borrow(),
            vec!["npm run build", "npm run build"]
        );
    }

    /// Dépôt jetable : `cible` porte `a.txt`, la correction ajoute `b.txt` ; la nouvelle tête part de `cible`.
    fn rebase_fixture(name: &str, head_body: &str, head_file: &str) -> (PathBuf, String, String, String) {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("rebase-tests")
            .join(name);
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        git_stdout(&dir, &["init", "-q"]).unwrap();
        git_stdout(&dir, &["config", "user.name", "Test"]).unwrap();
        git_stdout(&dir, &["config", "user.email", "test@example.com"]).unwrap();
        let cible = commit_file(&dir, "a.txt", "one", "base");
        let correction = commit_file(&dir, "b.txt", "mine", "correction");
        git_stdout(&dir, &["checkout", "-q", "-b", "pr-head", &cible]).unwrap();
        let new_head = commit_file(&dir, head_file, head_body, "pr head");
        git_stdout(&dir, &["checkout", "-q", "--detach", &correction]).unwrap();
        (dir, cible, correction, new_head)
    }

    fn commit_file(dir: &Path, path: &str, body: &str, message: &str) -> String {
        fs::write(dir.join(path), body).unwrap();
        git_stdout(dir, &["add", path]).unwrap();
        git_stdout(dir, &["commit", "-q", "-m", message]).unwrap();
        git_line(dir, &["rev-parse", "HEAD"])
    }

    fn git_line(dir: &Path, args: &[&str]) -> String {
        git_stdout(dir, args).unwrap().trim().to_string()
    }

    #[test]
    fn rebase_conflict_aborts_and_leaves_the_worktree_untouched() {
        let (dir, cible, correction, new_head) =
            rebase_fixture("rebase-conflict", "theirs", "b.txt");
        let outcome = rebase_onto(&dir, &cible, &new_head).unwrap();
        assert!(matches!(outcome, Err(StopReason::RebaseConflict(ref sha)) if *sha == new_head));
        assert_eq!(git_line(&dir, &["rev-parse", "HEAD"]), correction);
        assert_eq!(
            git_stdout(&dir, &["status", "--porcelain", "--untracked-files=no"]).unwrap(),
            ""
        );
        assert!(!dir.join(".git").join("rebase-merge").exists());
        assert!(!dir.join(".git").join("rebase-apply").exists());
    }

    #[test]
    fn rebase_onto_new_head_keeps_the_correction_commit() {
        let (dir, cible, _correction, new_head) =
            rebase_fixture("rebase-clean", "two", "a.txt");
        assert!(matches!(rebase_onto(&dir, &cible, &new_head), Ok(Ok(()))));
        assert_eq!(git_line(&dir, &["rev-parse", "HEAD^"]), new_head);
        assert_eq!(git_line(&dir, &["log", "-1", "--format=%s"]), "correction");
    }

    #[test]
    fn rebase_onto_is_a_no_op_once_the_correction_sits_on_new_head() {
        let (dir, cible, _correction, new_head) =
            rebase_fixture("rebase-replay", "two", "a.txt");
        assert!(matches!(rebase_onto(&dir, &cible, &new_head), Ok(Ok(()))));
        let rebased = git_line(&dir, &["rev-parse", "HEAD"]);
        assert!(matches!(rebase_onto(&dir, &cible, &new_head), Ok(Ok(()))));
        assert_eq!(git_line(&dir, &["rev-parse", "HEAD"]), rebased);
        assert_eq!(git_line(&dir, &["rev-list", "--count", &format!("{new_head}..HEAD")]), "1");
        assert_eq!(git_line(&dir, &["show", "HEAD:b.txt"]), "mine");
    }

    #[test]
    fn rebase_onto_drops_target_commits_that_a_rewritten_pr_no_longer_has() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("rebase-tests")
            .join("rebase-rewritten");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        git_stdout(&dir, &["init", "-q"]).unwrap();
        git_stdout(&dir, &["config", "user.name", "Test"]).unwrap();
        git_stdout(&dir, &["config", "user.email", "test@example.com"]).unwrap();
        let new_head = commit_file(&dir, "a.txt", "one", "pr head");
        let cible = commit_file(&dir, "c.txt", "dropped", "target only");
        commit_file(&dir, "b.txt", "mine", "correction");

        assert!(matches!(rebase_onto(&dir, &cible, &new_head), Ok(Ok(()))));
        assert_eq!(git_line(&dir, &["rev-parse", "HEAD^"]), new_head);
        assert_eq!(git_line(&dir, &["log", "-1", "--format=%s"]), "correction");
        assert_eq!(git_line(&dir, &["rev-list", "--count", &format!("{new_head}..HEAD")]), "1");
        assert!(!dir.join("c.txt").exists());
    }

    #[test]
    fn rebase_onto_reports_an_error_when_the_target_is_missing() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("rebase-tests")
            .join("rebase-missing-target");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        git_stdout(&dir, &["init", "-q"]).unwrap();
        git_stdout(&dir, &["config", "user.name", "Test"]).unwrap();
        git_stdout(&dir, &["config", "user.email", "test@example.com"]).unwrap();
        let new_head = commit_file(&dir, "a.txt", "one", "pr head");
        commit_file(&dir, "b.txt", "mine", "correction");

        assert!(rebase_onto(&dir, "missing-target", &new_head).is_err());
        assert_eq!(git_line(&dir, &["log", "-1", "--format=%s"]), "correction");
    }

    fn constat(id: &str, status: ConstatStatus, comment_id: Option<&str>) -> Constat {
        Constat {
            id: id.to_string(),
            severity: None,
            path: "src/a.rs".to_string(),
            line: 3,
            comment_id: comment_id.map(str::to_owned),
            status,
            reponse: None,
            duplicate_comment_ids: Vec::new(),
        }
    }

    fn target(id: &str, comment_id: &str) -> ThreadTarget {
        ThreadTarget {
            constat_id: id.to_string(),
            path: "src/a.rs".to_string(),
            line: 3,
            comment_id: comment_id.to_string(),
            reply: THREAD_REPLY.to_string(),
        }
    }

    fn thread(id: &str, resolved: bool) -> ReviewThread {
        ReviewThread {
            id: id.to_string(),
            resolved,
            bodies: Vec::new(),
        }
    }

    #[test]
    fn corrected_threads_targets_only_fixed_constats_with_a_comment() {
        let triage = vec![
            constat("c1", ConstatStatus::Fixed, Some("101")),
            constat("c2", ConstatStatus::Rejected, Some("102")),
            constat("c3", ConstatStatus::Fixed, None),
            constat("c4", ConstatStatus::ToProcess, Some("104")),
            constat("c5", ConstatStatus::Failed, Some("105")),
        ];

        assert_eq!(corrected_threads(&triage), vec![target("c1", "101")]);
    }

    #[test]
    fn duplicate_control_threads_are_targeted_with_the_same_reply() {
        let mut fixed = constat("c1", ConstatStatus::Fixed, Some("101"));
        fixed.reponse = Some("corrigé".to_string());
        fixed.duplicate_comment_ids = vec!["301".to_string()];
        let mut rejected = constat("c2", ConstatStatus::Rejected, Some("201"));
        rejected.duplicate_comment_ids = vec!["401".to_string()];
        let triage = vec![fixed, rejected];
        let ecartes = vec![ConstatEcarte {
            constat_id: "c2".to_string(),
            justification: "hors périmètre".to_string(),
        }];

        let fixed_targets = corrected_threads(&triage);
        assert_eq!(
            fixed_targets.iter().map(|t| t.comment_id.as_str()).collect::<Vec<_>>(),
            vec!["101", "301"]
        );
        assert!(fixed_targets.iter().all(|t| t.reply == "corrigé"));

        let rejected_targets = rejected_threads(&triage, &ecartes);
        assert_eq!(
            rejected_targets.iter().map(|t| t.comment_id.as_str()).collect::<Vec<_>>(),
            vec!["201", "401"]
        );
        assert!(rejected_targets.iter().all(|t| t.reply == "Écarté : hors périmètre"));
    }

    #[test]
    fn rejected_threads_reply_with_the_justification_for_rejected_constats_with_a_comment() {
        let triage = vec![
            constat("c1", ConstatStatus::Rejected, Some("201")),
            constat("c2", ConstatStatus::Rejected, None),
            constat("c3", ConstatStatus::Fixed, Some("203")),
        ];
        let rejected = vec![
            ConstatEcarte {
                constat_id: "c1".to_string(),
                justification: "hors périmètre".to_string(),
            },
            ConstatEcarte {
                constat_id: "c2".to_string(),
                justification: "non publié".to_string(),
            },
        ];

        let targets = rejected_threads(&triage, &rejected);

        assert_eq!(targets.len(), 1);
        assert_eq!(targets[0].comment_id, "201");
        assert_eq!(targets[0].reply, "Écarté : hors périmètre");
    }

    #[test]
    fn a_dev_reply_replaces_the_default_thread_reply_and_the_default_is_kept_otherwise() {
        let mut with_reply = constat("c1", ConstatStatus::Fixed, Some("101"));
        with_reply.reponse = Some("Ajout de la vérification de borne.".to_string());
        let triage = vec![with_reply, constat("c2", ConstatStatus::Fixed, Some("102"))];

        let targets = corrected_threads(&triage);

        assert_eq!(targets[0].reply, "Ajout de la vérification de borne.");
        assert_eq!(targets[1].reply, THREAD_REPLY);
    }

    #[test]
    fn the_target_reply_text_is_the_one_posted_in_the_thread() {
        let mut dev_target = target("c1", "101");
        dev_target.reply = "Ajout de la vérification de borne.".to_string();
        let posted = RefCell::new(Vec::new());

        let failures = reply_and_resolve_threads(
            &[dev_target],
            |_| Ok(Some(thread("T1", false))),
            |_, body| {
                posted.borrow_mut().push(body.to_string());
                Ok(())
            },
            |_| Ok(()),
            |_| {},
        );

        assert!(failures.is_empty());
        assert_eq!(
            posted.into_inner(),
            vec!["Ajout de la vérification de borne.".to_string()]
        );
    }

    #[test]
    fn a_reply_already_in_an_open_thread_is_not_posted_again() {
        let log = RefCell::new(Vec::new());
        let mut rejected = target("c1", "101");
        rejected.reply = "Écarté : hors périmètre".to_string();
        let open_with_reply = ReviewThread {
            id: "T1".to_string(),
            resolved: false,
            bodies: vec!["Écarté : hors périmètre".to_string()],
        };

        let failures = reply_and_resolve_threads(
            &[rejected],
            |_| Ok(Some(open_with_reply.clone())),
            |comment, _| {
                log.borrow_mut().push(format!("reply {comment}"));
                Ok(())
            },
            |id| {
                log.borrow_mut().push(format!("resolve {id}"));
                Ok(())
            },
            |_| {},
        );

        assert!(failures.is_empty());
        assert_eq!(log.into_inner(), vec!["resolve T1"]);
    }

    #[test]
    fn each_thread_is_looked_up_then_replied_then_resolved() {
        let log = RefCell::new(Vec::new());
        let failures = reply_and_resolve_threads(
            &[target("c1", "101")],
            |_| {
                log.borrow_mut().push("lookup".to_string());
                Ok(Some(thread("T1", false)))
            },
            |comment, _| {
                log.borrow_mut().push(format!("reply {comment}"));
                Ok(())
            },
            |id| {
                log.borrow_mut().push(format!("resolve {id}"));
                Ok(())
            },
            |_| {},
        );

        assert!(failures.is_empty());
        assert_eq!(log.into_inner(), vec!["lookup", "reply 101", "resolve T1"]);
    }

    #[test]
    fn an_already_resolved_thread_is_left_untouched() {
        let log = RefCell::new(Vec::new());
        let failures = reply_and_resolve_threads(
            &[target("c1", "101")],
            |_| Ok(Some(thread("T1", true))),
            |comment, _| {
                log.borrow_mut().push(format!("reply {comment}"));
                Ok(())
            },
            |id| {
                log.borrow_mut().push(format!("resolve {id}"));
                Ok(())
            },
            |_| {},
        );

        assert!(failures.is_empty());
        assert!(log.into_inner().is_empty());
    }

    #[test]
    fn a_failed_reply_is_retried_then_resolved_without_republishing_the_success() {
        let replies = Cell::new(0);
        let resolves = Cell::new(0);
        let pauses = RefCell::new(Vec::new());
        let failures = reply_and_resolve_threads(
            &[target("c1", "101")],
            |_| Ok(Some(thread("T1", false))),
            |_, _| {
                replies.set(replies.get() + 1);
                if replies.get() < 3 {
                    Err("503".to_string())
                } else {
                    Ok(())
                }
            },
            |_| {
                resolves.set(resolves.get() + 1);
                Ok(())
            },
            |ms| pauses.borrow_mut().push(ms),
        );

        assert!(failures.is_empty());
        assert_eq!(replies.get(), 3);
        assert_eq!(resolves.get(), 1);
        assert_eq!(pauses.into_inner(), vec![2000, 4000]);
    }

    #[test]
    fn a_reply_failing_three_times_is_reported_and_the_thread_is_left_open() {
        let resolves = Cell::new(0);
        let pauses = RefCell::new(Vec::new());
        let failures = reply_and_resolve_threads(
            &[target("c1", "101")],
            |_| Ok(Some(thread("T1", false))),
            |_, _| Err("422 boom".to_string()),
            |_| {
                resolves.set(resolves.get() + 1);
                Ok(())
            },
            |ms| pauses.borrow_mut().push(ms),
        );

        assert_eq!(
            failures,
            vec![ThreadFailure {
                constat_id: "c1".to_string(),
                path: "src/a.rs".to_string(),
                line: 3,
                step: ThreadStep::Reply,
                reason: "422 boom".to_string(),
            }]
        );
        assert_eq!(resolves.get(), 0);
        assert_eq!(pauses.into_inner(), vec![2000, 4000]);
    }

    #[test]
    fn a_resolve_failure_does_not_stop_the_other_threads() {
        let log = RefCell::new(Vec::new());
        let failures = reply_and_resolve_threads(
            &[target("c1", "101"), target("c2", "102")],
            |target| {
                let id = if target.constat_id == "c1" { "T1" } else { "T2" };
                Ok(Some(thread(id, false)))
            },
            |comment, _| {
                log.borrow_mut().push(format!("reply {comment}"));
                Ok(())
            },
            |id| {
                log.borrow_mut().push(format!("resolve {id}"));
                if id == "T1" {
                    Err("nope".to_string())
                } else {
                    Ok(())
                }
            },
            |_| {},
        );

        assert_eq!(failures.len(), 1);
        assert_eq!(failures[0].constat_id, "c1");
        assert_eq!(failures[0].step, ThreadStep::Resolve);
        assert_eq!(
            failures[0].message(),
            "Fil src/a.rs:3 (constat c1) non traité à l'étape resolve : nope."
        );
        assert_eq!(
            log.into_inner(),
            vec![
                "reply 101",
                "resolve T1",
                "resolve T1",
                "resolve T1",
                "reply 102",
                "resolve T2",
            ]
        );
    }

    #[test]
    fn a_thread_missing_from_github_is_reported_at_lookup_without_any_write() {
        let failures = reply_and_resolve_threads(
            &[target("c1", "101")],
            |_| Ok(None),
            |_, _| panic!("aucune réponse sans fil"),
            |_| panic!("aucune résolution sans fil"),
            |_| {},
        );

        assert_eq!(failures.len(), 1);
        assert_eq!(failures[0].step, ThreadStep::Lookup);
        assert_eq!(failures[0].reason, "fil introuvable");
    }

    #[test]
    fn reply_threads_replies_each_open_thread_once_and_never_resolves() {
        let log = RefCell::new(Vec::new());
        let failures = reply_threads(
            &[target("c1", "101")],
            |_| Ok(Some(thread("T1", false))),
            |comment, body| {
                log.borrow_mut().push(format!("reply {comment} {body}"));
                Ok(())
            },
            |_| {},
        );

        assert!(failures.is_empty());
        assert_eq!(log.into_inner(), vec![format!("reply 101 {THREAD_REPLY}")]);
    }

    #[test]
    fn reply_threads_leaves_an_already_resolved_thread_alone() {
        let replies = Cell::new(0);
        let failures = reply_threads(
            &[target("c1", "101")],
            |_| Ok(Some(thread("T1", true))),
            |_, _| {
                replies.set(replies.get() + 1);
                Ok(())
            },
            |_| {},
        );

        assert!(failures.is_empty());
        assert_eq!(replies.get(), 0);
    }

    #[test]
    fn task_thread_targets_prefix_the_dev_reply_with_the_agent_of_the_task() {
        let mut with_reply = constat("c1", ConstatStatus::Fixed, Some("101"));
        with_reply.reponse = Some("Ajout de la borne.".to_string());
        let triage = vec![
            with_reply,
            constat("c2", ConstatStatus::Fixed, Some("102")),
            constat("c3", ConstatStatus::Fixed, Some("103")),
        ];

        let targets = task_thread_targets(&triage, &["c1".to_string(), "c2".to_string()], "dev-1");

        assert_eq!(
            targets.iter().map(|t| t.comment_id.as_str()).collect::<Vec<_>>(),
            vec!["101", "102"]
        );
        assert_eq!(targets[0].reply, "[dev: dev-1] Ajout de la borne.");
        assert_eq!(targets[1].reply, format!("[dev: dev-1] {THREAD_REPLY}"));
    }

    #[test]
    fn resolve_threads_resolves_each_open_thread_without_replying() {
        let resolved = RefCell::new(Vec::new());
        let failures = resolve_threads(
            &[target("c1", "101")],
            |_| Ok(Some(thread("T1", false))),
            |thread_id| {
                resolved.borrow_mut().push(thread_id.to_string());
                Ok(())
            },
            |_| {},
        );

        assert!(failures.is_empty());
        assert_eq!(resolved.into_inner(), vec!["T1".to_string()]);
    }

    #[test]
    fn resolve_threads_leaves_an_already_resolved_thread_alone() {
        let resolves = Cell::new(0);
        let failures = resolve_threads(
            &[target("c1", "101")],
            |_| Ok(Some(thread("T1", true))),
            |_| {
                resolves.set(resolves.get() + 1);
                Ok(())
            },
            |_| {},
        );

        assert!(failures.is_empty());
        assert_eq!(resolves.get(), 0);
    }

    #[test]
    fn merge_targets_leave_corrected_threads_for_the_control_review() {
        let mut fixed = constat("c1", ConstatStatus::Fixed, Some("101"));
        fixed.reponse = Some("corrigé".to_string());
        let rejected = constat("c2", ConstatStatus::Rejected, Some("201"));
        let triage = vec![fixed, rejected];
        let ecartes = vec![ConstatEcarte {
            constat_id: "c2".to_string(),
            justification: "hors périmètre".to_string(),
        }];

        let targets = merge_targets(&triage, &ecartes);
        let ids: Vec<&str> = targets.iter().map(|t| t.comment_id.as_str()).collect();
        assert_eq!(ids, vec!["201"]);
    }

    #[test]
    fn validated_thread_targets_keep_only_the_constats_the_control_validated() {
        let triage = vec![
            constat("c1", ConstatStatus::Fixed, Some("101")),
            constat("c2", ConstatStatus::Fixed, Some("102")),
            constat("c3", ConstatStatus::Rejected, Some("103")),
        ];
        let validated = vec!["c1".to_string(), "c3".to_string()];

        assert_eq!(
            validated_thread_targets(&triage, &validated),
            vec![target("c1", "101")]
        );
    }
}
