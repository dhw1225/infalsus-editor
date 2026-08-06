use atomic_write_file::AtomicWriteFile;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};
use tauri::ipc::Response;

const FORBIDDEN_GAME_PATH_FRAGMENT: &str = "steamlibrary\\steamapps\\common\\in falsus demo";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChartPayload {
    relative_path: String,
    json: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavePayload {
    project_dir: String,
    manifest_json: String,
    charts: Vec<ChartPayload>,
    #[serde(default)]
    assets: Vec<AssetPayload>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetPayload {
    source_path: String,
    relative_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveResult {
    warnings: Vec<String>,
}

fn normalized_path_text(path: &Path) -> String {
    path.to_string_lossy().to_lowercase().replace('/', "\\")
}

fn rejects_game_install(path: &Path) -> Result<(), String> {
    if normalized_path_text(path).contains(FORBIDDEN_GAME_PATH_FRAGMENT) {
        return Err("Refusing to access creator assets inside the In Falsus installation".into());
    }
    Ok(())
}

fn ensure_safe_project_root(path: &Path) -> Result<PathBuf, String> {
    let absolute = if path.exists() {
        path.canonicalize().map_err(|error| error.to_string())?
    } else {
        fs::create_dir_all(path).map_err(|error| error.to_string())?;
        path.canonicalize().map_err(|error| error.to_string())?
    };
    rejects_game_install(&absolute)?;
    Ok(absolute)
}

fn safe_relative_chart_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.is_absolute() {
        return Err("Chart path must be relative".into());
    }
    if path.components().any(|component| !matches!(component, Component::Normal(_))) {
        return Err("Chart path contains an unsafe component".into());
    }
    if path.components().next().and_then(|item| item.as_os_str().to_str()) != Some("charts") {
        return Err("Chart files must stay under the charts directory".into());
    }
    Ok(path.to_path_buf())
}

fn safe_relative_asset_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.is_absolute()
        || path.components().any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err("Asset path contains an unsafe component".into());
    }
    if path.components().next().and_then(|item| item.as_os_str().to_str()) != Some("assets") {
        return Err("Creator assets must stay under the assets directory".into());
    }
    Ok(path.to_path_buf())
}

fn canonical_creator_asset(path: &Path) -> Result<PathBuf, String> {
    let absolute = path.canonicalize().map_err(|error| error.to_string())?;
    rejects_game_install(&absolute)?;
    if !absolute.is_file() {
        return Err("Creator asset is not a file".into());
    }
    Ok(absolute)
}

fn write_atomic(path: &Path, contents: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut file = AtomicWriteFile::open(path).map_err(|error| error.to_string())?;
    file.write_all(contents).map_err(|error| error.to_string())?;
    file.commit().map_err(|error| error.to_string())
}

fn copy_atomic(source: &Path, destination: &Path) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut source_file = fs::File::open(source).map_err(|error| error.to_string())?;
    let mut destination_file = AtomicWriteFile::open(destination).map_err(|error| error.to_string())?;
    std::io::copy(&mut source_file, &mut destination_file).map_err(|error| error.to_string())?;
    destination_file.commit().map_err(|error| error.to_string())
}

fn previous_chart_paths(root: &Path) -> (Vec<PathBuf>, Vec<String>) {
    let manifest_path = root.join("project.ifproj.json");
    if !manifest_path.is_file() {
        return (Vec::new(), Vec::new());
    }
    let mut warnings = Vec::new();
    let text = match fs::read_to_string(&manifest_path) {
        Ok(text) => text,
        Err(error) => {
            warnings.push(format!("无法读取旧 manifest，未清理旧谱面：{error}"));
            return (Vec::new(), warnings);
        }
    };
    let manifest: Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(error) => {
            warnings.push(format!("旧 manifest 无效，未清理旧谱面：{error}"));
            return (Vec::new(), warnings);
        }
    };
    let Some(references) = manifest.get("charts").and_then(Value::as_array) else {
        warnings.push("旧 manifest 没有有效的 charts，未清理旧谱面".into());
        return (Vec::new(), warnings);
    };
    let mut paths = Vec::new();
    for reference in references {
        let Some(value) = reference.get("chartFile").and_then(Value::as_str) else {
            continue;
        };
        match safe_relative_chart_path(value) {
            Ok(path) => paths.push(path),
            Err(_) => warnings.push(format!("旧谱面路径不安全，已跳过清理：{value}")),
        }
    }
    (paths, warnings)
}

