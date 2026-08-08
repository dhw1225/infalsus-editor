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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChartPayload {
    relative_path: String,
    text: String,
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
    #[serde(default)]
    allow_overwrite: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateProjectPayload {
    parent_dir: String,
    folder_name: String,
    manifest_json: String,
    charts: Vec<ChartPayload>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveResult {
    warnings: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct CreateProjectResult {
    project_dir: String,
    warnings: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AssetStatus {
    status: &'static str,
}

fn ensure_safe_existing_directory(path: &Path) -> Result<PathBuf, String> {
    let absolute = path.canonicalize().map_err(|error| error.to_string())?;
    if !absolute.is_dir() {
        return Err("Project path must be an existing directory".into());
    }
    Ok(absolute)
}

fn safe_project_folder_name(value: &str) -> Result<&str, String> {
    if value.is_empty() || value.trim().is_empty() {
        return Err("Project folder name cannot be empty".into());
    }
    if value.ends_with([' ', '.']) {
        return Err("Project folder name cannot end with a space or period".into());
    }
    if value
        .chars()
        .any(|character| character < ' ' || "<>:\"/\\|?*".contains(character))
    {
        return Err("Project folder name contains characters forbidden by Windows".into());
    }
    let path = Path::new(value);
    let components: Vec<Component<'_>> = path.components().collect();
    if components.len() != 1 || !matches!(components[0], Component::Normal(_)) {
        return Err("Project folder name must be one direct directory name".into());
    }
    let base = value.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.len() == 4
            && (base.starts_with("COM") || base.starts_with("LPT"))
            && matches!(base.as_bytes()[3], b'1'..=b'9'));
    if reserved {
        return Err("Project folder name is reserved by Windows".into());
    }
    Ok(value)
}

fn safe_relative_chart_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    if path.is_absolute() {
        return Err("Chart path must be relative".into());
    }
    let components: Vec<Component<'_>> = path.components().collect();
    if components.len() != 1 || !matches!(components[0], Component::Normal(_)) {
        return Err("Chart files must be direct children of the project directory".into());
    }
    if path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.to_ascii_lowercase())
        != Some("spc".into())
    {
        return Err("Chart files must use the .spc extension".into());
    }
    Ok(path.to_path_buf())
}

fn safe_relative_asset_path(value: &str) -> Result<PathBuf, String> {
    let path = Path::new(value);
    let components: Vec<Component<'_>> = path.components().collect();
    if path.is_absolute() || components.len() != 1 || !matches!(components[0], Component::Normal(_))
    {
        return Err("Creator assets must be direct children of the project directory".into());
    }
    Ok(path.to_path_buf())
}

fn canonical_creator_asset(path: &Path) -> Result<PathBuf, String> {
    let absolute = path.canonicalize().map_err(|error| error.to_string())?;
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
    file.write_all(contents)
        .map_err(|error| error.to_string())?;
    file.commit().map_err(|error| error.to_string())
}

fn copy_atomic(source: &Path, destination: &Path) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut source_file = fs::File::open(source).map_err(|error| error.to_string())?;
    let mut destination_file =
        AtomicWriteFile::open(destination).map_err(|error| error.to_string())?;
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
    let root = ensure_safe_existing_directory(Path::new(&payload.project_dir))?;
    let (previous_paths, mut warnings) = previous_chart_paths(&root);
    serde_json::from_str::<Value>(&payload.manifest_json)
        .map_err(|error| format!("Invalid manifest JSON: {error}"))?;
    let mut validated_charts = Vec::with_capacity(payload.charts.len());
    for chart in &payload.charts {
        let relative = safe_relative_chart_path(&chart.relative_path)?;
        validated_charts.push((relative, chart));
    }
    let mut validated_assets = Vec::with_capacity(payload.assets.len());
    for asset in &payload.assets {
        let source = canonical_creator_asset(Path::new(&asset.source_path))?;
        let relative = safe_relative_asset_path(&asset.relative_path)?;
        let destination = root.join(&relative);
        let same_file = destination.is_file()
            && destination
                .canonicalize()
                .map_err(|error| error.to_string())?
                == source;
        if destination.exists() && !same_file && !asset.allow_overwrite {
            return Err(format!("ASSET_CONFLICT:{}", relative.display()));
        }
        if destination.exists() && !destination.is_file() {
            return Err(format!(
                "Asset destination is not a file: {}",
                relative.display()
            ));
        }
        validated_assets.push((source, destination, same_file));
    }
    for (relative, chart) in &validated_charts {
        write_atomic(&root.join(relative), chart.text.as_bytes())?;
    }
    for (source, destination, same_file) in &validated_assets {
        if !same_file {
            copy_atomic(source, destination)?;
        }
    }
    write_atomic(
        &root.join("project.ifproj.json"),
        payload.manifest_json.as_bytes(),
    )?;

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
            warnings.push(format!(
                "工程已保存，但无法删除旧谱面 {}：{error}",
                relative.display()
            ));
        }
    }
    Ok(SaveResult { warnings })
}

