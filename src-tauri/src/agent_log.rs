use std::ffi::OsStr;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use tauri::{AppHandle, Manager};

use crate::reviews::is_valid_id;
use crate::workspaces;

const KEEP_BYTES: u64 = 1024 * 1024;
const REWRITE_THRESHOLD: u64 = 2 * 1024 * 1024;

// ponytail: un seul verrou pour tous les journaux, donc une écriture bloque les autres personnes. Passer à un verrou par chemin (table de Mutex) si la contention se voit.
static LOG_LOCK: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    LOG_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn io_error(path: &Path, err: std::io::Error) -> String {
    format!("{}: {err}", path.display())
}

pub fn append_capped(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let _guard = lock();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| io_error(parent, e))?;
    }
    append_locked(path, bytes, true).map(|_| ())
}

/// Ajoute à un journal existant sans le recréer : `Ok(false)` si le fichier n'existe plus.
pub fn append_existing(path: &Path, bytes: &[u8]) -> Result<bool, String> {
    let _guard = lock();
    append_locked(path, bytes, false)
}

/// L'appelant doit tenir `LOG_LOCK`.
fn append_locked(path: &Path, bytes: &[u8], create: bool) -> Result<bool, String> {
    let len = {
        let mut file = match OpenOptions::new().create(create).append(true).open(path) {
            Ok(file) => file,
            Err(e) if !create && e.kind() == ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(io_error(path, e)),
        };
        file.write_all(bytes).map_err(|e| io_error(path, e))?;
        file.metadata().map_err(|e| io_error(path, e))?.len()
    };
    if len > REWRITE_THRESHOLD {
        rewrite_tail(path, len)?;
    }
    Ok(true)
}

/// Ne garde que les `KEEP_BYTES` derniers octets de `path`, coupés en début de ligne.
/// L'appelant doit tenir `LOG_LOCK`.
fn rewrite_tail(path: &Path, len: u64) -> Result<(), String> {
    let cut = len - KEEP_BYTES;
    // On lit aussi l'octet qui précède la coupure : s'il vaut '\n', la coupure tombe déjà en début de ligne.
    let mut buf = Vec::with_capacity((len - cut + 1) as usize);
    {
        let mut file = File::open(path).map_err(|e| io_error(path, e))?;
        file.seek(SeekFrom::Start(cut - 1))
            .map_err(|e| io_error(path, e))?;
        file.read_to_end(&mut buf).map_err(|e| io_error(path, e))?;
    }
    let Some((&before_cut, after_cut)) = buf.split_first() else {
        return Ok(());
    };
    // Sans '\n' du tout, on garde la queue plutôt que de tout perdre.
    let kept = if before_cut == b'\n' {
        after_cut
    } else {
        after_cut
            .iter()
            .position(|&b| b == b'\n')
            .map_or(after_cut, |i| &after_cut[i + 1..])
    };

    let mut tmp_name = path.as_os_str().to_owned();
    tmp_name.push(".tmp");
    let tmp = PathBuf::from(tmp_name);
    fs::write(&tmp, kept).map_err(|e| io_error(&tmp, e))?;
    fs::rename(&tmp, path).map_err(|e| io_error(path, e))
}

pub fn read_log(path: &Path) -> Result<String, String> {
    let _guard = lock();
    match fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(io_error(path, e)),
    }
}

fn delete_file(path: &Path) -> Result<(), String> {
    let _guard = lock();
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io_error(path, e)),
    }
}

pub(crate) fn workspaces_root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(root.join("workspaces"))
}

fn outside_root(path: &Path) -> String {
    format!("{}: chemin hors des workspaces", path.display())
}

// Vérification lexicale : le fichier peut ne pas exister encore, donc pas de `canonicalize`. Les `..` sont refusés d'office.
fn check_inside(root: &Path, path: &Path) -> Result<(), String> {
    let escapes = path.components().any(|c| matches!(c, Component::ParentDir));
    if escapes || !path.starts_with(root) {
        return Err(outside_root(path));
    }
    Ok(())
}

