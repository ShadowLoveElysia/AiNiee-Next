fn main() {
    let icon =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tmp/windows-gui/icon.ico");
    println!("cargo:rerun-if-changed={}", icon.display());
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new().window_icon_path(icon)),
    )
    .expect("failed to prepare the desktop application");
}
