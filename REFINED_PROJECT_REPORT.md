# Refined Project Report

## 1. Executive overview

Nova is a desktop-first, AI-assisted productivity shell built with a SvelteKit frontend rendered inside a Tauri window. The application has three defining characteristics:

- a custom floating desktop UI with docked panels and circular action menus
- a gesture-driven interaction layer using MediaPipe hand tracking
- a direct Google Gemini integration for chat and streaming AI output

The repo is intentionally not organized as a classic three-tier app with a Node/Express API or a separate WebSocket backend. Instead, it follows a browser-in-desktop-shell architecture:

- the frontend handles presentation, state, and user interaction
- Tauri provides native windowing and OS keychain access
- Gemini is called directly from the frontend with a secure API key managed by the OS keychain

This means that the fastest way to understand the project is to trace the flow from UI state -> dock/window toggles -> chat stores -> Gemini service -> Tauri IPC -> native keyring -> Google API response.

---

## 2. Runtime stack and technology map

### 2.1 Primary runtime stack

| Layer                   | Technology             | Evidence                                                                                                 | Role                                            |
| ----------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Frontend framework      | Svelte 5               | [package.json](package.json), [svelte.config.js](svelte.config.js)                                       | UI composition and reactivity                   |
| App framework           | SvelteKit              | [package.json](package.json), [src/routes](src/routes)                                                   | Route structure and Vite integration            |
| Build tool              | Vite 6                 | [vite.config.js](vite.config.js), [package.json](package.json)                                           | Dev server, HMR, bundling                       |
| Desktop shell           | Tauri 2                | [src-tauri/Cargo.toml](src-tauri/Cargo.toml), [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json)     | Native desktop window and IPC                   |
| Native backend language | Rust                   | [src-tauri/src/lib.rs](src-tauri/src/lib.rs), [src-tauri/Cargo.toml](src-tauri/Cargo.toml)               | Secure keychain access and command registration |
| Type safety             | TypeScript             | [tsconfig.json](tsconfig.json)                                                                           | App logic and UI typing                         |
| LLM provider            | Google Gemini          | [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts)       | Chat API and streaming responses                |
| Gesture vision          | MediaPipe Tasks Vision | [src/lib/features/gesture/workers/gesture.worker.ts](src/lib/features/gesture/workers/gesture.worker.ts) | Hand recognition                                |
| Testing                 | Vitest + Playwright    | [vitest.config.ts](vitest.config.ts), [playwright.config.ts](playwright.config.ts)                       | Unit + E2E coverage                             |

### 2.2 Languages and toolchain

- TypeScript is the primary application language for the user-facing codebase.
- Rust is used only in the Tauri shell and OS credential management.
- Svelte syntax and the SvelteKit server runtime are used for app composition and routing.
- CSS is custom-written, not Tailwind or a UI framework.

### 2.3 Runtime assumptions

The application is designed for a desktop environment with:

- camera access for gesture control
- webview-based rendering with Chromium under Tauri
- OS-level secret storage for the API key

There is no local LLM runtime, no ONNX inference layer, no GGUF loader, and no TTS pipeline currently implemented in the repository. The actual AI path is Google Gemini via the external API.

---

## 3. Root-level project structure and responsibilities

### 3.1 Top-level folders

```text
.
├── src/                     # Svelte app source
├── src-tauri/              # Tauri + Rust desktop shell
├── static/                 # Static assets served by Vite
├── public/                 # Public static assets
├── core/                   # Rust library scaffold for agent-memory concepts
├── e2e/                    # Playwright end-to-end tests
├── build/                  # Production build artifacts for app output
├── .github/                # GitHub automation if present
├── scripts/                # Utility scripts
├── node_modules/           # Installed dependencies
├── .husky/                 # Git hooks
├── .svelte-kit/            # SvelteKit generated files
├── README.md               # Minimal project overview
├── TECHNICAL_ONBOARDING.md # Architecture notes
├── ONBOARDING_REPORT.md    # Existing first-pass report
├── TESTING.md              # Test instructions
├── TODO.md                 # Refactor tracker / progress notes
├── metadata.json           # Capability metadata for the app
├── package.json            # Root scripts and dependency manifest
├── pnpm-lock.yaml          # Exact workspace lockfile
├── pnpm-workspace.yaml     # Workspace config
├── svelte.config.js       # SvelteKit adapter config
├── vite.config.js         # Vite dev/build config
├── vitest.config.ts       # Vitest runtime settings
├── playwright.config.ts   # Playwright E2E config
├── tsconfig.json          # TypeScript config
├── eslint.config.js       # Lint rules
├── .prettierrc            # Formatter config
└── .gitignore             # Ignore rules
```

