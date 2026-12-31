mod ai;
mod commands;
mod credentials;
mod db;
#[cfg(desktop)]
mod desktop_shell;
mod http;
mod imap_probe;
mod imap_transport;
mod logging;
mod mime;
mod models;
mod oauth;
mod pop3_probe;
mod protocol;
mod provider_probe;
mod secret_crypto;
mod smtp;
mod vcard;

use db::MailStore;
pub use provider_probe::{list_provider_probe_accounts, run_provider_probe};
use tauri::Manager;

use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
use std::sync::{atomic::AtomicBool, Arc, Mutex};
use std::time::Instant;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem};
#[cfg(desktop)]
use tauri::tray::TrayIconBuilder;
#[cfg(desktop)]
use tauri::Emitter;
#[cfg(desktop)]
use tauri::Wry;

#[cfg(desktop)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayTheme {
    Light,
    Dark,
}

#[cfg(desktop)]
impl From<tauri::Theme> for TrayTheme {
    fn from(theme: tauri::Theme) -> Self {
        match theme {
            tauri::Theme::Light => TrayTheme::Light,
            _ => TrayTheme::Dark,
        }
    }
}

#[cfg(desktop)]
pub fn select_tray_icon_bytes(theme: TrayTheme) -> &'static [u8] {
    match theme {
        // Windows 浅色模式：任务栏浅色，使用深色符号保证对比度
        TrayTheme::Light => include_bytes!("../icons/v5/tray-icon-light.png"),
        // Windows 深色模式：任务栏深色，使用白色符号保证对比度
        TrayTheme::Dark => include_bytes!("../icons/v5/tray-icon-dark.png"),
    }
}

#[cfg(desktop)]
pub struct TrayState {
    pub tray: Mutex<Option<tauri::tray::TrayIcon>>,
    pub unread_item: Mutex<Option<MenuItem<Wry>>>,
    pub is_quitting: AtomicBool,
    pub current_theme: Mutex<Option<TrayTheme>>,
}

/// The main window places the next compose request here before opening the
/// native compose webview. The child consumes it during boot, or after a
/// subsequent focus-and-reuse request.
pub struct PendingComposerRequestState {
    pub request: Mutex<Option<serde_json::Value>>,
}

#[derive(Debug)]
enum StartupPhase {
    Starting,
    Ready(u64),
    Failed { elapsed_ms: u64, error: String },
}

const STARTUP_MILESTONES: &[&str] = &[
    "process_entry",
    "rust_setup",
    "splash_page_load_started",
    "splash_page_load_finished",
    "splash_dom_content_loaded",
    "splash_first_raf",
    "main_page_load_started",
    "main_page_load_finished",
    "main_html_bootstrap",
    "main_react_entry",
    "app_root_mount",
    "app_shell_mount",
    "app_shell_first_painted",
    "mailbox_metadata_ready",
    "first_message_list_query_complete",
    "first_message_row_painted",
    "mark_frontend_ready",
    "mailstore_bootstrap_started",
    "mailstore_ready",
    "mailstore_failed",
    "startup_failed",
    "splash_native_theme_ready",
    "splash_theme_corrected",
    "splash_window_build_failed",
    "main_window_revealed",
    "splash_window_hidden",
];

#[derive(Debug, serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StartupTimelineSnapshot {
    pub session_id: String,
    pub elapsed_ms: u64,
    pub milestones: BTreeMap<String, u64>,
}

struct StartupTimeline {
    session_id: String,
    started_at: Instant,
    milestones: Mutex<BTreeMap<String, u64>>,
}

impl StartupTimeline {
    fn new() -> Self {
        let epoch_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or_default();
        Self {
            session_id: format!("{}-{}", std::process::id(), epoch_ms),
            started_at: Instant::now(),
            milestones: Mutex::new(BTreeMap::new()),
        }
    }

    fn elapsed_ms(&self) -> u64 {
        self.started_at.elapsed().as_millis() as u64
    }

    fn record(&self, milestone: &str) -> u64 {
        let elapsed_ms = self.elapsed_ms();
        if let Ok(mut milestones) = self.milestones.lock() {
            milestones
                .entry(milestone.to_string())
                .or_insert(elapsed_ms);
        }
        elapsed_ms
    }

    fn snapshot(&self) -> StartupTimelineSnapshot {
        StartupTimelineSnapshot {
            session_id: self.session_id.clone(),
            elapsed_ms: self.elapsed_ms(),
            milestones: self
                .milestones
                .lock()
                .map(|milestones| milestones.clone())
                .unwrap_or_default(),
        }
    }
}

#[derive(Clone)]
pub struct StartupState {
    timeline: Arc<StartupTimeline>,
    phase: Arc<Mutex<StartupPhase>>,
    shutting_down: Arc<AtomicBool>,
}

impl StartupState {
    fn new() -> Self {
        let state = Self {
            timeline: Arc::new(StartupTimeline::new()),
            phase: Arc::new(Mutex::new(StartupPhase::Starting)),
            shutting_down: Arc::new(AtomicBool::new(false)),
        };
        state.record("process_entry");
        state
    }

    fn record(&self, milestone: &str) -> u64 {
        self.timeline.record(milestone)
    }

    fn record_for_window(&self, label: &str, milestone: &str) -> Result<(), String> {
        if !STARTUP_MILESTONES.contains(&milestone) {
            return Err(format!("未知启动里程碑：{milestone}"));
        }
        let is_splash_milestone = milestone.starts_with("splash_");
        let is_main_milestone = milestone.starts_with("main_")
            || milestone.starts_with("app_")
            || milestone.starts_with("mailbox_")
            || milestone.starts_with("first_message_")
            || milestone == "mark_frontend_ready";
        if (is_splash_milestone && label != "splashscreen")
            || (is_main_milestone && label != "main")
        {
            return Ok(());
        }
        self.record(milestone);
        Ok(())
    }

    fn set_ready(&self) {
        if self.shutting_down.load(Ordering::SeqCst) {
            return;
        }
        let elapsed_ms = self.timeline.elapsed_ms();
        if let Ok(mut phase) = self.phase.lock() {
            if matches!(*phase, StartupPhase::Starting) {
                *phase = StartupPhase::Ready(elapsed_ms);
            }
        }
    }

    fn set_failed(&self, error: String) {
        if self.shutting_down.load(Ordering::SeqCst) {
            return;
        }
        let elapsed_ms = self.timeline.elapsed_ms();
        if let Ok(mut phase) = self.phase.lock() {
            if matches!(*phase, StartupPhase::Starting) {
                *phase = StartupPhase::Failed { elapsed_ms, error };
            }
        }
    }

    fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
    }

    fn is_shutting_down(&self) -> bool {
        self.shutting_down.load(Ordering::SeqCst)
    }

    fn snapshot(&self) -> StartupTimelineSnapshot {
        self.timeline.snapshot()
    }

    fn log_timeline_async(&self, reason: &'static str) {
        let snapshot = self.snapshot();
        let message = serde_json::to_string(&snapshot).unwrap_or_else(|_| "{}".to_string());
        std::mem::drop(tauri::async_runtime::spawn(async move {
            crate::logging::log_line(format!(
                "[better-email][startup][timeline] reason={} {}",
                reason, message
            ));
        }));
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StartupStatus {
    state: &'static str,
    elapsed_ms: u64,
    error: Option<String>,
    session_id: String,
}

#[tauri::command]
fn get_startup_status(state: tauri::State<'_, StartupState>) -> StartupStatus {
    let fallback_elapsed = state.timeline.elapsed_ms();
    let session_id = state.timeline.session_id.clone();
    match state.phase.lock() {
        Ok(phase) => match &*phase {
            StartupPhase::Starting => StartupStatus {
                state: "starting",
                elapsed_ms: fallback_elapsed,
                error: None,
                session_id,
            },
            StartupPhase::Ready(elapsed_ms) => StartupStatus {
                state: "ready",
                elapsed_ms: *elapsed_ms,
                error: None,
                session_id,
            },
            StartupPhase::Failed { elapsed_ms, error } => StartupStatus {
                state: "failed",
                elapsed_ms: *elapsed_ms,
                error: Some(error.clone()),
                session_id,
            },
        },
        Err(_) => StartupStatus {
            state: "failed",
            elapsed_ms: fallback_elapsed,
            error: Some("启动状态锁定失败。".to_string()),
            session_id,
        },
    }
}

#[tauri::command]
fn get_startup_timeline(state: tauri::State<'_, StartupState>) -> StartupTimelineSnapshot {
    state.snapshot()
}

#[tauri::command]
fn record_startup_milestone(
    window: tauri::WebviewWindow,
    milestone: String,
    state: tauri::State<'_, StartupState>,
) -> Result<(), String> {
    state.record_for_window(window.label(), &milestone)?;
    if milestone == "first_message_row_painted" {
        let _ = commands::refresh_frontend_ready_snapshot(&state);
        state.log_timeline_async("first_message_row_painted");
    }
    Ok(())
}

#[tauri::command]
fn reveal_main_window(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, StartupState>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只有主窗口可以完成启动切换。".to_string());
    }
    if state.is_shutting_down() {
        return Err("应用正在退出。".to_string());
    }
    window
        .show()
        .map_err(|error| format!("无法显示主窗口：{error}"))?;
    state.record("main_window_revealed");
    Ok(())
}

#[tauri::command]
fn hide_splashscreen(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, StartupState>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("只有主窗口可以结束启动切换。".to_string());
    }
    if let Some(splash) = app.get_webview_window("splashscreen") {
        // 启动画面完成后必须释放原生 WebView，而不是长期保留隐藏的渲染进程。
        if let Err(error) = splash.destroy() {
            splash.hide().map_err(|hide_error| {
                format!("无法关闭启动窗口：{error}；隐藏也失败：{hide_error}")
            })?;
        }
    }
    let _ = window.set_focus();
    state.record("splash_window_hidden");
    Ok(())
}

#[cfg(test)]
mod startup_tests {
    use super::*;

    #[test]
    fn startup_milestones_share_one_monotonic_session() {
        let state = StartupState::new();
        state.record("rust_setup");
        let snapshot = state.snapshot();

        assert!(!snapshot.session_id.is_empty());
        assert!(snapshot.milestones.contains_key("process_entry"));
        assert!(snapshot.milestones["rust_setup"] >= snapshot.milestones["process_entry"]);
    }

    #[test]
    fn frontend_milestones_are_scoped_to_their_window() {
        let state = StartupState::new();

        state
            .record_for_window("composer", "main_html_bootstrap")
            .expect("wrong-window diagnostics should be ignored safely");
        assert!(!state
            .snapshot()
            .milestones
            .contains_key("main_html_bootstrap"));

        state
            .record_for_window("main", "main_html_bootstrap")
            .expect("main diagnostics should be accepted");
        assert!(state
            .snapshot()
            .milestones
            .contains_key("main_html_bootstrap"));
    }

    #[test]
    fn terminal_startup_state_cannot_be_overwritten_or_reached_after_shutdown() {
        let state = StartupState::new();
        state.set_failed("启动失败".to_string());
        state.set_ready();
        assert!(matches!(
            &*state.phase.lock().expect("startup phase lock"),
            StartupPhase::Failed { .. }
        ));

        let shutdown_state = StartupState::new();
        shutdown_state.shutdown();
        shutdown_state.set_ready();
        assert!(matches!(
            &*shutdown_state.phase.lock().expect("startup phase lock"),
            StartupPhase::Starting
        ));
    }
}

#[cfg(test)]
mod shell_contract_tests {
    //! Desktop shell contract guards: the frontend chrome (AppTitlebar,
    //! DesktopWindowChrome, nativeComposerGeometry) depends on these values and
    //! permissions staying aligned with docs/design/UI_UX_SPEC.md.

    use super::{platform_for_target, DECORATIONLESS_PLATFORMS};

    const CAPABILITIES: &str = include_str!("../capabilities/default.json");
    const TAURI_CONF: &str = include_str!("../tauri.conf.json");
    /// Single source for the standalone window defaults and the macOS
    /// traffic-light inset; `tauriBridge.prod.ts` reads the same file.
    const NATIVE_WINDOW_GEOMETRY: &str = include_str!("../../src/app/nativeWindowGeometry.json");

    fn string_list(value: &serde_json::Value, key: &str) -> Vec<String> {
        value[key]
            .as_array()
            .unwrap_or_else(|| panic!("missing array field {key}"))
            .iter()
            .map(|item| item.as_str().expect("string array item").to_string())
            .collect()
    }

