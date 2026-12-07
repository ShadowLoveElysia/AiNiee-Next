use std::{
    fs,
    path::{Path, PathBuf},
};

pub fn python(package: &Path) -> PathBuf {
    let relative = if cfg!(windows) {
        "runtime/python.exe"
    } else {
        "runtime/bin/python3"
    };
    package.join(relative)
}

pub fn available(package: &Path) -> bool {
    if !package.join("Tools/TauriShell/backend.py").is_file() {
        return false;
    }
    let Ok(root) = package.canonicalize() else {
        return false;
    };
    let Ok(runtime) = package.join("runtime").canonicalize() else {
        return false;
    };
    if !runtime.starts_with(root) {
        return false;
    }
    let interpreter = python(package);
    let Ok(resolved) = interpreter.canonicalize() else {
        return false;
    };
    if !resolved.starts_with(runtime) {
        return false;
    }
    let Ok(metadata) = fs::metadata(interpreter) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    true
}
