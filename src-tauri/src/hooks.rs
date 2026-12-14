//! Supervision hooks: receives CLI hook events for the supervision status feature.

use std::collections::HashMap;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};

pub struct HooksState {
    pub dir: PathBuf,
    pub started_at_ms: u64,
}

#[derive(serde::Serialize)]
pub struct CardSignal {
    pub state: String,
    pub at: u64,
    // Outil en cours d'appel (ex. « read », « edit »), présent seulement pendant un pré-outil.
    pub tool: Option<String>,
}

#[derive(serde::Deserialize)]
struct SignalFile {
    state: String,
    at: u64,
    #[serde(default)]
    tool: Option<String>,
}

/// Entry point of the hook binary. Always returns 0 so the CLI is never blocked.
pub fn run_hook(event_arg: &str) -> i32 {
    let (Some(card_id), Some(hooks_dir)) = (
        non_empty_env("SWARMIFY_CARD_ID"),
        non_empty_env("SWARMIFY_HOOKS_DIR"),
    ) else {
        return 0;
    };
    let mut stdin = String::new();
    let _ = io::stdin().read_to_string(&mut stdin);
    let Some((event, state)) = signal_for(event_arg, &stdin) else {
        return 0;
    };
    let tool = tool_for_event(&event, &stdin);
    if let Err(err) = write_signal(
        Path::new(&hooks_dir),
        &card_id,
        &event,
        state,
        tool.as_deref(),
        now_ms(),
    ) {
        let _ = writeln!(
            io::stderr(),
            "swarmify hook: could not write signal for card {card_id}: {err}"
        );
    }
    0
}

fn non_empty_env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}

fn signal_for(event_arg: &str, stdin: &str) -> Option<(String, &'static str)> {
    if let Some(state) = map_copilot_event(event_arg, copilot_tool_name(stdin).as_deref()) {
        return Some((event_arg.to_owned(), state));
    }
    let (event, notification_type) = resolve_event(event_arg, stdin);
    let state = map_event(&event, notification_type.as_deref())?;
    Some((event, state))
}

fn resolve_event(event_arg: &str, stdin: &str) -> (String, Option<String>) {
    let json: Option<serde_json::Value> = serde_json::from_str(stdin).ok();
    let field = |name: &str| json.as_ref()?.get(name)?.as_str().map(str::to_owned);
    let event = field("hook_event_name").unwrap_or_else(|| event_arg.to_owned());
    (event, field("notification_type"))
}

fn write_signal(
    hooks_dir: &Path,
    card_id: &str,
    event: &str,
    state: &str,
    tool: Option<&str>,
    at_ms: u64,
) -> io::Result<()> {
    if !is_valid_card_id(card_id) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("invalid card id {card_id:?}"),
        ));
    }
    fs::create_dir_all(hooks_dir)?;
    let target = hooks_dir.join(format!("{card_id}.json"));
    let tmp = hooks_dir.join(format!("{card_id}.json.tmp"));
    let body = serde_json::json!({ "event": event, "state": state, "tool": tool, "at": at_ms }).to_string();
    let result = fs::write(&tmp, body).and_then(|()| fs::rename(&tmp, &target));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn is_valid_card_id(card_id: &str) -> bool {
    !card_id.is_empty()
        && card_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// Empties the hooks folder at startup so signals from a previous run are dropped.
pub fn prepare_hooks_dir(dir: &Path) -> io::Result<()> {
    if dir.exists() {
        fs::remove_dir_all(dir)?;
    }
    fs::create_dir_all(dir)
}

/// Reads the signal files written by the hook, keeping only those newer than `since_ms`.
/// Unreadable or malformed entries are skipped.
pub fn read_signals(dir: &Path, since_ms: u64) -> HashMap<String, CardSignal> {
    let Ok(entries) = fs::read_dir(dir) else {
        return HashMap::new();
    };
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let card_id = name.strip_suffix(".json")?.to_owned();
            let text = fs::read_to_string(entry.path()).ok()?;
            let file: SignalFile = serde_json::from_str(&text).ok()?;
            (file.at > since_ms).then_some((
                card_id,
                CardSignal {
                    state: file.state,
                    at: file.at,
                    tool: file.tool,
                },
            ))
        })
        .collect()
}

#[tauri::command]
pub fn read_card_signals(state: tauri::State<'_, HooksState>) -> HashMap<String, CardSignal> {
    read_signals(&state.dir, state.started_at_ms)
}