fn check_person_file(path: &Path) -> Result<(), String> {
    let stem = path.file_stem().and_then(OsStr::to_str).unwrap_or("");
    if is_valid_id(stem) {
        Ok(())
    } else {
        Err(format!("{}: identifiant de personne invalide", path.display()))
    }
}

pub(crate) fn check_log_path(root: &Path, path: &Path) -> Result<(), String> {
    check_inside(root, path)?;
    check_person_file(path)
}

fn check_delete_target(root: &Path, path: &Path) -> Result<(), String> {
    check_log_path(root, path)?;
    let rel = path.strip_prefix(root).map_err(|_| outside_root(path))?;
    let segments: Vec<Option<&str>> = rel.iter().map(OsStr::to_str).collect();
    let ext = path.extension().and_then(OsStr::to_str);
    let allowed = match segments.as_slice() {
        [Some(ws), Some("logs"), Some(_)] => workspaces::valid_id(ws).is_ok() && ext == Some("log"),
        [Some(ws), Some("status"), Some(_)] => workspaces::valid_id(ws).is_ok() && ext == Some("md"),
        _ => false,
    };
    if allowed {
        Ok(())
    } else {
        Err(format!(
            "{}: suppression limitée aux journaux et statuts d'un workspace",
            path.display()
        ))
    }
}

#[tauri::command]
pub fn append_agent_log(app: AppHandle, path: PathBuf, text: String) -> Result<(), String> {
    check_log_path(&workspaces_root(&app)?, &path)?;
    append_capped(&path, text.as_bytes())
}

#[tauri::command]
pub fn read_agent_log(app: AppHandle, path: PathBuf) -> Result<String, String> {
    check_log_path(&workspaces_root(&app)?, &path)?;
    read_log(&path)
}

#[tauri::command]
pub fn delete_agent_log(app: AppHandle, path: PathBuf) -> Result<(), String> {
    check_delete_target(&workspaces_root(&app)?, &path)?;
    delete_file(&path)
}

// Ne crée ni le dossier ni le fichier : append_capped s'en charge à la première écriture.
fn log_path_for(root: &Path, workspace_id: &str, person_id: &str) -> Result<PathBuf, String> {
    workspaces::valid_id(workspace_id)?;
    if !is_valid_id(person_id) {
        return Err(format!("identifiant de personne invalide : « {person_id} »"));
    }
    let path = root
        .join(workspace_id)
        .join("logs")
        .join(format!("{person_id}.log"));
    check_log_path(root, &path)?;
    Ok(path)
}

