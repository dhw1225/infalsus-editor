use atomic_write_file::AtomicWriteFile;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::ipc::Response;
use tauri::Manager;

const MAX_MANIFEST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_NATIVE_CHART_BYTES: u64 = 16 * 1024 * 1024;
const MAX_CREATOR_ASSET_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_PREFERENCES_BYTES: u64 = 1024 * 1024;
const MAX_AUTOSAVE_BYTES: u64 = 64 * 1024 * 1024;
static SAVE_LOCK: Mutex<()> = Mutex::new(());
static APP_DATA_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum AppDataKind {
    Preferences,
    Autosave,
}

impl AppDataKind {
    fn limit(self) -> u64 {
        match self {
            Self::Preferences => MAX_PREFERENCES_BYTES,
            Self::Autosave => MAX_AUTOSAVE_BYTES,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Preferences => "preferences",
            Self::Autosave => "autosave",
        }
    }

    fn relative_path(self) -> PathBuf {
        match self {
            Self::Preferences => PathBuf::from("settings.v1.json"),
            Self::Autosave => PathBuf::from("recovery").join("autosave-v2.json"),
        }
    }
}

fn app_data_path(app: &tauri::AppHandle, kind: AppDataKind) -> Result<PathBuf, String> {
    match kind {
        AppDataKind::Preferences => app
            .path()
            .app_config_dir()
            .map(|root| root.join(kind.relative_path())),
        AppDataKind::Autosave => app
            .path()
            .app_local_data_dir()
            .map(|root| root.join(kind.relative_path())),
    }
    .map_err(|error| error.to_string())
}

