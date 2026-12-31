//! Desktop shell pieces that live on the Rust side:
//!
//! * the localized macOS application menu that replaces Tauri's English
//!   default menu (`Edit` / `Window` / empty `Help`),
//! * the in-app UI zoom level driven by ⌘/Ctrl + − / 0 / +, persisted across
//!   restarts,
//! * small pure helpers that the shell contract tests can lock.
//!
//! Only compiled for desktop targets (`#[cfg(desktop)] mod desktop_shell`).
//! On non-macOS desktops the native menu is intentionally not installed;
//! its labels and matcher stay available to the shared shell contract tests.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::Manager;

/// Zoom ladder for the in-app UI zoom. It contains the 125% and 150% stops
/// the design QA matrix also exercises for text scaling.
pub const UI_ZOOM_STEPS: &[f64] = &[
    0.5, 0.67, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0,
];
pub const UI_ZOOM_DEFAULT: f64 = 1.0;
pub const UI_ZOOM_MIN: f64 = 0.5;
pub const UI_ZOOM_MAX: f64 = 3.0;

/// The zoom preference lives next to the crash log in the app data directory.
/// It is a tiny JSON file (`{"zoom": 1.25}`) so a corrupt or missing file
/// simply falls back to 100%.
const ZOOM_PREFERENCE_FILE: &str = "ui-zoom.json";

/// The splash window is a transient boot surface; zooming it would only shrink
/// the logo while the main window loads.
pub const ZOOM_EXCLUDED_WINDOW: &str = "splashscreen";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZoomAction {
    In,
    Out,
    Reset,
}

impl ZoomAction {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "in" => Some(Self::In),
            "out" => Some(Self::Out),
            "reset" => Some(Self::Reset),
            _ => None,
        }
    }
}

/// Next stop on the zoom ladder. Unknown current values (for example a hand
/// edited preference between two stops) still move to the neighbouring stop.
pub fn next_zoom_level(current: f64, action: ZoomAction) -> f64 {
    const EPSILON: f64 = 1e-6;
    match action {
        ZoomAction::Reset => UI_ZOOM_DEFAULT,
        ZoomAction::In => UI_ZOOM_STEPS
            .iter()
            .copied()
            .find(|step| *step > current + EPSILON)
            .unwrap_or(UI_ZOOM_MAX),
        ZoomAction::Out => UI_ZOOM_STEPS
            .iter()
            .rev()
            .copied()
            .find(|step| *step < current - EPSILON)
            .unwrap_or(UI_ZOOM_MIN),
    }
}

/// Keep a persisted value only when it is a finite zoom inside the supported
/// range; anything else restores 100%.
pub fn sanitize_zoom_level(level: f64) -> f64 {
    if level.is_finite() && (UI_ZOOM_MIN..=UI_ZOOM_MAX).contains(&level) {
        level
    } else {
        UI_ZOOM_DEFAULT
    }
}

pub fn zoom_preference_path() -> Option<PathBuf> {
    crate::dirs_app_data_dir().map(|dir| dir.join(ZOOM_PREFERENCE_FILE))
}

pub fn load_zoom_preference_from(path: &Path) -> f64 {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|value| value.get("zoom").and_then(|zoom| zoom.as_f64()))
        .map(sanitize_zoom_level)
        .unwrap_or(UI_ZOOM_DEFAULT)
}

pub fn save_zoom_preference_to(path: &Path, level: f64) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("无法创建缩放偏好目录：{error}"))?;
    }
    let payload = serde_json::json!({ "zoom": level }).to_string();
    // Write to a sibling temp file first so a crash mid-write never leaves a
    // half-written preference behind.
    let staging = path.with_extension("json.tmp");
    std::fs::write(&staging, payload).map_err(|error| format!("无法写入缩放偏好：{error}"))?;
    std::fs::rename(&staging, path).map_err(|error| format!("无法保存缩放偏好：{error}"))
}

pub fn load_zoom_preference() -> f64 {
    zoom_preference_path()
        .map(|path| load_zoom_preference_from(&path))
        .unwrap_or(UI_ZOOM_DEFAULT)
}

fn save_zoom_preference(level: f64) {
    let Some(path) = zoom_preference_path() else {
        return;
    };
    if let Err(error) = save_zoom_preference_to(&path, level) {
        crate::logging::log_line(format!("[better-email][zoom] {error}"));
    }
}