### 3.2 Primary source areas

#### Frontend application

- [src/routes](src/routes): route entry points and page composition
- [src/lib/features/chat](src/lib/features/chat): chat UI, AI integration, streaming state
- [src/lib/features/dock](src/lib/features/dock): dock bar, floating center hub, submenu logic
- [src/lib/features/gesture](src/lib/features/gesture): camera pipeline, detection, DOM event synthesis
- [src/lib/features/settings](src/lib/features/settings): settings panel and key management
- [src/lib/stores](src/lib/stores): app-wide reactive state
- [src/lib/components](src/lib/components): shared UI primitives
- [src/lib/actions](src/lib/actions): custom Svelte actions such as drag logic
- [src/lib/config](src/lib/config): constants and env-backed config
- [src/lib/types](src/lib/types): shared TypeScript interfaces
- [src/lib/utils](src/lib/utils): helpers, timing logic, and menu transforms

#### Native runtime and bridge

- [src-tauri/src/lib.rs](src-tauri/src/lib.rs): Tauri command registration
- [src-tauri/src/main.rs](src-tauri/src/main.rs): runtime entry point
- [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json): desktop settings, CSP, window config
- [src-tauri/Cargo.toml](src-tauri/Cargo.toml): Rust dependencies

#### Experimental shared Rust layer

- [core/src/lib.rs](core/src/lib.rs): a small memory/agent data model scaffold; currently not integrated into the active app runtime

---

## 4. Architectural design patterns

### 4.1 Browser-in-desktop-shell pattern

The app renders a browser UI but runs inside Tauri. This means the designer is effectively creating a desktop webview with a custom native shell.

Important consequences:

- the app uses browser conventions such as `window`, `document`, and DOM events
- it can access webcam streams via `navigator.mediaDevices`
- it can call native APIs via Tauri `invoke`
- it loads app assets and static files through Vite and the Tauri webview

### 4.2 Thin backend, rich frontend

The backend is intentionally minimal. It is not a service layer. The important backend responsibilities are:

- storing/retrieving secrets from the OS keyring
- exposing a command interface to the frontend

The frontend owns:

- AI requests
- state
- streaming response assembly
- DOM synthesis for gesture interactions
- all user interface behavior

### 4.3 Local AI perception, remote LLM

The repo does not include a local inference runtime. Instead, it combines:

- local machine perception with MediaPipe hand landmark detection
- remote LLM inference through Google Gemini

This is a hybrid design: local vision for input interaction, cloud inference for natural language output.

### 4.4 Svelte 5 runes-based state flow

The project uses Svelte 5 runes (`$state`, `$derived`, `$effect`) rather than a global store library. This is visible in stores and components like:

- [src/lib/stores/uiStore.svelte.ts](src/lib/stores/uiStore.svelte.ts)
- [src/lib/features/chat/stores/chatStore.svelte.ts](src/lib/features/chat/stores/chatStore.svelte.ts)
- [src/lib/features/dock/stores/dockStore.svelte.ts](src/lib/features/dock/stores/dockStore.svelte.ts)
- [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts)

This keeps logic local to the relevant domain while still allowing cross-component state access.

---

## 5. App entry points and layout composition

### 5.1 Root route and main composition

The main application entry is defined in [src/routes/+page.svelte](src/routes/+page.svelte):

```svelte
<CenterHub {menuItems} {onSubMenuItemActivate} />
<ChatBox />
<SettingsBox />
```

