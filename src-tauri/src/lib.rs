use std::path::Path;
use std::thread;
use std::time::Duration;
use tauri::{Manager, AppHandle};
use tauri_plugin_opener::OpenerExt;

/// 判断目录中的文件是否是目标下载（原名或 `原名 (n).ext`）
fn is_downloaded_file(name: &str, stem: &str, ext: &str) -> bool {
  if name == format!("{stem}.{ext}") {
    return true
  }
  let prefix = format!("{stem} (");
  let suffix = format!(").{ext}");
  if name.starts_with(&prefix) && name.ends_with(&suffix) {
    let middle = &name[prefix.len()..name.len() - suffix.len()];
    return !middle.is_empty() && middle.chars().all(|c| c.is_ascii_digit())
  }
  false
}

/// 在下载目录中找到实际落盘的文件（可能带 (1) 后缀），在资源管理器中选中它
#[tauri::command]
fn reveal_downloaded_file(app: AppHandle, file_name: String) -> Result<bool, String> {
  let dir = app.path().download_dir().map_err(|e| e.to_string())?;
  let path = Path::new(&file_name);
  let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
  let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_string();

  // 轮询等待文件落盘（最多 3 秒）
  for _ in 0..30 {
    let mut candidates: Vec<_> = std::fs::read_dir(&dir)
      .map_err(|e| e.to_string())?
      .filter_map(|entry| entry.ok())
      .filter_map(|entry| {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_downloaded_file(&name, &stem, &ext) {
          return None
        }
        let modified = entry.metadata().ok()?.modified().ok()?;
        Some((modified, entry.path()))
      })
      .collect();
    if !candidates.is_empty() {
      candidates.sort_by(|a, b| b.0.cmp(&a.0));
      app.opener()
        .reveal_item_in_dir(&candidates[0].1)
        .map_err(|e| e.to_string())?;
      return Ok(true)
    }
    thread::sleep(Duration::from_millis(100))
  }
  Ok(false)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![reveal_downloaded_file])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
