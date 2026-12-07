use serde::Deserialize;
use std::{fs, io, path::Path};

const CODE_DIRECTORIES: &[&str] = &["ModuleFolders", "Tools", "I18N", "Docs"];
const ROOT_FILES: &[&str] = &[
    "ainiee_cli.py",
    "pyproject.toml",
    "README.md",
    "LICENSE",
    "uv.lock",
    "build-info.json",
    "requirements-windows.txt",
    "requirements-runtime.txt",
];

#[derive(Deserialize)]
struct BuildInfo {
    revision: String,
}

fn ordinary_path(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "symbolic link in application workspace",
        )),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

fn copy_tree(source: &Path, target: &Path, overwrite: bool) -> io::Result<()> {
    ordinary_path(source)?;
    ordinary_path(target)?;
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let source = entry.path();
        let target = target.join(entry.file_name());
        ordinary_path(&source)?;
        ordinary_path(&target)?;
        if entry.file_type()?.is_dir() {
            copy_tree(&source, &target, overwrite)?;
        } else if overwrite || !target.exists() {
            fs::copy(source, target)?;
        }
    }
    Ok(())
}

pub fn prepare(source: &Path, workspace: &Path, version: &str) -> Result<(), String> {
    let prepare = || -> io::Result<()> {
        ordinary_path(workspace)?;
        fs::create_dir_all(workspace)?;
        let revision = fs::read(source.join("build-info.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<BuildInfo>(&bytes).ok())
            .map(|info| info.revision)
            .unwrap_or_else(|| version.to_owned());
        let marker = workspace.join(".desktop-revision");
        if fs::read_to_string(&marker).unwrap_or_default() != revision
            || !workspace.join("Tools/TauriShell/backend.py").is_file()
        {
            for name in CODE_DIRECTORIES {
                let target = workspace.join(name);
                ordinary_path(&target)?;
                if target.exists() {
                    fs::remove_dir_all(&target)?;
                }
                copy_tree(&source.join(name), &target, true)?;
            }
            for name in ROOT_FILES {
                let path = source.join(name);
                if path.is_file() {
                    ordinary_path(&workspace.join(name))?;
                    fs::copy(path, workspace.join(name))?;
                }
            }
            copy_tree(
                &source.join("PluginScripts"),
                &workspace.join("PluginScripts"),
                true,
            )?;
            // Source can be replaced on upgrades; user configuration and models persist.
            copy_tree(&source.join("Resource"), &workspace.join("Resource"), false)?;
            copy_tree(
                &source.join("Resource/Version"),
                &workspace.join("Resource/Version"),
                true,
            )?;
            fs::write(marker, revision)?;
        } else {
            copy_tree(&source.join("Resource"), &workspace.join("Resource"), false)?;
        }
        Ok(())
    };
    prepare()
        .map_err(|_| "无法准备可写应用目录。请检查本地应用数据目录权限及可用磁盘空间。".to_owned())
}
