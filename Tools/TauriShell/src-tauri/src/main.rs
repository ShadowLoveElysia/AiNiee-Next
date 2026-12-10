#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backend;
mod runtime;
#[cfg(windows)]
mod tray;
mod workspace;

use backend::Backend;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;

fn show_error(message: &str) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let title: Vec<u16> = "AiNiee-Next".encode_utf16().chain(Some(0)).collect();
        let message: Vec<u16> = message.encode_utf16().chain(Some(0)).collect();
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                message.as_ptr(),
                title.as_ptr(),
                MB_OK | MB_ICONERROR,
            );
        }
    }
    #[cfg(not(windows))]
    eprintln!("{message}");
}

fn window_error() -> &'static str {
    #[cfg(windows)]
    {
        "无法创建应用窗口。请检查 Microsoft Edge WebView2 Runtime 是否已安装。"
    }
    #[cfg(target_os = "macos")]
    {
        "无法创建应用窗口。请检查系统版本，并使用适合当前 Mac 的应用包。"
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        "无法创建应用窗口。请检查图形会话以及 GTK 和 WebKitGTK 运行库。"
    }
}

fn find_package(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let adjacent = std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(|parent| parent.join("backend")));
    let bundled = app
        .path()
        .resource_dir()
        .ok()
        .map(|path| path.join("backend"));
    for package in [adjacent, bundled].into_iter().flatten() {
        if runtime::available(&package) {
            return Ok(package);
        }
    }
    Err("应用后端文件缺失。请重新安装，或将便携包完整解压后启动。".to_owned())
}

fn begin_shutdown(app: tauri::AppHandle, backend: Arc<Backend>) {
    if backend.stopping.swap(true, Ordering::AcqRel) {
        return;
    }
    thread::spawn(move || {
        backend.shutdown();
        app.exit(0);
    });
}

fn restore_main_window(app: &tauri::AppHandle) {
    if app
        .try_state::<Arc<Backend>>()
        .is_some_and(|backend| backend.stopping.load(Ordering::Acquire))
    {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        if window
            .unminimize()
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .is_err()
        {
            show_error("无法恢复应用窗口，请再次点击托盘图标或重新打开应用。");
        }
    }
}

fn start(app: &tauri::AppHandle) -> Result<Arc<Backend>, String> {
    let package = find_package(app)?;
    let workspace = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法定位本地应用数据目录。")?
        .join("backend");
    workspace::prepare(
        &package,
        &workspace,
        &app.package_info().version.to_string(),
    )?;
    let backend = Arc::new(Backend::launch(&package, &workspace)?);
    let external_handle = app.clone();
    let first_load = AtomicBool::new(true);
    let window = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::External(backend::URL.parse().unwrap()),
    )
    .title("AiNiee-Next")
    .inner_size(1280.0, 820.0)
    .min_inner_size(900.0, 600.0)
    .center()
    .visible(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .background_color(tauri::window::Color(0, 0, 0, 0))
    .disable_drag_drop_handler()
    .on_navigation(|url| {
        url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(18791)
    })
    .on_page_load(move |window, payload| {
        if payload.event() == tauri::webview::PageLoadEvent::Finished
            && payload.url().scheme() == "http"
            && payload.url().host_str() == Some("127.0.0.1")
            && payload.url().port() == Some(18791)
            && first_load.swap(false, Ordering::AcqRel)
        {
            let _ = window.show();
        }
    })
    .on_new_window(move |url, _| {
        if matches!(url.scheme(), "http" | "https")
            && external_handle
                .opener()
                .open_url(url.as_str(), None::<&str>)
                .is_err()
        {
            show_error("无法使用默认浏览器打开链接。请检查系统默认浏览器设置。");
        }
        tauri::webview::NewWindowResponse::Deny
    })
    .build();
    let window = match window {
        Ok(window) => window,
        Err(_) => {
            backend.shutdown();
            return Err(window_error().to_owned());
        }
    };
    #[cfg(windows)]
    let tray_ready = match tray::setup(app, Arc::clone(&backend)) {
        Ok(()) => true,
        Err(_) => {
            show_error("无法创建系统托盘，当前会话将继续使用任务栏最小化。");
            false
        }
    };
    #[cfg(windows)]
    let tray_window = window.clone();
    let close_backend = Arc::clone(&backend);
    let handle = app.clone();
    window.on_window_event(move |event| {
        #[cfg(windows)]
        if tray_ready
            && matches!(event, WindowEvent::Resized(_))
            && !close_backend.stopping.load(Ordering::Acquire)
            && matches!(tray_window.is_minimized(), Ok(true))
            && tray_window.hide().is_err()
        {
            show_error("无法隐藏应用窗口，将继续保留在任务栏中。");
        }
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            begin_shutdown(handle.clone(), Arc::clone(&close_backend));
        }
    });
    let monitor_backend = Arc::clone(&backend);
    let handle = app.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(500));
        if monitor_backend.stopping.load(Ordering::Acquire) {
            break;
        }
        if monitor_backend.exited() {
            show_error("内置后端意外退出。请重新启动 AiNiee-Next。");
            begin_shutdown(handle, monitor_backend);
            break;
        }
    });
    Ok(backend)
}

fn main() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            restore_main_window(app);
        }))
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .setup(|app| match start(app.handle()) {
            Ok(backend) => {
                app.manage(backend);
                Ok(())
            }
            Err(message) => {
                show_error(&message);
                Err(std::io::Error::other("desktop startup failed").into())
            }
        })
        .build(tauri::generate_context!());
    let app = match result {
        Ok(app) => app,
        Err(_) => return,
    };
    app.run(|app, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if let Some(backend) = app.try_state::<Arc<Backend>>() {
                if !backend.finished.load(Ordering::Acquire) {
                    api.prevent_exit();
                    begin_shutdown(app.clone(), Arc::clone(&backend));
                }
            }
        }
    });
}
