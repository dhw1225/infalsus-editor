fn main() {
    // Tauri embeds the Windows icon in resource.lib. An icon-only edit must
    // rebuild that library even when tauri.conf.json has not changed.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