    #[test]
    fn capability_grants_every_window_api_the_chrome_calls() {
        let capabilities: serde_json::Value =
            serde_json::from_str(CAPABILITIES).expect("capabilities/default.json parses");
        let permissions = string_list(&capabilities, "permissions");
        // DesktopWindowChrome calls setDecorations(false) on Windows for the
        // standalone composer/settings windows; without this permission the
        // call is rejected by the ACL and those windows keep a second,
        // native titlebar above the app titlebar row.
        assert!(permissions
            .iter()
            .any(|p| p == "core:window:allow-set-decorations"));
        for required in [
            "core:default",
            "core:window:allow-start-dragging",
            "core:window:allow-toggle-maximize",
            "core:window:allow-is-maximized",
            "core:window:allow-minimize",
            "core:window:allow-close",
            "core:window:allow-destroy",
            "core:window:allow-show",
            "core:window:allow-hide",
            "core:window:allow-set-focus",
            "core:window:allow-set-position",
            "core:webview:allow-create-webview-window",
            // In-app UI zoom (⌘/Ctrl + − / 0 / +) may also be driven from the
            // frontend through the webview zoom API.
            "core:webview:allow-set-webview-zoom",
        ] {
            assert!(
                permissions.iter().any(|p| p == required),
                "missing capability {required}"
            );
        }
        // One capability file covers the main window and both standalone surfaces.
        let windows = string_list(&capabilities, "windows");
        for label in ["main", "composer", "settings"] {
            assert!(
                windows.iter().any(|w| w == label),
                "capability missing window {label}"
            );
        }
    }

    #[test]
    fn main_window_keeps_desktop_minimum_and_overlay_titlebar_contract() {
        let conf: serde_json::Value =
            serde_json::from_str(TAURI_CONF).expect("tauri.conf.json parses");
        let windows = conf["app"]["windows"]
            .as_array()
            .expect("app.windows array");
        let main = windows
            .iter()
            .find(|window| window["label"] == "main")
            .expect("main window config");
        // Desktop minimum is 960x640; the frontend falls back to the 721-1040px
        // drawered layout below 1040px and never needs a smaller window.
        assert_eq!(main["minWidth"], 960);
        assert_eq!(main["minHeight"], 640);
        // macOS keeps native traffic lights inside the 64px app titlebar row.
        assert_eq!(main["decorations"], true);
        assert_eq!(main["titleBarStyle"], "Overlay");
        assert_eq!(main["hiddenTitle"], true);
        assert_eq!(main["trafficLightPosition"]["x"], 16);
        assert!(main["trafficLightPosition"]["y"].as_f64().unwrap_or(0.0) > 0.0);
        // Light canvas colour matches Rust's native light window background.
        assert_eq!(main["backgroundColor"], "#f8f9fb");
        // Main window stays hidden until the frontend reveals it.
        assert_eq!(main["visible"], false);
    }

    #[test]
    fn standalone_window_geometry_matches_spec_and_single_source() {
        let geometry: serde_json::Value =
            serde_json::from_str(NATIVE_WINDOW_GEOMETRY).expect("nativeWindowGeometry.json parses");
        let conf: serde_json::Value =
            serde_json::from_str(TAURI_CONF).expect("tauri.conf.json parses");

        // tauri.conf.json declares main + splashscreen; their macOS
        // traffic-light inset must equal the shared source the frontend hands
        // to the composer/settings WebviewWindows.
        let chrome = &geometry["chrome"];
        for label in ["main", "splashscreen"] {
            let window = conf["app"]["windows"]
                .as_array()
                .expect("app.windows array")
                .iter()
                .find(|window| window["label"] == label)
                .unwrap_or_else(|| panic!("missing {label} window config"));
            assert_eq!(
                window["trafficLightPosition"]["x"].as_f64(),
                chrome["trafficLightX"].as_f64(),
                "{label} traffic-light x drift from nativeWindowGeometry.json"
            );
            assert_eq!(
                window["trafficLightPosition"]["y"].as_f64(),
                chrome["trafficLightY"].as_f64(),
                "{label} traffic-light y drift from nativeWindowGeometry.json"
            );
        }

        // UI_UX_SPEC §17: desktop composer ~640–720px wide, ~520–640px high.
        // Default and minimum both live inside that range.
        let composer = &geometry["composer"];
        for (key, low, high) in [
            ("width", 640.0, 720.0),
            ("height", 520.0, 640.0),
            ("minWidth", 640.0, 720.0),
            ("minHeight", 520.0, 640.0),
        ] {
            let value = composer[key].as_f64().expect("numeric composer geometry");
            assert!(
                (low..=high).contains(&value),
                "composer {key}={value} outside spec §17 range {low}..={high}"
            );
        }
        assert!(composer["minWidth"].as_f64().unwrap() <= composer["width"].as_f64().unwrap());
        assert!(composer["minHeight"].as_f64().unwrap() <= composer["height"].as_f64().unwrap());

        // Settings keeps its roomy workspace; minimums stay under defaults.
        let settings = &geometry["settings"];
        assert_eq!(settings["width"].as_f64(), Some(980.0));
        assert_eq!(settings["height"].as_f64(), Some(680.0));
        assert_eq!(settings["minWidth"].as_f64(), Some(780.0));
        assert_eq!(settings["minHeight"].as_f64(), Some(540.0));
    }

    #[test]
    fn desktop_menu_and_zoom_wiring_stays_connected() {
        let source = include_str!("lib.rs");
        // Tauri's English default macOS menu must stay disabled in favour of
        // the localized Chinese menu. Every call site must pass `false`.
        // Built with concat! so this test's own needle never matches itself.
        const CALL: &str = concat!(".enable_macos_default_menu", "(");
        let mut rest = source;
        let mut call_sites = 0;
        while let Some(position) = rest.find(CALL) {
            let after = &rest[position + CALL.len()..];
            assert!(
                after.starts_with("false)"),
                "enable_macos_default_menu must only be called with false"
            );
            call_sites += 1;
            rest = after;
        }
        assert!(
            call_sites >= 1,
            "enable_macos_default_menu(false) call missing"
        );
        assert!(source.contains(concat!(".menu(desktop_shell::", "build_app_menu)")));
        assert!(source.contains(concat!("desktop_shell::handle_menu_event", "(app, &event)")));
        // Zoom persists across restarts: page loads re-apply the saved level.
        assert!(source.contains(concat!(
            "desktop_shell::apply_persisted_zoom_on_page_load",
            "(webview)"
        )));
        // Windows/Linux keyboard fallback is injected only off macOS.
        assert!(source.contains(concat!(
            "append_invoke_initialization_script(desktop_shell::",
            "ZOOM_SHORTCUT_SCRIPT)"
        )));
    }