#[tauri::command]
pub fn agent_log_path(
    app: AppHandle,
    workspace_id: String,
    person_id: String,
) -> Result<String, String> {
    let path = log_path_for(&workspaces_root(&app)?, &workspace_id, &person_id)?;
    path.into_os_string()
        .into_string()
        .map_err(|_| "chemin du journal non UTF-8".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("swarmify-agent-log-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn append_below_threshold_keeps_every_byte_and_creates_parent() {
        let dir = scratch_dir("below");
        let path = dir.join("logs").join("person.log");

        append_capped(&path, b"\x1b[31mhello\x1b[0m\r\n").unwrap();
        append_capped(&path, b"second\n").unwrap();

        assert_eq!(
            fs::read(&path).unwrap(),
            b"\x1b[31mhello\x1b[0m\r\nsecond\n"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn append_above_threshold_keeps_newest_full_lines() {
        let dir = scratch_dir("above");
        let path = dir.join("person.log");
        // Lignes de 100 octets, numérotées : la dernière est la plus récente.
        let input: String = (0..31_000)
            .map(|i| format!("{i:08} {}\n", "x".repeat(90)))
            .collect();
        assert!(input.len() as u64 > REWRITE_THRESHOLD);

        append_capped(&path, input.as_bytes()).unwrap();

        let kept = fs::read(&path).unwrap();
        assert!((KEEP_BYTES - 100..=KEEP_BYTES).contains(&(kept.len() as u64)));
        assert!(input.as_bytes().ends_with(&kept));
        let text = String::from_utf8(kept).unwrap();
        let first_line = text.split_inclusive('\n').next().unwrap();
        assert_eq!(
            first_line.len(),
            100,
            "la première ligne doit être complète"
        );
        assert!(text.ends_with(&format!("{}\n", input.lines().last().unwrap())));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn append_between_keep_and_rewrite_thresholds_keeps_file_intact() {
        let dir = scratch_dir("between");
        let path = dir.join("person.log");
        let input = format!("{}\n", "x".repeat(99)).repeat(15_000);
        assert!(input.len() as u64 > KEEP_BYTES);
        assert!(input.len() as u64 <= REWRITE_THRESHOLD);

        append_capped(&path, input.as_bytes()).unwrap();

        assert_eq!(fs::read(&path).unwrap(), input.as_bytes());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn append_existing_appends_to_existing_file() {
        let dir = scratch_dir("existing");
        let path = dir.join("person.log");
        append_capped(&path, b"first\n").unwrap();

        assert!(append_existing(&path, b"second\n").unwrap());

        assert_eq!(fs::read(&path).unwrap(), b"first\nsecond\n");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn append_existing_does_not_recreate_deleted_log() {
        let dir = scratch_dir("retired");
        let path = dir.join("person.log");
        append_capped(&path, b"first\n").unwrap();
        delete_file(&path).unwrap();

        assert!(!append_existing(&path, b"late\n").unwrap());

        assert!(!path.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_log_returns_empty_string_for_missing_file() {
        let dir = scratch_dir("missing");
        assert_eq!(read_log(&dir.join("absent.log")).unwrap(), "");
    }

    const WS: &str = "3f2a9c1e-0000-4000-8000-000000000001";

    #[test]
    fn person_stem_must_pass_is_valid_id() {
        let root = Path::new("/data/workspaces");
        let logs = root.join(WS).join("logs");
        assert!(check_log_path(root, &logs.join("leo-1.log")).is_ok());
        assert!(check_log_path(root, &logs.join("Léo.log")).is_err());
        assert!(check_log_path(root, &logs.join("a.b.log")).is_err());
    }

    #[test]
    fn paths_escaping_workspaces_root_are_rejected() {
        let root = Path::new("/data/workspaces");
        assert!(check_log_path(root, &root.join(WS).join("..").join("..").join("x.log")).is_err());
        assert!(check_log_path(root, Path::new("/data/workspaces-evil/x.log")).is_err());
        assert!(check_log_path(root, Path::new("/data/other/x.log")).is_err());
    }

    #[test]
    fn delete_only_targets_log_and_status_files() {
        let root = Path::new("/data/workspaces");
        assert!(check_delete_target(root, &root.join(WS).join("logs").join("leo.log")).is_ok());
        assert!(check_delete_target(root, &root.join(WS).join("status").join("leo.md")).is_ok());
        assert!(check_delete_target(root, &root.join(WS).join("briefs").join("leo.md")).is_err());
        assert!(check_delete_target(root, &root.join(WS).join("logs").join("leo.md")).is_err());
    }

    #[test]
    fn delete_of_missing_file_succeeds() {
        assert!(delete_file(Path::new("absent-dir/absent.log")).is_ok());
    }

    #[test]
    fn log_path_for_is_accepted_by_tee_check_and_rejects_bad_ids() {
        let root = Path::new("/data/workspaces");
        let path = log_path_for(root, WS, "leo-1").unwrap();
        assert_eq!(path, root.join(WS).join("logs").join("leo-1.log"));
        assert!(check_log_path(root, &path).is_ok());
        assert!(log_path_for(root, "../../etc", "leo-1").is_err());
        assert!(log_path_for(root, WS, "../leo").is_err());
        assert!(log_path_for(root, WS, "Léo").is_err());
    }
}
