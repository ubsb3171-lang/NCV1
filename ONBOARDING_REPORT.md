# Nova Onboarding Report

## 1. Executive Summary

Nova is a desktop hub app built as a hybrid Svelte + Tauri desktop application with a custom gesture-driven UI and a direct Gemini chat flow. The primary runtime is a browser-like frontend running in a Tauri webview, while the Rust backend is intentionally thin and focused on secure OS keychain access for the Gemini API key.

The repo is organized around a few dominant concepts:

- A central floating dock and radial menu for app navigation
- Draggable, dockable desktop windows for chat and settings
- A gesture engine using MediaPipe hand landmarks to synthesize mouse-like interaction
- A Gemini integration that reads the key from the OS keychain and streams responses into the UI
- A TypeScript-first frontend with minimal external state libraries and Svelte 5 runes

This is not a traditional full-stack app with a dedicated Node/Express or Python API layer. The “backend” is primarily Tauri IPC and native keychain access, while the application logic and AI requests live in the frontend code.

---

## 2. Stack and Runtime Architecture

### 2.1 Frontend

- Svelte 5
- TypeScript
- Vite
- SvelteKit
- Custom CSS and component-scoped styling

Relevant files:

- [package.json](package.json)
- [svelte.config.js](svelte.config.js)
- [vite.config.js](vite.config.js)
- [src/routes/+page.svelte](src/routes/+page.svelte)
- [src/app.css](src/app.css)

### 2.2 Desktop shell

- Tauri 2
- Rust
- OS keyring integration via `keyring` crate

Relevant files:

- [src-tauri/Cargo.toml](src-tauri/Cargo.toml)
- [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json)
- [src-tauri/src/lib.rs](src-tauri/src/lib.rs)

### 2.3 AI and perception

- Google Generative AI SDK: `@google/genai`
- MediaPipe Hand Landmarker: `@mediapipe/tasks-vision`
- Web Worker-based camera processing for the gesture system

Relevant files:

- [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts)
- [src/lib/features/gesture/workers/gesture.worker.ts](src/lib/features/gesture/workers/gesture.worker.ts)
- [src/lib/features/gesture/engine/gestureEngine.ts](src/lib/features/gesture/engine/gestureEngine.ts)

### 2.4 Testing and tooling

- Vitest
- Playwright
- ESLint
- Prettier
- Husky

Relevant files:

- [package.json](package.json)
- [vitest.config.ts](vitest.config.ts)
- [playwright.config.ts](playwright.config.ts)
- [TESTING.md](TESTING.md)

---

## 3. Repository Structure

```text
.
├── src/
│   ├── app.html
│   ├── app.css
│   ├── lib/
│   │   ├── actions/
│   │   ├── components/
│   │   │   ├── chat/
│   │   │   ├── dock/
│   │   │   ├── layouts/
│   │   │   ├── pages/
│   │   │   ├── settings/
│   │   │   └── ui/
│   │   ├── config/
│   │   ├── features/
│   │   │   ├── auth/
│   │   │   ├── chat/
│   │   │   ├── dock/
│   │   │   ├── gesture/
│   │   │   └── settings/
│   │   ├── services/
│   │   ├── stores/
│   │   ├── types/
│   │   ├── utils/
│   │   └── workers/
│   └── routes/
├── src-tauri/
│   ├── src/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   └── build.rs
├── core/
│   └── src/
├── static/
├── e2e/
├── package.json
├── pnpm-lock.yaml
├── svelte.config.js
├── vite.config.js
├── tsconfig.json
├── eslint.config.js
├── vitest.config.ts
├── playwright.config.ts
├── TESTING.md
├── README.md
└── ONBOARDING_REPORT.md
```

### 3.1 Directory responsibilities

- [src/routes](src/routes): app entry points and route page definitions.
- [src/lib/features/chat](src/lib/features/chat): AI chat UI, streaming logic, Gemini service, and state.
- [src/lib/features/dock](src/lib/features/dock): floating app dock, radial submenu, drag handle, and floating action behavior.
- [src/lib/features/gesture](src/lib/features/gesture): camera access, hand detection, state machine, synthetic pointer routing, and workers.
- [src/lib/features/settings](src/lib/features/settings): settings windows and API key management UI.
- [src/lib/stores](src/lib/stores): global UI state like window visibility and bar state.
- [src/lib/config](src/lib/config): app-level config and constants.
- [src-tauri/src/lib.rs](src-tauri/src/lib.rs): Tauri IPC commands for the keyring.
- [core/src/lib.rs](core/src/lib.rs): an early shared Rust library for agent/memory abstractions; not yet wired into the app runtime.