/// App-wide zoom level, loaded lazily from disk on first use so every window
/// (including ones created before `setup`) sees the restored value.
pub struct UiZoomState {
    level: Mutex<Option<f64>>,
}

impl UiZoomState {
    pub fn new() -> Self {
        Self {
            level: Mutex::new(None),
        }
    }

    pub fn current(&self) -> f64 {
        let mut guard = self
            .level
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard.get_or_insert_with(load_zoom_preference)
    }

    fn store(&self, level: f64) {
        let mut guard = self
            .level
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Some(level);
    }
}

/// Apply a zoom menu/shortcut action: update the persisted app-wide level and
/// rescale every open webview (except the transient splash window).
pub fn apply_zoom_action<R: tauri::Runtime>(app: &tauri::AppHandle<R>, action: ZoomAction) {
    let Some(state) = app.try_state::<UiZoomState>() else {
        return;
    };
    let next = next_zoom_level(state.current(), action);
    state.store(next);
    save_zoom_preference(next);
    for (label, window) in app.webview_windows() {
        if label == ZOOM_EXCLUDED_WINDOW {
            continue;
        }
        if let Err(error) = window.set_zoom(next) {
            crate::logging::log_line(format!(
                "[better-email][zoom] failed to apply {next} to {label}: {error}"
            ));
        }
    }
}

/// Restore the persisted zoom level whenever a page finishes (or starts)
/// loading, covering the main window at boot and the standalone composer /
/// settings windows created later from the frontend.
pub fn apply_persisted_zoom_on_page_load<R: tauri::Runtime>(webview: &tauri::Webview<R>) {
    if webview.label() == ZOOM_EXCLUDED_WINDOW {
        return;
    }
    let Some(state) = webview.app_handle().try_state::<UiZoomState>() else {
        return;
    };
    if let Err(error) = webview.set_zoom(state.current()) {
        crate::logging::log_line(format!(
            "[better-email][zoom] failed to restore zoom on {}: {error}",
            webview.label()
        ));
    }
}

/// Keyboard fallback for platforms without a native menu bar (Windows). On
/// macOS the menu accelerators consume ⌘= / ⌘− / ⌘0 before the webview sees
/// them, so this script is only injected on non-macOS desktop targets.
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub const ZOOM_SHORTCUT_SCRIPT: &str = r#"
(() => {
  const actionFor = (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
    if (event.key === '=' || event.key === '+') return 'in';
    if (event.key === '-' || event.key === '_') return 'out';
    if (event.key === '0') return 'reset';
    return null;
  };
  window.addEventListener('keydown', (event) => {
    const action = actionFor(event);
    if (!action) return;
    event.preventDefault();
    const internals = window.__TAURI_INTERNALS__;
    if (internals && typeof internals.invoke === 'function') {
      void internals.invoke('ui_zoom_shortcut', { action });
    }
  }, { capture: true });
})();
"#;

pub const MENU_ID_ZOOM_IN: &str = "ui_zoom_in";
pub const MENU_ID_ZOOM_OUT: &str = "ui_zoom_out";
pub const MENU_ID_ZOOM_RESET: &str = "ui_zoom_reset";

/// A custom menu item backed by `on_menu_event` (as opposed to a predefined
/// system item that AppKit dispatches directly).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MenuShortcut {
    pub id: &'static str,
    pub label: &'static str,
    pub accelerator: Option<&'static str>,
}

/// Order matters: it is the order shown in the 显示 submenu.
pub const VIEW_MENU_SHORTCUTS: &[MenuShortcut] = &[
    MenuShortcut {
        id: MENU_ID_ZOOM_IN,
        label: "放大",
        accelerator: Some("CmdOrCtrl+="),
    },
    MenuShortcut {
        id: MENU_ID_ZOOM_OUT,
        label: "缩小",
        accelerator: Some("CmdOrCtrl+-"),
    },
    MenuShortcut {
        id: MENU_ID_ZOOM_RESET,
        label: "实际大小",
        accelerator: Some("CmdOrCtrl+0"),
    },
];

