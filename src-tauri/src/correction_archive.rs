use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fs;
use std::path::{Component, Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::persistence::Db;
use crate::review_correction::{
    correction_lock_key, read_correction, with_pr_lock, CorrectionLocks, CorrectionState,
    PR_LOCK_TIMEOUT,
};
use crate::review_dispatch::path_str;
use crate::reviews::review_dir;

const ARCHIVE_DIR_KEY: &str = "archive_dir";
const DEFAULT_ARCHIVE_DIRNAME: &str = "swarmify-archive";

pub(crate) fn resolve_archive_dir(
    conn: &rusqlite::Connection,
    desktop_dir: &Path,
) -> Result<PathBuf, String> {
    let stored = match conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        [ARCHIVE_DIR_KEY],
        |row| row.get::<_, Option<String>>(0),
    ) {
        Ok(value) => value,
        Err(rusqlite::Error::QueryReturnedNoRows) => None,
        Err(e) => return Err(e.to_string()),
    };
    match stored {
        Some(value) if !value.trim().is_empty() => Ok(PathBuf::from(value)),
        _ => Ok(desktop_dir.join(DEFAULT_ARCHIVE_DIRNAME)),
    }
}

pub(crate) fn archive_in(source: &Path, archive_root: &Path) -> Result<PathBuf, String> {
    let name = source
        .file_name()
        .ok_or_else(|| format!("nom du dossier source invalide : {}", source.display()))?;
    let target = archive_root.join(name);
    fs::create_dir(&target).map_err(|e| {
        if e.kind() == std::io::ErrorKind::AlreadyExists {
            "Un dossier du même nom existe déjà dans l'archive.".to_string()
        } else {
            format!(
                "Déplacement impossible : création de la cible {} impossible : {e}.",
                target.display()
            )
        }
    })?;

    let copy_and_verify = copy_tree(source, &target).and_then(|()| {
        let expected = list_files(source)?;
        let actual = list_files(&target)?;
        if expected == actual {
            Ok(())
        } else {
            Err("la copie ne correspond pas à la source (fichiers ou tailles différents)".to_string())
        }
    });
    if let Err(e) = copy_and_verify {
        let detail = match fs::remove_dir_all(&target) {
            Ok(()) => e,
            Err(cleanup) => format!(
                "{e} ; suppression de la cible incomplète {} impossible : {cleanup}",
                target.display()
            ),
        };
        return Err(format!("Déplacement impossible : {detail}."));
    }

    fs::remove_dir_all(source).map_err(|e| {
        format!(
            "Déplacement impossible : archivage copié dans {} mais suppression de la source {} impossible : {e}.",
            target.display(),
            source.display()
        )
    })?;
    Ok(target)
}

fn copy_tree(source: &Path, target: &Path) -> Result<(), String> {
    for entry in read_entries(source)? {
        let from = entry.path();
        let to = target.join(entry.file_name());
        if entry_is_dir(&entry, &from)? {
            fs::create_dir(&to)
                .map_err(|e| format!("création de {} impossible : {e}", to.display()))?;
            copy_tree(&from, &to)?;
        } else {
            fs::copy(&from, &to)
                .map_err(|e| format!("copie de {} impossible : {e}", from.display()))?;
        }
    }
    Ok(())
}

fn list_files(root: &Path) -> Result<BTreeMap<PathBuf, u64>, String> {
    fn walk(root: &Path, dir: &Path, out: &mut BTreeMap<PathBuf, u64>) -> Result<(), String> {
        for entry in read_entries(dir)? {
            let path = entry.path();
            if entry_is_dir(&entry, &path)? {
                walk(root, &path, out)?;
            } else {
                let size = entry
                    .metadata()
                    .map_err(|e| format!("lecture de {} impossible : {e}", path.display()))?
                    .len();
                let relative = path
                    .strip_prefix(root)
                    .map_err(|e| e.to_string())?
                    .to_path_buf();
                out.insert(relative, size);
            }
        }
        Ok(())
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out)?;
    Ok(out)
}

fn read_entries(dir: &Path) -> Result<Vec<fs::DirEntry>, String> {
    fs::read_dir(dir)
        .map_err(|e| format!("lecture de {} impossible : {e}", dir.display()))?
        .map(|entry| entry.map_err(|e| format!("lecture de {} impossible : {e}", dir.display())))
        .collect()
}