---

## 4. Boot and UI Composition

The root app is assembled in [src/routes/+page.svelte](src/routes/+page.svelte):

- `CenterHub` renders the floating dock and radial menu.
- `ChatBox` renders the chat window.
- `SettingsBox` renders the settings window.
- Global layout also mounts the gesture camera preview and virtual cursor overlay from [src/routes/+layout.svelte](src/routes/+layout.svelte).

The main app-level state is held in [src/lib/stores/uiStore.svelte.ts](src/lib/stores/uiStore.svelte.ts):

- `isChatOpen`
- `isSettingsOpen`
- `isBarHidden`
- `isSubMenuVisible`
- `dockPosition`

The `ChatWindow` component in [src/lib/features/chat/components/ChatWindow.svelte](src/lib/features/chat/components/ChatWindow.svelte) is a custom floating desktop panel with:

- draggable behavior via [src/lib/actions/draggable.ts](src/lib/actions/draggable.ts)
- dock/undock logic via [src/lib/features/dock/stores/dockStore.svelte.ts](src/lib/features/dock/stores/dockStore.svelte.ts)
- hexagonal sci-fi styling and a flip animation for the card-like façade

---

## 5. Frontend State Model and UI Workflow

### 5.1 Global state

The repo uses Svelte 5 runes rather than Redux or Zustand. State is largely plain class instances with `$state` fields.

Examples:

- [src/lib/stores/uiStore.svelte.ts](src/lib/stores/uiStore.svelte.ts)
- [src/lib/features/chat/stores/chatStore.svelte.ts](src/lib/features/chat/stores/chatStore.svelte.ts)
- [src/lib/features/dock/stores/dockStore.svelte.ts](src/lib/features/dock/stores/dockStore.svelte.ts)

### 5.2 Chat workflow

The vertical path is:

1. User types in [src/lib/features/chat/components/ChatInput.svelte](src/lib/features/chat/components/ChatInput.svelte)
2. `ChatContent` calls `chatState.sendMessage(inputValue)`
3. `chatState.sendMessage` adds a user message, sets `isLoading = true`, and creates a blank `jarvis` assistant message placeholder
4. It calls `chatService.sendMessageStream(userMessage, onChunk)`
5. Each chunk is appended to the last `jarvis` message via `appendStreamChunk()`
6. The UI re-renders automatically because the store uses Svelte reactive runes

Relevant file: [src/lib/features/chat/stores/chatStore.svelte.ts](src/lib/features/chat/stores/chatStore.svelte.ts)

### 5.3 Markdown rendering

AI responses are rendered as markdown on the client with [src/lib/features/chat/components/MarkdownRenderer.svelte](src/lib/features/chat/components/MarkdownRenderer.svelte):

- `marked.parse(content)` converts markdown to HTML
- `sanitize()` strips dangerous tags and event-handler attributes
- `{@html rendered}` injects the HTML into the DOM
- A live streaming caret is appended while `isStreaming` is true

This is a lightweight, dependency-based approach; it avoids introducing a larger markdown/React ecosystem.

### 5.4 Styling model

The app uses:

- Global CSS variables and theme tokens in [src/app.css](src/app.css)
- Svelte component-level `<style>` blocks for component-specific visual behavior
- Custom sci-fi neon styling with cyan/glassmorphism patterns

There is no Tailwind, no component library, and no CSS framework; the design system is fully custom.

---

## 6. Exact Button-to-Action Mapping

### 6.1 Dock buttons

The dock is composed in [src/lib/features/dock/components/DockBand.svelte](src/lib/features/dock/components/DockBand.svelte).

| Button             | Element                      | Handler                                                                                             | Result                                            |
| ------------------ | ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Chat               | `DockButton icon="chat"`     | `() => uiState.toggleChat()`                                                                        | toggles the chat window visibility                |
| Phone              | `DockButton icon="phone"`    | if chat is closed, open it; then `chatState.addSystemMessage('Phone module is not connected yet.')` | opens chat if needed and injects a system message |
| Hand               | `DockButton icon="hand"`     | `toggleGesture()`                                                                                   | toggles camera-backed gesture control             |
| Settings           | `DockButton icon="settings"` | `() => uiState.toggleSettings()`                                                                    | toggles settings window                           |
| Center drag handle | `StarDragHandle`             | `onToggleBar={() => uiState.toggleBar()}`                                                           | collapses or reveals the dock bar                 |

