use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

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

#[allow(dead_code)]
pub fn append_capped(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let _guard = lock();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| io_error(parent, e))?;
    }
    let len = {
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map_err(|e| io_error(path, e))?;
        file.write_all(bytes).map_err(|e| io_error(path, e))?;
        file.metadata().map_err(|e| io_error(path, e))?.len()
    };
    if len > REWRITE_THRESHOLD {
        rewrite_tail(path, len)?;
    }
    Ok(())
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

#[allow(dead_code)]
pub fn read_log(path: &Path) -> Result<String, String> {
    let _guard = lock();
    match fs::read(path) {
        Ok(bytes) => Ok(String::from_utf8_lossy(&bytes).into_owned()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(io_error(path, e)),
    }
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
        assert!(kept.len() as u64 <= KEEP_BYTES);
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
    fn read_log_returns_empty_string_for_missing_file() {
        let dir = scratch_dir("missing");
        assert_eq!(read_log(&dir.join("absent.log")).unwrap(), "");
    }
}
