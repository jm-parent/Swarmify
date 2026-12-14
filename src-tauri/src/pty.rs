use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::os::windows::process::CommandExt;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::agent_log::{append_capped, append_existing, check_log_path, workspaces_root};

// Regroupe la sortie PTY pour éviter un événement par lecture (~60 Hz max).
const FLUSH_INTERVAL: Duration = Duration::from_millis(16);
static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

struct Session {
    token: u64,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct PtyState(Mutex<HashMap<String, Session>>);

#[derive(Clone, Serialize)]
struct OutputEvent {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
struct ExitEvent {
    id: String,
    code: Option<u32>,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn kill_session(map: &mut HashMap<String, Session>, id: &str) {
    if let Some(mut session) = map.remove(id) {
        let _ = session.killer.kill();
    }
}

// Le dossier des signaux est fixé par Rust : le webview ne fournit jamais de chemin disque.
fn with_hooks_dir(mut env: HashMap<String, String>, hooks_dir: &Path) -> HashMap<String, String> {
    env.insert("SWARMIFY_HOOKS_DIR".into(), hooks_dir.to_string_lossy().into_owned());
    env
}

// Un chemin de journal refusé (hors des workspaces, identifiant invalide) désactive le tee sans erreur.
fn tee_target(root: &Path, log_path: Option<&str>) -> Option<PathBuf> {
    let path = PathBuf::from(log_path?);
    check_log_path(root, &path).ok().map(|()| path)
}

#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<PtyState>,
    hooks: State<crate::hooks::HooksState>,
    id: String,
    file: String,
    args: Vec<String>,
    cwd: String,
    cols: u16,
    rows: u16,
    env: HashMap<String, String>,
    log_path: Option<String>,
) -> Result<(), String> {
    let tee = workspaces_root(&app)
        .ok()
        .and_then(|root| tee_target(&root, log_path.as_deref()));

    {
        let mut map = state.0.lock().map_err(err)?;
        kill_session(&mut map, &id);
    }

    let pair = native_pty_system()
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(err)?;

    let mut cmd = CommandBuilder::new(file);
    cmd.args(args);
    for (key, value) in with_hooks_dir(env, &hooks.dir) {
        cmd.env(key, value);
    }
    let cwd = if cwd.is_empty() {
        std::env::var("USERPROFILE").unwrap_or_default()
    } else {
        cwd
    };
    if !cwd.is_empty() {
        cmd.cwd(cwd);
    }

    let mut child = pair.slave.spawn_command(cmd).map_err(err)?;
    let killer = child.clone_killer();
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(err)?;
    let writer = pair.master.take_writer().map_err(err)?;

    let token = NEXT_TOKEN.fetch_add(1, Ordering::SeqCst);
    state.0.lock().map_err(err)?.insert(
        id.clone(),
        Session { token, master: pair.master, writer, killer },
    );

    let buffer: Arc<Mutex<Vec<u8>>> = Arc::new(Mutex::new(Vec::new()));
    let done = Arc::new(AtomicBool::new(false));

    let emitter: JoinHandle<()> = {
        let (app, id, buffer, done, mut tee) = (app.clone(), id.clone(), buffer.clone(), done.clone(), tee);
        thread::spawn(move || {
            // Le fichier n'est créé qu'à la première écriture ; s'il disparaît ensuite (journal retiré), le tee s'arrête.
            let mut started = false;
            loop {
                thread::sleep(FLUSH_INTERVAL);
                let chunk = std::mem::take(&mut *buffer.lock().unwrap_or_else(PoisonError::into_inner));
                if !chunk.is_empty() {
                    let _ = app.emit("pty-output", OutputEvent { id: id.clone(), data: STANDARD.encode(&chunk) });
                    // Écrit après l'émission pour ne pas retarder l'affichage ; octets bruts, sans base64.
                    if let Some(path) = &tee {
                        let written = if started {
                            append_existing(path, &chunk)
                        } else {
                            append_capped(path, &chunk).map(|()| true)
                        };
                        match written {
                            Ok(true) => started = true,
                            Ok(false) => tee = None,
                            Err(e) => eprintln!("journal agent: {e}"),
                        }
                    }
                }
                if done.load(Ordering::SeqCst) && buffer.lock().unwrap_or_else(PoisonError::into_inner).is_empty() {
                    break;
                }
            }
        })
    };

    let reader_thread: JoinHandle<()> = {
        let (buffer, done) = (buffer.clone(), done.clone());
        thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            loop {
                match reader.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => buffer.lock().unwrap_or_else(PoisonError::into_inner).extend_from_slice(&chunk[..n]),
                }
            }
            done.store(true, Ordering::SeqCst);
        })
    };

    // Attend la fin du shell, libère le PTY (EOF côté lecteur), puis signale la sortie.
    thread::spawn(move || {
        let code = child.wait().ok().map(|status| status.exit_code());
        let removed = {
            let state = app.state::<PtyState>();
            let mut map = match state.0.lock() {
                Ok(map) => map,
                Err(_) => return,
            };
            match map.get(&id) {
                Some(s) if s.token == token => map.remove(&id),
                _ => None,
            }
        };
        drop(removed);
        let _ = reader_thread.join();
        let _ = emitter.join();
        let _ = app.emit("pty-exit", ExitEvent { id, code });
    });

    Ok(())
}