### 6.2 Submenu actions

The radial submenu lives in [src/lib/features/dock/components/SubMenu.svelte](src/lib/features/dock/components/SubMenu.svelte).

Each submenu button calls `onItemActivate(item)`. In [src/routes/+page.svelte](src/routes/+page.svelte), the handler is:

- if the chat is not open, open it
- call `chatState.addSystemMessage(\`Action ${item.label} is ready for backend integration.\`)`

This creates a placeholder path for future backend actions without requiring a real endpoint yet.

### 6.3 Settings actions

The settings logic in [src/lib/features/settings/components/SettingsContent.svelte](src/lib/features/settings/components/SettingsContent.svelte):

- `handleSave`: validates the API key, calls `testApiKey()`, saves it via `saveApiKey()`, and masks the value after success
- `toggleGesture`: starts or stops the gesture camera engine
- `navigateTo(view)`: switches the settings panel view between `main`, `keys`, `gemini-api`, and `gesture`

### 6.4 Send chat action

In [src/lib/features/chat/components/ChatContent.svelte](src/lib/features/chat/components/ChatContent.svelte):

- `sendMessage()` checks `!inputValue.trim()` and `chatState.isLoading`
- calls `chatState.sendMessage(inputValue)`
- clears the input after dispatch

The actual send button and Enter key both route to the same action in [src/lib/features/chat/components/ChatInput.svelte](src/lib/features/chat/components/ChatInput.svelte).

---

## 7. Gesture System and Event Routing

The gesture system is the most advanced runtime feature in the repo. It intentionally routes hand gestures through a synthetic DOM event layer so the app behaves like a pointer-driven desktop UI without a native accessibility layer.

### 7.1 Pipeline

```mermaid
sequenceDiagram
    participant Camera
    participant Worker as gesture.worker.ts
    participant Engine as gestureEngine.ts
    participant State as GestureStateMachine
    participant Router as inputRouter.ts
    participant Store as gestureStore.svelte.ts
    participant DOM

    Camera->>Worker: getUserMedia frames
    Worker->>Engine: detectForVideo(bitmap)
    Engine-->>Worker: raw landmarks
    Worker-->>Store: results
    Store->>Engine: detectPrimaryHandGestures(landmarks)
    Engine-->>Store: semantic hand state
    Store->>State: stateMachine.update(detection, timestamp)
    State-->>Store: CURSOR_MOVE / CLICK / DRAG_START / DRAG_END
    Store->>Router: processGestureAction(action, width, height)
    Router-->>Store: synthetic state update
    Store->>DOM: dispatch mouse/pointer events
    DOM-->>Store: element targets and click callbacks
```

### 7.2 Gesture worker orchestration

The worker in [src/lib/features/gesture/workers/gesture.worker.ts](src/lib/features/gesture/workers/gesture.worker.ts):

- creates a `HandLandmarker` from the MediaPipe WASM runtime
- loads the model from `/models/hand_landmarker.task`
- processes each frame from the webcam in a worker thread
- returns raw landmarks to the main thread

The worker intentionally does not contain the app interaction logic; it is only responsible for vision processing.

### 7.3 Semantic detection and state machine

The semantic detection step in [src/lib/features/gesture/engine/gestureEngine.ts](src/lib/features/gesture/engine/gestureEngine.ts) converts raw landmarks into:

- `handDetected`
- `isOpenHand`
- `isPinching`
- `pinchingFinger`
- `handPosition`

The state machine in [src/lib/features/gesture/engine/gestureStateMachine.ts](src/lib/features/gesture/engine/gestureStateMachine.ts) converts these into high-level events such as:

- `CURSOR_MOVE`
- `CLICK`
- `DRAG_START`
- `DRAG_MOVE`
- `DRAG_END`

### 7.4 Synthetic DOM event routing

The important bit is in [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts):

- `dispatchHoverEvents()` fires `mouseenter`, `mouseleave`, `mousemove`, and pointer equivalents
- `dispatchSyntheticEvents()` creates `mousedown`, `mousemove`, and `mouseup` events targeting the element under the virtual cursor
- `performClick()` triggers a real `MouseEvent('click')` at the cursor position

This is why the app can make the dock and other UI elements respond to gesture input as if they were clicked by a mouse, even though the cursor is custom-rendered.

### 7.5 Gesture-specific UX behaviors