// Localized menu text. Every entry is spelled once here so the contract tests
// in `shell_contract_tests` lock exactly what the user sees.
pub const APP_MENU_TITLE: &str = "Better Email";
pub const APP_MENU_ABOUT: &str = "关于 Better Email";
pub const APP_MENU_SERVICES: &str = "服务";
pub const APP_MENU_HIDE: &str = "隐藏 Better Email";
pub const APP_MENU_HIDE_OTHERS: &str = "隐藏其他";
pub const APP_MENU_SHOW_ALL: &str = "全部显示";
pub const APP_MENU_QUIT: &str = "退出 Better Email";

pub const EDIT_MENU_TITLE: &str = "编辑";
pub const EDIT_MENU_UNDO: &str = "撤销";
pub const EDIT_MENU_REDO: &str = "重做";
pub const EDIT_MENU_CUT: &str = "剪切";
pub const EDIT_MENU_COPY: &str = "复制";
pub const EDIT_MENU_PASTE: &str = "粘贴";
pub const EDIT_MENU_SELECT_ALL: &str = "全选";

pub const VIEW_MENU_TITLE: &str = "显示";
pub const VIEW_MENU_FULLSCREEN: &str = "切换全屏";

pub const WINDOW_MENU_TITLE: &str = "窗口";
pub const WINDOW_MENU_MINIMIZE: &str = "最小化";
pub const WINDOW_MENU_ZOOM: &str = "缩放";
pub const WINDOW_MENU_CLOSE: &str = "关闭窗口";
pub const WINDOW_MENU_BRING_ALL_TO_FRONT: &str = "前置全部窗口";