This means the app is assembled as a layered desktop scene:

1. a center floating dock
2. a floating chat panel
3. a floating settings panel
4. gesture overlays and cursor overlays coming from the global layout

### 5.2 Global layout

[ src/routes/+layout.svelte ](src/routes/+layout.svelte) injects the following global UI pieces:

- custom title bar
- gesture preview panel
- virtual cursor overlay
- error handler initialization

The title bar is implemented in [src/lib/components/TitleBar.svelte](src/lib/components/TitleBar.svelte) and exposes native minimize/maximize/close behavior.

### 5.3 Windowing model

UI windows such as chat and settings are not standard browser modals; they are custom floating panels rendered with a custom drag action. The drag behavior is implemented in [src/lib/actions/draggable.ts](src/lib/actions/draggable.ts).

The dragging logic:

- starts on pointerdown
- tracks movement using `pointermove` on window
- clamps movement to bounded rectangle values
- persists drag state in the component
- calls `onStart` and `onEnd` hooks for docking awareness

This is one of the more important architectural pieces because it allows custom desktop-window semantics without a fully native UI framework.

---

## 6. State architecture and data ownership

### 6.1 UI state

The global UI store is [src/lib/stores/uiStore.svelte.ts](src/lib/stores/uiStore.svelte.ts):

- `isSubMenuVisible`
- `isBarHidden`
- `isChatOpen`
- `isSettingsOpen`
- `dockPosition`

Actions:

- `toggleBar()`
- `toggleChat()`
- `toggleSettings()`
- `setSubMenuVisible()`
- `setDockPosition()`

These flags drive the dock visibility, panel visibility, and drag state.

### 6.2 Chat state

The chat state store is in [src/lib/features/chat/stores/chatStore.svelte.ts](src/lib/features/chat/stores/chatStore.svelte.ts):

- `messages: ChatMessage[]`
- `isLoading`
- `isStreaming`
- `error`

Methods:

- `sendMessage(userInput)`
- `reset()`
- `addSystemMessage(text)`
- `appendStreamChunk(chunk)`

This is where streamed content is assembled. The store creates a placeholder `jarvis` message and then appends the response text in chunks as they arrive.

### 6.3 Dock state

The dock state in [src/lib/features/dock/stores/dockStore.svelte.ts](src/lib/features/dock/stores/dockStore.svelte.ts):

- `isDockFrameVisible`
- `dockedWindows: string[]`

Methods:

- `toggleDockFrame()`
- `dockWindow(id)`
- `undockWindow(id)`
- `bringToFront(id)`

This is a lightweight window ordering and docking registry.

---

## 7. UI component breakdown

### 7.1 Dock and center hub

Core components:

- [src/lib/features/dock/components/CenterHub.svelte](src/lib/features/dock/components/CenterHub.svelte)
- [src/lib/features/dock/components/DockBand.svelte](src/lib/features/dock/components/DockBand.svelte)
- [src/lib/features/dock/components/DockButton.svelte](src/lib/features/dock/components/DockButton.svelte)
- [src/lib/features/dock/components/SubMenu.svelte](src/lib/features/dock/components/SubMenu.svelte)
- [src/lib/features/dock/components/StarDragHandle.svelte](src/lib/features/dock/components/StarDragHandle.svelte)

The dock is a floating, radial-style control surface with a center mechanism and a submenu. The system uses delays for hover decisions and maintains target assist logic for gesture users.

### 7.2 Chat window

Core components:

- [src/lib/features/chat/components/ChatBox.svelte](src/lib/features/chat/components/ChatBox.svelte)
- [src/lib/features/chat/components/ChatWindow.svelte](src/lib/features/chat/components/ChatWindow.svelte)
- [src/lib/features/chat/components/ChatContent.svelte](src/lib/features/chat/components/ChatContent.svelte)
- [src/lib/features/chat/components/ChatInput.svelte](src/lib/features/chat/components/ChatInput.svelte)
- [src/lib/features/chat/components/ChatFeed.svelte](src/lib/features/chat/components/ChatFeed.svelte)
- [src/lib/features/chat/components/MarkdownRenderer.svelte](src/lib/features/chat/components/MarkdownRenderer.svelte)
- [src/lib/features/chat/components/ChatWindowHeader.svelte](src/lib/features/chat/components/ChatWindowHeader.svelte)