fn entry_is_dir(entry: &fs::DirEntry, path: &Path) -> Result<bool, String> {
    entry
        .file_type()
        .map(|t| t.is_dir())
        .map_err(|e| format!("type de {} illisible : {e}", path.display()))
}

pub(crate) fn ensure_archivable(state: Option<CorrectionState>) -> Result<(), String> {
    match state {
        Some(CorrectionState::Done | CorrectionState::Stopped | CorrectionState::Interrupted) => {
            Ok(())
        }
        Some(CorrectionState::Pending | CorrectionState::Running | CorrectionState::Alert)
        | None => Err("Action en cours : arrêtez-la d'abord.".to_string()),
    }
}

pub(crate) fn validate_archive_dir(path: &str, app_data_dir: &Path) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    let target = PathBuf::from(trimmed);
    if trimmed.is_empty() || !target.is_absolute() {
        return Err("Dossier d'archive invalide : le chemin doit être absolu.".to_string());
    }
    if is_under(&target, app_data_dir) {
        return Err(
            "Dossier d'archive invalide : il ne peut pas être dans les données de Swarmify."
                .to_string(),
        );
    }
    let unwritable = || {
        "Dossier d'archive invalide : impossible de créer ou d'écrire dans ce dossier.".to_string()
    };
    fs::create_dir_all(&target).map_err(|_| unwritable())?;
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    let probe = target.join(format!(
        ".swarmify-write-probe-{}-{nonce}",
        std::process::id()
    ));
    fs::write(&probe, b"ok").map_err(|_| unwritable())?;
    fs::remove_file(&probe).map_err(|_| unwritable())?;
    Ok(target)
}

fn is_under(path: &Path, base: &Path) -> bool {
    let path_parts = comparable_parts(&resolve_for_comparison(path));
    let base_parts = comparable_parts(&resolve_for_comparison(base));
    path_parts.starts_with(&base_parts)
}

fn resolve_for_comparison(path: &Path) -> PathBuf {
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            other => normalized.push(other),
        }
    }
    let mut missing = Vec::new();
    let mut current = normalized.as_path();
    loop {
        if let Ok(canonical) = fs::canonicalize(current) {
            return missing
                .iter()
                .rev()
                .fold(canonical, |acc, part: &&OsStr| acc.join(part));
        }
        match (current.parent(), current.file_name()) {
            (Some(parent), Some(name)) => {
                missing.push(name);
                current = parent;
            }
            _ => return normalized,
        }
    }
}

fn comparable_parts(path: &Path) -> Vec<String> {
    path.components()
        .map(|c| {
            let text = c.as_os_str().to_string_lossy();
            if cfg!(windows) {
                text.to_lowercase()
            } else {
                text.into_owned()
            }
        })
        .collect()
}

#[tauri::command]
pub async fn archive_correction(
    app: AppHandle,
    workspace_id: String,
    review_id: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = review_dir(&app, &workspace_id, &review_id)?;
        let key = correction_lock_key(&dir, &workspace_id, &review_id);
        let locks = app.state::<CorrectionLocks>();
        let db = app.state::<Db>();
        let archived = with_pr_lock(&locks, &key, PR_LOCK_TIMEOUT, || -> Result<PathBuf, String> {
            let state = read_correction(app.clone(), workspace_id.clone(), review_id.clone())?
                .map(|record| record.state);
            ensure_archivable(state)?;
            let desktop_dir = app.path().desktop_dir().map_err(|e| e.to_string())?;
            let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
            let archive_root = {
                let conn = db.0.lock().map_err(|e| e.to_string())?;
                resolve_archive_dir(&conn, &desktop_dir)?
            };
            let archive_root = validate_archive_dir(path_str(&archive_root)?, &app_data_dir)?;
            archive_in(&dir, &archive_root)
        })??;
        let absolute = std::path::absolute(&archived).map_err(|e| e.to_string())?;
        Ok(path_str(&absolute)?.to_string())
    })
    .await
    .map_err(|err| err.to_string())?
}

pub(crate) fn get_archive_in(
    conn: &rusqlite::Connection,
    desktop_dir: &Path,
) -> Result<String, String> {
    let dir = resolve_archive_dir(conn, desktop_dir)?;
    Ok(path_str(&dir)?.to_string())
}

