//! Contrôle et merge de la PR corrigée.

#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(windows)]
use crate::github::CREATE_NO_WINDOW;
use crate::review_correction::{CorrectionSettings, with_single_retry};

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
    "@pytest.mark.skip",
    "t.Skip(",
];

/// Returns the paths of the changed files that touch a sensitive zone, in input order.
///
/// Zones: CI workflows (`.github/workflows/`, `.circleci/`, `.gitlab-ci.yml`,
/// `azure-pipelines.yml`); dependency manifests and lockfiles by file name; config and
/// secrets (`.env*`, `.swarmify/`, `tauri.conf.json`, anything under `capabilities/`,
/// `.pem`/`.key`/`.p12`/`.pfx`, names containing `secret` or `credential`); test
/// suppression (a test file that is deleted or adds a disabling marker, including
/// `#[ignore]` with or without a reason). Matching is case-insensitive and treats `\` as `/`.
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

/// Parses `git diff -U0` output. A `+++` line is a file header only before the first hunk of its file;
/// inside a hunk it is an added line (`++i;` added shows as `+++i;`).
pub fn parse_changed_files(diff: &str) -> Vec<ChangedFile> {
    let mut files: Vec<ChangedFile> = Vec::new();
    let mut in_hunk = false;
    for line in diff.lines() {
        if let Some(header) = line.strip_prefix("diff --git ") {
            in_hunk = false;
            files.push(ChangedFile {
                path: new_path_of_header(header),
                deleted: false,
                added_lines: Vec::new(),
            });
            continue;
        }
        let Some(file) = files.last_mut() else {
            continue;
        };
        if line.starts_with("@@") {
            in_hunk = true;
        } else if line.starts_with("deleted file mode") {
            file.deleted = true;
        } else if let Some(added) = line.strip_prefix('+') {
            if in_hunk {
                file.added_lines.push(added.to_string());
            }
        }
    }
    files
}

/// `header` is `a/<old> b/<new>`. Known limit: a path that itself contains ` b/` is cut at the wrong place.
fn new_path_of_header(header: &str) -> String {
    header
        .rsplit_once(" b/")
        .map_or(header, |(_, new_path)| new_path)
        .to_string()
}

/// Files changed between `reviewed_commit` and HEAD of the correction worktree.
pub fn changed_files(worktree: &Path, reviewed_commit: &str) -> Result<Vec<ChangedFile>, String> {
    if reviewed_commit.is_empty() || !reviewed_commit.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(format!("reviewedCommit invalide : {reviewed_commit}"));
    }
    // Keeps non-ASCII paths unquoted, so the header parser and the zone rules see the real name.
    let diff = git_stdout(
        worktree,
        &[
            "-c",
            "core.quotePath=false",
            "diff",
            "--no-color",
            "--no-ext-diff",
            "-U0",
            reviewed_commit,
            "HEAD",
        ],
    )?;
    Ok(parse_changed_files(&diff))
}

fn git_stdout(repo: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(repo)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    let output = command
        .output()
        .map_err(|err| format!("git introuvable : {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(stderr
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("git a échoué sans message.")
            .to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Runs one build or test command in `worktree` through the platform shell.
// ponytail: no timeout, so a hung build or test blocks the cycle. Upgrade: kill the child after a deadline.
pub fn run_step(worktree: &Path, command: &str) -> StepOutcome {
    let (shell, flag) = if cfg!(windows) {
        ("cmd", "/C")
    } else {
        ("sh", "-c")
    };
    let mut process = Command::new(shell);
    process
        .arg(flag)
        .arg(command)
        .current_dir(worktree)
        .stdin(Stdio::null());
    #[cfg(windows)]
    process.creation_flags(CREATE_NO_WINDOW);
    let output = match process.output() {
        Ok(output) => output,
        Err(err) => {
            return StepOutcome {
                success: false,
                tail: format!("commande non lancée : {err}"),
            };
        }
    };
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let lines: Vec<&str> = stdout.lines().chain(stderr.lines()).collect();
    StepOutcome {
        success: output.status.success(),
        tail: lines[lines.len().saturating_sub(TAIL_LINES)..].join("\n"),
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::VecDeque;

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
        let verification = verify(
            &settings_with(Some("npm run build"), Some("npm test")),
            |command| shell.run(command),
            |_| {},
        );
        assert_eq!(verification.build, Verdict::Green);
        assert_eq!(verification.tests, TestVerdict::Failed);
        assert_eq!(verification.test_tail.as_deref(), Some("second run"));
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
}
