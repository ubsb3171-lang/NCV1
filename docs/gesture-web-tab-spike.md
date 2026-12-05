# Gesture web-tab spike

## Status and scope

This is a default-off desktop spike for controlling `https://www.youtube.com/` in a
Tauri child WebView. Enable the Rust feature `gesture-web-tab-spike` and set
`NOVA_GESTURE_WEB_TAB_SPIKE=1` for the frontend build to expose the title-bar
control. The child is pinned below the 32 px title bar so that the close control
remains reachable. The prototype only forwards gesture-originated hover, left
click, and vertical scroll when the existing gesture store says a hand is
present, gesture is the selected cursor, and trusted mouse/keyboard input is
inactive.

The allowlist is intentionally narrow: HTTPS on the exact `www.youtube.com`
host, with no non-default port or URL credentials. Top-level navigations and
new-window requests are checked; new windows are denied. This is not a general
browser or a production security boundary. The navigation hook is not a
subresource/network-request allowlist.

## Tauri API and source versions

The checked-in Cargo lock resolves `tauri` **2.11.5** and `wry` **0.55.1**.
`src-tauri/Cargo.toml` requests Tauri `2.11.3` with normal semver compatibility.
The installed crate sources are under `%USERPROFILE%\\.cargo\\registry\\src`.

| API                                                                     | Version / source behavior                                                                                                                                               |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tauri::webview::WebviewBuilder::new(label, WebviewUrl::External(url))` | Tauri 2.11.5; creates the builder for a remote URL.                                                                                                                     |
| `WebviewBuilder::initialization_script`                                 | Injects code before the document is parsed; main-frame API. Tauri docs note Windows also adds these scripts to subframes, so this agent checks origin and `window.top`. |
| `WebviewBuilder::on_navigation`                                         | `Fn(&Url) -> bool`; `true` permits the top-level navigation.                                                                                                            |
| `WebviewBuilder::on_new_window`                                         | Returns `NewWindowResponse`; the prototype denies requests rather than creating another surface.                                                                        |
| `WebviewBuilder::on_page_load`                                          | Reports `PageLoadEvent::Started` / `Finished`; the prototype notifies the parent after an allowlisted page finishes loading.                                            |
| `WebviewBuilder::data_directory(PathBuf)`                               | Configures the webview data directory on supported backends.                                                                                                            |
| `WebviewBuilder::data_store_identifier([u8; 16])`                       | WKWebView replacement for `data_directory`; macOS 14+ only.                                                                                                             |
| `Window::add_child(builder, position, size)`                            | Tauri 2.11.5, gated by `unstable` and desktop; adds a native child WebView.                                                                                             |
| `Manager::get_webview(label)`                                           | Tauri 2.11.5, `unstable`; used for subsequent evaluation and close.                                                                                                     |
| `Webview::eval(js)` / `Webview::close()`                                | Evaluate JavaScript or close a child by its label. Payload JSON is serialized before building the eval call.                                                            |

These are from the installed Tauri sources:

- `tauri-2.11.5/src/webview/mod.rs`: `WebviewBuilder` methods, `PageLoadEvent`,
  data-store caveat, `Webview::eval`, and `Webview::close`.
- `tauri-2.11.5/src/window/mod.rs`: `Window::add_child`.
- `tauri-2.11.5/src/lib.rs`: `Manager::get_webview`.
- `wry-0.55.1/src/webview2/mod.rs`: WebView2 environment receives the configured
  data directory.
- `wry-0.55.1/src/webkitgtk/web_context.rs`: WebKitGTK applies the directory to
  cache, website data, and persistent cookies.
- `wry-0.55.1/src/wkwebview/mod.rs`: custom WKWebsiteDataStore identifiers and
  the macOS 14 availability check.

Public API references: [Tauri 2.11.5 WebviewBuilder](https://docs.rs/tauri/2.11.5/tauri/webview/struct.WebviewBuilder.html),
[Window](https://docs.rs/tauri/2.11.5/tauri/window/struct.Window.html),
[Webview](https://docs.rs/tauri/2.11.5/tauri/webview/struct.Webview.html).

## Platform feasibility

| OS                 | Feasibility                                                                                                                                                                                       | Data isolation and caveats                                                                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows / WebView2 | API is present in the source; feature-gated. `Window::add_child` documentation warns that synchronous commands/event handlers can deadlock during WebView creation, so the open command is async. | Wry passes the configured path to `CreateCoreWebView2EnvironmentWithOptions`. WebView2 also requires separate data directories for environments with different options. A parent overlay may be covered by the native child; this demo instead draws its cursor inside the page.             |
| macOS / WKWebView  | API is present in the source; feature-gated.                                                                                                                                                      | Tauri documents `data_directory` as unavailable for WKWebView. The spike uses a dedicated `data_store_identifier`, supported by the source on macOS 14+. On older macOS, Wry falls back to the default data store; isolated profile behavior is therefore **not available/confirmed** there. |
| Linux / WebKitGTK  | API is present in the source; feature-gated.                                                                                                                                                      | Wry configures WebKitGTK cache, data, and persistent cookie storage under the supplied directory. Exact runtime behavior still depends on the system WebKitGTK version and was not live-tested.                                                                                              |

The parent app is already a native WebView surface, and the child is attached
over it. The exact stacking behavior and resize behavior have **not** been
verified live; the prototype positions the child under the title bar once at
creation and does not yet track later parent resizes.

## Minimal demo flow

1. Build with Cargo feature `gesture-web-tab-spike` and set
   `NOVA_GESTURE_WEB_TAB_SPIKE=1` for Vite.
2. Click **Open web tab** in Nova's title bar. The Rust command validates the
   URL, creates a `gesture-web-tab` folder under Tauri's app-local-data directory,
   and attaches a child WebView.
3. After the allowlisted page reports `PageLoadEvent::Finished`, the parent
   forwards normalized `{ x, y, action }` input through
   `send_gesture_web_tab_input`; Rust validates and JSON-serializes it before
   calling `Webview::eval`.
4. The injected page agent draws its cursor and uses `document.elementFromPoint`
   for hover/click/wheel targets. The title-bar control closes the child.

Index-pinch drag is not mapped to web-page drag events in this prototype; while
the child owns gesture input, it is suppressed from the hidden parent instead.

No live accounts were used. The feature was not launched against YouTube.

## Synthetic-event limitations and fallbacks

All page events generated with `dispatchEvent` have `isTrusted === false`.
Handlers that require trusted user activation can reject them; this includes
fullscreen, autoplay or playback requiring a user gesture, media-key behavior,
and browser-owned permission prompts. Synthetic wheel dispatch does not
reproduce native wheel default behavior, so the agent also calls `scrollBy` on
the nearest scrollable element or window.

Site-specific DOM selectors can call application-level controls when exposed,
but selectors are brittle and may change. For YouTube, an embedded
`/embed/<video-id>` player with the YouTube IFrame Player API is a possible
fallback for playback controls; it does not provide generic trusted input or
remove the need for a user-activation gesture. Neither fallback was tested.

## Not tested

- Live Windows WebView2, macOS WKWebView, or Linux WebKitGTK behavior.
- Camera input or gesture-to-child behavior in a packaged Tauri app.
- Native child z-order, cursor overlay visibility, resizing, or navigation UX.
- YouTube DOM interactions, playback, fullscreen, autoplay, or login/account
  behavior.
- WKWebView profile isolation below macOS 14.