/// Maps a CLI hook event to a card state, or `None` when the event is ignored.
fn map_event(event: &str, notification_type: Option<&str>) -> Option<&'static str> {
    match event {
        "UserPromptSubmit" | "PreToolUse" | "PostToolUse" => Some("running"),
        "PermissionRequest" => Some("waiting"),
        "Stop" => Some("idle"),
        "Notification" => match notification_type {
            Some("permission_prompt" | "elicitation_dialog") => Some("waiting"),
            _ => None,
        },
        _ => None,
    }
}

/// Copilot CLI passes the tool name on stdin (`toolName`), which tells a question apart from other tools.
fn copilot_tool_name(stdin: &str) -> Option<String> {
    let json: serde_json::Value = serde_json::from_str(stdin).ok()?;
    json.get("toolName")?.as_str().map(str::to_owned)
}

/// Name of the tool about to run, kept on the signal so the UI can say what the agent is doing.
/// Only pre-tool events carry it; any other event clears it.
fn tool_for_event(event: &str, stdin: &str) -> Option<String> {
    if !matches!(event, "PreToolUse" | "preToolUse") {
        return None;
    }
    let json: serde_json::Value = serde_json::from_str(stdin).ok()?;
    json.get("toolName")
        .or_else(|| json.get("tool_name"))?
        .as_str()
        .map(str::to_owned)
}

/// Copilot's question to the user is the `ask_user` tool: its `preToolUse` is the waiting signal.
/// Returns `None` for events that are not Copilot events, so the Claude/Codex path handles them.
fn map_copilot_event(event: &str, tool_name: Option<&str>) -> Option<&'static str> {
    match event {
        "preToolUse" if tool_name == Some("ask_user") => Some("waiting"),
        "preToolUse" | "postToolUse" | "userPromptSubmitted" => Some("running"),
        "agentStop" => Some("idle"),
        _ => None,
    }
}

const HOOK_MARKER: &str = "--swarmify-hook";
const NOTIFICATION_MATCHER: &str = "permission_prompt|elicitation_dialog";
const COPILOT_EVENTS: &[&str] = &[
    "preToolUse",
    "postToolUse",
    "userPromptSubmitted",
    "agentStop",
];
const CLAUDE_EVENTS: &[&str] = &[
    "Notification",
    "PermissionRequest",
    "Stop",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
];
/// Codex has no `Notification` event; its permission wait comes from `PermissionRequest`.
const CODEX_EVENTS: &[&str] = &[
    "PermissionRequest",
    "Stop",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
];

// `exe_path` finit entre guillemets dans la commande du hook, que bash et PowerShell interprètent : on refuse ces caractères avant toute écriture.
fn check_exe_path(exe_path: &str) -> Result<(), String> {
    if exe_path.contains(['"', '$', '`']) {
        return Err(format!("chemin d'exécutable refusé pour les hooks (\", $ et ` interdits) : {exe_path}"));
    }
    Ok(())
}

/// Installs the Claude Code hook set into `path` (`~/.claude/settings.json`).
pub fn install_hooks_file(path: &Path, exe_path: &str) -> Result<(), String> {
    install_into(path, exe_path, CLAUDE_EVENTS)
}

/// Installs the Codex hook set into `path` (`~/.codex/hooks.json`).
pub fn install_codex_hooks_file(path: &Path, exe_path: &str) -> Result<(), String> {
    install_into(path, exe_path, CODEX_EVENTS)
}

/// Installs the Copilot CLI hook set into `path` (`~/.copilot/hooks/swarmify.json`).
/// Copilot's format is a flat list per event, with `bash` and `powershell` command fields.
pub fn install_copilot_hooks_file(path: &Path, exe_path: &str) -> Result<(), String> {
    check_exe_path(exe_path)?;
    update_settings(path, |root| {
        strip_copilot_marked(root);
        root.entry("version").or_insert_with(|| json!(1));
        let hooks = root
            .entry("hooks")
            .or_insert_with(|| json!({}))
            .as_object_mut()
            .ok_or_else(|| "\"hooks\" is not a JSON object".to_owned())?;
        for &event in COPILOT_EVENTS {
            let entries = hooks
                .entry(event)
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .ok_or_else(|| format!("\"hooks.{event}\" is not a JSON array"))?;
            entries.push(copilot_hook(event, exe_path));
        }
        Ok(())
    })
}

fn copilot_hook(event: &str, exe_path: &str) -> Value {
    json!({
        "type": "command",
        "bash": format!("\"{exe_path}\" {HOOK_MARKER} {event}"),
        "powershell": format!("& \"{exe_path}\" {HOOK_MARKER} {event}"),
        "timeoutSec": 5,
    })
}

fn is_copilot_marked(hook: &Value) -> bool {
    ["bash", "powershell"]
        .iter()
        .filter_map(|key| hook.get(key).and_then(Value::as_str))
        .any(|command| command.contains(HOOK_MARKER))
}