#[tauri::command]
pub fn pty_write(state: State<PtyState>, id: String, data: String) -> Result<(), String> {
    let mut map = state.0.lock().map_err(err)?;
    let session = map.get_mut(&id).ok_or("Session terminale introuvable")?;
    session.writer.write_all(data.as_bytes()).map_err(err)?;
    session.writer.flush().map_err(err)
}

#[tauri::command]
pub fn pty_resize(state: State<PtyState>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let map = state.0.lock().map_err(err)?;
    let session = map.get(&id).ok_or("Session terminale introuvable")?;
    session
        .master
        .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(err)
}

#[tauri::command]
pub fn pty_kill(state: State<PtyState>, id: String) -> Result<(), String> {
    let mut map = state.0.lock().map_err(err)?;
    kill_session(&mut map, &id);
    Ok(())
}

// Indique pour chaque binaire s'il est accessible dans le PATH et sa version.
// `cmd /C` résout les shims .cmd installés par npm, que Command::new ne trouve pas seul.
#[derive(serde::Serialize)]
pub struct CliStatus {
    installed: bool,
    version: Option<String>,
}

// Le nom est passé à cmd.exe : on refuse tout caractère spécial avant d'exécuter quoi que ce soit.
fn is_valid_cli_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

#[tauri::command]
pub fn detect_clis(names: Vec<String>) -> HashMap<String, CliStatus> {
    names
        .into_iter()
        .map(|name| {
            if !is_valid_cli_name(&name) {
                return (name, CliStatus { installed: false, version: None });
            }
            let found = std::process::Command::new("where.exe")
                .arg(&name)
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map(|out| out.status.success())
                .unwrap_or(false);
            let version = found.then(|| {
                std::process::Command::new("cmd.exe")
                    .args(["/C", &name, "--version"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .output()
                    .ok()
                    .and_then(|out| String::from_utf8_lossy(&out.stdout).lines().next().map(|l| l.trim().to_string()))
                    .filter(|l| !l.is_empty())
            });
            (name, CliStatus { installed: found, version: version.flatten() })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Instant;

    #[test]
    fn detect_clis_refuse_les_noms_hors_format() {
        assert!(is_valid_cli_name("claude"));
        assert!(is_valid_cli_name("my-cli.v2_x"));
        assert!(!is_valid_cli_name(""));
        assert!(!is_valid_cli_name(&"a".repeat(65)));
        assert!(!is_valid_cli_name("x&calc"));
        assert!(!is_valid_cli_name("a b"));
        let status = detect_clis(vec!["x&calc".to_string()]);
        assert!(!status["x&calc"].installed);
        assert!(status["x&calc"].version.is_none());
    }

    // Vérifie le chemin ConPTY réel : spawn, lecture de la sortie, fin du processus.
    // Chaque attente a un délai maximal pour échouer au lieu de bloquer.
    #[test]
    fn conpty_lit_la_sortie_du_shell() {
        let pair = native_pty_system()
            .openpty(PtySize { rows: 24, cols: 120, pixel_width: 0, pixel_height: 0 })
            .unwrap();
        let mut cmd = CommandBuilder::new("cmd.exe");
        cmd.args(["/c", "echo conpty-ok"]);
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().unwrap();
        let (tx, rx) = mpsc::channel::<Vec<u8>>();
        thread::spawn(move || {
            let mut chunk = [0u8; 1024];
            loop {
                match reader.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if tx.send(chunk[..n].to_vec()).is_err() {
                            break;
                        }
                    }
                }
            }
        });

        let mut writer = pair.master.take_writer().unwrap();
        let mut output = Vec::new();
        let mut answered_cursor_query = false;
        let deadline = Instant::now() + Duration::from_secs(15);
        let status = loop {
            while let Ok(bytes) = rx.try_recv() {
                output.extend_from_slice(&bytes);
            }
            // ConPTY attend la réponse à ESC[6n avant de lancer le programme (comme xterm.js).
            if !answered_cursor_query && output.windows(4).any(|w| w == b"\x1b[6n") {
                writer.write_all(b"\x1b[1;1R").unwrap();
                answered_cursor_query = true;
            }
            if let Some(status) = child.try_wait().unwrap() {
                break status;
            }
            assert!(Instant::now() < deadline, "le shell ne s'est pas terminé (sortie: {:?})", String::from_utf8_lossy(&output));
            thread::sleep(Duration::from_millis(20));
        };

        drop(pair.master);
        while let Ok(bytes) = rx.recv_timeout(Duration::from_secs(5)) {
            output.extend_from_slice(&bytes);
        }

        assert!(String::from_utf8_lossy(&output).contains("conpty-ok"));
        assert_eq!(status.exit_code(), 0);
    }

    // Le dossier fourni par le webview est remplacé ; la carte et les autres variables sont conservées.
    #[test]
    fn hooks_dir_vient_de_rust_et_ecrase_la_valeur_du_webview() {
        let env = HashMap::from([
            ("SWARMIFY_CARD_ID".to_string(), "carte-1".to_string()),
            ("SWARMIFY_HOOKS_DIR".to_string(), "C:\\evil".to_string()),
        ]);
        let env = with_hooks_dir(env, Path::new("C:\\data\\hooks"));
        assert_eq!(env.get("SWARMIFY_HOOKS_DIR").map(String::as_str), Some("C:\\data\\hooks"));
        assert_eq!(env.get("SWARMIFY_CARD_ID").map(String::as_str), Some("carte-1"));
        assert_eq!(env.len(), 2);
    }

    // Seul un chemin sous workspaces/<id>/logs/<personne>.log active le tee ; tout autre chemin le désactive sans erreur.
    #[test]
    fn tee_n_accepte_que_les_chemins_de_journal_valides() {
        let root = Path::new("/data/workspaces");
        let ok = root.join("3f2a9c1e-0000-4000-8000-000000000001").join("logs").join("leo-1.log");
        assert_eq!(tee_target(root, ok.to_str()), Some(ok.clone()));
        assert_eq!(tee_target(root, None), None);
        assert_eq!(tee_target(root, Some("/data/other/leo-1.log")), None);
        assert_eq!(tee_target(root, Some("/data/workspaces/ws/logs/../../../secret.log")), None);
        assert_eq!(tee_target(root, Some("/data/workspaces/ws/logs/Léo.log")), None);
    }
}
