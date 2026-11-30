//! Supervision hooks: receives CLI hook events for the supervision status feature.

use std::fs;
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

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
    if let Err(err) = write_signal(Path::new(&hooks_dir), &card_id, &event, state, now_ms()) {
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
    let body = serde_json::json!({ "event": event, "state": state, "at": at_ms }).to_string();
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

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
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

#[cfg(test)]
mod tests {
    use super::{map_event, resolve_event, signal_for, write_signal};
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
        write_signal(&dir, "card-1", &event, state, 1234).unwrap();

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
        write_signal(&dir, "card-2", &event, state, 5678).unwrap();

        let body = read_json(&dir.join("card-2.json"));
        assert_eq!(body["event"], "PermissionRequest");
        assert_eq!(body["state"], "waiting");
        assert_eq!(body["at"], 5678);
    }

    #[test]
    fn ignored_notification_yields_no_signal() {
        let tmp = TempDir::new("ignored");
        let dir = tmp.hooks_dir();
        let stdin = r#"{"hook_event_name":"Notification","notification_type":"idle_prompt"}"#;
        assert_eq!(signal_for("Notification", stdin), None);
        assert!(!dir.join("card-3.json").exists());
    }

    #[test]
    fn invalid_card_id_writes_nothing() {
        let tmp = TempDir::new("bad-id");
        let dir = tmp.hooks_dir();
        for id in ["", "../escape", "a/b", "a.b", "card 1"] {
            assert!(
                write_signal(&dir, id, "Stop", "idle", 1).is_err(),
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
        write_signal(&dir, "card-1", "UserPromptSubmit", "running", 1).unwrap();
        write_signal(&dir, "card-1", "Stop", "idle", 2).unwrap();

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
}