fn strip_copilot_marked(root: &mut Map<String, Value>) {
    let Some(events) = root.get_mut("hooks").and_then(Value::as_object_mut) else {
        return;
    };
    for entries in events.values_mut().filter_map(Value::as_array_mut) {
        entries.retain(|hook| !is_copilot_marked(hook));
    }
    events.retain(|_, entries| match entries.as_array() {
        Some(entries) => !entries.is_empty(),
        None => true,
    });
}

pub fn copilot_hooks_installed_in_file(path: &Path) -> bool {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| parse_settings(&text).ok())
        .is_some_and(|root| {
            root.get("hooks")
                .and_then(Value::as_object)
                .is_some_and(|events| {
                    events
                        .values()
                        .filter_map(Value::as_array)
                        .flatten()
                        .any(is_copilot_marked)
                })
        })
}

pub fn uninstall_copilot_hooks_file(path: &Path) -> Result<(), String> {
    update_settings(path, |root| {
        strip_copilot_marked(root);
        Ok(())
    })
}

/// Removes only the Swarmify entries from `path`, for either CLI's hook file.
pub fn uninstall_hooks_file(path: &Path) -> Result<(), String> {
    update_settings(path, |root| {
        strip_marked(root);
        Ok(())
    })
}

pub fn hooks_installed_in_file(path: &Path) -> bool {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| parse_settings(&text).ok())
        .is_some_and(|root| has_marked_hook(&root))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