Chat interaction path:

1. input is read from `ChatInput`
2. `ChatContent` delegates to `chatState.sendMessage()`
3. `chatState` appends the user message and creates a blank assistant message
4. the service streams response chunks
5. `ChatFeed` renders message rows using `MarkdownRenderer`

### 7.3 Settings and configuration

Files:

- [src/lib/features/settings/components/SettingsBox.svelte](src/lib/features/settings/components/SettingsBox.svelte)
- [src/lib/features/settings/components/SettingsContent.svelte](src/lib/features/settings/components/SettingsContent.svelte)

Settings behavior:

- view navigation: `main` → `keys` → `gemini-api` or `gesture`
- key validation with `testApiKey()`
- secure save to OS keychain
- gesture engine toggle for camera control

### 7.4 Gesture preview and cursor

Files:

- [src/lib/features/gesture/components/GesturePreview.svelte](src/lib/features/gesture/components/GesturePreview.svelte)
- [src/lib/features/gesture/components/VirtualCursor.svelte](src/lib/features/gesture/components/VirtualCursor.svelte)
- [src/lib/features/gesture/components/GestureOnboarding.svelte](src/lib/features/gesture/components/GestureOnboarding.svelte)

These components show the live webcam and render a custom cursor overlay that acts as the user pointer.

---

## 8. Exact button-to-action mapping

### 8.1 Dock buttons

[ src/lib/features/dock/components/DockBand.svelte ](src/lib/features/dock/components/DockBand.svelte)

| Control            | Handler                                                                          | Effect                                                           |
| ------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Chat               | `() => uiState.toggleChat()`                                                     | opens/closes chat panel                                          |
| Phone              | `if (!uiState.isChatOpen) uiState.toggleChat(); chatState.addSystemMessage(...)` | ensures chat is visible, then injects placeholder system message |
| Hand               | `toggleGesture()`                                                                | starts/stops gesture camera pipeline                             |
| Settings           | `() => uiState.toggleSettings()`                                                 | opens/closes settings panel                                      |
| Center drag handle | `onToggleBar={() => uiState.toggleBar()}`                                        | collapses or reveals the dock                                    |

### 8.2 Submenu actions

[ src/lib/features/dock/components/SubMenu.svelte ](src/lib/features/dock/components/SubMenu.svelte)

Each submenu item triggers `onItemActivate(item)`. The root handler in [src/routes/+page.svelte](src/routes/+page.svelte) does this:

- open chat if closed
- add a system message representing the selected action

This is designed as a placeholder for backend integration rather than a real command pipeline.

### 8.3 Settings actions

In [src/lib/features/settings/components/SettingsContent.svelte](src/lib/features/settings/components/SettingsContent.svelte):

- `handleSave()` validates the Gemini key and stores it
- `toggleGesture()` toggles the MediaPipe camera system
- `navigateTo(view)` changes the current settings view
- `goBack()` moves back through the nested settings flow

### 8.4 Chat send action

In [src/lib/features/chat/components/ChatContent.svelte](src/lib/features/chat/components/ChatContent.svelte):

```ts
function sendMessage() {
  if (!inputValue.trim() || chatState.isLoading) return;
  chatState.sendMessage(inputValue);
  inputValue = '';
}
```

This is the central submit path. The actual button and `Enter` handler both feed into it.

---

## 9. Gesture interaction architecture

This is the most advanced domain in the repo.

### 9.1 Architecture layers

The full gesture pipeline is:

1. `navigator.mediaDevices.getUserMedia()` in [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts)
2. worker initialization in [src/lib/features/gesture/workers/gesture.worker.ts](src/lib/features/gesture/workers/gesture.worker.ts)
3. landmark detection with `HandLandmarker.createFromOptions()`
4. semantic gesture classification in [src/lib/features/gesture/engine/gestureEngine.ts](src/lib/features/gesture/engine/gestureEngine.ts)
5. interaction state transitions in [src/lib/features/gesture/engine/gestureStateMachine.ts](src/lib/features/gesture/engine/gestureStateMachine.ts)
6. DOM synthesis and pointer routing in [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts)
7. UI hover/click behavior via synthetic `mouseenter`, `mousemove`, `mousedown`, `mouseup`, and click events

### 9.2 Worker responsibilities

The worker:

- loads the MediaPipe Vision FilesetResolver
- loads `hand_landmarker.task` from the `static/models` directory
- runs on a separate thread
- receives `ImageBitmap` frames from the main thread
- returns result objects to the main thread

The helper file [static/fetch-patch.js](static/fetch-patch.js) is also important because Tauri can override `window.fetch`; this patch prevents the SDK from losing access to the native browser fetch implementation.

### 9.3 Gesture semantics

The engine classifies hand states including:

- open hand
- pinching
- index pinch vs middle pinch
- fist detection
- hand position normalized to the viewport

The state machine then maps these into high-level interaction states:

- `IDLE`
- `HOVER`
- `DWELL_PENDING`
- `PINCH_INDEX`
- `PINCH_MIDDLE`
- `DRAGGING`
- `COOLDOWN`

### 9.4 Mouse-like DOM event synthesis

This is the key design trick. Instead of relying on a native pointer system, the app synthesizes browser events:

- `mousemove`
- `mouseover`
- `mouseenter`
- `mouseleave`
- `mousedown`
- `mouseup`
- `click`

The function `dispatchSyntheticEvents()` in [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts) dispatches pointer events at the current target element. `performClick()` then emits a browser `MouseEvent('click')` at the virtual cursor position.

This makes gesture interaction feel native even though the pointer is custom-rendered.

### 9.5 Activation and deactivation logic

Gesture toggling is done by `startGesture()` and `stopGesture()` in [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts):

- starts webcam stream
- sets up worker and animation loop
- resets state on stop
- removes hidden OS cursor state
- clears event and tracking timers

---

## 10. AI and streaming pipeline

### 10.1 Core LLM service

The main integration file is [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts).

It provides:

- `getApiKey()`
- `saveApiKey()`
- `deleteApiKey()`
- `testApiKey()`
- `generateContent()`
- `generateContentStream()`

The default model is:

- `gemini-2.5-flash`

The file explicitly notes that models in the Gemini 2.5 family are scheduled for deprecation and should be migrated later.

### 10.2 Secure key management

The app stores the Gemini API key in the OS keychain using Tauri commands. The Rust commands are registered in [src-tauri/src/lib.rs](src-tauri/src/lib.rs):

- `save_api_key`
- `get_api_key`
- `delete_api_key`

The implementation uses the Rust `keyring` crate and a service/user pair:

- service: `nova-ai`
- user: `gemini-api-key`

### 10.3 Request path

The request lifecycle for a prompt is:

1. user enters text in [src/lib/features/chat/components/ChatInput.svelte](src/lib/features/chat/components/ChatInput.svelte)
2. `chatState.sendMessage()` creates a transient AI message
3. `chatService.sendMessageStream()` is invoked
4. `geminiService.generateContentStream()` loads the API key from Tauri
5. the app constructs a `GoogleGenAI` instance
6. it calls `ai.models.generateContentStream({ model, contents, config })`
7. the SDK yields text chunks
8. each chunk is passed to `onChunk`
9. `chatState.appendStreamChunk()` appends to the last `jarvis` message

### 10.4 Streaming UI behavior

The actual streaming rendering uses a callback pattern. In [src/lib/features/chat/stores/chatStore.svelte.ts](src/lib/features/chat/stores/chatStore.svelte.ts):

```ts
await chatService.sendMessageStream(userInput, (chunk: string) => {
  this.appendStreamChunk(chunk);
});
```

The render layer is [src/lib/features/chat/components/MarkdownRenderer.svelte](src/lib/features/chat/components/MarkdownRenderer.svelte), which uses `marked` to convert markdown to HTML and injects it with `{@html rendered}`.

