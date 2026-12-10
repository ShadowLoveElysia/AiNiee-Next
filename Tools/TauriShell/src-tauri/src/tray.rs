use crate::{backend::Backend, begin_shutdown, restore_main_window};
use std::sync::Arc;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

pub fn setup(app: &tauri::AppHandle, backend: Arc<Backend>) -> Result<(), String> {
    let icon = app.default_window_icon().cloned().ok_or("应用图标缺失。")?;
    let show = MenuItem::with_id(app, "desktop.tray.show", "显示主窗口", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let quit = MenuItem::with_id(app, "desktop.tray.quit", "退出", true, None::<&str>)
        .map_err(|error| error.to_string())?;
    let menu = Menu::with_items(app, &[&show, &quit]).map_err(|error| error.to_string())?;
    TrayIconBuilder::with_id("desktop-tray")
        .icon(icon)
        .tooltip("AiNiee-Next（点击恢复窗口）")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "desktop.tray.show" => restore_main_window(app),
            "desktop.tray.quit" => begin_shutdown(app.clone(), Arc::clone(&backend)),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            ) {
                restore_main_window(tray.app_handle());
            }
        })
        .build(app)
        .map_err(|error| error.to_string())?;
    Ok(())
}
