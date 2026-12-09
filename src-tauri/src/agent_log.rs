use std::path::Path;

#[allow(dead_code)]
pub fn append_capped(_path: &Path, _bytes: &[u8]) -> Result<(), String> {
    Ok(())
}

#[allow(dead_code)]
pub fn read_log(_path: &Path) -> Result<String, String> {
    Ok(String::new())
}
