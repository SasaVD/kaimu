//! Direct edits from the preview's element editor.

use crate::modules::fs::file::fs_write_file;

/// Replace a file only if it still holds what the editor read when the element
/// was selected. Agents and other editors work on the same files, and nobody's
/// change may be lost silently.
#[tauri::command]
pub fn web_write_if_unchanged(
    path: String,
    expected: String,
    content: String,
) -> Result<(), String> {
    let current = std::fs::read(&path).map_err(|e| format!("Could not read the file: {e}"))?;
    if current != expected.as_bytes() {
        return Err(
            "The file changed since you selected this element. Nothing was saved. Select the element again."
                .into(),
        );
    }
    fs_write_file(path, content, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_only_over_the_expected_content() {
        let dir = std::env::temp_dir().join(format!("kaimu-web-edit-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.astro");
        let path = file.to_string_lossy().into_owned();
        std::fs::write(&file, "one").unwrap();

        web_write_if_unchanged(path.clone(), "one".into(), "two".into()).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "two");

        let err = web_write_if_unchanged(path, "one".into(), "three".into()).unwrap_err();
        assert!(err.contains("Nothing was saved"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "two");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
