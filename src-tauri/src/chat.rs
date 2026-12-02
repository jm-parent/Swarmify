use std::collections::HashMap;
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const TIMEOUT: Duration = Duration::from_secs(120);
const POLL: Duration = Duration::from_millis(100);
const MODEL: &str = "claude-haiku-5.5";

struct Running {
    child: Arc<Mutex<Child>>,
    cancelled: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct ChatState(Mutex<HashMap<String, Running>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChatResult {
    request_id: String,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<&'static str>,
}

impl ChatResult {
    fn success(request_id: String, text: String) -> Self {
        Self { request_id, ok: true, text: Some(text), error: None }
    }

    fn failed(request_id: String, error: &'static str) -> Self {
        Self { request_id, ok: false, text: None, error: Some(error) }
    }
}

// Classe l'échec à partir de la sortie d'erreur de Copilot CLI. Par défaut : erreur générique.
fn classify_failure(stderr: &str) -> &'static str {
    let lower = stderr.to_lowercase();
    if lower.contains("logged in") || lower.contains("login") || lower.contains("authenticat") {
        "not_logged_in"
    } else if lower.contains("quota") || lower.contains("rate limit") {
        "quota"
    } else {
        "copilot_error"
    }
}

fn read_all<R: Read>(pipe: Option<R>) -> String {
    let mut buf = String::new();
    if let Some(mut pipe) = pipe {
        let _ = pipe.read_to_string(&mut buf);
    }
    buf
}

// Arguments de Copilot CLI : aucun outil intégré, aucun serveur MCP, réponse en flux JSON.
// Forme validée par le spike S1 (quickstart.md).
fn copilot_args(prompt: &str) -> Vec<String> {
    [
        "-p",
        prompt,
        "--model",
        MODEL,
        "--no-ask-user",
        "--no-auto-update",
        "--output-format",
        "json",
        "--available-tools",
        "",
        "--disable-builtin-mcps",
        "--disable-mcp-server",
        "azure-mcp",
        "--disable-mcp-server",
        "playwright-brave",
        "--disable-mcp-server",
        "github-mcp-server",
    ]
    .iter()
    .map(|arg| arg.to_string())
    .collect()
}

// Texte du dernier message assistant du flux JSONL. Les lignes non JSON sont ignorées.
fn final_reply(stream: &str) -> Option<String> {
    stream
        .lines()
        .filter_map(|line| serde_json::from_str::<serde_json::Value>(line).ok())
        .filter(|event| event["type"] == "assistant.message")
        .filter_map(|event| event["data"]["content"].as_str().map(str::to_owned))
        .last()
}

// Dossier de travail vide, dédié aux demandes du chat : Copilot CLI n'y trouve aucun fichier du projet.
fn sandbox_dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?.join("chat-sandbox");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

// Lance Copilot CLI en mode non interactif, sans outil : seul le texte de réponse revient à l'app.
#[tauri::command]
pub fn chat_send(app: AppHandle, state: State<ChatState>, request_id: String, prompt: String) -> Result<(), String> {
    let Some(sandbox) = sandbox_dir(&app) else {
        let _ = app.emit("chat-result", ChatResult::failed(request_id, "unavailable"));
        return Ok(());
    };
    let spawned = Command::new("copilot")
        .args(copilot_args(&prompt))
        .current_dir(&sandbox)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    let mut child = match spawned {
        Ok(child) => child,
        Err(_) => {
            let _ = app.emit("chat-result", ChatResult::failed(request_id, "unavailable"));
            return Ok(());
        }
    };

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let out_reader = thread::spawn(move || read_all(stdout));
    let err_reader = thread::spawn(move || read_all(stderr));

    let child = Arc::new(Mutex::new(child));
    let cancelled = Arc::new(AtomicBool::new(false));
    state.0.lock().map_err(|e| e.to_string())?.insert(
        request_id.clone(),
        Running { child: child.clone(), cancelled: cancelled.clone() },
    );

    thread::spawn(move || {
        let started = Instant::now();
        let mut timed_out = false;
        let status = loop {
            let done = child.lock().map(|mut c| c.try_wait());
            match done {
                Ok(Ok(Some(status))) => break Some(status),
                Ok(Ok(None)) => {}
                _ => break None,
            }
            if !timed_out && started.elapsed() > TIMEOUT {
                timed_out = true;
                if let Ok(mut c) = child.lock() {
                    let _ = c.kill();
                }
            }
            thread::sleep(POLL);
        };

        let stdout = out_reader.join().unwrap_or_default();
        let stderr = err_reader.join().unwrap_or_default();
        let state = app.state::<ChatState>();
        if let Ok(mut running) = state.0.lock() {
            running.remove(&request_id);
        }

        let result = if cancelled.load(Ordering::SeqCst) {
            ChatResult::failed(request_id, "cancelled")
        } else if timed_out {
            ChatResult::failed(request_id, "timeout")
        } else {
            match status {
                Some(status) if status.success() => match final_reply(&stdout) {
                    Some(text) => ChatResult::success(request_id, text),
                    None => ChatResult::failed(request_id, "copilot_error"),
                },
                Some(_) => ChatResult::failed(request_id, classify_failure(&stderr)),
                None => ChatResult::failed(request_id, "copilot_error"),
            }
        };
        let _ = app.emit("chat-result", result);
    });

    Ok(())
}

#[tauri::command]
pub fn chat_cancel(state: State<ChatState>, request_id: String) -> Result<(), String> {
    let running = state.0.lock().map_err(|e| e.to_string())?;
    if let Some(running) = running.get(&request_id) {
        running.cancelled.store(true, Ordering::SeqCst);
        if let Ok(mut child) = running.child.lock() {
            let _ = child.kill();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{classify_failure, copilot_args, final_reply};


    #[test]
    fn classe_les_echecs_connus() {
        assert_eq!(classify_failure("You are not logged in. Run /login"), "not_logged_in");
        assert_eq!(classify_failure("quota exceeded for this month"), "quota");
        assert_eq!(classify_failure("unexpected error"), "copilot_error");
    }

    #[test]
    fn lance_sans_aucun_outil_ni_mcp() {
        let args = copilot_args("bonjour");
        let tools = args.iter().position(|a| a == "--available-tools").expect("--available-tools absent");
        assert_eq!(args[tools + 1], "");
        assert!(args.contains(&"--disable-builtin-mcps".to_string()));
        assert!(args.contains(&"github-mcp-server".to_string()));
        assert!(args.contains(&"--output-format".to_string()));
    }

    #[test]
    fn extrait_le_dernier_message_assistant_du_flux() {
        let flux = concat!(
            r#"{"type":"session.start","data":{}}"#, "\n",
            r#"{"type":"assistant.message","data":{"content":"premier"}}"#, "\n",
            r#"{"type":"assistant.message_delta","data":{"deltaContent":"x"}}"#, "\n",
            r#"{"type":"assistant.message","data":{"content":"OK"}}"#, "\n",
            r#"{"type":"result","exitCode":0}"#,
        );
        assert_eq!(final_reply(flux), Some("OK".to_string()));
    }

    #[test]
    fn flux_sans_message_assistant_donne_none() {
        assert_eq!(final_reply("{\"type\":\"result\"}\nligne non JSON"), None);
    }
}