fn read_app_data_path(path: &Path, kind: AppDataKind) -> Result<Option<String>, String> {
    let _guard = APP_DATA_LOCK
        .lock()
        .map_err(|_| "Application data lock is poisoned".to_string())?;
    let metadata = match path.metadata() {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !metadata.is_file() {
        return Err(format!("{} data is not a regular file", kind.label()));
    }
    if metadata.len() > kind.limit() {
        return Err(format!("{} data exceeds its size limit", kind.label()));
    }
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(kind.limit() + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > kind.limit() {
        return Err(format!("{} data exceeds its size limit", kind.label()));
    }
    String::from_utf8(bytes)
        .map(Some)
        .map_err(|error| format!("{} data must be UTF-8: {error}", kind.label()))
}

fn write_app_data_path(path: &Path, kind: AppDataKind, contents: &str) -> Result<(), String> {
    if contents.len() as u64 > kind.limit() {
        return Err(format!("{} data exceeds its size limit", kind.label()));
    }
    let _guard = APP_DATA_LOCK
        .lock()
        .map_err(|_| "Application data lock is poisoned".to_string())?;
    write_atomic(path, contents.as_bytes())
}

#[tauri::command]
fn read_app_data(app: tauri::AppHandle, kind: AppDataKind) -> Result<Option<String>, String> {
    read_app_data_path(&app_data_path(&app, kind)?, kind)
}

#[tauri::command]
fn write_app_data(
    app: tauri::AppHandle,
    kind: AppDataKind,
    contents: String,
) -> Result<(), String> {
    write_app_data_path(&app_data_path(&app, kind)?, kind, &contents)?;
    log::info!("Updated {} application data", kind.label());
    Ok(())
}

#[tauri::command]
fn remove_app_data(app: tauri::AppHandle, kind: AppDataKind) -> Result<(), String> {
    let path = app_data_path(&app, kind)?;
    let _guard = APP_DATA_LOCK
        .lock()
        .map_err(|_| "Application data lock is poisoned".to_string())?;
    match fs::remove_file(path) {
        Ok(()) => log::info!("Removed {} application data", kind.label()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    Ok(())
}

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

fn safe_project_child_name(value: &str) -> Result<&str, String> {
    if value.is_empty() || value.trim().is_empty() {
        return Err("Project file name cannot be empty".into());
    }
    if value.ends_with([' ', '.']) {
        return Err("Project file name cannot end with a space or period".into());
    }
    if value
        .chars()
        .any(|character| character < ' ' || "<>:\"/\\|?*".contains(character))
    {
        return Err("Project file name contains characters forbidden by Windows".into());
    }
    let path = Path::new(value);
    let components: Vec<Component<'_>> = path.components().collect();
    if components.len() != 1 || !matches!(components[0], Component::Normal(_)) {
        return Err("Project file name must be one direct child name".into());
    }
    let base = value.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (base.len() == 4
            && (base.starts_with("COM") || base.starts_with("LPT"))
            && matches!(base.as_bytes()[3], b'1'..=b'9'));
    if reserved {
        return Err("Project file name is reserved by Windows".into());
    }
    Ok(value)
}

fn safe_project_folder_name(value: &str) -> Result<&str, String> {
    safe_project_child_name(value)
}

fn safe_relative_chart_path(value: &str) -> Result<PathBuf, String> {
    safe_project_child_name(value)?;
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
    safe_project_child_name(value)?;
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
    if absolute
        .metadata()
        .map_err(|error| error.to_string())?
        .len()
        > MAX_CREATOR_ASSET_BYTES
    {
        return Err("Creator asset exceeds the 1 GiB safety limit".into());
    }
    Ok(absolute)
}

fn ensure_existing_target_inside(root: &Path, target: &Path) -> Result<(), String> {
    match fs::symlink_metadata(target) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    }
    let canonical = target.canonicalize().map_err(|error| error.to_string())?;
    if !canonical.starts_with(root) {
        return Err("Project target resolves outside the project directory".into());
    }
    Ok(())
}

fn project_target_identity(root: &Path, target: &Path) -> Result<String, String> {
    ensure_existing_target_inside(root, target)?;
    let identity = match fs::symlink_metadata(target) {
        Ok(_) => target.canonicalize().map_err(|error| error.to_string())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => target.to_path_buf(),
        Err(error) => return Err(error.to_string()),
    };
    Ok(normalized_name(&identity))
}

fn register_destination_identity(
    registry: &mut HashSet<String>,
    root: &Path,
    target: &Path,
) -> Result<(), String> {
    if !registry.insert(project_target_identity(root, target)?) {
        return Err(format!(
            "Project destinations resolve to the same target: {}",
            target.display()
        ));
    }
    Ok(())
}

fn read_text_limited(path: &Path, limit: u64, label: &str) -> Result<String, String> {
    let size = path.metadata().map_err(|error| error.to_string())?.len();
    if size > limit {
        return Err(format!("{label} exceeds the 16 MiB safety limit"));
    }
    let file = fs::File::open(path).map_err(|error| format!("Unable to read {label}: {error}"))?;
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Unable to read {label}: {error}"))?;
    if bytes.len() as u64 > limit {
        return Err(format!("{label} exceeds the 16 MiB safety limit"));
    }
    String::from_utf8(bytes).map_err(|error| format!("Unable to read {label}: {error}"))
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
    let source_file = fs::File::open(source).map_err(|error| error.to_string())?;
    let mut destination_file =
        AtomicWriteFile::open(destination).map_err(|error| error.to_string())?;
    let mut limited_source = source_file.take(MAX_CREATOR_ASSET_BYTES + 1);
    let copied = std::io::copy(&mut limited_source, &mut destination_file)
        .map_err(|error| error.to_string())?;
    if copied > MAX_CREATOR_ASSET_BYTES {
        return Err("Creator asset exceeds the 1 GiB safety limit".into());
    }
    destination_file.commit().map_err(|error| error.to_string())
}

struct ManifestPathSet {
    chart_paths: HashSet<String>,
    asset_paths: HashSet<String>,
}

fn normalized_name(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

fn register_project_target(registry: &mut HashSet<String>, path: &Path) -> Result<String, String> {
    let normalized = normalized_name(path);
    if !registry.insert(normalized.clone()) {
        return Err(format!(
            "Project targets conflict case-insensitively: {}",
            path.display()
        ));
    }
    Ok(normalized)
}

fn validate_manifest_paths(manifest_json: &str) -> Result<(Value, ManifestPathSet), String> {
    if manifest_json.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("Project manifest exceeds the 16 MiB safety limit".into());
    }
    let manifest: Value = serde_json::from_str(manifest_json)
        .map_err(|error| format!("Invalid manifest JSON: {error}"))?;
    let references = manifest
        .get("charts")
        .and_then(Value::as_array)
        .ok_or_else(|| "Manifest has no chart references".to_string())?;
    let mut registry = HashSet::from(["project.ifproj.json".to_string()]);
    let mut chart_paths = HashSet::new();
    for reference in references {
        let value = reference
            .get("chartFile")
            .and_then(Value::as_str)
            .ok_or_else(|| "Chart reference has no chartFile".to_string())?;
        let path = safe_relative_chart_path(value)?;
        let normalized = register_project_target(&mut registry, &path)?;
        chart_paths.insert(normalized);
    }
    let mut asset_paths = HashSet::new();
    if let Some(assets) = manifest.get("assets") {
        let assets = assets
            .as_object()
            .ok_or_else(|| "Manifest assets must be an object".to_string())?;
        for kind in ["audio", "jacket"] {
            let Some(value) = assets.get(kind) else {
                continue;
            };
            if value.is_null() {
                continue;
            }
            let value = value
                .as_str()
                .ok_or_else(|| format!("Manifest asset {kind} must be a file name"))?;
            let path = safe_relative_asset_path(value)?;
            let normalized = register_project_target(&mut registry, &path)?;
            asset_paths.insert(normalized);
        }
    }
    Ok((
        manifest,
        ManifestPathSet {
            chart_paths,
            asset_paths,
        },
    ))
}

fn validate_payload_paths(
    paths: &ManifestPathSet,
    charts: &[ChartPayload],
    assets: &[AssetPayload],
) -> Result<(), String> {
    let mut chart_paths = HashSet::new();
    for chart in charts {
        let relative = safe_relative_chart_path(&chart.relative_path)?;
        if chart.text.len() as u64 > MAX_NATIVE_CHART_BYTES {
            return Err(format!(
                "Native chart {} exceeds the 16 MiB safety limit",
                relative.display()
            ));
        }
        if !chart_paths.insert(normalized_name(&relative)) {
            return Err(format!("Duplicate chart payload: {}", relative.display()));
        }
    }
    if chart_paths != paths.chart_paths {
        return Err("Chart payload paths do not exactly match manifest references".into());
    }
    let mut asset_paths = HashSet::new();
    for asset in assets {
        let relative = safe_relative_asset_path(&asset.relative_path)?;
        let normalized = normalized_name(&relative);
        if !paths.asset_paths.contains(&normalized) {
            return Err(format!(
                "Asset payload is not referenced by the manifest: {}",
                relative.display()
            ));
        }
        if !asset_paths.insert(normalized) {
            return Err(format!("Duplicate asset payload: {}", relative.display()));
        }
    }
    Ok(())
}

fn previous_chart_paths(root: &Path) -> (Vec<PathBuf>, Vec<String>) {
    let manifest_path = root.join("project.ifproj.json");
    if !manifest_path.is_file() {
        return (Vec::new(), Vec::new());
    }
    let mut warnings = Vec::new();
    let text = match read_text_limited(&manifest_path, MAX_MANIFEST_BYTES, "old project manifest") {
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
    let _save_guard = SAVE_LOCK
        .lock()
        .map_err(|_| "Project save lock is poisoned".to_string())?;
    let root = ensure_safe_existing_directory(Path::new(&payload.project_dir))?;
    let (_, manifest_paths) = validate_manifest_paths(&payload.manifest_json)?;
    validate_payload_paths(&manifest_paths, &payload.charts, &payload.assets)?;
    let mut destination_identities = HashSet::new();
    register_destination_identity(
        &mut destination_identities,
        &root,
        &root.join("project.ifproj.json"),
    )?;
    let (previous_paths, mut warnings) = previous_chart_paths(&root);
    let mut validated_charts = Vec::with_capacity(payload.charts.len());
    for chart in &payload.charts {
        let relative = safe_relative_chart_path(&chart.relative_path)?;
        register_destination_identity(&mut destination_identities, &root, &root.join(&relative))?;
        validated_charts.push((relative, chart));
    }
    let mut validated_assets = Vec::with_capacity(payload.assets.len());
    for asset in &payload.assets {
        let source = canonical_creator_asset(Path::new(&asset.source_path))?;
        let relative = safe_relative_asset_path(&asset.relative_path)?;
        let destination = root.join(&relative);
        register_destination_identity(&mut destination_identities, &root, &destination)?;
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

    let current_paths: HashSet<String> = validated_charts
        .iter()
        .map(|(relative, _)| normalized_name(relative))
        .collect();
    for relative in previous_paths {
        if current_paths.contains(&normalized_name(&relative)) {
            continue;
        }
        let stale = root.join(&relative);
        if let Err(error) = ensure_existing_target_inside(&root, &stale) {
            warnings.push(format!(
                "工程已保存，但旧谱面 {} 的路径不安全，未删除：{error}",
                relative.display()
            ));
            continue;
        }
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
    ensure_existing_target_inside(&root, &destination)?;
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
    let file = fs::File::open(source).map_err(|error| error.to_string())?;
    let size = file.metadata().map_err(|error| error.to_string())?.len();
    if size > MAX_CREATOR_ASSET_BYTES {
        return Err("Creator asset exceeds the 1 GiB safety limit".into());
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(MAX_CREATOR_ASSET_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_CREATOR_ASSET_BYTES {
        return Err("Creator asset exceeds the 1 GiB safety limit".into());
    }
    Ok(Response::new(bytes))
}

#[tauri::command]
fn read_project_asset(project_dir: String, relative_path: String) -> Result<Response, String> {
    let root = ensure_safe_existing_directory(Path::new(&project_dir))?;
    let relative = safe_relative_asset_path(&relative_path)?;
    let target = root.join(relative);
    ensure_existing_target_inside(&root, &target)?;
    read_creator_asset(target.to_string_lossy().into_owned())
}

#[tauri::command]
fn load_project(manifest_path: String) -> Result<Value, String> {
    let requested_manifest = Path::new(&manifest_path);
    let file_name = requested_manifest
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if !file_name.eq_ignore_ascii_case("project.ifproj.json") {
        return Err("Project manifest must be named project.ifproj.json".into());
    }
    let requested_root = requested_manifest
        .parent()
        .ok_or_else(|| "Project manifest has no parent directory".to_string())?;
    let root = ensure_safe_existing_directory(requested_root)?;
    let manifest_path = root.join(file_name);
    ensure_existing_target_inside(&root, &manifest_path)?;
    let manifest_path = manifest_path
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if !manifest_path.is_file() {
        return Err("Project manifest path is not a file".into());
    }
    let manifest_text = read_text_limited(&manifest_path, MAX_MANIFEST_BYTES, "project manifest")?;
    let (manifest, _) = validate_manifest_paths(&manifest_text)?;
    let references = manifest
        .get("charts")
        .and_then(Value::as_array)
        .ok_or_else(|| "Manifest has no chart references".to_string())?;
    let mut destination_identities = HashSet::new();
    register_destination_identity(&mut destination_identities, &root, &manifest_path)?;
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
        let chart_path = root.join(&relative);
        register_destination_identity(&mut destination_identities, &root, &chart_path)?;
        let chart_text = read_text_limited(
            &chart_path,
            MAX_NATIVE_CHART_BYTES,
            &format!("{difficulty} chart"),
        )?;
        charts.push(json!({
            "difficulty": difficulty,
            "relativePath": relative.to_string_lossy(),
            "text": chart_text,
        }));
    }
    if let Some(assets) = manifest.get("assets").and_then(Value::as_object) {
        for kind in ["audio", "jacket"] {
            let Some(relative) = assets.get(kind).and_then(Value::as_str) else {
                continue;
            };
            let relative = safe_relative_asset_path(relative)?;
            register_destination_identity(
                &mut destination_identities,
                &root,
                &root.join(relative),
            )?;
        }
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
    if metadata.len() > MAX_NATIVE_CHART_BYTES {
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
        .plugin(
            tauri_plugin_log::Builder::new()
                .clear_targets()
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir { file_name: None },
                ))
                .level(log::LevelFilter::Info)
                .max_file_size(2 * 1024 * 1024)
                .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            read_app_data,
            write_app_data,
            remove_app_data,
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
    fn app_data_kinds_are_fixed_and_use_standard_relative_files() {
        let preferences: AppDataKind = serde_json::from_str(r#""preferences""#).unwrap();
        let autosave: AppDataKind = serde_json::from_str(r#""autosave""#).unwrap();
        assert_eq!(
            preferences.relative_path(),
            PathBuf::from("settings.v1.json")
        );
        assert_eq!(
            autosave.relative_path(),
            PathBuf::from("recovery").join("autosave-v2.json")
        );
        assert!(serde_json::from_str::<AppDataKind>(r#""../project.spc""#).is_err());
    }

    #[test]
    fn app_data_enforces_kind_specific_size_limits() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-app-data-{suffix}"));
        let preferences = root.join("settings.v1.json");
        assert!(write_app_data_path(
            &preferences,
            AppDataKind::Preferences,
            &"x".repeat(MAX_PREFERENCES_BYTES as usize + 1),
        )
        .is_err());
        write_app_data_path(&preferences, AppDataKind::Preferences, "{}\n").unwrap();
        assert_eq!(
            read_app_data_path(&preferences, AppDataKind::Preferences)
                .unwrap()
                .as_deref(),
            Some("{}\n")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn concurrent_app_data_writes_never_interleave() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-app-data-fifo-{suffix}"));
        let path = root.join("recovery").join("autosave-v2.json");
        let first_path = path.clone();
        let second_path = path.clone();
        let first = std::thread::spawn(move || {
            write_app_data_path(&first_path, AppDataKind::Autosave, &"a".repeat(8192))
        });
        let second = std::thread::spawn(move || {
            write_app_data_path(&second_path, AppDataKind::Autosave, &"b".repeat(8192))
        });
        first.join().unwrap().unwrap();
        second.join().unwrap().unwrap();
        let contents = fs::read_to_string(&path).unwrap();
        assert!(contents == "a".repeat(8192) || contents == "b".repeat(8192));
        fs::remove_dir_all(root).unwrap();
    }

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
        assert!(safe_relative_asset_path("CON").is_err());
        assert!(safe_relative_asset_path("project.ifproj.json").is_ok());
    }

    #[test]
    fn rejects_case_insensitive_manifest_target_conflicts() {
        assert!(validate_manifest_paths(
            r#"{"charts":[{"chartFile":"Minimal.spc"},{"chartFile":"minimal.spc"}]}"#
        )
        .is_err());
        assert!(validate_manifest_paths(
            r#"{"charts":[{"chartFile":"minimal.spc"}],"assets":{"audio":"MINIMAL.SPC"}}"#
        )
        .is_err());
        assert!(validate_manifest_paths(
            r#"{"charts":[],"assets":{"jacket":"PROJECT.IFPROJ.JSON"}}"#
        )
        .is_err());
    }

    #[test]
    fn requires_chart_payloads_to_match_manifest_references() {
        let (_, paths) = validate_manifest_paths(
            r#"{"charts":[{"chartFile":"minimal.spc"}],"assets":{"audio":"song.ogg"}}"#,
        )
        .unwrap();
        assert!(validate_payload_paths(
            &paths,
            &[ChartPayload {
                relative_path: "minimal.spc".into(),
                text: "chart(170,4)\n".into(),
            }],
            &[],
        )
        .is_ok());
        assert!(validate_payload_paths(&paths, &[], &[]).is_err());
        assert!(validate_payload_paths(
            &paths,
            &[ChartPayload {
                relative_path: "forbidden.spc".into(),
                text: "chart(170,4)\n".into(),
            }],
            &[],
        )
        .is_err());
    }

    #[test]
    fn rejects_existing_targets_that_resolve_outside_root() {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("infalsus-editor-containment-{suffix}"));
        let outside = std::env::temp_dir().join(format!("infalsus-editor-outside-{suffix}.spc"));
        fs::create_dir_all(&root).unwrap();
        fs::write(&outside, b"outside").unwrap();
        let canonical_root = root.canonicalize().unwrap();
        assert!(ensure_existing_target_inside(&canonical_root, &outside).is_err());
        fs::remove_file(outside).unwrap();
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn rejects_oversized_manifest_and_chart_payloads() {
        let oversized_manifest = "x".repeat(MAX_MANIFEST_BYTES as usize + 1);
        assert!(validate_manifest_paths(&oversized_manifest).is_err());
        let (_, paths) =
            validate_manifest_paths(r#"{"charts":[{"chartFile":"minimal.spc"}]}"#).unwrap();
        assert!(validate_payload_paths(
            &paths,
            &[ChartPayload {
                relative_path: "minimal.spc".into(),
                text: "x".repeat(MAX_NATIVE_CHART_BYTES as usize + 1),
            }],
            &[],
        )
        .is_err());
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
            manifest_json: r#"{"schemaVersion":2,"charts":[{"difficulty":"minimal","chartFile":"minimal.spc"}]}"#.into(),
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
            manifest_json: r#"{"schemaVersion":2,"charts":[{"difficulty":"minimal","chartFile":"minimal.spc"}],"assets":{"audio":"song.ogg"}}"#.into(),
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
        let payload = || {
            CreateProjectPayload {
            parent_dir: parent.to_string_lossy().into_owned(),
            folder_name: "Community Chart".into(),
            manifest_json: r#"{"schemaVersion":2,"charts":[{"difficulty":"minimal","chartFile":"minimal.spc"}]}"#.into(),
            charts: vec![ChartPayload {
                relative_path: "minimal.spc".into(),
                text: "chart(170,4)\n".into(),
            }],
        }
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
            manifest_json: r#"{"schemaVersion":2,"charts":[],"assets":{"jacket":"jacket.webp"}}"#
                .into(),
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