#[tauri::command]
fn save_project(payload: SavePayload) -> Result<SaveResult, String> {
    let root = ensure_safe_project_root(Path::new(&payload.project_dir))?;
    let (previous_paths, mut warnings) = previous_chart_paths(&root);
    serde_json::from_str::<Value>(&payload.manifest_json)
        .map_err(|error| format!("Invalid manifest JSON: {error}"))?;
    let mut validated_charts = Vec::with_capacity(payload.charts.len());
    for chart in &payload.charts {
        serde_json::from_str::<Value>(&chart.json)
            .map_err(|error| format!("Invalid chart JSON: {error}"))?;
        let relative = safe_relative_chart_path(&chart.relative_path)?;
        validated_charts.push((relative, chart));
    }
    for (relative, chart) in &validated_charts {
        write_atomic(&root.join(relative), chart.json.as_bytes())?;
    }
    for asset in &payload.assets {
        let source = canonical_creator_asset(Path::new(&asset.source_path))?;
        let relative = safe_relative_asset_path(&asset.relative_path)?;
        let destination = root.join(relative);
        if source != destination {
            copy_atomic(&source, &destination)?;
        }
    }
    write_atomic(&root.join("project.ifproj.json"), payload.manifest_json.as_bytes())?;

    let current_paths: HashSet<PathBuf> = validated_charts
        .iter()
        .map(|(relative, _)| relative.clone())
        .collect();
    for relative in previous_paths {
        if current_paths.contains(&relative) {
            continue;
        }
        let stale = root.join(&relative);
        if !stale.is_file() {
            continue;
        }
        if let Err(error) = fs::remove_file(&stale) {
            warnings.push(format!("工程已保存，但无法删除旧谱面 {}：{error}", relative.display()));
        }
    }
    Ok(SaveResult { warnings })
}

