//! Publication validée des commentaires de review sur GitHub (spec 011).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::hooks::write_atomic;
use crate::reviews::{ReviewLocks, with_review_lock};

const PUBLICATIONS_FILE: &str = "publications.json";
const PUBLICATIONS_VERSION: u32 = 1;
const FNV_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProposalState {
    #[serde(rename = "en attente")]
    Pending,
    #[serde(rename = "en cours")]
    InFlight,
    #[serde(rename = "publiée")]
    Published,
    #[serde(rename = "rejetée")]
    Rejected,
    #[serde(rename = "échec")]
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Placement {
    Inline,
    General,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub id: String,
    pub reviewer: String,
    pub path: String,
    pub line: u64,
    pub body: String,
    pub placement: Placement,
    pub state: ProposalState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    pub reviewed_commit: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RejectedEntry {
    pub index: usize,
    pub reason: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CommentsStatus {
    Absent,
    Ok,
    Illisible,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCommentsView {
    pub status: CommentsStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_reason: Option<String>,
    pub proposals: Vec<Proposal>,
    pub rejected: Vec<RejectedEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicationEntry {
    pub state: ProposalState,
    pub reviewed_commit: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub updated_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicationsFile {
    pub version: u32,
    #[serde(default)]
    pub publications: BTreeMap<String, PublicationEntry>,
}

impl PublicationsFile {
    fn empty() -> Self {
        Self {
            version: PUBLICATIONS_VERSION,
            publications: BTreeMap::new(),
        }
    }
}

fn fnv1a_64(input: &str) -> u64 {
    input.bytes().fold(FNV_OFFSET_BASIS, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(FNV_PRIME)
    })
}

pub(crate) fn proposal_id(reviewer: &str, path: &str, line: u64, body: &str) -> String {
    let line = line.to_string();
    format!(
        "{:016x}",
        fnv1a_64(&[reviewer, path, line.as_str(), body].join("\0"))
    )
}

fn hunk_new_start(header: &str) -> Option<u64> {
    let new_range = header
        .split_whitespace()
        .find(|token| token.starts_with('+'))?;
    new_range[1..].split(',').next()?.parse().ok()
}

// `/dev/null` (fichier supprimé) et les chemins entre guillemets n'ont pas de ligne reconnue.
fn new_side_path(target: &str) -> Option<&str> {
    let target = target.trim_end_matches('\t');
    if target.starts_with('"') {
        return None;
    }
    target.strip_prefix("b/")
}

/// Lignes du côté nouveau de `pr.diff`, par chemin (R4).
pub(crate) fn new_side_lines(diff: &str) -> HashMap<String, HashSet<u64>> {
    let mut lines: HashMap<String, HashSet<u64>> = HashMap::new();
    let mut path: Option<&str> = None;
    let mut next_line: Option<u64> = None;
    let mut in_hunk = false;
    for line in diff.lines() {
        if line.starts_with("diff --git ") {
            path = None;
            next_line = None;
            in_hunk = false;
        } else if in_hunk && line.starts_with([' ', '+', '-', '\\']) {
            // Une ligne `-` ou `\ No newline` n'existe pas dans le côté nouveau.
            if !line.starts_with(['-', '\\']) {
                if let (Some(path), Some(number)) = (path, next_line) {
                    lines.entry(path.to_string()).or_default().insert(number);
                }
                next_line = next_line.map(|number| number + 1);
            }
        } else if line.starts_with("@@") {
            in_hunk = true;
            next_line = hunk_new_start(line);
        } else if let Some(target) = line.strip_prefix("+++ ") {
            path = new_side_path(target);
        }
    }
    lines
}

pub(crate) fn read_publications(dir: &Path) -> Result<PublicationsFile, String> {
    let body = match fs::read_to_string(dir.join(PUBLICATIONS_FILE)) {
        Ok(body) => body,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(PublicationsFile::empty()),
        Err(err) => return Err(format!("publications.json illisible : {err}")),
    };
    let file: PublicationsFile =
        serde_json::from_str(&body).map_err(|err| format!("publications.json invalide : {err}"))?;
    if file.version != PUBLICATIONS_VERSION {
        return Err(format!(
            "version de publications.json non prise en charge : {}",
            file.version
        ));
    }
    Ok(file)
}

/// Lit, modifie puis écrit `publications.json` sous le verrou de la review. Un fichier illisible
/// n'est jamais écrasé : la mise à jour échoue et le fichier reste tel quel.
pub(crate) fn update_publications<T>(
    locks: &ReviewLocks,
    review_id: &str,
    dir: &Path,
    mutate: impl FnOnce(&mut PublicationsFile) -> Result<T, String>,
) -> Result<T, String> {
    with_review_lock(locks, review_id, || {
        let mut file = read_publications(dir)?;
        let before = file.clone();
        let result = mutate(&mut file)?;
        if file != before {
            write_publications(dir, &file)?;
        }
        Ok(result)
    })
}

fn write_publications(dir: &Path, file: &PublicationsFile) -> Result<(), String> {
    let mut body = serde_json::to_string_pretty(file).map_err(|err| err.to_string())?;
    body.push('\n');
    write_atomic(&dir.join(PUBLICATIONS_FILE), &body)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;
    use std::fs;
    use std::path::{Path, PathBuf};

    use super::{
        PUBLICATIONS_FILE, ProposalState, PublicationEntry, fnv1a_64, new_side_lines, proposal_id,
        read_publications, update_publications,
    };
    use crate::reviews::ReviewLocks;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("target")
                .join(format!(
                    "test-review-comments-{name}-{}",
                    std::process::id()
                ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn proposal_id_is_stable_and_depends_on_every_field() {
        // Vecteur FNV-1a 64 bits publié : l'id est persisté, son algorithme ne doit pas changer.
        assert_eq!(fnv1a_64("a"), 0xaf63_dc4c_8601_ec8c);
        let base = proposal_id("security", "src/a.ts", 12, "Corps");
        assert_eq!(base, proposal_id("security", "src/a.ts", 12, "Corps"));
        for (reviewer, path, line, body) in [
            ("perf", "src/a.ts", 12, "Corps"),
            ("security", "src/b.ts", 12, "Corps"),
            ("security", "src/a.ts", 13, "Corps"),
            ("security", "src/a.ts", 12, "Autre"),
        ] {
            assert_ne!(base, proposal_id(reviewer, path, line, body));
        }
        assert_ne!(
            proposal_id("ab", "c", 1, "x"),
            proposal_id("a", "bc", 1, "x")
        );
    }

    #[test]
    fn new_side_lines_follows_hunk_counters() {
        let diff = r#"diff --git a/src/a.rs b/src/a.rs
index 1111111..2222222 100644
--- a/src/a.rs
+++ b/src/a.rs
@@ -1,3 +1,3 @@
 keep
-old
+new
 tail
@@ -10,1 +10,3 @@ fn x()
 ctx
+added
+++ lit
diff --git a/gone.rs b/gone.rs
deleted file mode 100644
--- a/gone.rs
+++ /dev/null
@@ -1,2 +0,0 @@
-a
-b
diff --git "a/x y.rs" "b/x y.rs"
--- "a/x y.rs"
+++ "b/x y.rs"
@@ -1 +1 @@
+z
"#;
        let lines = new_side_lines(diff);
        assert_eq!(lines.len(), 1);
        assert_eq!(
            lines["src/a.rs"],
            HashSet::<u64>::from([1, 2, 3, 10, 11, 12])
        );
    }

    #[test]
    fn publications_are_written_and_read_back() {
        let dir = TempDir::new("roundtrip");
        let locks = ReviewLocks::default();
        assert!(read_publications(&dir.0).unwrap().publications.is_empty());
        update_publications(&locks, "rev-1", &dir.0, |file| {
            file.publications.insert(
                "abc".into(),
                PublicationEntry {
                    state: ProposalState::Published,
                    reviewed_commit: "c0ffee".into(),
                    link: Some("https://example.test/1".into()),
                    reason: None,
                    updated_at: 1,
                },
            );
            Ok(())
        })
        .unwrap();
        let file = read_publications(&dir.0).unwrap();
        assert_eq!(file.version, 1);
        assert_eq!(file.publications["abc"].state, ProposalState::Published);
    }

    #[test]
    fn publications_update_refuses_to_overwrite_an_unreadable_file() {
        let dir = TempDir::new("unreadable");
        fs::write(dir.0.join(PUBLICATIONS_FILE), "{ pas du json").unwrap();
        let result = update_publications(&ReviewLocks::default(), "rev-1", &dir.0, |_| Ok(()));
        assert!(result.is_err());
        assert_eq!(
            fs::read_to_string(dir.0.join(PUBLICATIONS_FILE)).unwrap(),
            "{ pas du json"
        );
    }
}
