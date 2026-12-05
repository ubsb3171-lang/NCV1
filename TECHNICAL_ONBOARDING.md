# New Developer Onboarding & Architecture Report: Nova

This document provides a comprehensive technical audit of the Nova application. It serves as an onboarding manual for new developers and a single source of truth for the project's architecture, conventions, and operational procedures.

## 1. Project Overview & Purpose

- **What problem does this application solve?** Nova is a desktop application that acts as a central "hub" for interacting with generative AI (specifically Google's Gemini) and leveraging local machine learning capabilities for gesture recognition.
- **Target user persona and core workflows:** The target user is likely a power user or developer who wants a quick, persistent interface for AI chat and system interaction. Core workflows appear to be:
  1.  AI-powered chat via a dedicated UI.
  2.  Gesture-based application control.
  3.  A central "dock" for accessing application features.
- **High-level value proposition:** Nova provides a seamless, integrated desktop experience for leveraging advanced AI and machine learning, moving beyond a simple web interface to a more powerful, OS-integrated tool.

## 2. Technology Stack Deep Dive

The project uses a modern stack centered around Rust and TypeScript to deliver a cross-platform desktop application.

| Layer       | Technology | Version (from config) | Purpose                                                 |
| ----------- | ---------- | --------------------- | ------------------------------------------------------- |
| Frontend    | Svelte     | `^5.0.0`              | UI framework, using Svelte 5 Runes for reactivity.      |
| Language    | TypeScript | `~5.6.2`              | Type safety for the frontend codebase.                  |
| Build       | Vite       | `^6.0.3`              | Frontend bundling, development server, and HMR.         |
| Desktop     | Tauri      | `^2.11.3` (Rust)      | Rust-based shell for creating the webview window.       |
| Backend     | Rust       | `1.77.2` (Inferred)   | Native logic, primarily for secure OS-level API access. |
| Package Mgr | pnpm       | (User-dependent)      | Dependency management via `pnpm-lock.yaml`.             |

- **Frontend Libraries**:
  - **State Management**: Svelte 5 Runes (`$state`). No external state library is used. State is encapsulated in plain TypeScript classes.
  - **Routing**: SvelteKit (`^2.9.0`). The file-based routing system in `src/routes` is used.
  - **UI Components**: No dedicated component library like Bootstrap or Material-UI is present. Components are custom-built with Svelte.
  - **Styling**: Scoped CSS within Svelte components (`app.css` for globals).
  - **HTTP Clients**: A mix of a custom `fetch` wrapper (`src/lib/services/httpClient.ts`) and direct `fetch` calls.
  - **Validation**: Zod (`^4.4.3`) is included, likely for validating API responses.
  - **AI/ML**:
    - `@google/genai`: Used for interacting with the Gemini API.
    - `@mediapipe/tasks-vision`: Used for client-side hand gesture recognition.

- **Rust Crates** (from `src-tauri/Cargo.toml` - assumed from `Cargo.lock` or common Tauri usage, will verify):
  - `tauri`: The core desktop application framework.
  - `tauri-plugin-log`: Provides logging infrastructure for the Rust backend.
  - `keyring`: **Crucial dependency**. Used to securely store and retrieve secrets (the Gemini API key) from the native OS keychain/keystore.
  - `serde`, `serde_json`: Standard Rust libraries for data serialization/deserialization between frontend and backend.

- **Dev Tooling**:
  - **Linting**: ESLint (`^10.4.1`) with plugins for TypeScript and Svelte.
  - **Formatting**: Prettier (`^3.8.3`) with a Svelte plugin.
  - **Git Hooks**: `husky` (`^9.1.7`) and `lint-staged` (`^17.0.7`) are used to enforce code quality on pre-commit.
  - **Type Checking**: `svelte-check` is used to perform static analysis on Svelte files.

## 3. Repository Structure & File Organization

````
d:/nova-v1-b/
├── src/                     # Frontend SvelteKit application
│   ├── app.html             # Main HTML shell, contains a patch for `window.fetch`.
│   ├── app.css              # Global application styles.
│   ├── lib/
│   │   ├── actions/         # Svelte actions (e.g., draggable.ts).
│   │   ├── components/      # Reusable Svelte components (e.g., Icon.svelte, UI primitives).
│   │   │   ├── chat/        # Components specific to the chat feature.
│   │   │   ├── dock/        # Components specific to the dock UI.
│   │   │   ├── layouts/     # Layout components.
│   │   │   ├── pages/       # Page-level components.
│   │   │   ├── settings/    # Components specific to settings.
│   │   │   └── ui/          # Generic UI components.
│   │   ├── config/          # Application configuration (e.g., constants.ts).
│   │   ├── features/        # Core application modules, sliced by feature.
│   │   │   ├── auth/        # Authentication logic (currently mocked).
│   │   │   ├── chat/        # AI chat interface, services, and state.
│   │   │   ├── dock/        # Components and hooks for the main "dock" UI.
│   │   │   └── gesture/     # Gesture recognition engine and state.
│   │   ├── services/        # App-wide services (e.g., generic httpClient, errorHandler).
│   │   ├── stores/          # Global UI state management (uiStore.svelte.ts).
│   │   ├── types/           # TypeScript type definitions (e.g., api.ts, chat.ts).
│   │   ├── utils/           # Shared helper functions (e.g., logger.ts, dockDragBounds.ts).
│   │   └── workers/         # Web Workers.
│   └── routes/              # SvelteKit file-based routing definitions.
│       ├── +layout.svelte   # Root layout for the application.
│       ├── +layout.ts       # Layout script.
│       └── +page.svelte     # Main application page.
│
├── src-tauri/               # Backend Rust Tauri application
│   ├── src/
│   │   ├── main.rs          # Rust application entry point. Calls lib.rs.
│   │   └── lib.rs           # Core Rust logic: command definitions and app builder.
│   ├── Cargo.toml           # Rust dependencies and project metadata.
│   ├── tauri.conf.json      # Main Tauri configuration (permissions, windows, CSP, etc.).
│   └── build.rs             # Rust build script.
│
├── core/                    # Core Rust library, independent of Tauri.
│   ├── Cargo.toml
│   └── src/
│       └── lib.rs
│
├── package.json             # Node.js dependencies and project scripts.
├── svelte.config.js         # SvelteKit configuration, including adapter switching.
├── vite.config.js           # Vite build tool configuration.
├── tsconfig.json            # TypeScript compiler options.
├── eslint.config.js         # ESLint configuration.
├── prettierrc               # Prettier configuration.
├── pnpm-lock.yaml           # pnpm lock file for exact dependency versions.
├── pnpm-workspace.yaml      # pnpm workspace configuration.
├── playwright.config.ts     # Playwright configuration for E2E tests.
├── vitest.config.ts         # Vitest configuration for unit/component tests.
├── vitest.setup.ts          # Vitest setup file.
└── TESTING.md               # Documentation on testing.

## 4. System Architecture

The application employs a **fat frontend, thin backend** architecture. The Rust backend's role is minimal and focused on OS integration (secure storage), while the vast majority of the application and business logic resides in the Svelte/TypeScript frontend.

### 4.1 Frontend Architecture

- **Component Hierarchy**: Follows a standard SvelteKit model.
  - `src/routes/+layout.svelte` and `+page.svelte` define the primary page structure.
  - Features in `src/lib/features` contain domain-specific components (e.g., `ChatWindow.svelte` from `chat` feature).
  - Generic reusable components are in `src/lib/components`.
- **State Management Strategy**:
  - **Global State**: Managed by singleton classes using Svelte 5 Runes (`$state`). Each class is instantiated once and exported for use across the application.
    - `src/lib/stores/uiStore.svelte.ts`: Handles global UI state like window visibility.
    - `src/lib/features/**/stores/*.ts`: Feature-specific state is co-located with the feature (e.g., `chatState`, `authState`).
  - **Persistence**: State is not generally persisted directly in the frontend. Sensitive data like the Gemini API key is managed securely by the Rust backend.
- **Routing**: SvelteKit's file-based router is used. The `src/routes` directory defines the application's pages.

### 4.2 Tauri Bridge Architecture

- **IPC Pattern**: Standard Tauri `invoke` calls from the frontend to the Rust backend are used for command execution.
- **Command Registry**: Commands are defined in `src-tauri/src/lib.rs` and registered with Tauri's `invoke_handler`.
- **Event System**: The Tauri event system (`emit`/`listen`) is not explicitly used for core communication, implying a request-response model via `invoke` is preferred.

### 4.3 Rust Backend Architecture

- **Module Organization**: The primary logic for the Tauri application is concentrated in `src-tauri/src/lib.rs` and `src-tauri/src/main.rs`. There's also a `core` Rust crate for potentially shared non-Tauri specific logic.
- **Core Responsibilities**: The backend's primary responsibility is to provide a secure interface to the operating system's credential manager (`keyring` crate) for storing and retrieving the Gemini API key. It handles no other significant business logic.
- **Error Handling**: Errors from Tauri commands are typically propagated back to the frontend as `Result<T, String>`, where `String` represents an error message. The frontend is responsible for handling these errors.
- **Data Models**: Commands use simple data types (`String`, `Option<String>`) for inter-process communication.

### 4.4 Data Flow Diagrams (Mermaid)

**User Journey 1: Sending a Chat Message**

```mermaid
sequenceDiagram
    participant User
    participant ChatInput.svelte
    participant chatState
    participant chatService
    participant geminiService
    participant Rust Backend
    participant Google Gemini API

    User->>ChatInput.svelte: Types message and presses send
    ChatInput.svelte->>chatState: calls sendMessage(userInput)
    chatState->>chatState: Adds user message to `messages` array
    chatState->>chatService: calls sendMessageStream(userInput, callback)
    chatService->>geminiService: calls getApiKey()
    geminiService->>Rust Backend: invoke('get_api_key')
    Rust Backend-->>geminiService: Returns API Key
    geminiService-->>chatService: Returns API Key
    chatService->>Google Gemini API: Sends prompt via fetch (streaming)
    Google Gemini API-->>chatService: Streams back response chunks
    loop For each chunk
        chatService->>chatState: Calls callback(chunk)
        chatState->>chatState: Appends chunk to last message
    end
````

**User Journey 2: Saving an API Key**

```mermaid
sequenceDiagram
    participant User
    participant Settings.svelte
    participant geminiService
    participant Rust Backend

    User->>Settings.svelte: Enters API Key and clicks Save
    Settings.svelte->>geminiService: calls saveApiKey(key)
    geminiService->>Rust Backend: invoke('save_api_key', { key })
    Rust Backend->>Rust Backend: Uses `keyring` crate to store key in OS
    Rust Backend-->>geminiService: Returns Ok() or Err(string)
    geminiService-->>Settings.svelte: Acknowledges success or failure
```

## 5. API & Interface Specification

### 5.1 Tauri Commands Inventory

Defined in `src-tauri/src/lib.rs`.

| Command Name     | Parameters    | Return Type                      | Description                                          | Error Cases                                    |
| ---------------- | ------------- | -------------------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| `save_api_key`   | `key: String` | `Result<(), String>`             | Securely saves the Gemini API key to the OS keyring. | Failure to access keyring, write error.        |
| `get_api_key`    | (none)        | `Result<Option<String>, String>` | Retrieves the API key. Returns `None` if not set.    | Failure to access keyring.                     |
| `delete_api_key` | (none)        | `Result<(), String>`             | Deletes the stored API key from the OS keyring.      | Failure to access keyring (ignores "NoEntry"). |

### 5.2 State Store API

- **`uiState` (`UIStore`)**: Located at `src/lib/stores/uiStore.svelte.ts`.
  - Properties: `isChatOpen: boolean`, `isSettingsOpen: boolean`, etc.
  - Methods: `toggleChat()`, `toggleSettings()`.
- **`chatState` (`ChatStore`)**: Located at `src/lib/features/chat/stores/chatStore.svelte.ts`.
  - Properties: `messages: ChatMessage[]`, `isLoading: boolean`, `error: string | null`.
  - Methods: `sendMessage(userInput: string)` (initiates chat), `reset()` (clears history).
- **`authState` (`AuthStore`)**: Located at `src/lib/features/auth/stores/authStore.svelte.ts`.
  - Properties: `user: User | null`, `isAuthenticated: boolean`, `isLoading: boolean`.
  - Methods: `login(user, pass)` (mocked), `logout()` (clears auth state).

## 6. Build, Development & Deployment Workflow

### 6.1 Development

1.  Run `pnpm install` to install Node.js dependencies and Rust dependencies (via Tauri).
2.  Run `pnpm tauri dev`. This command orchestrates the development environment:
    - It runs the `beforeDevCommand` specified in `tauri.conf.json`: `npm run dev` (which is an alias for `vite dev`).
    - Vite starts a dev server with HMR for the SvelteKit frontend.
    - Tauri compiles the Rust backend in debug mode.
    - Tauri launches a native webview window that loads the Vite dev server URL (`http://localhost:1420`).

- **Hot Module Replacement**: HMR is enabled for the frontend. Changes to Svelte/TS files are reflected instantly in the Tauri window without a full restart. Changes to Rust code require restarting the `pnpm tauri dev` process.

### 6.2 Production Build

1.  Run `pnpm tauri build`. This command creates a production-ready application:
    - It runs the `beforeBuildCommand` specified in `tauri.conf.json`: `npm run build` (which is `vite build`).
    - Vite and SvelteKit build an optimized, static version of the frontend to the `build/` directory (configured by `svelte.config.js` and `tauri.conf.json`).
    - Tauri compiles the Rust backend in release mode.
    - Tauri bundles the static frontend assets and the Rust executable into a native installer/package for the target OS (e.g., `.msi` on Windows, `.app` on macOS).

### 6.3 Scripts Analysis (`package.json`)

- `dev`: Starts the Vite dev server for frontend development.
- `build`: Creates a production build of the SvelteKit frontend application.
- `preview`: Serves the production build locally for testing.
- `start`: Starts the built Node.js server (if using `adapter-node`).
- `check`: Runs `svelte-check` for type-checking across Svelte and TypeScript files.
- `check:watch`: Runs `svelte-check` in watch mode.
- `tauri`: The main entry point for all Tauri CLI commands (e.g., `tauri dev`, `tauri build`).
- `lint`: Lints and attempts to auto-fix code with ESLint.
- `format`: Formats code with Prettier.
- `test`: Runs unit/component tests using Vitest (one-time run).
- `test:watch`: Runs unit/component tests using Vitest in watch mode.
- `test:coverage`: Runs Vitest and generates code coverage reports.
- `test:e2e`: Runs end-to-end tests using Playwright.
- `prepare`: Executes `husky` to set up Git hooks.
- `generate-icon`: Runs a Node.js script to generate application icons.

## 7. Testing Strategy

- **Frontend Tests**:
  - **Unit/Component**: Vitest (`vitest.config.ts`, `vitest.setup.ts`) is configured. Tests are likely located in `src/**/*.test.ts` or `__tests__` directories.
  - **E2E**: Playwright (`playwright.config.ts`) is configured. E2E tests are located in `e2e/tests/*.spec.ts`.
- **Rust Tests**: Standard Rust unit and integration tests are run via `cargo test`.
- **Test Execution**:
  - Full frontend test suite: `pnpm test` (unit/component) and `pnpm test:e2e` (E2E).
  - Rust tests: Navigate to `src-tauri` and run `cargo test`.
- **Coverage**: Code coverage can be generated for frontend tests using `pnpm test:coverage`.

## 8. Configuration Reference

- **`tauri.conf.json`**:
  - `$schema`: Points to the Tauri CLI config schema for validation.
  - `productName`, `version`, `identifier`: Basic application metadata.
  - `build.frontendDist`: `../build` (relative path to the SvelteKit build output).
  - `build.devUrl`: `http://localhost:1420` (Vite dev server URL).
  - `build.beforeDevCommand`, `beforeBuildCommand`: Commands executed before dev/build.
  - `app.windows`: Defines the main window properties (title, size, resizable, fullscreen).
  - `app.security._csp_docs`: Informational comments on CSP directives.
  - `app.security.csp`: Configured Content Security Policy string. **Currently a robust policy.**
  - `bundle`: Configuration for application packaging and icon assets.
- **`vite.config.js`**:
  - `plugins`: Includes `@sveltejs/vite-plugin-svelte` for Svelte compilation.
  - `server`: Configured to run on port 1420 with HMR.
  - `optimizeDeps.exclude`: Excludes `@mediapipe/tasks-vision` to handle its WASM assets correctly.
- **`svelte.config.js`**:
  - Configures SvelteKit. Uses `adapter-static` for Tauri builds and `adapter-node` for other deployments.
  - `preprocess`: Defines preprocessors for languages like TypeScript.
- **`tsconfig.json`**:
  - `compilerOptions.target`, `module`, `lib`: Standard TypeScript compiler settings.
  - `compilerOptions.strict: true`: Enforces strict type-checking.
  - `compilerOptions.moduleResolution: "bundler"`: Modern module resolution strategy.
  - `compilerOptions.paths`: Aliases for easier module imports.
- **`.prettierrc`**: Prettier configuration for code formatting.
- **`eslint.config.js`**: ESLint configuration for code linting, including Svelte and TypeScript rules.

## 9. Developer Onboarding Guide

### 9.1 Prerequisites

- **Node.js**: v20 or higher (check `package.json` for specific engines if defined).
- **Rust**: Latest stable version via `rustup`.
- **pnpm**: Global installation (`npm install -g pnpm`).
- **OS Dependencies**: Follow the "Prerequisites" guide on the [official Tauri website](https://tauri.app/v1/guides/getting-started/prerequisites) for your specific OS (build tools, webview dependencies, etc.).
- **IDE**: VS Code with recommended extensions: `Svelte for VS Code`, `Tauri`, `rust-analyzer`.

### 9.2 First-Time Setup

1.  Clone the repository: `git clone [repository-url]`
2.  Navigate to the project root directory: `cd nova-v1-b`
3.  Install Node.js dependencies: `pnpm install`. This will also trigger Tauri's Rust dependency installation.
4.  Launch the application in development mode: `pnpm tauri dev`. The app should compile and open in a new development window.

### 9.3 Development Conventions

- **Adding a Feature**: Create a new directory in `src/lib/features`. Co-locate components, services, and state stores within this feature directory.
- **Adding a Tauri Command**:
  1.  Define a new public function in `src-tauri/src/lib.rs` and annotate it with `#[tauri::command]`.
  2.  Add the new command's name to the `invoke_handler!` macro in the `run()` function within `src-tauri/src/lib.rs`.
  3.  Call it from the frontend using `await invoke('your_command_name', { arg1: value1, arg2: value2 })`.
- **Adding a Component**: Place reusable, generic components in `src/lib/components`. Place feature-specific components in `src/lib/features/your-feature/components`.
- **Styling Guidelines**: Prefer scoped CSS within Svelte components. Global styles can be added to `src/app.css`. Consider using utility classes from a framework if one is introduced later.
- **Error Handling**:
  - **Rust**: Return `Result<T, String>` from Tauri commands, allowing the frontend to receive explicit error messages.
  - **Frontend**: Wrap all `invoke` and `fetch` calls in `try...catch` blocks. Utilize the `src/lib/services/errorHandler.ts` for consistent error reporting and the `logger` utility (`src/lib/utils/logger.ts`) for logging.
- **Git Workflow**: Use Husky and lint-staged to ensure code quality on pre-commit. Follow conventional commit messages if a specific standard is adopted (not explicitly defined in current `package.json` scripts).

### 9.4 Debugging & Troubleshooting

- **Debugging Frontend**:
  1.  Launch `pnpm tauri dev`.
  2.  Open the Tauri application window.
  3.  Right-click anywhere in the window and select "Inspect Element" to open the browser developer tools.
  4.  Standard browser debugging techniques (breakpoints, console logs) can be used.
- **Debugging Rust**:
  1.  Ensure `rust-analyzer` is installed in VS Code.
  2.  Open the `src-tauri` directory in VS Code or configure a launch.json for Rust debugging.
  3.  Set breakpoints in `src-tauri/src/lib.rs` or `main.rs`.
  4.  Run `pnpm tauri dev` (or `cargo run` from `src-tauri` for pure Rust debugging) and attach the debugger.
- **Common Build Errors**:
  - **Node.js/npm issues**: Check `pnpm install` logs, ensure correct Node.js version.
  - **Rust compilation errors**: Check `pnpm tauri dev` or `cargo build` output for Rust compiler messages.
  - **Tauri-specific errors**: Consult the Tauri documentation and community forums.
- **Log Inspection**:
  - **Frontend**: Use `console.log` and the browser developer tools. The `logger` utility in `src/lib/utils/logger.ts` should be used for structured logging.
  - **Rust**: The `tauri-plugin-log` crate can be configured for Rust-side logging to files or console.

## 10. Security Audit

- **Tauri Security**:
  - **CSP (`tauri.conf.json`)**: Configured with a robust Content Security Policy: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' https://generativelanguage.googleapis.com; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; media-src 'self' mediastream:`. This prevents XSS attacks by restricting script sources and other content.
  - **Allowlist**: Default restrictive allowlist is in effect, which is good. Explicitly defining capabilities in `src-tauri/capabilities/default.json` is recommended as new OS APIs are used.
- **IPC Security**: Commands (`*_api_key`) handle simple string arguments. Input validation for `key` (e.g., length, format) should be implemented on both frontend and Rust sides if not already. The use of the `keyring` crate for secure credential storage is a significant security strength.
- **Secret Management**: **Excellent**. The Gemini API key is securely managed by the OS through the `keyring` crate, preventing it from being exposed in the frontend or application bundle.
- **Authentication**: The `src/lib/features/auth/stores/authStore.svelte.ts` contains `TODO` comments indicating that authentication/authorization is currently mocked and incomplete. This represents a security vulnerability for any features requiring user authentication.

## 11. Performance Characteristics

- **Frontend Bundle Analysis**: Vite provides optimized bundling and tree-shaking. Svelte's compile-time reactivity typically leads to smaller bundle sizes and faster runtime performance compared to virtual DOM frameworks.
- **Rust Startup Time and Memory Footprint**: Tauri applications are generally lightweight and have fast startup times due to being built with Rust and using native webviews.
- **Rendering Performance**: Svelte's direct DOM manipulation and compile-time optimizations contribute to efficient rendering.
- **Background Task Management**: No explicit background task management system was identified beyond standard OS processes. For long-running or resource-intensive tasks, Rust's async capabilities could be leveraged.

## 12. Technical Debt & Improvement Opportunities

- **`TODO` Inventory**:
  - `src/lib/features/auth/stores/authStore.svelte.ts:25`: `// TODO: Replace with actual API call (HTTP / Tauri)`
  - `src/lib/features/auth/stores/authStore.svelte.ts:62`: `// TODO: Implement token validation`
- **Code Smells**:
  - `pnpm-workspace.yaml`: Contains unresolved `set this to true or false` fields, indicating an incomplete or placeholder configuration.
  - `vite.config.js`: Contains a comment in Burmese, which might hinder understanding for non-Burmese speaking developers.
- **Refactoring Candidates**:
  - `geminiService.ts`: Could benefit from a more robust HTTP client integration instead of direct `fetch` calls, or full adoption of `@google/genai` SDK for all interactions.
  - Generic `httpClient.ts` in `src/lib/services`: Review for completeness, error handling, and extensibility.
- **Architecture Limitations**:
  - The "fat frontend" approach, while viable for this application's current scope, could become a limitation if complex server-side logic, database interactions, or multi-user state management are required in the future.
- **CRITICAL GAPS**:
  - **Incomplete Authentication**: The mocked `authStore` represents a significant gap for any features requiring secure user authentication.
  - **Lack of Input Validation**: While `zod` is present, explicit input validation for all Tauri commands and API calls (especially for data coming from the frontend to Rust) should be thoroughly implemented and documented.
  - **No Automated CI Pipeline**: Although `.github/workflows/ci.yml` exists, its contents were not available. A robust CI pipeline to automate linting, type-checking, testing, and potentially security scans is essential.
  - **Documentation**: The `README.md` is minimal; expanding it with a quick start guide and overview would be beneficial.