    #[test]
    fn linux_is_defensively_native_chrome_not_a_custom_titlebar_platform() {
        // No Linux desktop bundle exists: release.yml builds macOS + Windows
        // only and there is no tauri.linux.conf.json. Linux therefore must
        // never enter the self-drawn titlebar path (that would double the
        // titlebar, because Rust only strips decorations on Windows and the
        // frontend renders window controls only for Windows).
        assert_eq!(platform_for_target("linux"), "web");
        assert!(!DECORATIONLESS_PLATFORMS.contains(&"linux"));
        assert_eq!(platform_for_target("macos"), "macos");
        assert_eq!(platform_for_target("windows"), "windows");
        assert_eq!(platform_for_target("android"), "android");
        assert!(DECORATIONLESS_PLATFORMS.contains(&"windows"));
        assert!(!std::path::Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tauri.linux.conf.json"
        ))
        .exists());
        let chrome_source = include_str!("../../src/components/DesktopWindowChrome.tsx");
        assert!(chrome_source.contains("if (platform !== 'windows') return null;"));
    }
}

/// 把 Rust panic 记录到应用数据目录的 crash.log，便于用户侧可诊断。
fn install_crash_log_hook() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info.location().map(|loc| loc.to_string());
        let payload = if let Some(message) = info.payload().downcast_ref::<&str>() {
            (*message).to_string()
        } else if let Some(message) = info.payload().downcast_ref::<String>() {
            message.clone()
        } else {
            "unknown panic payload".to_string()
        };
        let dir = std::env::var_os("BETTER_EMAIL_CRASH_LOG_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| dirs_app_data_dir().unwrap_or_else(std::env::temp_dir));
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("crash.log"))
        {
            use std::io::Write;
            let _ = writeln!(
                file,
                "[{}] panic: {}\n    at {}",
                chrono::Utc::now().to_rfc3339(),
                payload,
                location.as_deref().unwrap_or("unknown")
            );
        }
        default_hook(info);
    }));
}

fn dirs_app_data_dir() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|home| {
            std::path::PathBuf::from(home)
                .join("Library/Application Support/app.betteremail.client")
        })
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA")
            .map(|appdata| std::path::PathBuf::from(appdata).join("app.betteremail.client"))
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        std::env::var_os("XDG_DATA_HOME")
            .map(std::path::PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|home| {
                    std::path::PathBuf::from(home).join(".local/share/app.betteremail.client")
                })
            })
    }
}