enum Outcome {
    Ok,
    Skipped,
    Error,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HooksReport {
    claude: Outcome,
    codex: Outcome,
    copilot: Outcome,
    messages: Vec<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HooksStatus {
    enabled: bool,
}

// The executable path comes from the process, not the webview: it is written into the CLI
// config and run by the CLI.
#[tauri::command]
pub fn install_hooks() -> Result<HooksReport, String> {
    let exe = std::env::current_exe()
        .map_err(|err| format!("could not locate the Swarmify executable: {err}"))?;
    let exe = exe
        .to_str()
        .ok_or("the Swarmify executable path is not valid UTF-8")?;
    Ok(install_in(&user_home()?, exe))
}

#[tauri::command]
pub fn uninstall_hooks() -> Result<HooksReport, String> {
    Ok(uninstall_in(&user_home()?))
}

#[tauri::command]
pub fn hooks_status() -> Result<HooksStatus, String> {
    Ok(status_in(&user_home()?))
}

fn user_home() -> Result<PathBuf, String> {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .ok()
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "could not determine the home directory".to_owned())
}

struct CliPaths {
    claude_dir: PathBuf,
    claude_file: PathBuf,
    codex_dir: PathBuf,
    codex_file: PathBuf,
    copilot_dir: PathBuf,
    copilot_file: PathBuf,
}

impl CliPaths {
    fn new(home: &Path) -> Self {
        let claude_dir = home.join(".claude");
        let codex_dir = home.join(".codex");
        let copilot_dir = home.join(".copilot");
        Self {
            claude_file: claude_dir.join("settings.json"),
            codex_file: codex_dir.join("hooks.json"),
            copilot_file: copilot_dir.join("hooks").join("swarmify.json"),
            claude_dir,
            codex_dir,
            copilot_dir,
        }
    }
}

fn install_in(home: &Path, exe_path: &str) -> HooksReport {
    let paths = CliPaths::new(home);
    let mut messages = Vec::new();
    let claude = run_for_cli(
        "claude",
        paths.claude_dir.is_dir(),
        &paths.claude_file,
        &mut messages,
        |file| install_hooks_file(file, exe_path),
    );
    let codex = run_for_cli(
        "codex",
        paths.codex_dir.is_dir(),
        &paths.codex_file,
        &mut messages,
        |file| install_codex_hooks_file(file, exe_path),
    );
    let copilot = run_for_cli(
        "copilot",
        paths.copilot_dir.is_dir(),
        &paths.copilot_file,
        &mut messages,
        |file| install_copilot_hooks_file(file, exe_path),
    );
    HooksReport {
        claude,
        codex,
        copilot,
        messages,
    }
}

fn uninstall_in(home: &Path) -> HooksReport {
    let paths = CliPaths::new(home);
    let mut messages = Vec::new();
    let claude = run_for_cli(
        "claude",
        paths.claude_file.is_file(),
        &paths.claude_file,
        &mut messages,
        uninstall_hooks_file,
    );
    let codex = run_for_cli(
        "codex",
        paths.codex_file.is_file(),
        &paths.codex_file,
        &mut messages,
        uninstall_hooks_file,
    );
    let copilot = run_for_cli(
        "copilot",
        paths.copilot_file.is_file(),
        &paths.copilot_file,
        &mut messages,
        uninstall_copilot_hooks_file,
    );
    HooksReport {
        claude,
        codex,
        copilot,
        messages,
    }
}

fn status_in(home: &Path) -> HooksStatus {
    let paths = CliPaths::new(home);
    HooksStatus {
        enabled: hooks_installed_in_file(&paths.claude_file)
            || hooks_installed_in_file(&paths.codex_file)
            || copilot_hooks_installed_in_file(&paths.copilot_file),
    }
}

fn run_for_cli(
    name: &str,
    present: bool,
    file: &Path,
    messages: &mut Vec<String>,
    run: impl FnOnce(&Path) -> Result<(), String>,
) -> Outcome {
    if !present {
        return Outcome::Skipped;
    }
    match run(file) {
        Ok(()) => Outcome::Ok,
        Err(err) => {
            messages.push(format!("{name}: {err}"));
            Outcome::Error
        }
    }
}

fn install_into(path: &Path, exe_path: &str, events: &[&str]) -> Result<(), String> {
    check_exe_path(exe_path)?;
    update_settings(path, |root| {
        strip_marked(root);
        let hooks = root
            .entry("hooks")
            .or_insert_with(|| json!({}))
            .as_object_mut()
            .ok_or_else(|| "\"hooks\" is not a JSON object".to_owned())?;
        for &event in events {
            let groups = hooks
                .entry(event)
                .or_insert_with(|| json!([]))
                .as_array_mut()
                .ok_or_else(|| format!("\"hooks.{event}\" is not a JSON array"))?;
            groups.push(matcher_group(event, exe_path));
        }
        Ok(())
    })
}

fn matcher_group(event: &str, exe_path: &str) -> Value {
    let command = format!("\"{exe_path}\" {HOOK_MARKER} {event}");
    let hook = json!({ "type": "command", "command": command });
    if event == "Notification" {
        json!({ "matcher": NOTIFICATION_MATCHER, "hooks": [hook] })
    } else {
        json!({ "hooks": [hook] })
    }
}

fn is_marked(hook: &Value) -> bool {
    hook.get("command")
        .and_then(Value::as_str)
        .is_some_and(|command| command.contains(HOOK_MARKER))
}

fn has_marked_hook(root: &Map<String, Value>) -> bool {
    root.get("hooks")
        .and_then(Value::as_object)
        .into_iter()
        .flat_map(|events| events.values())
        .filter_map(Value::as_array)
        .flatten()
        .filter_map(|group| group.get("hooks").and_then(Value::as_array))
        .flatten()
        .any(is_marked)
}

/// Drops marked commands. A matcher group left with no hooks is dropped, and so is an
/// event key whose array was emptied by that removal. Third-party entries are untouched.
fn strip_marked(root: &mut Map<String, Value>) {
    let Some(events) = root.get_mut("hooks").and_then(Value::as_object_mut) else {
        return;
    };
    events.retain(|_, groups| {
        let Some(groups) = groups.as_array_mut() else {
            return true;
        };
        let mut removed_any = false;
        groups.retain_mut(|group| {
            let Some(hooks) = group.get_mut("hooks").and_then(Value::as_array_mut) else {
                return true;
            };
            let before = hooks.len();
            hooks.retain(|hook| !is_marked(hook));
            let removed = hooks.len() != before;
            removed_any |= removed;
            !(removed && hooks.is_empty())
        });
        !(removed_any && groups.is_empty())
    });
}

fn parse_settings(text: &str) -> Result<Map<String, Value>, String> {
    // A blank file (e.g. a placeholder created by the CLI) is treated as an empty settings object.
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str(text) {
        Ok(Value::Object(map)) => Ok(map),
        Ok(_) => Err("top-level value is not a JSON object".to_owned()),
        Err(err) => Err(err.to_string()),
    }
}

/// Applies `edit` to the file's settings object. Nothing is written, and no backup is made,
/// when the edit leaves the content unchanged or when parsing fails.
fn update_settings(
    path: &Path,
    edit: impl FnOnce(&mut Map<String, Value>) -> Result<(), String>,
) -> Result<(), String> {
    let original = match fs::read_to_string(path) {
        Ok(text) => Some(text),
        Err(err) if err.kind() == io::ErrorKind::NotFound => None,
        Err(err) => return Err(format!("could not read {}: {err}", path.display())),
    };
    let before = match &original {
        Some(text) => parse_settings(text).map_err(|err| format!("{}: {err}", path.display()))?,
        None => Map::new(),
    };
    let mut after = before.clone();
    edit(&mut after)?;
    if after == before {
        return Ok(());
    }

    if original.is_some() {
        backup_original(path)?;
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("could not create {}: {err}", parent.display()))?;
    }
    let mut body = serde_json::to_string_pretty(&after).map_err(|err| err.to_string())?;
    body.push('\n');
    write_atomic(path, &body)
}