- Hand activity hides the OS cursor when a valid hand is detected and mouse activity is idle
- Mouse or keyboard activity resets `isMouseActive`, causing the native OS cursor to return
- `targetAssist` subtly pulls the virtual cursor toward selectable `.gesture-hoverable` elements

Relevant code:

- [src/lib/features/gesture/engine/targetAssist.ts](src/lib/features/gesture/engine/targetAssist.ts)
- [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts)
- [src/lib/features/dock/components/DockButton.svelte](src/lib/features/dock/components/DockButton.svelte)

---

## 8. Backend and API Integration

### 8.1 There is no app-server backend in the repo

The repo does not include a separate REST server or WebSocket backend. Instead:

- the frontend directly calls Gemini using the browser fetch and the `@google/genai` SDK
- the Tauri Rust layer only exposes secure keychain commands
- the app is primarily a desktop shell with a webview runtime and native IPC

This matters because onboarding should treat the “backend” as a very thin native bridge rather than a classic API server.

### 8.2 Tauri IPC contract

The commands in [src-tauri/src/lib.rs](src-tauri/src/lib.rs) are:

- `save_api_key(key: String) -> Result<(), String>`
- `get_api_key() -> Result<Option<String>, String>`
- `delete_api_key() -> Result<(), String>`

The implementation uses `keyring::Entry` and stores the key under the service string `nova-ai` and the username `gemini-api-key`.

### 8.3 API key lifecycle

The frontend wraps the Tauri commands in [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts):

- `saveApiKey()` calls Tauri `save_api_key`
- `getApiKey()` calls Tauri `get_api_key`
- `deleteApiKey()` calls Tauri `delete_api_key`
- browser mode falls back to `localStorage` only for non-Tauri runtime

The settings pane confirms the key exists without displaying it and masks the value in the input.

### 8.4 LLM request flow

```mermaid
sequenceDiagram
    participant User
    participant ChatInput as ChatInput.svelte
    participant Store as chatStore.svelte.ts
    participant Service as chatService.ts
    participant Gemini as geminiService.ts
    participant Tauri as src-tauri/lib.rs
    participant Keyring as OS Keychain
    participant Google as Google Gemini API

    User->>ChatInput: Enter prompt + click send
    ChatInput->>Store: sendMessage(userInput)
    Store->>Service: sendMessageStream(userInput, onChunk)
    Service->>Gemini: generateContentStream(userMessage, onChunk)
    Gemini->>Tauri: invoke('get_api_key')
    Tauri->>Keyring: read credential
    Keyring-->>Tauri: stored API key
    Tauri-->>Gemini: API key
    Gemini->>Google: ai.models.generateContentStream({ model, contents })
    Google-->>Gemini: text stream chunks
    Gemini-->>Service: chunk-by-chunk callback
    Service-->>Store: onChunk(chunk)
    Store->>Store: append to last assistant message
```

Important notes:

- `generateContentStream()` is the real streaming request path.
- `generateContent()` is a non-streaming helper but is not the main chat path.
- A native fetch patch is loaded in [src/app.html](src/app.html) via [static/fetch-patch.js](static/fetch-patch.js) to ensure Tauri does not silently replace `window.fetch` and break the Gemini SDK.

### 8.5 Cloud execution model

The app is currently using direct client-side AI execution against Google Gemini, not a self-hosted inference server. It asks the user to provide a Gemini API key and then calls the external Google endpoint with the key at runtime.

---

## 9. Dependencies and Configuration

### 9.1 Package dependencies

From [package.json](package.json):

#### Runtime dependencies

- `@google/genai` — Gemini SDK
- `@mediapipe/tasks-vision` — hand landmark detection
- `@tauri-apps/api` — Tauri frontend bridges
- `@tauri-apps/plugin-opener` — external link opening
- `zod` — validation library

#### Development dependencies

- `svelte`, `vite`, `@sveltejs/kit`, `@sveltejs/vite-plugin-svelte`
- `typescript`
- `vitest`, `@testing-library/svelte`, `jsdom`
- `playwright`
- `eslint`, `prettier`, `husky`

### 9.2 Required environment variables

The app reads from `import.meta.env` in [src/lib/config/config.ts](src/lib/config/config.ts):

- `VITE_API_BASE_URL` — default: `https://api.example.com`
- `VITE_TAURI_CHAT_CMD` — default: `send_chat_message`
- `VITE_MOCK_MODE` — used to enable simulated responses
- `VITE_LOG_LEVEL` — default: `info`
- `VITE_REQUEST_TIMEOUT` — default: `15000`