pub(crate) fn set_archive_in(
    conn: &rusqlite::Connection,
    path: &str,
    app_data_dir: &Path,
    desktop_dir: &Path,
) -> Result<String, String> {
    if path.trim().is_empty() {
        conn.execute("DELETE FROM app_settings WHERE key = ?1", [ARCHIVE_DIR_KEY])
            .map_err(|e| e.to_string())?;
        return get_archive_in(conn, desktop_dir);
    }
    let validated = validate_archive_dir(path, app_data_dir)?;
    let value = path_str(&validated)?;
    conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?1, ?2)",
        [ARCHIVE_DIR_KEY, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(value.to_string())
}

#[tauri::command]
pub async fn get_archive_dir(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let desktop_dir = app.path().desktop_dir().map_err(|e| e.to_string())?;
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        get_archive_in(&conn, &desktop_dir)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
pub async fn set_archive_dir(app: AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let desktop_dir = app.path().desktop_dir().map_err(|e| e.to_string())?;
        let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        set_archive_in(&conn, &path, &app_data_dir, &desktop_dir)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{archive_in, ensure_archivable, get_archive_in, set_archive_in, validate_archive_dir};
    use crate::review_correction::CorrectionState;
    use crate::workspaces::test_support::memory_db;
    use std::collections::BTreeMap;
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    const ACTION_EN_COURS: &str = "Action en cours : arrêtez-la d'abord.";

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let n = COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "swarmify-archive-{}-{n}-{name}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).expect("création du dossier temporaire");
            TempDir(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn build_review_dir(parent: &Path) -> PathBuf {
        let source = parent.join("review-1");
        fs::create_dir_all(source.join("sub")).expect("création du dossier de revue");
        fs::write(source.join("review.json"), r#"{"review":true}"#).expect("écriture review.json");
        fs::write(source.join("correction.json"), r#"{"correction":"corrige le bug"}"#)
            .expect("écriture correction.json");
        fs::write(source.join("sub").join("notes.txt"), "notes").expect("écriture notes.txt");
        source
    }

    fn tree_sizes(root: &Path) -> BTreeMap<PathBuf, u64> {
        fn walk(dir: &Path, base: &Path, out: &mut BTreeMap<PathBuf, u64>) {
            for entry in fs::read_dir(dir).expect("lecture du dossier") {
                let path = entry.expect("entrée de dossier").path();
                if path.is_dir() {
                    walk(&path, base, out);
                } else {
                    let size = fs::metadata(&path).expect("métadonnées du fichier").len();
                    let relative = path.strip_prefix(base).expect("chemin relatif").to_path_buf();
                    out.insert(relative, size);
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(root, root, &mut out);
        out
    }

    #[test]
    fn archive_in_deplace_le_dossier_entier() {
        let tmp = TempDir::new("move");
        let source = build_review_dir(tmp.path());
        let archive_root = tmp.path().join("archive");
        fs::create_dir_all(&archive_root).expect("création de la racine d'archive");
        let sizes_before = tree_sizes(&source);

        let target = archive_in(&source, &archive_root).expect("archive_in doit réussir");

        assert!(!source.exists(), "la source doit avoir disparu");
        assert!(target.is_dir(), "la cible doit exister");
        assert_eq!(tree_sizes(&target), sizes_before);
    }

    #[test]
    fn archive_in_refuse_une_cible_existante_sans_la_modifier() {
        let tmp = TempDir::new("exists");
        let source = build_review_dir(tmp.path());
        let archive_root = tmp.path().join("archive");
        let target = archive_root.join("review-1");
        fs::create_dir_all(&target).expect("création de la cible existante");
        fs::write(target.join("sentinelle.txt"), "garde").expect("écriture de la sentinelle");
        let sizes_before = tree_sizes(&source);

        assert!(archive_in(&source, &archive_root).is_err());

        assert_eq!(tree_sizes(&source), sizes_before, "la source doit rester intacte");
        let entries: Vec<_> = fs::read_dir(&target)
            .expect("lecture de la cible")
            .map(|e| e.expect("entrée de cible").file_name())
            .collect();
        assert_eq!(entries, vec!["sentinelle.txt"]);
        assert_eq!(
            fs::read_to_string(target.join("sentinelle.txt")).expect("lecture de la sentinelle"),
            "garde"
        );
    }

    #[test]
    fn archive_in_message_cible_existante_conforme_au_contrat() {
        let tmp = TempDir::new("exists-message");
        let source = build_review_dir(tmp.path());
        let archive_root = tmp.path().join("archive");
        fs::create_dir_all(archive_root.join("review-1")).expect("création de la cible existante");

        assert_eq!(
            archive_in(&source, &archive_root).expect_err("la cible existante doit être refusée"),
            "Un dossier du même nom existe déjà dans l'archive."
        );
    }

    #[test]
    fn archive_in_refuse_si_la_racine_nest_pas_un_dossier() {
        // Racine d'archive qui est un fichier : create_dir de la cible échoue avant toute copie.
        let tmp = TempDir::new("copy-fail");
        let source = build_review_dir(tmp.path());
        let archive_root = tmp.path().join("archive-is-a-file");
        fs::write(&archive_root, "pas un dossier").expect("écriture de la racine factice");
        let sizes_before = tree_sizes(&source);

        assert!(archive_in(&source, &archive_root).is_err());

        assert_eq!(tree_sizes(&source), sizes_before, "la source doit rester intacte");
        assert!(!archive_root.join("review-1").exists(), "aucune cible ne doit être créée");
        assert_eq!(
            fs::read_to_string(&archive_root).expect("lecture de la racine factice"),
            "pas un dossier"
        );
    }

    #[cfg(windows)]
    #[test]
    fn archive_in_echec_de_copie_supprime_la_cible_creee() {
        use std::os::windows::fs::OpenOptionsExt;

        let tmp = TempDir::new("copy-locked");
        let source = build_review_dir(tmp.path());
        let archive_root = tmp.path().join("archive");
        fs::create_dir_all(&archive_root).expect("création de la racine d'archive");
        let sizes_before = tree_sizes(&source);
        // share_mode(0) refuse toute autre ouverture de correction.json : la copie échoue après create_dir.
        let lock = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(source.join("correction.json"))
            .expect("verrou du fichier source");

        let result = archive_in(&source, &archive_root);
        drop(lock);

        assert!(result.is_err(), "la copie verrouillée doit échouer");
        assert_eq!(tree_sizes(&source), sizes_before, "la source doit rester intacte");
        let name = source.file_name().expect("nom du dossier source");
        assert!(!archive_root.join(name).exists(), "la cible créée doit être supprimée");
    }

    #[test]
    fn archive_in_garde_le_nom_du_dossier_source() {
        let tmp = TempDir::new("name");
        let source = build_review_dir(tmp.path());
        let archive_root = tmp.path().join("archive");
        fs::create_dir_all(&archive_root).expect("création de la racine d'archive");

        let target = archive_in(&source, &archive_root).expect("archive_in doit réussir");

        assert_eq!(
            target,
            archive_root.join(source.file_name().expect("nom du dossier source"))
        );
    }

    #[test]
    fn ensure_archivable_refuse_une_correction_en_cours() {
        for state in [
            CorrectionState::Pending,
            CorrectionState::Running,
            CorrectionState::Alert,
        ] {
            assert_eq!(
                ensure_archivable(Some(state))
                    .expect_err("une correction en cours doit être refusée"),
                ACTION_EN_COURS
            );
        }
    }

    #[test]
    fn ensure_archivable_refuse_sans_enregistrement() {
        assert_eq!(
            ensure_archivable(None).expect_err("une correction absente doit être refusée"),
            ACTION_EN_COURS
        );
    }

    #[test]
    fn ensure_archivable_accepte_une_correction_terminee_ou_arretee() {
        for state in [
            CorrectionState::Done,
            CorrectionState::Stopped,
            CorrectionState::Interrupted,
        ] {
            assert_eq!(ensure_archivable(Some(state)), Ok(()));
        }
    }

    #[test]
    fn validate_archive_dir_refuse_un_chemin_relatif() {
        let tmp = TempDir::new("validate-relative");
        let app_data = tmp.path().join("app-data");

        assert_eq!(
            validate_archive_dir("swarmify-archive", &app_data)
                .expect_err("un chemin relatif doit être refusé"),
            "Dossier d'archive invalide : le chemin doit être absolu."
        );
    }

    #[test]
    fn validate_archive_dir_refuse_un_chemin_dans_app_data_dir() {
        let tmp = TempDir::new("validate-inside");
        let app_data = tmp.path().join("app-data");
        let inside = app_data.join("archives");

        assert_eq!(
            validate_archive_dir(&inside.display().to_string(), &app_data)
                .expect_err("un chemin dans app_data_dir doit être refusé"),
            "Dossier d'archive invalide : il ne peut pas être dans les données de Swarmify."
        );
    }

    #[test]
    fn validate_archive_dir_accepte_un_dossier_absolu_hors_app_data_dir() {
        let app_tmp = TempDir::new("validate-app-data");
        let app_data = app_tmp.path().to_path_buf();
        let external = TempDir::new("validate-external");
        let archive = external.path().join("archive");

        let validated = validate_archive_dir(&archive.display().to_string(), &app_data)
            .expect("un dossier absolu hors app_data_dir doit être accepté");

        assert!(archive.is_dir(), "le dossier doit exister après validation");
        assert_eq!(validated, archive);
    }

    #[test]
    fn validate_archive_dir_retire_les_espaces_autour_du_chemin() {
        let app_tmp = TempDir::new("validate-trim-app-data");
        let app_data = app_tmp.path().to_path_buf();
        let external = TempDir::new("validate-trim-external");
        let archive = external.path().join("archive");

        let validated = validate_archive_dir(&format!("  {}  ", archive.display()), &app_data)
            .expect("les espaces autour du chemin doivent être ignorés");

        assert!(archive.is_dir(), "le dossier doit exister après validation");
        assert_eq!(validated, archive);
    }

    #[test]
    fn set_archive_in_aller_retour_renvoie_le_chemin_enregistre() {
        let conn = memory_db();
        let app_tmp = TempDir::new("set-round-trip-app-data");
        let desktop = TempDir::new("set-round-trip-desktop");
        let external = TempDir::new("set-round-trip-external");
        let archive = external.path().join("archive");

        let set = set_archive_in(
            &conn,
            &archive.display().to_string(),
            app_tmp.path(),
            desktop.path(),
        )
        .expect("un chemin absolu hors app_data_dir doit être enregistré");

        assert_eq!(set, archive.display().to_string());
        assert_eq!(
            get_archive_in(&conn, desktop.path()).expect("lecture du dossier d'archive"),
            set
        );
    }

    #[test]
    fn set_archive_in_chaine_vide_reinitialise_la_valeur_par_defaut() {
        let conn = memory_db();
        let app_tmp = TempDir::new("reset-app-data");
        let desktop = TempDir::new("reset-desktop");
        let external = TempDir::new("reset-external");
        let archive = external.path().join("archive");
        set_archive_in(
            &conn,
            &archive.display().to_string(),
            app_tmp.path(),
            desktop.path(),
        )
        .expect("l'enregistrement initial doit réussir");
        let default = desktop.path().join("swarmify-archive").display().to_string();

        assert_eq!(
            set_archive_in(&conn, "", app_tmp.path(), desktop.path())
                .expect("la chaîne vide doit réinitialiser"),
            default
        );
        assert_eq!(
            get_archive_in(&conn, desktop.path()).expect("lecture du dossier d'archive"),
            default
        );
    }

    #[test]
    fn set_archive_in_refuse_un_chemin_relatif_sans_modifier_la_valeur_stockee() {
        let conn = memory_db();
        let app_tmp = TempDir::new("refuse-relative-app-data");
        let desktop = TempDir::new("refuse-relative-desktop");
        let external = TempDir::new("refuse-relative-external");
        let archive = external.path().join("archive");
        let stored = set_archive_in(
            &conn,
            &archive.display().to_string(),
            app_tmp.path(),
            desktop.path(),
        )
        .expect("l'enregistrement initial doit réussir");

        assert_eq!(
            set_archive_in(&conn, "swarmify-archive", app_tmp.path(), desktop.path())
                .expect_err("un chemin relatif doit être refusé"),
            "Dossier d'archive invalide : le chemin doit être absolu."
        );
        assert_eq!(
            get_archive_in(&conn, desktop.path()).expect("lecture du dossier d'archive"),
            stored
        );
    }
}
