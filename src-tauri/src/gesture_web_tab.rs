use serde::Deserialize;
use serde::Serialize;
use std::fs;
use tauri::{AppHandle, Emitter, Manager, WebviewBuilder, WebviewUrl, Window, Wry};

const WEBVIEW_LABEL: &str = "gesture-web-tab";
const READY_EVENT: &str = "gesture-web-tab-ready";
const TITLE_BAR_HEIGHT: f64 = 32.0;
const INITIALIZATION_SCRIPT: &str = r#"
(() => {
  if (location.origin !== 'https://www.youtube.com' || window.top !== window) return;
  const install = () => {
    if (!document.documentElement || window.__novaGestureAgentInstalled) return;
    window.__novaGestureAgentInstalled = true;

    const style = document.createElement('style');
    style.textContent = '#__nova-gesture-cursor{position:fixed;z-index:2147483647;width:18px;height:18px;border:2px solid #00f3ff;border-radius:50%;background:#00f3ff55;box-shadow:0 0 12px #00f3ff;pointer-events:none;transform:translate(-50%,-50%)}';
    document.documentElement.appendChild(style);
    const cursor = document.createElement('div');
    cursor.id = '__nova-gesture-cursor';
    document.documentElement.appendChild(cursor);

    let hovered = null;
    const eventOptions = (x, y, extra = {}) => ({
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      ...extra
    });
    const sendMouse = (target, type, x, y, extra = {}) => {
      if (target) target.dispatchEvent(new MouseEvent(type, eventOptions(x, y, extra)));
    };
    const sendPointer = (target, type, x, y, extra = {}) => {
      if (target) target.dispatchEvent(new PointerEvent(type, eventOptions(x, y, {
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
        ...extra
      })));
    };

    window.__NOVA_GESTURE_INPUT__ = (message) => {
      if (!message || !Number.isFinite(message.x) || !Number.isFinite(message.y)) return;
      const x = Math.max(0, Math.min(1, message.x)) * window.innerWidth;
      const y = Math.max(0, Math.min(1, message.y)) * window.innerHeight;
      cursor.style.left = `${x}px`;
      cursor.style.top = `${y}px`;
      const target = document.elementFromPoint(x, y);

      if (message.action === 'hover') {
        if (target !== hovered) {
          sendPointer(hovered, 'pointerout', x, y);
          sendMouse(hovered, 'mouseout', x, y);
          sendPointer(target, 'pointerover', x, y);
          sendMouse(target, 'mouseover', x, y);
          hovered = target;
        }
        sendPointer(target, 'pointermove', x, y);
        sendMouse(target, 'mousemove', x, y);
        return;
      }

      if (message.action === 'click') {
        sendPointer(target, 'pointerdown', x, y, { button: 0, buttons: 1 });
        sendMouse(target, 'mousedown', x, y, { button: 0, buttons: 1 });
        sendPointer(target, 'pointerup', x, y, { button: 0, buttons: 0 });
        sendMouse(target, 'mouseup', x, y, { button: 0, buttons: 0 });
        sendMouse(target, 'click', x, y, { button: 0, buttons: 0, detail: 1 });
        return;
      }

      if (message.action === 'scroll-up' || message.action === 'scroll-down') {
        const deltaY = message.action === 'scroll-up' ? -360 : 360;
        if (target) target.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          deltaY
        }));
        let scrollable = target;
        while (scrollable && scrollable !== document.body &&
          scrollable.scrollHeight <= scrollable.clientHeight) {
          scrollable = scrollable.parentElement;
        }
        if (scrollable && scrollable !== document.body) {
          scrollable.scrollBy({ top: deltaY, behavior: 'smooth' });
        } else {
          window.scrollBy({ top: deltaY, behavior: 'smooth' });
        }
      }
    };
  };
  if (document.documentElement) install();
  else document.addEventListener('readystatechange', install);
})();
"#;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GestureWebTabInput {
    x: f64,
    y: f64,
    action: String,
}

fn is_allowed_url(url: &tauri::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("www.youtube.com")
        && url.port_or_known_default() == Some(443)
        && url.username().is_empty()
        && url.password().is_none()
}

