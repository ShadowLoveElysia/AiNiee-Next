fn main() {
    let attributes = tauri_build::Attributes::new();
    #[cfg(windows)]
    let attributes = {
        let icon = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tmp/windows-gui/icon.ico");
        println!("cargo:rerun-if-changed={}", icon.display());
        attributes.windows_attributes(tauri_build::WindowsAttributes::new().window_icon_path(icon))
    };
    tauri_build::try_build(attributes).expect("failed to prepare the desktop application");
}