### 10.5 Security and compatibility note

The app patches browser `fetch` in [src/app.html](src/app.html) and [static/fetch-patch.js](static/fetch-patch.js) because Tauri can replace `window.fetch` with its own IPC implementation. Without this patch, the Gemini SDK could fail in the Tauri webview.

### 10.6 Local model / GGUF / TTS absence

There are no repositories or modules for:

- GGUF model loading
- local LLM inference (`llama.cpp`, `mlx`, etc.)
- real-time TTS synthesis
- audio generation or speech output
- local vector DB / embedding pipeline

This is an important clarification: the project is currently a cloud-Gemini chat app with gesture-enhanced interaction, not a local open-source model runtime.

---

## 11. Backend-data contract and network communication

### 11.1 There is no REST server backend

The repo does not contain an application server with Express, FastAPI, NestJS, or equivalent. The actual network communication is:

- browser frontend fetches Google Gemini endpoints directly
- Tauri IPC calls native commands for secret management
- no WebSocket server implementation is present in the repo

### 11.2 Tauri IPC contract

The command registration is in [src-tauri/src/lib.rs](src-tauri/src/lib.rs).

```rust
.invoke_handler(tauri::generate_handler![save_api_key, get_api_key, delete_api_key])
```

The commands accept and return simple values:

- `save_api_key(key: String) -> Result<(), String>`
- `get_api_key() -> Result<Option<String>, String>`
- `delete_api_key() -> Result<(), String>`

This is intentionally simple and secure, rather than exposing a broad command surface.

### 11.3 Frontend invocation model

The helper function in [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts):

```ts
async function tauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}
```

This pattern is the bridge between front-end logic and the Rust backend.

---

## 12. Dependency audit

### 12.1 Runtime dependencies

From [package.json](package.json):

- `@google/genai` — Google Gemini API client
- `@mediapipe/tasks-vision` — hand detection and landmarks
- `@tauri-apps/api` — Tauri frontend bridge
- `@tauri-apps/plugin-opener` — external URL handling
- `zod` — schema validation support

### 12.2 Development dependencies

- `@playwright/test` — E2E automation
- `@sveltejs/kit` — routing, SSR, Vite integration
- `@sveltejs/vite-plugin-svelte` — Svelte build plugin
- `@testing-library/jest-dom` — DOM matchers in tests
- `@testing-library/svelte` — Svelte component testing
- `eslint`, `typescript`, `prettier` — lint / type / format
- `vitest`, `jsdom` — unit testing
- `marked` — client-side markdown parsing
- `sharp` — image processing utility
- `husky` — Git hooks

### 12.3 Rust dependencies

From [src-tauri/Cargo.toml](src-tauri/Cargo.toml):

- `tauri` — desktop shell runtime
- `tauri-plugin-log` — logging plugin
- `keyring` — cross-platform secure secret storage
- `serde` / `serde_json` — serialization

### 12.4 Configuration values and environment variables

The app reads environment variables through `import.meta.env` in [src/lib/config/config.ts](src/lib/config/config.ts):

- `VITE_API_BASE_URL` — default `https://api.example.com`
- `VITE_TAURI_CHAT_CMD` — default `send_chat_message`
- `VITE_MOCK_MODE` — toggles mock mode
- `VITE_LOG_LEVEL` — default `info`
- `VITE_REQUEST_TIMEOUT` — default `15000`

The actual secret key is not read from `.env`; it is entered by the user and stored via Tauri in the OS keyring.

---

## 13. Configuration and build behavior

### 13.1 Vite configuration

From [vite.config.js](vite.config.js):

- dev server port is `1420`
- host is dynamic and defaults to `0.0.0.0`
- `@mediapipe/tasks-vision` is excluded from optimizeDeps to avoid wasm-related issues
- the server ignores changes under the Rust folder

### 13.2 Tauri configuration

From [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json):

- window is frameless (`decorations: false`)
- app runs on `http://localhost:1420` in dev
- CSP permits Google API calls and webcam/media streams
- frontend static bundle is served from `../build`

