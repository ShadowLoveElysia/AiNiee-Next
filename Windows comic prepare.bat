@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0" || exit /b 1
set "UV_PROJECT_ENVIRONMENT=%CD%\.venv-win"
set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"
if defined UV_INSTALL_DIR set "PATH=%UV_INSTALL_DIR%;%PATH%"
where uv >nul 2>&1
if errorlevel 1 (
    call "Windows prepare.bat"
    if errorlevel 1 goto failed
)
uv run --python 3.12 ainiee_cli.py manga prepare %*
if errorlevel 1 goto failed
echo Manga environment verified. Open Manga in the GUI or WebUI.
popd
if "%~1"=="" pause
exit /b 0

:failed
echo Manga setup failed. Check the release channel, downloads and available disk space.
popd
if "%~1"=="" pause
exit /b 1