#[tauri::command]
fn read_creator_asset(path: String) -> Result<Response, String> {
    let source = canonical_creator_asset(Path::new(&path))?;
    let mut file = fs::File::open(source).map_err(|error| error.to_string())?;
    let size = file.metadata().map_err(|error| error.to_string())?.len();
    if size > 1_073_741_824 {
        return Err("Creator asset exceeds the 1 GiB safety limit".into());
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn read_project_asset(project_dir: String, relative_path: String) -> Result<Response, String> {
    let root = ensure_safe_project_root(Path::new(&project_dir))?;
    let relative = safe_relative_asset_path(&relative_path)?;
    read_creator_asset(root.join(relative).to_string_lossy().into_owned())
}

#[tauri::command]
fn load_project(project_dir: String) -> Result<Value, String> {
    let root = ensure_safe_project_root(Path::new(&project_dir))?;
    let manifest_text = fs::read_to_string(root.join("project.ifproj.json"))
        .map_err(|error| format!("Unable to read project manifest: {error}"))?;
    let manifest: Value = serde_json::from_str(&manifest_text)
        .map_err(|error| format!("Invalid project manifest: {error}"))?;
    let references = manifest.get("charts").and_then(Value::as_array)
        .ok_or_else(|| "Manifest has no chart references".to_string())?;
    let mut charts = serde_json::Map::new();
    for reference in references {
        let difficulty = reference.get("difficulty").and_then(Value::as_str)
            .ok_or_else(|| "Chart reference has no difficulty".to_string())?;
        let relative = reference.get("chartFile").and_then(Value::as_str)
            .ok_or_else(|| "Chart reference has no chartFile".to_string())?;
        let relative = safe_relative_chart_path(relative)?;
        let chart_text = fs::read_to_string(root.join(relative))
            .map_err(|error| format!("Unable to read {difficulty} chart: {error}"))?;
        let chart = serde_json::from_str(&chart_text)
            .map_err(|error| format!("Invalid {difficulty} chart: {error}"))?;
        charts.insert(difficulty.to_string(), chart);
    }
    Ok(json!({ "manifest": manifest, "charts": charts }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            save_project,
            load_project,
            read_creator_asset,
            read_project_asset
        ])
        .run(tauri::generate_context!())
        .expect("error while running In Falsus Chart Studio");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn rejects_traversal_in_chart_paths() {
        assert!(safe_relative_chart_path("charts/forbidden.ifchart.json").is_ok());
        assert!(safe_relative_chart_path("../outside.json").is_err());
        assert!(safe_relative_chart_path("assets/chart.json").is_err());
        assert!(safe_relative_asset_path("assets/song.ogg").is_ok());
        assert!(safe_relative_asset_path("charts/song.ogg").is_err());
        assert!(safe_relative_asset_path("assets/../song.ogg").is_err());
        assert!(rejects_game_install(Path::new(
            r"D:\SteamLibrary\steamapps\common\In Falsus Demo\asset.ogg"
        )).is_err());
    }

    #[test]
    fn atomically_saves_json_and_creator_assets() {
        let suffix = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-test-{suffix}"));
        let source = std::env::temp_dir().join(format!("infalsus-editor-source-{suffix}.ogg"));
        fs::write(&source, b"synthetic creator audio").unwrap();
        let payload = SavePayload {
            project_dir: root.to_string_lossy().into_owned(),
            manifest_json: r#"{"schemaVersion":1,"charts":[]}"#.into(),
            charts: vec![ChartPayload {
                relative_path: "charts/minimal.ifchart.json".into(),
                json: r#"{"schemaVersion":1}"#.into(),
            }],
            assets: vec![AssetPayload {
                source_path: source.to_string_lossy().into_owned(),
                relative_path: "assets/song.ogg".into(),
            }],
        };

        save_project(payload).unwrap();
        assert_eq!(fs::read(root.join("assets/song.ogg")).unwrap(), b"synthetic creator audio");
        assert!(root.join("project.ifproj.json").is_file());
        assert!(root.join("charts/minimal.ifchart.json").is_file());

        fs::remove_file(source).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn removes_only_chart_files_dropped_from_the_manifest() {
        let suffix = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-cleanup-{suffix}"));
        fs::create_dir_all(root.join("charts")).unwrap();
        fs::write(
            root.join("project.ifproj.json"),
            r#"{"schemaVersion":1,"charts":[{"difficulty":"minimal","chartFile":"charts/minimal.ifchart.json"},{"difficulty":"forbidden","chartFile":"charts/forbidden.ifchart.json"}]}"#,
        ).unwrap();
        fs::write(root.join("charts/minimal.ifchart.json"), b"old minimal").unwrap();
        fs::write(root.join("charts/forbidden.ifchart.json"), b"old forbidden").unwrap();
        fs::write(root.join("charts/creator-notes.txt"), b"keep me").unwrap();

        let payload = SavePayload {
            project_dir: root.to_string_lossy().into_owned(),
            manifest_json: r#"{"schemaVersion":1,"charts":[{"difficulty":"minimal","chartFile":"charts/minimal.ifchart.json"}]}"#.into(),
            charts: vec![ChartPayload {
                relative_path: "charts/minimal.ifchart.json".into(),
                json: r#"{"schemaVersion":1,"difficulty":"minimal"}"#.into(),
            }],
            assets: vec![],
        };

        let result = save_project(payload).unwrap();
        assert!(result.warnings.is_empty());
        assert!(root.join("charts/minimal.ifchart.json").is_file());
        assert!(!root.join("charts/forbidden.ifchart.json").exists());
        assert!(root.join("charts/creator-notes.txt").is_file());

        fs::remove_dir_all(root).unwrap();
    }
}
