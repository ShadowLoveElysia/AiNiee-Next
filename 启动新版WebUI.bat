@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title AiNiee-Next - New WebUI
for %%I in ("%~dp0..") do set "AINIEE_REVIEW_ROOT=%%~fI"
pushd "%AINIEE_REVIEW_ROOT%" || goto :failed
set "AINIEE_REVIEW_PORT=18791"
set "AINIEE_REVIEW_DIST=%AINIEE_REVIEW_ROOT%\Tools\WebUI\dist"

echo [AiNiee-Next] Starting the new WebUI...
echo Project: "%AINIEE_REVIEW_ROOT%"
echo This launcher uses your project configuration. It does not start translation.
echo.

where uv >nul 2>&1
if errorlevel 1 (
    echo [ERROR] uv was not found. Install uv, then run this launcher again.
    echo https://docs.astral.sh/uv/getting-started/installation/
    goto :failed
)

if not exist "%AINIEE_REVIEW_DIST%\index.html" (
    where npm >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] No built WebUI found, and npm is unavailable. Install Node.js 22.12 or later.
        goto :failed
    )
    powershell -NoProfile -Command "$p = Get-Item -LiteralPath 'Tools/WebUI/node_modules' -Force -ErrorAction SilentlyContinue; if ($p -and ($p.Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 1 } else { exit 0 }"
    if errorlevel 1 (
        echo [ERROR] node_modules is a linked WSL dependency directory.
        echo Build the WebUI from its existing development environment first.
        goto :failed
    )
    if not exist "Tools\WebUI\node_modules\.bin\vite.cmd" (
        call npm --prefix "Tools\WebUI" ci
        if errorlevel 1 goto :failed
    )
    call npm --prefix "Tools\WebUI" run build
    if errorlevel 1 goto :failed
)

powershell -NoProfile -Command "$port = %AINIEE_REVIEW_PORT%; for ($n=0; $n -lt 10; $n++) { $client=New-Object Net.Sockets.TcpClient; try { $client.Connect('127.0.0.1',$port); $port++ } catch { Write-Output $port; exit 0 } finally { $client.Dispose() } }; exit 1" > "%AINIEE_REVIEW_ROOT%\tmp\webui-launch-port.txt"
if errorlevel 1 (
    echo [ERROR] No free loopback port was found in the review port range.
    goto :failed
)
set /p AINIEE_REVIEW_PORT=<"%AINIEE_REVIEW_ROOT%\tmp\webui-launch-port.txt"
echo [INFO] Starting a new server on http://127.0.0.1:%AINIEE_REVIEW_PORT%/#/api-settings

set "UV_PROJECT_ENVIRONMENT=%AINIEE_REVIEW_ROOT%\tmp\webui-runtime-win"
echo [INFO] Preparing Python dependencies with uv. The first launch can take a while.
uv sync --locked
if errorlevel 1 goto :failed

start "" /b powershell -NoProfile -Command "$owner=(Get-CimInstance Win32_Process -Filter ('ProcessId=' + $PID)).ParentProcessId; $url = 'http://127.0.0.1:%AINIEE_REVIEW_PORT%/'; for ($i=0; $i -lt 90; $i++) { if (-not (Get-Process -Id $owner -ErrorAction SilentlyContinue)) { exit 1 }; try { $r = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content -match '<title>AiNiee-Next</title>') { Start-Process ($url + '#/api-settings'); exit 0 } } catch {}; Start-Sleep -Seconds 1 }; Write-Host '[ERROR] WebUI did not become ready. Check the server output.'"
echo [INFO] Keep this window open. Press Ctrl+C to stop the WebUI.
uv run --no-sync python -m Tools.APIServer.server --host 127.0.0.1 --port %AINIEE_REVIEW_PORT% --serve-web --web-dist "%AINIEE_REVIEW_DIST%"
if errorlevel 1 goto :failed
popd
exit /b 0

:failed
echo.
echo [ERROR] The WebUI did not start. Review the messages above.
pause
exit /b 1