### 13.3 SvelteKit adapter logic

From [svelte.config.js](svelte.config.js):

- if Tauri environment is detected, static adapter is used
- otherwise Node adapter is used

This matters because the app is built as a desktop shell but still uses SvelteKit routing conventions.

---

## 14. Testing model

### 14.1 Unit and component tests

Vitest is configured in [vitest.config.ts](vitest.config.ts):

- jsdom environment
- includes `src/**/*.{test,spec}.{js,ts}`
- excludes `e2e/**`
- uses `@testing-library/svelte` and `@testing-library/jest-dom`
- covers source under `src/lib/**/*.{ts,svelte}`

### 14.2 E2E tests

Playwright runs against the Vite dev server in [playwright.config.ts](playwright.config.ts):

- baseURL `http://localhost:1420`
- single Chromium project
- test files under [e2e/tests](e2e/tests)

The docs in [TESTING.md](TESTING.md) describe the expected commands and lifecycle.

### 14.3 Existing testing focus

The project appears to prioritize UI logic and chat behavior, rather than full Tauri binary validation. This is reflected in the current E2E setup: it launches the Vite app, not the compiled desktop executable.

---

## 15. Real developer onboarding plan

### 15.1 Recommended first-pass reading order

1. [package.json](package.json)
2. [src/routes/+page.svelte](src/routes/+page.svelte)
3. [src/lib/stores/uiStore.svelte.ts](src/lib/stores/uiStore.svelte.ts)
4. [src/lib/features/chat/stores/chatStore.svelte.ts](src/lib/features/chat/stores/chatStore.svelte.ts)
5. [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts)
6. [src-tauri/src/lib.rs](src-tauri/src/lib.rs)
7. [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts)
8. [src/lib/features/gesture/workers/gesture.worker.ts](src/lib/features/gesture/workers/gesture.worker.ts)
9. [src/lib/actions/draggable.ts](src/lib/actions/draggable.ts)
10. [src/lib/features/dock/components/DockBand.svelte](src/lib/features/dock/components/DockBand.svelte)

### 15.2 Local startup commands

```bash
pnpm install
pnpm tauri dev
```

For frontend-only checks:

```bash
pnpm check
pnpm test
pnpm test:e2e
```

### 15.3 What to validate on first run

- dock buttons open/close windows
- chat send button and Enter key call the same flow
- API key save works and persists in keyring
- gesture camera can initialize without crashing
- custom cursor appears and synthetic pointer interaction works on dock buttons
- streaming AI output updates the last assistant message incrementally

---

## 16. Key risks and engineering observations

### 16.1 Architecture strengths

- well-defined desktop shell pattern
- simple and secure key management
- native-feeling UI motion and stamping
- clear separation of UI, state, and gesture perception

### 16.2 Current limitations

- no dedicated API server or database
- no local LLM/TTS/GGUF stack
- no explicit backend contract beyond Tauri IPC and Gemini REST
- app logic is highly DOM-centric and highly custom; new UI elements must be designed with synthetic pointer behavior in mind
- model selection is hardcoded and remains a maintenance item

### 16.3 Maintenance considerations

As the application evolves, the most likely refactors are:

- formalizing a service layer for AI, settings, and dock actions
- wrapping Gemini calls in a more explicit API abstraction
- introducing typed events for gesture actions
- adding a configuration abstraction for model names and provider selection
- separating the app state from DOM-driven synthetic interactions

---

## 17. Bottom line

Nova is a focused desktop control surface with an AI chat experience and a gesture-based input system layered on top of a Tauri webview. The app is not a traditional web app with a monolithic backend. The most accurate mental model is:

- Tauri = native shell and secure secret storage
- SvelteKit = front-end application shell and UI composition
- MediaPipe = local vision and hand landmarking
- Gemini = remote LLM chat backend
- custom DOM event synthesis = gesture-driven desktop input emulation

Any new engineer can become productive very quickly by understanding this triangular structure: UI state, gesture framework, and Gemini request flow. Once those three are clear, the rest of the app is largely an extension of those patterns.