/// Build the Chinese macOS application menu. Predefined items keep native
/// AppKit behaviour (undo:/copy:/paste: selectors, ⌘Q terminate, ⌘W close,
/// ⌘M minimize) while showing Chinese titles.
#[cfg(target_os = "macos")]
pub fn build_app_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};

    let about = PredefinedMenuItem::about(
        app,
        Some(APP_MENU_ABOUT),
        Some(AboutMetadata {
            name: Some(APP_MENU_TITLE.to_string()),
            version: Some(env!("CARGO_PKG_VERSION").to_string()),
            ..Default::default()
        }),
    )?;
    let services = PredefinedMenuItem::services(app, Some(APP_MENU_SERVICES))?;
    let hide = PredefinedMenuItem::hide(app, Some(APP_MENU_HIDE))?;
    let hide_others = PredefinedMenuItem::hide_others(app, Some(APP_MENU_HIDE_OTHERS))?;
    let show_all = PredefinedMenuItem::show_all(app, Some(APP_MENU_SHOW_ALL))?;
    let quit = PredefinedMenuItem::quit(app, Some(APP_MENU_QUIT))?;
    let app_menu = Submenu::with_items(
        app,
        APP_MENU_TITLE,
        true,
        &[
            &about,
            &PredefinedMenuItem::separator(app)?,
            &services,
            &PredefinedMenuItem::separator(app)?,
            &hide,
            &hide_others,
            &show_all,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let undo = PredefinedMenuItem::undo(app, Some(EDIT_MENU_UNDO))?;
    let redo = PredefinedMenuItem::redo(app, Some(EDIT_MENU_REDO))?;
    let cut = PredefinedMenuItem::cut(app, Some(EDIT_MENU_CUT))?;
    let copy = PredefinedMenuItem::copy(app, Some(EDIT_MENU_COPY))?;
    let paste = PredefinedMenuItem::paste(app, Some(EDIT_MENU_PASTE))?;
    let select_all = PredefinedMenuItem::select_all(app, Some(EDIT_MENU_SELECT_ALL))?;
    let edit_menu = Submenu::with_items(
        app,
        EDIT_MENU_TITLE,
        true,
        &[
            &undo,
            &redo,
            &PredefinedMenuItem::separator(app)?,
            &cut,
            &copy,
            &paste,
            &select_all,
        ],
    )?;

    let zoom_in = MenuItem::with_id(
        app,
        VIEW_MENU_SHORTCUTS[0].id,
        VIEW_MENU_SHORTCUTS[0].label,
        true,
        VIEW_MENU_SHORTCUTS[0].accelerator,
    )?;
    let zoom_out = MenuItem::with_id(
        app,
        VIEW_MENU_SHORTCUTS[1].id,
        VIEW_MENU_SHORTCUTS[1].label,
        true,
        VIEW_MENU_SHORTCUTS[1].accelerator,
    )?;
    let zoom_reset = MenuItem::with_id(
        app,
        VIEW_MENU_SHORTCUTS[2].id,
        VIEW_MENU_SHORTCUTS[2].label,
        true,
        VIEW_MENU_SHORTCUTS[2].accelerator,
    )?;
    let fullscreen = PredefinedMenuItem::fullscreen(app, Some(VIEW_MENU_FULLSCREEN))?;
    let view_menu = Submenu::with_items(
        app,
        VIEW_MENU_TITLE,
        true,
        &[
            &zoom_in,
            &zoom_out,
            &zoom_reset,
            &PredefinedMenuItem::separator(app)?,
            &fullscreen,
        ],
    )?;

    let minimize = PredefinedMenuItem::minimize(app, Some(WINDOW_MENU_MINIMIZE))?;
    let maximize = PredefinedMenuItem::maximize(app, Some(WINDOW_MENU_ZOOM))?;
    let close_window = PredefinedMenuItem::close_window(app, Some(WINDOW_MENU_CLOSE))?;
    let bring_all_to_front =
        PredefinedMenuItem::bring_all_to_front(app, Some(WINDOW_MENU_BRING_ALL_TO_FRONT))?;
    let window_menu = Submenu::with_items(
        app,
        WINDOW_MENU_TITLE,
        true,
        &[
            &minimize,
            &maximize,
            &PredefinedMenuItem::separator(app)?,
            &close_window,
            &bring_all_to_front,
        ],
    )?;

    Menu::with_items(app, &[&app_menu, &edit_menu, &view_menu, &window_menu])
}

/// Route custom menu clicks. Predefined items (copy/paste/quit/…) are handled
/// by AppKit directly and never reach this matcher.
pub fn handle_menu_event(app: &tauri::AppHandle, event: &tauri::menu::MenuEvent) {
    let action = match event.id().as_ref() {
        MENU_ID_ZOOM_IN => Some(ZoomAction::In),
        MENU_ID_ZOOM_OUT => Some(ZoomAction::Out),
        MENU_ID_ZOOM_RESET => Some(ZoomAction::Reset),
        _ => None,
    };
    if let Some(action) = action {
        apply_zoom_action(app, action);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contains_cjk(text: &str) -> bool {
        text.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
    }

    #[test]
    fn zoom_ladder_reaches_125_and_150_from_100() {
        assert!(UI_ZOOM_STEPS.contains(&1.25));
        assert!(UI_ZOOM_STEPS.contains(&1.5));
        assert!(UI_ZOOM_STEPS.windows(2).all(|pair| pair[0] < pair[1]));
        assert_eq!(UI_ZOOM_STEPS[0], UI_ZOOM_MIN);
        assert_eq!(*UI_ZOOM_STEPS.last().unwrap(), UI_ZOOM_MAX);
        assert!(UI_ZOOM_STEPS.contains(&UI_ZOOM_DEFAULT));

        let mut level = UI_ZOOM_DEFAULT;
        let mut visited = vec![level];
        for _ in 0..UI_ZOOM_STEPS.len() {
            level = next_zoom_level(level, ZoomAction::In);
            visited.push(level);
        }
        // 100% → … → 125% → 150% is reachable with the menu's zoom-in action.
        let at_125 = visited
            .iter()
            .position(|value| *value == 1.25)
            .expect("125% stop");
        let at_150 = visited
            .iter()
            .position(|value| *value == 1.5)
            .expect("150% stop");
        assert!(at_125 < at_150);
        assert_eq!(visited.last().copied(), Some(UI_ZOOM_MAX));
    }

    #[test]
    fn zoom_in_out_reset_walk_the_ladder_and_clamp() {
        assert_eq!(next_zoom_level(1.0, ZoomAction::In), 1.1);
        assert_eq!(next_zoom_level(1.1, ZoomAction::In), 1.25);
        assert_eq!(next_zoom_level(1.25, ZoomAction::In), 1.5);
        assert_eq!(next_zoom_level(1.5, ZoomAction::Out), 1.25);
        assert_eq!(next_zoom_level(1.25, ZoomAction::Out), 1.1);
        assert_eq!(next_zoom_level(1.0, ZoomAction::Out), 0.9);
        assert_eq!(next_zoom_level(1.5, ZoomAction::Reset), 1.0);
        assert_eq!(next_zoom_level(UI_ZOOM_MAX, ZoomAction::In), UI_ZOOM_MAX);
        assert_eq!(next_zoom_level(UI_ZOOM_MIN, ZoomAction::Out), UI_ZOOM_MIN);
        // A hand-edited in-between value still lands on the neighbouring stop.
        assert_eq!(next_zoom_level(1.2, ZoomAction::In), 1.25);
        assert_eq!(next_zoom_level(1.2, ZoomAction::Out), 1.1);
    }

    #[test]
    fn zoom_level_sanitizes_out_of_range_values() {
        assert_eq!(sanitize_zoom_level(1.25), 1.25);
        assert_eq!(sanitize_zoom_level(UI_ZOOM_MIN), UI_ZOOM_MIN);
        assert_eq!(sanitize_zoom_level(UI_ZOOM_MAX), UI_ZOOM_MAX);
        assert_eq!(sanitize_zoom_level(0.1), UI_ZOOM_DEFAULT);
        assert_eq!(sanitize_zoom_level(4.0), UI_ZOOM_DEFAULT);
        assert_eq!(sanitize_zoom_level(f64::NAN), UI_ZOOM_DEFAULT);
        assert_eq!(sanitize_zoom_level(f64::INFINITY), UI_ZOOM_DEFAULT);
    }

    #[test]
    fn zoom_preference_round_trips_and_falls_back_on_bad_files() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("app-data/ui-zoom.json");
        // No file yet → 100%.
        assert_eq!(load_zoom_preference_from(&path), UI_ZOOM_DEFAULT);

        save_zoom_preference_to(&path, 1.25).expect("save 125%");
        assert_eq!(load_zoom_preference_from(&path), 1.25);
        save_zoom_preference_to(&path, 1.5).expect("save 150%");
        // A restart constructs a fresh state that reads the persisted value.
        assert_eq!(load_zoom_preference_from(&path), 1.5);
        assert_eq!(
            std::fs::read_to_string(&path).expect("preference file"),
            r#"{"zoom":1.5}"#
        );
        // No staging temp file is left behind.
        assert!(!path.with_extension("json.tmp").exists());

        std::fs::write(&path, "{broken").unwrap();
        assert_eq!(load_zoom_preference_from(&path), UI_ZOOM_DEFAULT);
        std::fs::write(&path, r#"{"zoom":"big"}"#).unwrap();
        assert_eq!(load_zoom_preference_from(&path), UI_ZOOM_DEFAULT);
        std::fs::write(&path, r#"{"zoom":9}"#).unwrap();
        assert_eq!(load_zoom_preference_from(&path), UI_ZOOM_DEFAULT);
        std::fs::write(&path, r#"{"other":true}"#).unwrap();
        assert_eq!(load_zoom_preference_from(&path), UI_ZOOM_DEFAULT);
    }

    #[test]
    fn zoom_action_parses_shortcut_payloads() {
        assert_eq!(ZoomAction::parse("in"), Some(ZoomAction::In));
        assert_eq!(ZoomAction::parse("out"), Some(ZoomAction::Out));
        assert_eq!(ZoomAction::parse("reset"), Some(ZoomAction::Reset));
        assert_eq!(ZoomAction::parse("sideways"), None);
    }

    #[test]
    fn localized_menu_labels_are_chinese() {
        for label in [
            APP_MENU_ABOUT,
            APP_MENU_SERVICES,
            APP_MENU_HIDE,
            APP_MENU_HIDE_OTHERS,
            APP_MENU_SHOW_ALL,
            APP_MENU_QUIT,
            EDIT_MENU_TITLE,
            EDIT_MENU_UNDO,
            EDIT_MENU_REDO,
            EDIT_MENU_CUT,
            EDIT_MENU_COPY,
            EDIT_MENU_PASTE,
            EDIT_MENU_SELECT_ALL,
            VIEW_MENU_TITLE,
            VIEW_MENU_FULLSCREEN,
            WINDOW_MENU_TITLE,
            WINDOW_MENU_MINIMIZE,
            WINDOW_MENU_ZOOM,
            WINDOW_MENU_CLOSE,
            WINDOW_MENU_BRING_ALL_TO_FRONT,
        ] {
            assert!(contains_cjk(label), "menu label {label:?} is not localized");
        }
        assert_eq!(APP_MENU_TITLE, "Better Email");
        // The default menu's English "Edit" / "Window" / "Help" titles are gone.
        let all = [
            APP_MENU_ABOUT,
            APP_MENU_SERVICES,
            APP_MENU_HIDE,
            APP_MENU_HIDE_OTHERS,
            APP_MENU_SHOW_ALL,
            APP_MENU_QUIT,
            EDIT_MENU_TITLE,
            VIEW_MENU_TITLE,
            WINDOW_MENU_TITLE,
        ];
        for english in ["Edit", "Window", "Help", "Copy", "Paste", "Quit"] {
            assert!(
                !all.contains(&english),
                "English default label {english} still present"
            );
        }
    }

    /// Mirrors the accelerator grammar muda (tauri::menu) accepts. Tauri's
    /// `MenuItem::with_id` does `accelerator.parse().ok()` and silently drops
    /// anything it cannot parse, e.g. the word "Plus" is not a valid key code.
    fn accelerator_parses(accelerator: &str) -> bool {
        const MODIFIERS: &[&str] = &[
            "option",
            "alt",
            "control",
            "ctrl",
            "command",
            "cmd",
            "super",
            "meta",
            "shift",
            "commandorcontrol",
            "commandorctrl",
            "cmdorctrl",
            "cmdorcontrol",
        ];
        const KEY_CODES: &[&str] = &["=", "-", "0", "1", "digit0", "minus", "equal"];
        let Some((modifiers, key)) = accelerator.rsplit_once('+') else {
            return KEY_CODES.contains(&accelerator.to_ascii_lowercase().as_str());
        };
        !modifiers.is_empty()
            && modifiers
                .split('+')
                .all(|token| MODIFIERS.contains(&token.trim().to_ascii_lowercase().as_str()))
            && KEY_CODES.contains(&key.trim().to_ascii_lowercase().as_str())
    }

    #[test]
    fn zoom_menu_items_have_unique_ids_and_parseable_accelerators() {
        let ids: Vec<&str> = VIEW_MENU_SHORTCUTS.iter().map(|item| item.id).collect();
        let mut unique = ids.clone();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), ids.len(), "duplicate menu ids");
        assert_eq!(
            ids,
            vec![MENU_ID_ZOOM_IN, MENU_ID_ZOOM_OUT, MENU_ID_ZOOM_RESET]
        );
        assert_eq!(VIEW_MENU_SHORTCUTS[0].accelerator, Some("CmdOrCtrl+="));
        assert_eq!(VIEW_MENU_SHORTCUTS[1].accelerator, Some("CmdOrCtrl+-"));
        assert_eq!(VIEW_MENU_SHORTCUTS[2].accelerator, Some("CmdOrCtrl+0"));
        for item in VIEW_MENU_SHORTCUTS {
            assert!(contains_cjk(item.label), "{} is not localized", item.label);
            let accelerator = item.accelerator.expect("zoom item accelerator");
            assert!(accelerator.starts_with("CmdOrCtrl+"));
            assert!(
                accelerator_parses(accelerator),
                "{accelerator} would be silently dropped by tauri::menu"
            );
        }
        // Guard the validator itself: the unsupported word form must fail.
        assert!(!accelerator_parses("CmdOrCtrl+Plus"));
        assert!(!accelerator_parses("CmdOrCtrl+"));
        assert!(accelerator_parses("CmdOrCtrl+="));
    }

    #[test]
    fn keyboard_fallback_script_covers_ctrl_zoom_keys() {
        let script = ZOOM_SHORTCUT_SCRIPT;
        assert!(script.contains("'ui_zoom_shortcut'") || script.contains("ui_zoom_shortcut"));
        assert!(script.contains("ctrlKey"));
        assert!(script.contains("'='"));
        assert!(script.contains("'-'"));
        assert!(script.contains("'0'"));
        assert!(script.contains("preventDefault"));
        assert!(script.contains("'in'") && script.contains("'out'") && script.contains("'reset'"));
    }
}
