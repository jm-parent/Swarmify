use std::path::{Path, PathBuf};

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