fn backup_original(path: &Path) -> Result<(), String> {
    let backup = sibling(path, ".swarmify-backup");
    if backup.exists() {
        return Ok(());
    }
    fs::copy(path, &backup)
        .map(|_| ())
        .map_err(|err| format!("could not back up {}: {err}", path.display()))
}

pub(crate) fn write_atomic(path: &Path, body: &str) -> Result<(), String> {
    let tmp = sibling(path, ".swarmify-tmp");
    let result = fs::write(&tmp, body).and_then(|()| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map_err(|err| format!("could not write {}: {err}", path.display()))
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_owned();
    name.push(suffix);
    path.with_file_name(name)
}

#[cfg(test)]
mod tests {
    use super::{
        copilot_hooks_installed_in_file, hooks_installed_in_file, install_copilot_hooks_file,
        install_hooks_file, install_in, map_event, prepare_hooks_dir, read_signals, resolve_event,
        signal_for, status_in, tool_for_event, uninstall_hooks_file, uninstall_in, write_signal,
        Outcome,
    };
    use serde_json::Value;
    use std::fs;
    use std::path::{Path, PathBuf};

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("swarmify-hooks-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&path);
            Self(path)
        }

        fn hooks_dir(&self) -> PathBuf {
            self.0.join("hooks")
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .map(|read| {
                read.filter_map(Result::ok)
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }

    fn read_json(path: &Path) -> serde_json::Value {
        let text = fs::read_to_string(path).expect("signal file exists");
        serde_json::from_str(&text).expect("signal file is valid JSON")
    }

    #[test]
    fn resolve_event_reads_stdin_and_falls_back_to_argument() {
        assert_eq!(
            resolve_event("Stop", r#"{"hook_event_name":"PermissionRequest"}"#),
            ("PermissionRequest".to_owned(), None)
        );
        assert_eq!(resolve_event("Stop", ""), ("Stop".to_owned(), None));
        assert_eq!(resolve_event("Stop", "not json"), ("Stop".to_owned(), None));
        assert_eq!(
            resolve_event(
                "Notification",
                r#"{"notification_type":"permission_prompt"}"#
            ),
            (
                "Notification".to_owned(),
                Some("permission_prompt".to_owned())
            )
        );
    }

    #[test]
    fn stop_event_yields_idle_signal_file() {
        let tmp = TempDir::new("stop");
        let dir = tmp.hooks_dir();
        let (event, state) =
            signal_for("Stop", r#"{"hook_event_name":"Stop"}"#).expect("Stop is mapped");
        write_signal(&dir, "card-1", &event, state, None, 1234).unwrap();

        let body = read_json(&dir.join("card-1.json"));
        assert_eq!(body["event"], "Stop");
        assert_eq!(body["state"], "idle");
        assert_eq!(body["at"], 1234);
    }

    #[test]
    fn permission_request_yields_waiting_signal_file() {
        let tmp = TempDir::new("permission");
        let dir = tmp.hooks_dir();
        let stdin = r#"{"hook_event_name":"PermissionRequest","tool_name":"Bash"}"#;
        let (event, state) =
            signal_for("PermissionRequest", stdin).expect("PermissionRequest is mapped");
        write_signal(&dir, "card-2", &event, state, None, 5678).unwrap();

        let body = read_json(&dir.join("card-2.json"));
        assert_eq!(body["event"], "PermissionRequest");
        assert_eq!(body["state"], "waiting");
        assert_eq!(body["at"], 5678);
    }

    #[test]
    fn pre_tool_signal_keeps_tool_name_until_next_event() {
        let tmp = TempDir::new("tool-name");
        let dir = tmp.hooks_dir();
        let stdin = r#"{"hook_event_name":"PreToolUse","tool_name":"Read"}"#;
        let event = "PreToolUse";
        let tool = tool_for_event(event, stdin);
        write_signal(&dir, "card-3", event, "running", tool.as_deref(), 1).unwrap();
        assert_eq!(read_signals(&dir, 0)["card-3"].tool.as_deref(), Some("Read"));

        assert_eq!(tool_for_event("PostToolUse", stdin), None);
        write_signal(&dir, "card-3", "PostToolUse", "running", None, 2).unwrap();
        assert_eq!(read_signals(&dir, 0)["card-3"].tool, None);
    }

    #[test]
    fn ignored_notification_yields_no_signal() {
        let stdin = r#"{"hook_event_name":"Notification","notification_type":"idle_prompt"}"#;
        assert_eq!(signal_for("Notification", stdin), None);
    }

    #[test]
    fn invalid_card_id_writes_nothing() {
        let tmp = TempDir::new("bad-id");
        let dir = tmp.hooks_dir();
        for id in ["", "../escape", "a/b", "a.b", "card 1"] {
            assert!(
                write_signal(&dir, id, "Stop", "idle", None, 1).is_err(),
                "{id:?} should be rejected"
            );
        }
        assert!(entries(&dir).is_empty());
        assert!(!tmp.0.join("escape.json").exists());
    }

    #[test]
    fn second_write_replaces_first_and_leaves_no_tmp_file() {
        let tmp = TempDir::new("replace");
        let dir = tmp.hooks_dir();
        write_signal(&dir, "card-1", "UserPromptSubmit", "running", None, 1).unwrap();
        write_signal(&dir, "card-1", "Stop", "idle", None, 2).unwrap();

        assert_eq!(entries(&dir), vec!["card-1.json".to_owned()]);
        let body = read_json(&dir.join("card-1.json"));
        assert_eq!(body["event"], "Stop");
        assert_eq!(body["state"], "idle");
        assert_eq!(body["at"], 2);
    }

    #[test]
    fn running_events_map_to_running() {
        assert_eq!(map_event("UserPromptSubmit", None), Some("running"));
        assert_eq!(map_event("PreToolUse", None), Some("running"));
        assert_eq!(map_event("PostToolUse", None), Some("running"));
    }

    #[test]
    fn stop_maps_to_idle() {
        assert_eq!(map_event("Stop", None), Some("idle"));
    }

    #[test]
    fn permission_request_maps_to_waiting() {
        assert_eq!(map_event("PermissionRequest", None), Some("waiting"));
    }

    #[test]
    fn notification_permission_prompt_maps_to_waiting() {
        assert_eq!(
            map_event("Notification", Some("permission_prompt")),
            Some("waiting")
        );
    }

    #[test]
    fn notification_elicitation_dialog_maps_to_waiting() {
        assert_eq!(
            map_event("Notification", Some("elicitation_dialog")),
            Some("waiting")
        );
    }

    #[test]
    fn notification_idle_prompt_is_ignored() {
        assert_eq!(map_event("Notification", Some("idle_prompt")), None);
    }

    #[test]
    fn notification_without_decision_type_is_ignored() {
        assert_eq!(map_event("Notification", Some("auth_success")), None);
        assert_eq!(map_event("Notification", None), None);
    }

    #[test]
    fn unknown_event_is_ignored() {
        assert_eq!(map_event("SomethingElse", None), None);
        assert_eq!(map_event("", None), None);
    }

    #[test]
    fn copilot_ask_user_before_tool_use_is_waiting() {
        let ask = r#"{"toolName":"ask_user","toolArgs":{}}"#;
        assert_eq!(
            signal_for("preToolUse", ask),
            Some(("preToolUse".to_owned(), "waiting"))
        );
        let bash = r#"{"toolName":"bash","toolArgs":{}}"#;
        assert_eq!(
            signal_for("preToolUse", bash),
            Some(("preToolUse".to_owned(), "running"))
        );
        assert_eq!(
            signal_for("postToolUse", ask),
            Some(("postToolUse".to_owned(), "running"))
        );
        assert_eq!(
            signal_for("agentStop", ""),
            Some(("agentStop".to_owned(), "idle"))
        );
        assert_eq!(
            signal_for("PreToolUse", ask),
            Some(("PreToolUse".to_owned(), "running")),
            "Claude's PreToolUse must keep its own mapping, not the Copilot ask_user rule"
        );
    }

    #[test]
    fn read_signals_returns_only_files_newer_than_start() {
        let tmp = TempDir::new("read-since");
        let dir = tmp.hooks_dir();
        assert!(read_signals(&dir, 0).is_empty());

        write_signal(&dir, "old", "Stop", "idle", None, 100).unwrap();
        write_signal(&dir, "new", "PermissionRequest", "waiting", None, 101).unwrap();

        let signals = read_signals(&dir, 100);
        assert_eq!(signals.len(), 1);
        let new = &signals["new"];
        assert_eq!((new.state.as_str(), new.at), ("waiting", 101));
    }

    #[test]
    fn read_signals_skips_unreadable_and_malformed_files() {
        let tmp = TempDir::new("read-malformed");
        let dir = tmp.hooks_dir();
        write_signal(&dir, "good", "Stop", "idle", None, 10).unwrap();
        fs::write(dir.join("bad-json.json"), "not json").unwrap();
        fs::write(dir.join("no-at.json"), r#"{"state":"idle"}"#).unwrap();
        fs::write(dir.join("half.json.tmp"), r#"{"state":"idle","at":20}"#).unwrap();
        fs::create_dir(dir.join("unreadable.json")).unwrap();

        let signals = read_signals(&dir, 0);
        assert_eq!(signals.len(), 1);
        assert!(signals.contains_key("good"));
    }

    #[test]
    fn prepare_hooks_dir_empties_previous_run() {
        let tmp = TempDir::new("prepare");
        let dir = tmp.hooks_dir();
        write_signal(&dir, "stale", "Stop", "idle", None, 1).unwrap();

        prepare_hooks_dir(&dir).unwrap();

        assert!(dir.is_dir());
        assert!(entries(&dir).is_empty());
    }

    const MARKER: &str = "--swarmify-hook";
    const EXE: &str = r"C:\Swarmify\swarmify.exe";
    const BROKEN_JSON: &str = "{ not json";
    const THIRD_PARTY_STOP: &str =
        r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo third-party"}]}]}}"#;
    const REQUIRED_EVENTS: [&str; 5] = [
        "Stop",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PermissionRequest",
    ];

    fn scratch_dir(test: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("swarmify-hooks-test-{}-{test}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn event_names(json: &Value) -> Vec<String> {
        json["hooks"]
            .as_object()
            .map(|events| events.keys().cloned().collect())
            .unwrap_or_default()
    }

    fn commands_in(json: &Value, event: &str) -> Vec<String> {
        json["hooks"][event]
            .as_array()
            .into_iter()
            .flatten()
            .flat_map(|group| group["hooks"].as_array().into_iter().flatten())
            .filter_map(|hook| hook["command"].as_str().map(str::to_owned))
            .collect()
    }

    fn marked_in(json: &Value, event: &str) -> usize {
        commands_in(json, event)
            .iter()
            .filter(|command| command.contains(MARKER))
            .count()
    }

    fn all_commands(json: &Value) -> Vec<String> {
        event_names(json)
            .iter()
            .flat_map(|event| commands_in(json, event))
            .collect()
    }

    #[test]
    fn install_keeps_third_party_hook_entries() {
        let dir = scratch_dir("keeps-third-party");
        let path = dir.join("settings.json");
        fs::write(&path, THIRD_PARTY_STOP).unwrap();

        install_hooks_file(&path, EXE).unwrap();

        let json = read_json(&path);
        let stop = commands_in(&json, "Stop");
        assert!(stop.contains(&"echo third-party".to_owned()));
        assert!(marked_in(&json, "Stop") >= 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn install_registers_required_events() {
        let dir = scratch_dir("required-events");
        let path = dir.join("settings.json");

        install_hooks_file(&path, EXE).unwrap();

        let events = event_names(&read_json(&path));
        for event in REQUIRED_EVENTS {
            assert!(events.contains(&event.to_owned()), "missing {event}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn install_is_idempotent() {
        let dir = scratch_dir("idempotent");
        let path = dir.join("settings.json");
        install_hooks_file(&path, EXE).unwrap();
        let first = read_json(&path);

        install_hooks_file(&path, EXE).unwrap();
        let second = read_json(&path);

        for event in event_names(&first) {
            assert_eq!(marked_in(&first, &event), marked_in(&second, &event));
        }
        assert_eq!(marked_in(&second, "Stop"), 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn uninstall_removes_only_marked_entries() {
        let dir = scratch_dir("uninstall-marked");
        let path = dir.join("settings.json");
        fs::write(&path, THIRD_PARTY_STOP).unwrap();
        install_hooks_file(&path, EXE).unwrap();

        uninstall_hooks_file(&path).unwrap();

        let json = read_json(&path);
        assert_eq!(
            commands_in(&json, "Stop"),
            vec!["echo third-party".to_owned()]
        );
        assert!(all_commands(&json).iter().all(|c| !c.contains(MARKER)));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn uninstall_drops_event_keys_that_become_empty() {
        let dir = scratch_dir("uninstall-empty-keys");
        let path = dir.join("settings.json");
        fs::write(&path, "{}").unwrap();
        install_hooks_file(&path, EXE).unwrap();

        uninstall_hooks_file(&path).unwrap();

        let json = read_json(&path);
        assert!(event_names(&json).is_empty(), "left over: {json}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn blank_copilot_file_gets_hooks_installed() {
        let dir = scratch_dir("blank-file");
        let path = dir.join("hooks.json");
        fs::write(&path, "").unwrap();

        install_copilot_hooks_file(&path, EXE).unwrap();

        assert!(copilot_hooks_installed_in_file(&path));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_json_writes_nothing() {
        let dir = scratch_dir("invalid-json");
        let path = dir.join("settings.json");
        let backup = dir.join("settings.json.swarmify-backup");
        fs::write(&path, BROKEN_JSON).unwrap();

        assert!(install_hooks_file(&path, EXE).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), BROKEN_JSON);
        assert!(!backup.exists());

        assert!(uninstall_hooks_file(&path).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), BROKEN_JSON);
        assert!(!backup.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_is_created_once_and_never_overwritten() {
        let dir = scratch_dir("backup-once");
        let path = dir.join("settings.json");
        let backup = dir.join("settings.json.swarmify-backup");
        fs::write(&path, THIRD_PARTY_STOP).unwrap();
        install_hooks_file(&path, EXE).unwrap();

        fs::write(&path, r#"{"changed":true}"#).unwrap();
        install_hooks_file(&path, EXE).unwrap();

        assert_eq!(fs::read_to_string(&backup).unwrap(), THIRD_PARTY_STOP);
        assert_eq!(read_json(&path)["changed"], true);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hooks_installed_in_file_reports_state() {
        let dir = scratch_dir("installed-state");
        let path = dir.join("settings.json");
        assert!(!hooks_installed_in_file(&path));

        install_hooks_file(&path, EXE).unwrap();
        assert!(hooks_installed_in_file(&path));

        uninstall_hooks_file(&path).unwrap();
        assert!(!hooks_installed_in_file(&path));

        fs::write(&path, BROKEN_JSON).unwrap();
        assert!(!hooks_installed_in_file(&path));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn commands_skip_cli_without_config_dir_and_write_nothing() {
        let tmp = TempDir::new("cli-missing");
        let home = &tmp.0;

        let report = install_in(home, EXE);
        assert_eq!(report.claude, Outcome::Skipped);
        assert_eq!(report.codex, Outcome::Skipped);
        assert!(report.messages.is_empty());
        assert!(!home.exists());
        assert!(!status_in(home).enabled);
    }

    #[test]
    fn install_into_existing_claude_dir_reports_ok_and_enabled() {
        let tmp = TempDir::new("cli-install");
        let home = &tmp.0;
        fs::create_dir_all(home.join(".claude")).unwrap();

        let report = install_in(home, EXE);
        assert_eq!(report.claude, Outcome::Ok);
        assert_eq!(report.codex, Outcome::Skipped);
        assert!(report.messages.is_empty());
        assert!(status_in(home).enabled);
    }

    #[test]
    fn install_refuse_un_chemin_avec_caracteres_speciaux() {
        let tmp = TempDir::new("cli-bad-exe");
        let home = &tmp.0;
        fs::create_dir_all(home.join(".claude")).unwrap();

        let report = install_in(home, "C:\\apps$x\\swarmify.exe");
        assert_eq!(report.claude, Outcome::Error);
        assert!(!status_in(home).enabled);
    }

    #[test]
    fn uninstall_after_install_reports_ok_and_disabled() {
        let tmp = TempDir::new("cli-uninstall");
        let home = &tmp.0;
        fs::create_dir_all(home.join(".claude")).unwrap();
        install_in(home, EXE);

        let report = uninstall_in(home);
        assert_eq!(report.claude, Outcome::Ok);
        assert_eq!(report.codex, Outcome::Skipped);
        assert!(!status_in(home).enabled);
    }

    #[test]
    fn copilot_install_status_uninstall_round_trip() {
        let tmp = TempDir::new("copilot-round-trip");
        let home = &tmp.0;
        fs::create_dir_all(home.join(".copilot")).unwrap();

        let installed = install_in(home, EXE);
        assert_eq!(installed.copilot, Outcome::Ok);
        assert!(status_in(home).enabled);
        let file = home.join(".copilot").join("hooks").join("swarmify.json");
        let json = read_json(&file);
        assert_eq!(json["version"], 1);
        assert_eq!(json["hooks"]["preToolUse"][0]["timeoutSec"], 5);

        let removed = uninstall_in(home);
        assert_eq!(removed.copilot, Outcome::Ok);
        assert!(!status_in(home).enabled);
        assert!(event_names(&read_json(&file)).is_empty());
    }

    #[test]
    fn invalid_config_reports_error_prefixed_with_cli_name() {
        let tmp = TempDir::new("cli-error");
        let home = &tmp.0;
        let codex_file = home.join(".codex").join("hooks.json");
        fs::create_dir_all(home.join(".codex")).unwrap();
        fs::write(&codex_file, BROKEN_JSON).unwrap();

        let report = install_in(home, EXE);
        assert_eq!(report.codex, Outcome::Error);
        assert_eq!(report.messages.len(), 1);
        assert!(report.messages[0].starts_with("codex: "));
        assert_eq!(fs::read_to_string(&codex_file).unwrap(), BROKEN_JSON);
    }
}