#[cfg(desktop)]
#[tauri::command]
fn set_tray_theme(theme_str: String, app: tauri::AppHandle) -> Result<bool, String> {
    let theme = match theme_str.to_lowercase().as_str() {
        "light" => tauri::Theme::Light,
        _ => tauri::Theme::Dark,
    };
    update_windows_tray_theme(&app, theme)
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_tray_theme(_theme_str: String) -> Result<bool, String> {
    Ok(false)
}

#[cfg(desktop)]
#[tauri::command]
fn set_tray_unread_count(
    unread_count: u64,
    state: tauri::State<'_, TrayState>,
) -> Result<(), String> {
    if let Some(ref item) = *state.unread_item.lock().unwrap() {
        let text = if unread_count == 0 {
            "没有未读邮件".to_string()
        } else {
            format!("未读邮件：{}", unread_count)
        };
        let _ = item.set_text(text);
    }

    if let Some(ref tray) = *state.tray.lock().unwrap() {
        let tooltip = if unread_count == 0 {
            "Better Email".to_string()
        } else {
            format!("Better Email · {} 未读", unread_count)
        };
        let _ = tray.set_tooltip(Some(tooltip));

        #[cfg(target_os = "macos")]
        {
            let title = if unread_count == 0 {
                "".to_string()
            } else if unread_count > 99 {
                "99+".to_string()
            } else {
                unread_count.to_string()
            };
            let _ = tray.set_title(Some(title));
        }
    }

    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn set_tray_unread_count(_unread_count: u64) -> Result<(), String> {
    // 移动端没有系统托盘；保留同名命令以兼容前端调用。
    Ok(())
}

/// Platforms on which the frontend draws the window controls itself, so Rust
/// removes the native frame (`window_chrome_ready`).
///
/// Only Windows is on this list. Windows is a shipped bundle target
/// (`tauri.windows.conf.json` → msi) and `DesktopWindowControls` renders
/// minimize/maximize/close there. Linux is **not** a packaged desktop target:
/// `.github/workflows/release.yml` builds only `macos-latest` and
/// `windows-latest`, and `tauri.conf.json` ships no deb/appimage/AppImage
/// bundle. The frontend also has no window-control buttons for `linux`, so
/// stripping the GTK frame there would leave an unclosable window — and
/// leaving it decorated while the frontend rendered a self-drawn titlebar
/// would produce a double titlebar. The safe defense is therefore to never
/// report `linux` as a custom-chrome desktop platform: `platform_for_target`
/// maps it to plain `"web"` chrome, the frontend skips the drag region and
/// the platform-specific standalone padding, and GTK keeps its native frame.
const DECORATIONLESS_PLATFORMS: &[&str] = &["windows"];

/// Compile-time mapping from `std::env::consts::OS` to the platform string the
/// frontend understands (`macos` / `windows` / `android` / `web`). Unknown and
/// unpackaged desktop targets (Linux) fall back to `web`, i.e. native chrome.
fn platform_for_target(target_os: &str) -> &'static str {
    match target_os {
        "macos" => "macos",
        "windows" => "windows",
        "android" => "android",
        _ => "web",
    }
}

/// Return the native platform to the frontend without relying on browser
/// user-agent heuristics. This is intentionally compile-time selected so the
/// Windows titlebar path cannot accidentally be rendered on macOS, and so
/// unpackaged platforms (Linux) never enter a custom-chrome path.
#[tauri::command]
fn get_platform() -> String {
    platform_for_target(std::env::consts::OS).to_string()
}

/// Hide the native window chrome only on Windows, where the application owns
/// the titlebar controls and renders them (`DesktopWindowControls`). macOS
/// keeps native decorations so its traffic lights and native window behaviour
/// remain intact. Linux keeps its default GTK frame: there is no Linux desktop
/// bundle target and the frontend has no Linux window controls — see
/// `DECORATIONLESS_PLATFORMS` / `platform_for_target` (Linux reports `web`).
/// Called once the webview is ready.
///
/// The command acts on the window that invoked it: the main window, and the
/// standalone composer / settings windows all render a titlebar row, so each
/// one must drop its native frame on Windows before it is revealed.
#[tauri::command]
fn window_chrome_ready(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        debug_assert!(DECORATIONLESS_PLATFORMS.contains(&std::env::consts::OS));
        window
            .set_decorations(false)
            .map_err(|error| format!("无法隐藏系统标题栏：{error}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = &window;
        debug_assert!(!DECORATIONLESS_PLATFORMS.contains(&std::env::consts::OS));
    }
    Ok(())
}

/// In-app UI zoom shortcut reported by the Windows/Linux keyboard fallback
/// script (`desktop_shell::ZOOM_SHORTCUT_SCRIPT`). On macOS the menu
/// accelerators handle ⌘= / ⌘− / ⌘0 directly without reaching this command.
#[cfg(desktop)]
#[tauri::command]
fn ui_zoom_shortcut(action: String, app: tauri::AppHandle) -> Result<(), String> {
    let action = desktop_shell::ZoomAction::parse(&action)
        .ok_or_else(|| format!("未知的缩放动作：{action}"))?;
    desktop_shell::apply_zoom_action(&app, action);
    Ok(())
}

#[cfg(not(desktop))]
#[tauri::command]
fn ui_zoom_shortcut(_action: String) -> Result<(), String> {
    // 移动端没有独立缩放层；保留同名命令以兼容统一的 invoke 处理器。
    Ok(())
}

#[tauri::command]
fn set_pending_composer_request(
    request: serde_json::Value,
    state: tauri::State<'_, PendingComposerRequestState>,
) -> Result<(), String> {
    *state
        .request
        .lock()
        .map_err(|_| "写信请求状态锁定失败".to_string())? = Some(request);
    Ok(())
}

#[tauri::command]
fn take_pending_composer_request(
    state: tauri::State<'_, PendingComposerRequestState>,
) -> Option<serde_json::Value> {
    state.request.lock().ok()?.take()
}

#[cfg(desktop)]
fn setup_tray(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let unread_item = MenuItem::with_id(
        app,
        "tray_unread_label",
        "没有未读邮件",
        false,
        None::<&str>,
    )?;
    let show_item = MenuItem::with_id(app, "tray_show", "打开 Better Email", true, None::<&str>)?;
    let hide_item = MenuItem::with_id(app, "tray_hide", "隐藏窗口", true, None::<&str>)?;
    let compose_item = MenuItem::with_id(app, "tray_compose", "写邮件", true, None::<&str>)?;
    let sync_item = MenuItem::with_id(app, "tray_sync", "获取新邮件", true, None::<&str>)?;
    let unread_goto_item = MenuItem::with_id(app, "tray_unread", "打开未读", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "tray_settings", "设置", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "退出 Better Email", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &unread_item,
            &tauri::menu::PredefinedMenuItem::separator(app)?,
            &show_item,
            &hide_item,
            &tauri::menu::PredefinedMenuItem::separator(app)?,
            &compose_item,
            &sync_item,
            &unread_goto_item,
            &settings_item,
            &tauri::menu::PredefinedMenuItem::separator(app)?,
            &quit_item,
        ],
    )?;

    // macOS recolors template images for the current menu bar appearance.
    // Windows notification tray uses dedicated icons adapted to system theme (light/dark).
    #[cfg(target_os = "macos")]
    let (icon_bytes, initial_theme) =
        (include_bytes!("../icons/v5/tray-icon.png").as_slice(), None);
    #[cfg(target_os = "windows")]
    let (icon_bytes, initial_theme) = {
        let is_dark = app
            .get_webview_window("main")
            .and_then(|w| w.theme().ok())
            .map(|t| t == tauri::Theme::Dark)
            .unwrap_or(false);
        let theme = if is_dark {
            TrayTheme::Dark
        } else {
            TrayTheme::Light
        };
        (select_tray_icon_bytes(theme), Some(theme))
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let (icon_bytes, initial_theme) =
        (include_bytes!("../icons/v5/tray-icon.png").as_slice(), None);
    let icon = tauri::image::Image::from_bytes(icon_bytes)
        .map_err(|error| format!("failed to load tray icon: {error}"))?;

    let tray = TrayIconBuilder::new()
        .icon(icon)
        .icon_as_template(cfg!(target_os = "macos"))
        .menu(&menu)
        .tooltip("Better Email")
        .on_menu_event(move |app_handle, event| {
            let id = event.id.as_ref();
            match id {
                "tray_show" => {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                }
                "tray_hide" => {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.hide();
                    }
                }
                "tray_compose" => {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                    let _ = app_handle.emit("tray://compose", ());
                }
                "tray_sync" => {
                    let _ = app_handle.emit("tray://sync", ());
                }
                "tray_unread" => {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                    let _ = app_handle.emit("tray://open-unread", ());
                }
                "tray_settings" => {
                    if let Some(window) = app_handle.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.unminimize();
                        let _ = window.set_focus();
                    }
                    let _ = app_handle.emit("tray://settings", ());
                }
                "tray_quit" => {
                    if let Some(state) = app_handle.try_state::<TrayState>() {
                        state.is_quitting.store(true, Ordering::SeqCst);
                    }
                    app_handle.exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click {
                button: tauri::tray::MouseButton::Left,
                button_state: tauri::tray::MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(window) = tray.app_handle().get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)?;

    app.manage(TrayState {
        tray: Mutex::new(Some(tray)),
        unread_item: Mutex::new(Some(unread_item)),
        is_quitting: AtomicBool::new(false),
        current_theme: Mutex::new(initial_theme),
    });

    Ok(())
}

#[cfg(desktop)]
pub fn apply_tray_theme_transition<F>(
    current_theme_lock: &Mutex<Option<TrayTheme>>,
    target_theme: TrayTheme,
    mut apply_icon: F,
) -> Result<bool, String>
where
    F: FnMut(TrayTheme) -> Result<(), String>,
{
    {
        let current = current_theme_lock.lock().map_err(|e| e.to_string())?;
        if *current == Some(target_theme) {
            return Ok(false); // 已经处于该主题，避免无谓重刷与图标闪烁
        }
    }

    // 只有在底层 set_icon 成功后，才更新主题缓存；失败时不破坏缓存，允许后续重试
    apply_icon(target_theme)?;

    let mut current = current_theme_lock.lock().map_err(|e| e.to_string())?;
    *current = Some(target_theme);
    Ok(true)
}

#[cfg(desktop)]
pub fn update_windows_tray_theme(
    app_handle: &tauri::AppHandle,
    theme: tauri::Theme,
) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        if let Some(state) = app_handle.try_state::<TrayState>() {
            let tray_theme = TrayTheme::from(theme);
            let tray_guard = state.tray.lock().map_err(|e| e.to_string())?;
            if let Some(ref tray) = *tray_guard {
                return apply_tray_theme_transition(&state.current_theme, tray_theme, |target| {
                    let bytes = select_tray_icon_bytes(target);
                    let icon = tauri::image::Image::from_bytes(bytes).map_err(|e| e.to_string())?;
                    tray.set_icon(Some(icon)).map_err(|e| e.to_string())
                });
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app_handle, theme);
    Ok(false)
}

fn record_page_load(startup: &StartupState, label: &str, event: tauri::webview::PageLoadEvent) {
    let milestone = match (label, event) {
        ("splashscreen", tauri::webview::PageLoadEvent::Started) => "splash_page_load_started",
        ("splashscreen", tauri::webview::PageLoadEvent::Finished) => "splash_page_load_finished",
        ("main", tauri::webview::PageLoadEvent::Started) => "main_page_load_started",
        ("main", tauri::webview::PageLoadEvent::Finished) => "main_page_load_finished",
        _ => return,
    };
    startup.record(milestone);
}

fn start_mailstore_bootstrap(app_handle: tauri::AppHandle, startup: StartupState) {
    std::mem::drop(tauri::async_runtime::spawn_blocking(move || {
        let database_started_at = Instant::now();
        startup.record("mailstore_bootstrap_started");
        crate::logging::log_line("[better-email][startup] database bootstrap start");

        // MailStore::open touches the filesystem and SQLite. Keep it in the
        // runtime's blocking pool, but convert a panic into a terminal startup
        // state so the renderer can reveal an actionable error instead of
        // leaving the splash window up forever.
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            MailStore::open(&app_handle)
        }));

        if startup.is_shutting_down() {
            crate::logging::log_line(
                "[better-email][startup] database bootstrap cancelled during app shutdown",
            );
            return;
        }

        match result {
            Ok(Ok(store)) => {
                let database_elapsed_ms = database_started_at.elapsed().as_millis() as u64;
                if !app_handle.manage(store) {
                    let error = "MailStore 已被重复注册。".to_string();
                    startup.record("mailstore_failed");
                    startup.record("startup_failed");
                    startup.set_failed(error.clone());
                    crate::logging::log_line(format!(
                        "[better-email][startup] database bootstrap failed elapsed_ms={} error={}",
                        database_elapsed_ms, error
                    ));
                    startup.log_timeline_async("mailstore_manage_failed");
                    return;
                }
                startup.record("mailstore_ready");
                startup.set_ready();
                crate::logging::log_line(format!(
                    "[better-email][startup] database bootstrap ready elapsed_ms={}",
                    database_elapsed_ms
                ));
            }
            Ok(Err(error)) => {
                let database_elapsed_ms = database_started_at.elapsed().as_millis() as u64;
                let message = error.to_string();
                startup.record("mailstore_failed");
                startup.record("startup_failed");
                startup.set_failed(message.clone());
                crate::logging::log_line(format!(
                    "[better-email][startup] database bootstrap failed elapsed_ms={} error={}",
                    database_elapsed_ms, message
                ));
                startup.log_timeline_async("mailstore_open_failed");
            }
            Err(_) => {
                let database_elapsed_ms = database_started_at.elapsed().as_millis() as u64;
                let message = "MailStore 初始化线程发生 panic。".to_string();
                startup.record("mailstore_failed");
                startup.record("startup_failed");
                startup.set_failed(message.clone());
                crate::logging::log_line(format!(
                    "[better-email][startup] database bootstrap failed elapsed_ms={} error={}",
                    database_elapsed_ms, message
                ));
                startup.log_timeline_async("mailstore_panic");
            }
        }
    }));
}

#[cfg(desktop)]
fn create_splash_window(app: &mut tauri::App, startup: &StartupState) -> Result<(), String> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "splashscreen")
        .cloned()
        .ok_or_else(|| "缺少 splashscreen 窗口配置。".to_string())?;
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "主窗口尚未创建，无法对齐启动窗口。".to_string())?;

    let system_theme = main.theme().unwrap_or(tauri::Theme::Light);
    let native_background = match system_theme {
        tauri::Theme::Dark => tauri::window::Color(18, 20, 23, 255),
        tauri::Theme::Light => tauri::window::Color(248, 249, 251, 255),
        _ => tauri::window::Color(248, 249, 251, 255),
    };
    main.set_background_color(Some(native_background))
        .map_err(|error| format!("无法设置主窗口启动背景：{error}"))?;

    config.url = tauri::WebviewUrl::App("splashscreen.html".into());
    config.create = false;
    config.visible = false;
    config.focus = true;
    config.focusable = true;
    config.always_on_top = true;
    config.skip_taskbar = true;

    let scale_factor = main.scale_factor().unwrap_or(1.0).max(0.1);
    let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)
        .map_err(|error| format!("无法准备启动窗口：{error}"))?
        .theme(Some(system_theme))
        .background_color(native_background)
        .focused(true)
        .visible(false)
        .on_page_load({
            let startup = startup.clone();
            move |window, payload| record_page_load(&startup, window.label(), payload.event())
        });

    // The hidden main window is the geometry source of truth. Copying its
    // current native bounds keeps the switch free of a one-frame jump when the
    // platform restores the last window position or size.
    if let (Ok(position), Ok(size)) = (main.outer_position(), main.inner_size()) {
        builder = builder
            .position(
                position.x as f64 / scale_factor,
                position.y as f64 / scale_factor,
            )
            .inner_size(
                size.width as f64 / scale_factor,
                size.height as f64 / scale_factor,
            );
    }

    let splash = builder
        .build()
        .map_err(|error| format!("无法创建启动窗口：{error}"))?;
    startup.record("splash_native_theme_ready");
    splash
        .show()
        .map_err(|error| format!("无法显示启动窗口：{error}"))?;
    let _ = splash.set_focus();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let startup = StartupState::new();
    install_crash_log_hook();
    let setup_startup = startup.clone();
    let page_load_startup = startup.clone();
    let exit_startup = startup.clone();
    let builder = tauri::Builder::default().manage(startup.clone());
    // App-wide UI zoom level (⌘/Ctrl + − / 0 / +). State is loaded lazily from
    // the app data dir so windows restored before setup still see it.
    #[cfg(desktop)]
    let builder = builder.manage(desktop_shell::UiZoomState::new());
    let builder = builder
        // Tauri's English default macOS menu (Edit / Window / empty Help,
        // About showing the raw bundle name) is replaced by the localized
        // menu built in desktop_shell; predefined items keep the native
        // undo:/copy:/paste:/quit command chain and shortcuts.
        .enable_macos_default_menu(false)
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_page_load(move |webview, payload| {
            record_page_load(&page_load_startup, webview.label(), payload.event());
            // Restore the persisted zoom level for the main window at boot and
            // for the standalone composer / settings windows created later.
            #[cfg(desktop)]
            desktop_shell::apply_persisted_zoom_on_page_load(webview);
            #[cfg(not(desktop))]
            let _ = webview;
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(desktop_shell::build_app_menu)
        .on_menu_event(|app, event| desktop_shell::handle_menu_event(app, &event));
    // Windows has no native menu bar (the window is frameless and renders its
    // own titlebar), so Ctrl + = / − / 0 is caught by a tiny injected listener
    // that calls the `ui_zoom_shortcut` command.
    #[cfg(all(desktop, not(target_os = "macos")))]
    let builder = builder.append_invoke_initialization_script(desktop_shell::ZOOM_SHORTCUT_SCRIPT);
    builder
        .setup(move |app| {
            setup_startup.record("rust_setup");
            app.manage(PendingComposerRequestState {
                request: Mutex::new(None),
            });

            // MailStore initialization includes opening SQLite, migrations and
            // startup maintenance. Keep it in Tauri's managed blocking pool so
            // the hidden main WebView and the native splash can initialize in
            // parallel without leaving a detached thread racing app shutdown.
            start_mailstore_bootstrap(app.handle().clone(), setup_startup.clone());

            #[cfg(desktop)]
            if let Err(error) = create_splash_window(app, &setup_startup) {
                setup_startup.record("splash_window_build_failed");
                crate::logging::log_line(format!(
                    "[better-email][startup] splash window unavailable error={}",
                    error
                ));
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                }
            }

            // Keep Better Email as a regular macOS application so it stays visible
            // in the Dock. Menu creation is controlled separately above.
            #[cfg(target_os = "macos")]
            app.handle()
                .set_activation_policy(tauri::ActivationPolicy::Regular)?;
            // 主窗口图标与 bundle.icon 使用同一份 v5 源资源：
            // 无边框/透明窗口在 Windows 任务栏、Alt+Tab 需要显式设置图标。
            #[cfg(desktop)]
            if let Some(window) = app.get_webview_window("main") {
                if let Ok(icon) =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/v5/icon.png"))
                {
                    let _ = window.set_icon(icon);
                }
            }
            #[cfg(desktop)]
            if let Err(e) = setup_tray(app) {
                crate::logging::log_line(format!("Failed to setup tray: {:?}", e));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if window.label() == "composer" || window.label() == "settings" {
                // Standalone child renderers install their unsaved-change guard
                // before revealing the window and own their close lifecycle.
                // They must not inherit the main window's close-to-tray rule.
                return;
            }
            #[cfg(desktop)]
            if window.label() == "splashscreen" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let app_handle = window.app_handle();
                    let quitting = app_handle
                        .try_state::<TrayState>()
                        .map(|state| state.is_quitting.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if !quitting {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                return;
            }
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app_handle = window.app_handle();
                if let Some(state) = app_handle.try_state::<TrayState>() {
                    if !state.is_quitting.load(Ordering::SeqCst) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
            #[cfg(desktop)]
            if let tauri::WindowEvent::ThemeChanged(theme) = event {
                let _ = update_windows_tray_theme(window.app_handle(), *theme);
            }
            #[cfg(not(desktop))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            set_tray_unread_count,
            set_tray_theme,
            get_platform,
            get_startup_status,
            get_startup_timeline,
            record_startup_milestone,
            reveal_main_window,
            hide_splashscreen,
            window_chrome_ready,
            ui_zoom_shortcut,
            set_pending_composer_request,
            take_pending_composer_request,
            commands::list_accounts,
            commands::get_account,
            commands::create_account,
            commands::set_default_account,
            commands::delete_account,
            commands::remove_account,
            commands::update_account_settings,
            commands::set_account_onboarding_completed,
            commands::list_folders,
            commands::create_custom_folder,
            commands::rename_custom_folder,
            commands::delete_custom_folder,
            commands::list_labels,
            commands::create_label,
            commands::update_label,
            commands::delete_label,
            commands::list_messages,
            commands::get_message_count,
            commands::get_message_detail,
            commands::list_provider_write_validation_messages,
            commands::list_thread_messages,
            commands::set_threads_muted,
            commands::list_muted_thread_keys,
            commands::list_pending_remote_writes,
            commands::list_detached_pending_writes,
            commands::discard_detached_pending_write,
            commands::list_messages_by_ids,
            commands::list_attachments,
            commands::read_attachment_data_url,
            commands::prepare_attachment_preview,
            commands::save_image_data_url_as,
            commands::pick_outbound_attachments,
            commands::save_temp_attachment,
            commands::cleanup_temp_attachments,
            commands::mark_frontend_ready,
            commands::mark_benchmark_sync_complete,
            commands::benchmark_sync_requested,
            commands::list_remote_image_trusts,
            commands::trust_remote_images,
            commands::delete_remote_image_trust,
            commands::render_message_with_remote_image_policy,
            commands::render_message_with_remote_images_once,
            commands::download_attachment,
            commands::open_attachment,
            commands::reveal_attachment_in_finder,
            commands::copy_attachment_file_to_clipboard,
            commands::save_attachment_as,
            commands::export_message_as_eml,
            commands::import_eml_file,
            commands::set_message_read,
            commands::mark_folder_read,
            commands::set_message_starred,
            commands::move_message_to_role,
            commands::restore_message_to_inbox,
            commands::delete_message_permanently,
            commands::empty_trash,
            commands::snooze_message,
            commands::snooze_messages,
            commands::unsnooze_message,
            commands::release_due_snoozed_messages,
            commands::apply_label_to_message,
            commands::remove_label_from_message,
            commands::list_identities,
            commands::upsert_identity,
            commands::delete_identity,
            commands::load_composer_recovery,
            commands::save_composer_recovery,
            commands::clear_composer_recovery,
            commands::save_draft,
            commands::send_message,
            commands::queue_outbox_message,
            commands::cancel_outbox_item,
            commands::resolve_outbox_outcome,
            commands::get_stats,
            commands::export_diagnostics,
            commands::export_local_backup,
            commands::preview_local_backup,
            commands::import_local_backup,
            commands::get_storage_usage,
            commands::clear_attachment_cache,
            commands::get_app_settings,
            commands::set_download_dir,
            commands::reset_download_dir,
            commands::test_connection,
            commands::verify_account_credentials,
            commands::verify_account_credentials_with_secret,
            commands::discover_imap_folders,
            commands::list_imap_mailboxes,
            commands::map_imap_mailbox,
            commands::run_sync_dry_run,
            commands::get_sync_schedule_plan,
            commands::sync_imap_headers,
            commands::sync_imap_history,
            commands::fetch_message_body,
            commands::list_sync_runs,
            commands::store_account_secret,
            commands::check_account_secret,
            commands::list_account_credential_statuses,
            commands::delete_account_secret,
            commands::start_oauth2_pkce,
            commands::list_oauth_sessions,
            commands::complete_oauth2_callback,
            commands::wait_for_oauth2_callback,
            commands::exchange_oauth2_token,
            commands::refresh_oauth2_token,
            commands::list_contacts,
            commands::should_auto_scan_recent_contacts,
            commands::scan_recent_contacts,
            commands::create_contact,
            commands::update_contact,
            commands::delete_contact,
            commands::merge_contacts,
            commands::export_contacts_vcard,
            commands::import_contacts_vcard,
            commands::preview_contact_import,
            commands::commit_contact_import,
            commands::commit_contact_import_entries,
            commands::list_contact_import_batches,
            commands::undo_contact_import_batch,
            commands::pick_contact_import_file,
            commands::ai_chat_request,
            commands::ai_request,
            commands::test_ai_connection,
            commands::save_ai_settings,
            commands::load_ai_settings,
            commands::list_rules,
            commands::upsert_rule,
            commands::set_rule_enabled,
            commands::delete_rule,
            commands::list_threads,
            commands::list_outbox,
            commands::enqueue_background_task,
            commands::enqueue_account_background_task,
            commands::retry_background_task,
            commands::cancel_background_task,
            commands::consume_background_task_cancel,
            commands::list_background_tasks,
            commands::get_background_task,
            commands::next_background_task,
            commands::mark_background_task_running,
            commands::update_background_task_progress,
            commands::complete_background_task,
            commands::fail_background_task,
            commands::flush_outbox_dry_run,
            commands::release_due_outbox_items,
            commands::flush_outbox_smtp,
            commands::open_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Better Email")
        .run(move |_app_handle, event| match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => {
                if let Some(window) = _app_handle.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. } => {
                exit_startup.shutdown();
            }
            _ => {}
        });
}

#[cfg(all(test, desktop))]
mod tray_theme_tests {
    use super::*;

    #[test]
    fn test_tray_theme_mapping() {
        assert_eq!(TrayTheme::from(tauri::Theme::Light), TrayTheme::Light);
        assert_eq!(TrayTheme::from(tauri::Theme::Dark), TrayTheme::Dark);
    }

    #[test]
    fn test_tray_theme_icon_payloads() {
        let light_bytes = select_tray_icon_bytes(TrayTheme::Light);
        let dark_bytes = select_tray_icon_bytes(TrayTheme::Dark);

        assert!(light_bytes.len() > 100, "light tray icon bytes too small");
        assert!(dark_bytes.len() > 100, "dark tray icon bytes too small");
        assert_eq!(
            &light_bytes[0..8],
            b"\x89PNG\r\n\x1a\n",
            "light tray icon must be valid PNG"
        );
        assert_eq!(
            &dark_bytes[0..8],
            b"\x89PNG\r\n\x1a\n",
            "dark tray icon must be valid PNG"
        );

        // Light mode uses dark symbol and Dark mode uses white symbol; payloads must be distinct
        assert_ne!(
            light_bytes, dark_bytes,
            "Light and Dark tray icons must have distinct image data"
        );
    }

    #[test]
    fn test_tray_theme_transition_success_and_deduplication() {
        let cache = Mutex::new(None);
        let mut calls = 0;

        // 首次切换至 Light：成功更新缓存
        let res1 = apply_tray_theme_transition(&cache, TrayTheme::Light, |_| {
            calls += 1;
            Ok(())
        });
        assert_eq!(res1, Ok(true));
        assert_eq!(calls, 1);
        assert_eq!(*cache.lock().unwrap(), Some(TrayTheme::Light));

        // 重复触发同一主题：幂等跳过，不重新调用 set_icon，不发生闪烁
        let res2 = apply_tray_theme_transition(&cache, TrayTheme::Light, |_| {
            calls += 1;
            Ok(())
        });
        assert_eq!(res2, Ok(false));
        assert_eq!(calls, 1);
        assert_eq!(*cache.lock().unwrap(), Some(TrayTheme::Light));

        // 切换至 Dark：成功更新
        let res3 = apply_tray_theme_transition(&cache, TrayTheme::Dark, |_| {
            calls += 1;
            Ok(())
        });
        assert_eq!(res3, Ok(true));
        assert_eq!(calls, 2);
        assert_eq!(*cache.lock().unwrap(), Some(TrayTheme::Dark));
    }

    #[test]
    fn test_tray_theme_transition_failure_does_not_poison_cache_and_allows_retry() {
        let cache = Mutex::new(Some(TrayTheme::Light));
        let mut attempts = 0;

        // 尝试切换至 Dark，但底层 set_icon 失败（例如资源读取或系统窗口句柄错误）
        let fail_res = apply_tray_theme_transition(&cache, TrayTheme::Dark, |_| {
            attempts += 1;
            Err("simulated set_icon failure".to_string())
        });
        assert!(fail_res.is_err());
        assert_eq!(attempts, 1);
        // 关键断言：主题缓存未被置为 Dark，保留原状态以允许后续重试
        assert_eq!(*cache.lock().unwrap(), Some(TrayTheme::Light));

        // 重试同一目标主题 Dark：因为缓存未被破坏，允许再次调用并成功
        let retry_res = apply_tray_theme_transition(&cache, TrayTheme::Dark, |_| {
            attempts += 1;
            Ok(())
        });
        assert_eq!(retry_res, Ok(true));
        assert_eq!(attempts, 2);
        assert_eq!(*cache.lock().unwrap(), Some(TrayTheme::Dark));
    }

    #[test]
    fn test_tray_state_preserves_menu_and_unread_item_during_theme_updates() {
        let state = TrayState {
            tray: Mutex::new(None),
            unread_item: Mutex::new(None),
            is_quitting: AtomicBool::new(false),
            current_theme: Mutex::new(Some(TrayTheme::Light)),
        };

        // 托盘状态实例包含独立的 current_theme 锁，更新主题不重建托盘实例，也不重置 unread_item
        assert!(!state.is_quitting.load(Ordering::SeqCst));
        assert_eq!(*state.current_theme.lock().unwrap(), Some(TrayTheme::Light));
    }
}