In practice, the AI key is not supplied via environment variable in the app runtime; it is entered by the user and stored securely in OS keyring.

### 9.3 Tauri configuration

From [src-tauri/tauri.conf.json](src-tauri/tauri.conf.json):

- app runs as a desktop window with `decorations: false`
- the app loads the Vite dev server on `http://localhost:1420`
- the security CSP allows direct Google API access via `connect-src 'self' https://generativelanguage.googleapis.com`
- native app assets are bundled in `bundle.icon`

### 9.4 Build configuration

From [svelte.config.js](svelte.config.js):

- Tauri builds use the static adapter (`adapter-static`)
- non-Tauri dev uses the Node adapter (`adapter-node`)

From [vite.config.js](vite.config.js):

- dev server port defaults to `1420`
- `@mediapipe/tasks-vision` is excluded from dependency optimization due to worker/WASM needs
- server ignores changes in the Rust Tauri folder to avoid churn during frontend rebuilds

---

## 10. Development Workflows

### 10.1 Standard setup

```bash
pnpm install
pnpm dev
```

For Tauri desktop development:

```bash
pnpm tauri dev
```

This runs the front-end HMR and launches the native webview window.

### 10.2 Production build

```bash
pnpm tauri build
```

This triggers a Vite build first and then compiles the Rust binary for the release target.

### 10.3 Validation commands

```bash
pnpm check
pnpm test
pnpm test:e2e
```

### 10.4 Existing test conventions

- Unit/component tests use Vitest and are stored alongside source files in `__tests__/`
- E2E tests live under [e2e/tests](e2e/tests)
- Docs include explicit instructions in [TESTING.md](TESTING.md)

---

## 11. Key Architectural Observations and Gotchas

### 11.1 High-value observations

- The app’s “backend” is intentionally minimal and security-focused.
- The repo is already designed for desktop-first interaction and custom pointer control.
- The gesture system is deeply integrated into the UI, not a separate layer or plugin.
- Streaming AI responses are handled client-side and appended into the chat feed in real time.

### 11.2 Important gotchas for contributors

1. Do not assume there is a classic REST backend. If you need new server-side features, you will likely need to add them deliberately.
2. The Gemini API key is handled through native keyring storage in Tauri, not through app-local configuration.
3. The app relies on a custom fetch patch because Tauri can override native browser fetch behavior.
4. The model is currently hardcoded to `gemini-2.5-flash` in [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts), which may require future migration if Google deprecates or retires the model family.
5. Gesture behavior is highly DOM-dependent; when adding new interactive elements, ensure they are compatible with the synthetic pointer system and hover attributes.

---

## 12. Recommended Onboarding Path for a New Developer

1. Start with the app shell and route composition in [src/routes/+page.svelte](src/routes/+page.svelte) and [src/routes/+layout.svelte](src/routes/+layout.svelte).
2. Read the chat data path in [src/lib/features/chat/stores/chatStore.svelte.ts](src/lib/features/chat/stores/chatStore.svelte.ts) and [src/lib/features/chat/services/geminiService.ts](src/lib/features/chat/services/geminiService.ts).
3. Read the gesture stack in [src/lib/features/gesture/stores/gestureStore.svelte.ts](src/lib/features/gesture/stores/gestureStore.svelte.ts), [src/lib/features/gesture/engine/gestureEngine.ts](src/lib/features/gesture/engine/gestureEngine.ts), and [src/lib/features/gesture/workers/gesture.worker.ts](src/lib/features/gesture/workers/gesture.worker.ts).
4. Review Tauri keyring access in [src-tauri/src/lib.rs](src-tauri/src/lib.rs).
5. Run the repo in dev mode, then validate the Chat and Settings flows and the gesture toggle.
6. Add tests before changing behavior, especially around `chatState`, settings validation, and any new gesture rules.

---

## 13. Conclusion

Nova is best understood as a desktop-first, gesture-assisted AI assistant shell. Its runtime model is intentionally compact:

- frontend does the UI, streaming, and AI orchestration
- Tauri handles native keychain access and window management
- MediaPipe handles local hand recognition in a worker thread
- the browser interface synthesizes pointer behavior so that gesture-based interaction feels like native desktop control

That architecture makes the project easy to extend, but it also means developers need to follow the app’s custom event and state conventions carefully. The strongest startup path is to understand the interaction chain from route assembly to chat state to Gemini API streaming, and then validate the gesture pipeline once the app is running in dev mode.
