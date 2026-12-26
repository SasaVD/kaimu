//! User review of an isolated agent copy: list what changed, then apply the
//! chosen files. Builds on the keyed copies in `shadow.rs`.
//!
//! Every entry carries hashes of both sides as the user saw them. Applying
//! refuses the whole batch when either side has moved on since, so nothing
//! lands that was not reviewed and no newer change in the project is lost.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::shadow::{self, ShadowMeta};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewEntry {
    pub path: String,
    pub kind: ChangeKind,
    /// None when the file does not exist on that side.
    pub project_hash: Option<String>,
    pub copy_hash: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum ChangeKind {
    Added,
    Modified,
    Deleted,
    /// The project's file changed too since the copy was made.
    Conflict,
}

fn hash(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(format!("{:x}", Sha256::digest(bytes)))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("read {}: {e}", path.display())),
    }
}

fn review_inner(root: &Path, dir: &Path) -> Result<Vec<ReviewEntry>, String> {
    let meta = shadow::read_meta(dir)?;
    let plan = shadow::merge_plan(root, dir, &meta)?;
    let mut entries = Vec::new();
    let paths = [
        (plan.copied, None),
        (plan.conflicts, Some(ChangeKind::Conflict)),
        (plan.deleted_in_shadow, Some(ChangeKind::Deleted)),
    ];
    for (list, kind) in paths {
        for path in list {
            let project_hash = hash(&root.join(&path))?;
            let copy_hash = hash(&dir.join(&path))?;
            // Same content on both sides: nothing to decide.
            if project_hash == copy_hash {
                continue;
            }
            // Deleting a file the user has edited since loses that edit.
            let kind = match (kind, meta.inventory.get(&path)) {
                (Some(ChangeKind::Deleted), Some(inv))
                    if shadow::project_changed(inv, &root.join(&path)) =>
                {
                    Some(ChangeKind::Conflict)
                }
                _ => kind,
            };
            let kind = kind.unwrap_or(match (&project_hash, meta.inventory.contains_key(&path)) {
                (Some(_), _) => ChangeKind::Modified,
                (None, false) => ChangeKind::Added,
                // Edited by the agent, removed from the project meanwhile.
                (None, true) => ChangeKind::Conflict,
            });
            entries.push(ReviewEntry { path, kind, project_hash, copy_hash });
        }
    }
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

/// Returns the entries still open. The copy is removed once there are none.
fn apply_inner(root: &Path, dir: &Path, picks: &[ReviewEntry]) -> Result<Vec<ReviewEntry>, String> {
    let current = review_inner(root, dir)?;
    // `current` only lists files found by walking both trees, so a path that
    // is in it cannot point outside the project.
    if let Some(stale) = picks.iter().find(|p| !current.contains(p)) {
        return Err(format!(
            "{} changed after you opened this review. Nothing was applied. Check the updated list.",
            stale.path
        ));
    }
    let mut meta = shadow::read_meta(dir)?;
    for pick in picks {
        let (src, dst) = (dir.join(&pick.path), root.join(&pick.path));
        let done = if pick.copy_hash.is_some() {
            replace_file(&src, &dst)
        } else {
            std::fs::remove_file(&dst).map_err(|e| e.to_string())
        };
        if let Err(e) = done {
            shadow::write_meta(dir, &meta)?;
            return Err(format!("{}: {e}. Files before it in the list were applied.", pick.path));
        }
        rebase(&mut meta, &pick.path, &src, &dst);
    }
    shadow::write_meta(dir, &meta)?;
    let open = review_inner(root, dir)?;
    if open.is_empty() {
        shadow::remove_copy(dir)?;
    }
    Ok(open)
}

/// The applied state is the new starting point for later reviews.
fn rebase(meta: &mut ShadowMeta, path: &str, src: &Path, dst: &Path) {
    if src.exists() {
        meta.inventory.insert(path.to_owned(), shadow::baseline(src, dst));
    } else {
        meta.inventory.remove(path);
    }
}

fn replace_file(src: &Path, dst: &Path) -> Result<(), String> {
    let parent = dst.parent().ok_or("path has no parent")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let name = dst.file_name().unwrap_or_default().to_string_lossy();
    let tmp = parent.join(format!(".{name}.kaimu.tmp"));
    std::fs::copy(src, &tmp)
        .and_then(|_| std::fs::rename(&tmp, dst))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            e.to_string()
        })
}

pub(super) fn copy_dir(project_root: &str, key: &str) -> Result<PathBuf, String> {
    let dir = shadow::shadow_dir_keyed(project_root, Some(key))?;
    if !shadow::meta_path(&dir).exists() {
        return Err("This agent has no isolated copy yet.".into());
    }
    Ok(dir)
}

