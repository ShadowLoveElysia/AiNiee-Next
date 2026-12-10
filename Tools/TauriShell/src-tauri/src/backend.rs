use serde::Deserialize;
use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

pub const URL: &str = "http://127.0.0.1:18791";

#[derive(Deserialize)]
struct LifecycleMessage {
    event: String,
    url: Option<String>,
    pid: Option<u32>,
    code: Option<String>,
}

pub struct Backend {
    child: Mutex<Child>,
    input: Mutex<Option<ChildStdin>>,
    pub stopping: AtomicBool,
    pub finished: AtomicBool,
}

impl Backend {
    pub fn launch(package: &Path, workspace: &Path) -> Result<Self, String> {
        let runtime = package.join("runtime");
        let mut command = Command::new(crate::runtime::python(package));
        command
            .args(["-u", "-m", "Tools.TauriShell.backend"])
            .current_dir(workspace)
            .env("UV_PROJECT_ENVIRONMENT", &runtime)
            .env("AINIEE_DESKTOP", "1")
            .env(
                "AINIEE_DESKTOP_LOCATION_FILE",
                workspace
                    .parent()
                    .ok_or("无法定位环境位置配置。")?
                    .join("media-runtime-root.txt"),
            )
            .env_remove("AINIEE_MEDIA_RUNTIME_ROOT")
            .env("AINIEE_DESKTOP_PACKAGE_DIR", package)
            .env(
                "AINIEE_DESKTOP_EXE",
                std::env::current_exe().map_err(|_| "无法定位桌面程序。")?,
            )
            .env("AINIEE_DESKTOP_HOST_PID", std::process::id().to_string())
            .env("PYTHONPATH", workspace)
            .env("PYTHONUTF8", "1")
            .env("PYTHONNOUSERSITE", "1")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .env_remove("PYTHONHOME")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let mut child = command
            .spawn()
            .map_err(|_| "无法启动内置 Python。请重新安装或完整解压应用。".to_owned())?;
        let stdout = child.stdout.take().ok_or("无法连接后端启动通道。")?;
        let input = child.stdin.take();
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if let Ok(message) = serde_json::from_str::<LifecycleMessage>(&line) {
                    let _ = sender.send(message);
                }
            }
        });
        let backend = Self {
            child: Mutex::new(child),
            input: Mutex::new(input),
            stopping: AtomicBool::new(false),
            finished: AtomicBool::new(false),
        };
        let ready = receiver.recv_timeout(Duration::from_secs(120));
        match ready {
            Ok(message)
                if message.event == "ready"
                    && message.url.as_deref() == Some(URL)
                    && message.pid == Some(backend.child.lock().unwrap().id()) =>
            {
                Ok(backend)
            }
            result => {
                backend.shutdown();
                let message = match result.ok().and_then(|message| message.code) {
                    Some(code) if code == "port_in_use" => "本机端口 18791 已被占用。请关闭占用程序后重新启动 AiNiee-Next。",
                    Some(code) if code == "web_assets_missing" => "新版 WebUI 资源缺失。请重新安装或完整解压应用。",
                    _ => "内置后端启动失败或超时。请重新安装应用，并检查安全软件是否阻止内置 Python。",
                };
                Err(message.to_owned())
            }
        }
    }

    pub fn exited(&self) -> bool {
        matches!(self.child.lock().unwrap().try_wait(), Ok(Some(_)))
    }

    pub fn shutdown(&self) {
        if let Some(mut input) = self.input.lock().unwrap().take() {
            let _ = input.write_all(b"shutdown\n");
            let _ = input.flush();
        }
        let deadline = Instant::now() + Duration::from_secs(30);
        while Instant::now() < deadline {
            if self.exited() {
                self.finished.store(true, Ordering::Release);
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
        let mut child = self.child.lock().unwrap();
        if matches!(child.try_wait(), Ok(None)) {
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                let _ = Command::new("taskkill")
                    .args(["/PID", &child.id().to_string(), "/T", "/F"])
                    .creation_flags(0x08000000)
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status();
            }
            #[cfg(unix)]
            {
                // The unreaped backend owns this fresh process group, including its descendants.
                unsafe {
                    libc::killpg(child.id() as libc::pid_t, libc::SIGKILL);
                }
            }
            let _ = child.kill();
            let _ = child.wait();
        }
        self.finished.store(true, Ordering::Release);
    }
}