#[tauri::command]
fn create_project(payload: CreateProjectPayload) -> Result<CreateProjectResult, String> {
    let parent = ensure_safe_existing_directory(Path::new(&payload.parent_dir))?;
    let folder_name = safe_project_folder_name(&payload.folder_name)?;
    let target = parent.join(folder_name);
    if target.exists() {
        return Err(format!("PROJECT_FOLDER_EXISTS:{}", target.display()));
    }
    fs::create_dir(&target).map_err(|error| format!("Unable to create project folder: {error}"))?;
    let result = save_project(SavePayload {
        project_dir: target.to_string_lossy().into_owned(),
        manifest_json: payload.manifest_json,
        charts: payload.charts,
        assets: Vec::new(),
    });
    match result {
        Ok(saved) => Ok(CreateProjectResult {
            project_dir: target.to_string_lossy().into_owned(),
            warnings: saved.warnings,
        }),
        Err(error) => {
            let _ = fs::remove_dir_all(&target);
            Err(error)
        }
    }
}

#[tauri::command]
fn inspect_project_asset(
    project_dir: String,
    source_path: String,
    relative_path: String,
) -> Result<AssetStatus, String> {
    let root = ensure_safe_existing_directory(Path::new(&project_dir))?;
    let source = canonical_creator_asset(Path::new(&source_path))?;
    let relative = safe_relative_asset_path(&relative_path)?;
    let destination = root.join(relative);
    if !destination.exists() {
        return Ok(AssetStatus { status: "missing" });
    }
    if !destination.is_file() {
        return Err("Asset destination is not a file".into());
    }
    let destination = destination
        .canonicalize()
        .map_err(|error| error.to_string())?;
    Ok(AssetStatus {
        status: if destination == source {
            "same"
        } else {
            "conflict"
        },
    })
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
    file.read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn read_project_asset(project_dir: String, relative_path: String) -> Result<Response, String> {
    let root = ensure_safe_existing_directory(Path::new(&project_dir))?;
    let relative = safe_relative_asset_path(&relative_path)?;
    read_creator_asset(root.join(relative).to_string_lossy().into_owned())
}

#[tauri::command]
fn load_project(manifest_path: String) -> Result<Value, String> {
    let manifest_path = Path::new(&manifest_path)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if !manifest_path.is_file() {
        return Err("Project manifest path is not a file".into());
    }
    let file_name = manifest_path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !file_name.eq_ignore_ascii_case("project.ifproj.json") {
        return Err("Project manifest must be named project.ifproj.json".into());
    }
    let root = manifest_path
        .parent()
        .ok_or_else(|| "Project manifest has no parent directory".to_string())?
        .to_path_buf();
    let manifest_text = fs::read_to_string(&manifest_path)
        .map_err(|error| format!("Unable to read project manifest: {error}"))?;
    let manifest: Value = serde_json::from_str(&manifest_text)
        .map_err(|error| format!("Invalid project manifest: {error}"))?;
    let references = manifest
        .get("charts")
        .and_then(Value::as_array)
        .ok_or_else(|| "Manifest has no chart references".to_string())?;
    let mut charts = Vec::new();
    for reference in references {
        let difficulty = reference
            .get("difficulty")
            .and_then(Value::as_str)
            .ok_or_else(|| "Chart reference has no difficulty".to_string())?;
        let relative = reference
            .get("chartFile")
            .and_then(Value::as_str)
            .ok_or_else(|| "Chart reference has no chartFile".to_string())?;
        let relative = safe_relative_chart_path(relative)?;
        let chart_text = fs::read_to_string(root.join(&relative))
            .map_err(|error| format!("Unable to read {difficulty} chart: {error}"))?;
        charts.push(json!({
            "difficulty": difficulty,
            "relativePath": relative.to_string_lossy(),
            "text": chart_text,
        }));
    }
    Ok(json!({
        "manifestJson": manifest_text,
        "charts": charts,
        "projectDir": root.to_string_lossy(),
    }))
}

#[tauri::command]
fn read_native_chart(path: String) -> Result<String, String> {
    let source = Path::new(&path)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if !source.is_file() {
        return Err("Native chart path is not a file".into());
    }
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if extension != "spc" && extension != "txt" {
        return Err("Only UTF-8 .spc/.txt native chart text is supported; hashed sam containers are unsupported".into());
    }
    let metadata = fs::metadata(&source).map_err(|error| error.to_string())?;
    if metadata.len() > 16 * 1024 * 1024 {
        return Err("Native chart text exceeds the 16 MiB safety limit".into());
    }
    fs::read_to_string(source).map_err(|error| {
        format!("Native chart must be UTF-8 text; hashed sam containers are unsupported: {error}")
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            create_project,
            save_project,
            load_project,
            inspect_project_asset,
            read_creator_asset,
            read_project_asset,
            read_native_chart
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
        assert!(safe_relative_chart_path("forbidden.spc").is_ok());
        assert!(safe_relative_chart_path("../outside.json").is_err());
        assert!(safe_relative_chart_path("charts/forbidden.spc").is_err());
        assert!(safe_relative_chart_path("forbidden.ifchart.json").is_err());
        assert!(safe_relative_asset_path("song.ogg").is_ok());
        assert!(safe_relative_asset_path("assets/song.ogg").is_err());
        assert!(safe_relative_asset_path("charts/song.ogg").is_err());
        assert!(safe_relative_asset_path("../song.ogg").is_err());
    }

    #[test]
    fn allows_projects_inside_a_game_install_directory() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let fixture_root = std::env::temp_dir().join(format!("infalsus-editor-game-path-{suffix}"));
        let parent = fixture_root
            .join("SteamLibrary")
            .join("steamapps")
            .join("common")
            .join("In Falsus Demo");
        fs::create_dir_all(&parent).unwrap();

        let created = create_project(CreateProjectPayload {
            parent_dir: parent.to_string_lossy().into_owned(),
            folder_name: "Community Chart".into(),
            manifest_json: r#"{"schemaVersion":2,"charts":[]}"#.into(),
            charts: vec![ChartPayload {
                relative_path: "minimal.spc".into(),
                text: "chart(170,4)\n".into(),
            }],
        })
        .unwrap();
        let project_dir = parent.join("Community Chart");
        assert_eq!(
            PathBuf::from(&created.project_dir).canonicalize().unwrap(),
            project_dir.canonicalize().unwrap(),
        );
        assert!(project_dir.join("project.ifproj.json").is_file());
        assert!(project_dir.join("minimal.spc").is_file());

        load_project(
            project_dir
                .join("project.ifproj.json")
                .to_string_lossy()
                .into_owned(),
        )
        .unwrap();

        fs::remove_dir_all(fixture_root).unwrap();
    }

    #[test]
    fn atomically_saves_native_text_and_creator_assets() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-test-{suffix}"));
        let source = std::env::temp_dir().join(format!("infalsus-editor-source-{suffix}.ogg"));
        fs::create_dir_all(&root).unwrap();
        fs::write(&source, b"synthetic creator audio").unwrap();
        let payload = SavePayload {
            project_dir: root.to_string_lossy().into_owned(),
            manifest_json: r#"{"schemaVersion":2,"charts":[]}"#.into(),
            charts: vec![ChartPayload {
                relative_path: "minimal.spc".into(),
                text: "chart(170,4)\ntap(100,1,1)\n".into(),
            }],
            assets: vec![AssetPayload {
                source_path: source.to_string_lossy().into_owned(),
                relative_path: "song.ogg".into(),
                allow_overwrite: false,
            }],
        };

        save_project(payload).unwrap();
        assert_eq!(
            fs::read(root.join("song.ogg")).unwrap(),
            b"synthetic creator audio"
        );
        assert!(root.join("project.ifproj.json").is_file());
        assert_eq!(
            fs::read_to_string(root.join("minimal.spc")).unwrap(),
            "chart(170,4)\ntap(100,1,1)\n"
        );

        fs::remove_file(source).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn removes_only_chart_files_dropped_from_the_manifest() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-cleanup-{suffix}"));
        fs::create_dir_all(&root).unwrap();
        fs::write(
            root.join("project.ifproj.json"),
            r#"{"schemaVersion":2,"charts":[{"difficulty":"minimal","chartFile":"minimal.spc"},{"difficulty":"forbidden","chartFile":"forbidden.spc"}]}"#,
        ).unwrap();
        fs::write(root.join("minimal.spc"), b"old minimal").unwrap();
        fs::write(root.join("forbidden.spc"), b"old forbidden").unwrap();
        fs::write(root.join("creator-notes.txt"), b"keep me").unwrap();

        let payload = SavePayload {
            project_dir: root.to_string_lossy().into_owned(),
            manifest_json: r#"{"schemaVersion":2,"charts":[{"difficulty":"minimal","chartFile":"minimal.spc"}]}"#.into(),
            charts: vec![ChartPayload {
                relative_path: "minimal.spc".into(),
                text: "chart(170,4)\n".into(),
            }],
            assets: vec![],
        };

        let result = save_project(payload).unwrap();
        assert!(result.warnings.is_empty());
        assert!(root.join("minimal.spc").is_file());
        assert!(!root.join("forbidden.spc").exists());
        assert!(root.join("creator-notes.txt").is_file());

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn loads_native_text_and_manifest_from_one_directory() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-load-{suffix}"));
        fs::create_dir_all(&root).unwrap();
        let manifest =
            r#"{"schemaVersion":2,"charts":[{"difficulty":"minimal","chartFile":"minimal.spc"}]}"#;
        let chart_text = "chart(170,0.5)\nunknown(1)\n";
        fs::write(root.join("project.ifproj.json"), manifest).unwrap();
        fs::write(root.join("minimal.spc"), chart_text).unwrap();

        let loaded = load_project(
            root.join("project.ifproj.json")
                .to_string_lossy()
                .into_owned(),
        )
        .unwrap();
        assert_eq!(loaded["manifestJson"], manifest);
        assert_eq!(loaded["charts"][0]["difficulty"], "minimal");
        assert_eq!(loaded["charts"][0]["relativePath"], "minimal.spc");
        assert_eq!(loaded["charts"][0]["text"], chart_text);
        let loaded_root = PathBuf::from(loaded["projectDir"].as_str().unwrap())
            .canonicalize()
            .unwrap();
        assert_eq!(loaded_root, root.canonicalize().unwrap());

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creates_a_fresh_named_project_and_rejects_existing_folders() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let parent = std::env::temp_dir().join(format!("infalsus-editor-parent-{suffix}"));
        fs::create_dir_all(&parent).unwrap();
        let payload = || CreateProjectPayload {
            parent_dir: parent.to_string_lossy().into_owned(),
            folder_name: "Community Chart".into(),
            manifest_json: r#"{"schemaVersion":2,"charts":[]}"#.into(),
            charts: vec![ChartPayload {
                relative_path: "minimal.spc".into(),
                text: "chart(170,4)\n".into(),
            }],
        };

        let created = create_project(payload()).unwrap();
        let root = parent.join("Community Chart");
        assert_eq!(
            PathBuf::from(&created.project_dir).canonicalize().unwrap(),
            root.canonicalize().unwrap(),
        );
        assert!(root.join("project.ifproj.json").is_file());
        assert!(root.join("minimal.spc").is_file());
        assert!(create_project(payload())
            .unwrap_err()
            .starts_with("PROJECT_FOLDER_EXISTS:"));
        assert!(safe_project_folder_name("CON").is_err());
        assert!(safe_project_folder_name("bad:name").is_err());

        let failed_root = parent.join("Broken Project");
        let failed = create_project(CreateProjectPayload {
            parent_dir: parent.to_string_lossy().into_owned(),
            folder_name: "Broken Project".into(),
            manifest_json: "not json".into(),
            charts: vec![],
        });
        assert!(failed.is_err());
        assert!(!failed_root.exists());

        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn detects_and_controls_asset_replacement() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-assets-{suffix}"));
        let source = std::env::temp_dir().join(format!("infalsus-editor-jacket-{suffix}.webp"));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("jacket.webp"), b"old synthetic image").unwrap();
        fs::write(&source, b"new synthetic image").unwrap();

        let status = inspect_project_asset(
            root.to_string_lossy().into_owned(),
            source.to_string_lossy().into_owned(),
            "jacket.webp".into(),
        )
        .unwrap();
        assert_eq!(status.status, "conflict");

        let payload = |allow_overwrite| SavePayload {
            project_dir: root.to_string_lossy().into_owned(),
            manifest_json: r#"{"schemaVersion":2,"charts":[]}"#.into(),
            charts: vec![],
            assets: vec![AssetPayload {
                source_path: source.to_string_lossy().into_owned(),
                relative_path: "jacket.webp".into(),
                allow_overwrite,
            }],
        };
        assert!(save_project(payload(false))
            .unwrap_err()
            .starts_with("ASSET_CONFLICT:"));
        save_project(payload(true)).unwrap();
        assert_eq!(
            fs::read(root.join("jacket.webp")).unwrap(),
            b"new synthetic image"
        );
        let same = inspect_project_asset(
            root.to_string_lossy().into_owned(),
            root.join("jacket.webp").to_string_lossy().into_owned(),
            "jacket.webp".into(),
        )
        .unwrap();
        assert_eq!(same.status, "same");
        let missing = inspect_project_asset(
            root.to_string_lossy().into_owned(),
            source.to_string_lossy().into_owned(),
            "new-jacket.webp".into(),
        )
        .unwrap();
        assert_eq!(missing.status, "missing");

        fs::remove_file(source).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
}