#[tauri::command]
pub async fn shadow_review(project_root: String, key: String) -> Result<Vec<ReviewEntry>, String> {
    let dir = copy_dir(&project_root, &key)?;
    tokio::task::spawn_blocking(move || review_inner(Path::new(&project_root), &dir))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn shadow_review_apply(
    project_root: String,
    key: String,
    entries: Vec<ReviewEntry>,
) -> Result<Vec<ReviewEntry>, String> {
    let dir = copy_dir(&project_root, &key)?;
    tokio::task::spawn_blocking(move || {
        let root = Path::new(&project_root);
        let result = apply_inner(root, &dir, &entries);
        for entry in &entries {
            crate::modules::fs::file::emit_fs_changed(&root.join(&entry.path));
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    impl Fixture {
        /// A project with a.txt, b.txt, c.txt and a copy of it.
        fn new(name: &str) -> Self {
            let base = std::env::temp_dir().join(format!("kaimu-review-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&base);
            std::fs::create_dir_all(base.join("project/node_modules/dep")).unwrap();
            for f in ["a.txt", "b.txt", "c.txt", "node_modules/dep/index.js"] {
                std::fs::write(base.join("project").join(f), "old").unwrap();
            }
            shadow::create_inner(&base.join("project"), &base.join("copy")).unwrap();
            Self(base)
        }
        fn project(&self) -> PathBuf {
            self.0.join("project")
        }
        fn copy(&self) -> PathBuf {
            self.0.join("copy")
        }
        fn review(&self) -> Vec<ReviewEntry> {
            review_inner(&self.project(), &self.copy()).unwrap()
        }
        fn apply(&self, paths: &[&str]) -> Result<Vec<ReviewEntry>, String> {
            let picks: Vec<_> =
                self.review().into_iter().filter(|e| paths.contains(&e.path.as_str())).collect();
            apply_inner(&self.project(), &self.copy(), &picks)
        }
        fn read(&self, path: &str) -> String {
            std::fs::read_to_string(self.project().join(path)).unwrap()
        }
    }
    fn kinds(entries: &[ReviewEntry]) -> Vec<(&str, ChangeKind)> {
        entries.iter().map(|e| (e.path.as_str(), e.kind)).collect()
    }

    #[test]
    fn lists_changes_and_applies_only_the_chosen_ones() {
        let f = Fixture::new("choose");
        std::fs::write(f.copy().join("a.txt"), "agent").unwrap();
        std::fs::create_dir(f.copy().join("src")).unwrap();
        std::fs::write(f.copy().join("src/new.txt"), "agent").unwrap();
        std::fs::remove_file(f.copy().join("b.txt")).unwrap();
        std::fs::write(f.copy().join("c.txt"), "agent c").unwrap();
        std::fs::write(f.project().join("c.txt"), "user c").unwrap();
        assert_eq!(
            kinds(&f.review()),
            [
                ("a.txt", ChangeKind::Modified),
                ("b.txt", ChangeKind::Deleted),
                ("c.txt", ChangeKind::Conflict),
                ("src/new.txt", ChangeKind::Added),
            ]
        );
        let open = f.apply(&["a.txt", "src/new.txt"]).unwrap();
        assert_eq!(kinds(&open), [("b.txt", ChangeKind::Deleted), ("c.txt", ChangeKind::Conflict)]);
        assert_eq!((f.read("a.txt").as_str(), f.read("src/new.txt").as_str()), ("agent", "agent"));
        assert_eq!((f.read("b.txt").as_str(), f.read("c.txt").as_str()), ("old", "user c"));

        // An applied file is a clean baseline again for the agent's next change.
        std::fs::write(f.copy().join("a.txt"), "agent again").unwrap();
        assert_eq!(f.review()[0].kind, ChangeKind::Modified);

        // Choosing the rest, conflict included, finishes and removes the copy.
        assert!(f.apply(&["a.txt", "b.txt", "c.txt"]).unwrap().is_empty());
        assert_eq!(f.read("c.txt"), "agent c");
        assert!(!f.project().join("b.txt").exists());
        assert!(!f.copy().exists());
    }

    #[test]
    fn refuses_everything_when_either_side_moved_after_the_review() {
        for side in ["project", "copy"] {
            let f = Fixture::new(side);
            std::fs::write(f.copy().join("a.txt"), "agent").unwrap();
            std::fs::write(f.copy().join("b.txt"), "agent").unwrap();
            let seen = f.review();
            std::fs::write(f.0.join(side).join("b.txt"), "newer").unwrap();
            let err = apply_inner(&f.project(), &f.copy(), &seen).unwrap_err();
            assert!(err.contains("Nothing was applied"), "{err}");
            assert_eq!(f.read("a.txt"), "old");
            // The refreshed list must warn, not offer the same change again.
            let expected =
                if side == "project" { ChangeKind::Conflict } else { ChangeKind::Modified };
            assert_eq!(f.review()[1].kind, expected);
        }
    }

    #[test]
    fn deleting_a_file_the_user_edited_is_a_conflict() {
        let f = Fixture::new("delete-edited");
        std::fs::remove_file(f.copy().join("a.txt")).unwrap();
        std::fs::write(f.project().join("a.txt"), "user edit").unwrap();
        assert_eq!(kinds(&f.review()), [("a.txt", ChangeKind::Conflict)]);
    }

    #[test]
    fn refuses_a_path_outside_the_review() {
        let f = Fixture::new("outside");
        let forged = ReviewEntry {
            path: "../escape.txt".into(),
            kind: ChangeKind::Added,
            project_hash: None,
            copy_hash: Some("00".into()),
        };
        assert!(apply_inner(&f.project(), &f.copy(), &[forged]).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn dependencies_are_cloned_so_the_agent_cannot_change_the_projects() {
        let f = Fixture::new("deps");
        let dep = "node_modules/dep/index.js";
        std::fs::write(f.copy().join(dep), "agent").unwrap();
        assert_eq!(f.read(dep), "old");
        assert!(f.review().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn sockets_in_the_project_or_in_git_do_not_stop_the_copy() {
        use std::os::unix::net::UnixListener;
        // Socket paths have a short limit, so not the system temp folder.
        let f = Fixture(PathBuf::from(format!("/tmp/kaimu-sock-{}", std::process::id())));
        std::fs::create_dir_all(f.project().join(".git")).unwrap();
        std::fs::write(f.project().join("a.txt"), "old").unwrap();
        let _app = UnixListener::bind(f.project().join("app.sock")).unwrap();
        let _git = UnixListener::bind(f.project().join(".git/fsmonitor.ipc")).unwrap();
        shadow::create_inner(&f.project(), &f.copy()).unwrap();
        assert!(f.copy().join("a.txt").exists() && !f.copy().join("app.sock").exists());
        assert!(f.review().is_empty());
    }
}
