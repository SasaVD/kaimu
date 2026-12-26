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
    ensure_unchanged(&path, &expected)?;
    fs_write_file(path, content, None)
}

fn ensure_unchanged(path: &str, expected: &str) -> Result<(), String> {
    let current = std::fs::read(path).map_err(|e| format!("Could not read the file: {e}"))?;
    if current != expected.as_bytes() {
        return Err(
            "The file changed since you selected this element. Nothing was saved. Select the element again."
                .into(),
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_the_expected_content() {
        let file = std::env::temp_dir().join(format!("kaimu-web-edit-{}.astro", std::process::id()));
        let path = file.to_string_lossy().into_owned();
        std::fs::write(&file, "one").unwrap();
        assert!(ensure_unchanged(&path, "one").is_ok());
        assert!(ensure_unchanged(&path, "two").unwrap_err().contains("Nothing was saved"));
        std::fs::remove_file(&file).unwrap();
        assert!(ensure_unchanged(&path, "one").is_err());
    }
}