fn create_webview(app: &AppHandle, window: &Window<Wry>, url: tauri::Url) -> Result<(), String> {
    let data_directory = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("gesture-web-tab");
    fs::create_dir_all(&data_directory).map_err(|error| error.to_string())?;

    let app_handle = app.clone();
    let builder = WebviewBuilder::new(WEBVIEW_LABEL, WebviewUrl::External(url))
        .data_directory(data_directory)
        .initialization_script(INITIALIZATION_SCRIPT)
        .on_navigation(is_allowed_url)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_page_load(move |webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Finished
                && is_allowed_url(payload.url())
                && webview.label() == WEBVIEW_LABEL
            {
                if let Err(error) = app_handle.emit_to("main", READY_EVENT, ()) {
                    log::error!("Failed to notify gesture WebView readiness: {error}");
                }
            }
        });

    #[cfg(target_os = "macos")]
    let builder = builder.data_store_identifier(*b"nova-gesture-tab");

    let physical_size = window.inner_size().map_err(|error| error.to_string())?;
    let scale_factor = window.scale_factor().map_err(|error| error.to_string())?;
    let width = f64::from(physical_size.width) / scale_factor;
    let height = (f64::from(physical_size.height) / scale_factor - TITLE_BAR_HEIGHT).max(1.0);

    window
        .add_child(
            builder,
            tauri::LogicalPosition::new(0.0, TITLE_BAR_HEIGHT),
            tauri::LogicalSize::new(width, height),
        )
        .map_err(|error| error.to_string())?;

    Ok(())
}

#[tauri::command]
pub async fn open_gesture_web_tab(app: AppHandle, url: String) -> Result<(), String> {
    let url = tauri::Url::parse(&url).map_err(|error| error.to_string())?;
    if !is_allowed_url(&url) {
        return Err("Only https://www.youtube.com URLs are allowed.".into());
    }
    if app.get_webview(WEBVIEW_LABEL).is_some() {
        return Err("The gesture web tab is already open.".into());
    }

    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "The Nova main window is unavailable.".to_string())?;
    let host_window = window.as_ref().window();
    create_webview(&app, &host_window, url)
}

#[tauri::command]
pub fn send_gesture_web_tab_input(app: AppHandle, input: GestureWebTabInput) -> Result<(), String> {
    if !input.x.is_finite()
        || !input.y.is_finite()
        || !(0.0..=1.0).contains(&input.x)
        || !(0.0..=1.0).contains(&input.y)
    {
        return Err("Gesture coordinates must be finite normalized values from 0 to 1.".into());
    }
    if !matches!(
        input.action.as_str(),
        "hover" | "click" | "scroll-up" | "scroll-down"
    ) {
        return Err("Unsupported gesture web tab action.".into());
    }

    let webview = app
        .get_webview(WEBVIEW_LABEL)
        .ok_or_else(|| "The gesture web tab is not open.".to_string())?;
    let payload = serde_json::to_string(&input).map_err(|error| error.to_string())?;
    webview
        .eval(format!("window.__NOVA_GESTURE_INPUT__?.({payload});"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn close_gesture_web_tab(app: AppHandle) -> Result<(), String> {
    let webview = app
        .get_webview(WEBVIEW_LABEL)
        .ok_or_else(|| "The gesture web tab is not open.".to_string())?;
    webview.close().map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::is_allowed_url;
    use tauri::Url;

    #[test]
    fn navigation_allowlist_requires_the_exact_https_origin() {
        assert!(is_allowed_url(
            &Url::parse("https://www.youtube.com/watch?v=demo").unwrap()
        ));
        assert!(!is_allowed_url(
            &Url::parse("http://www.youtube.com/").unwrap()
        ));
        assert!(!is_allowed_url(
            &Url::parse("https://m.youtube.com/").unwrap()
        ));
        assert!(!is_allowed_url(
            &Url::parse("https://www.youtube.com:444/").unwrap()
        ));
        assert!(!is_allowed_url(
            &Url::parse("https://user@www.youtube.com/").unwrap()
        ));
    }
}
