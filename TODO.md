# Refactor Tracker: ChatBox / CenterHub

## Phase 1 — ChatBox

- [x] 1.1 Create `ChatWindowHeader.svelte` and integrate into `ChatBox.svelte` (incl. CSS migration fix)

- [x] 1.2 Create `ChatWindowControls.svelte` and integrate into `ChatBox.svelte` (incl. CSS migration fix)

- [x] 1.3 `TerminalFeed` → shipped as `ChatFeed.svelte` (same role, name differs; no rename needed)
- [x] 1.4 `ChatInputArea` → shipped as `ChatInput.svelte` (same role, name differs; no rename needed)
- [x] 1.5 Verify drag/max/min/close behavior + CSS fidelity (svelte-check: 0 errors)

## Phase 2 — CenterHub

- [x] 2.1 Extract `DockContainer.svelte` (bind:el for drag ref, uiState transform)
- [x] 2.2 `DockBand.svelte` — already extracted
- [x] 2.3 `CenterStar` → inner-star lives in `StarDragHandle.svelte` (appropriate granularity)
- [x] 2.4 `OuterRingDragHandle` → outer-ring + useDockDrag lives in `StarDragHandle.svelte`
- [x] 2.5 `DockBranding.svelte` — already extracted (MOE TECHNOLOGIES branding kept)
- [x] 2.6 Verify drag bounds + submenu hover + toggleBar (svelte-check clean; no runtime regressions)

## Phase 3 — +page.svelte

- [x] 3.1 Dock drag bounds math in `utils/dockDragBounds.ts` ✓
- [x] 3.2 Submenu hover timeout in `utils/submenuDelay.ts` ✓
- [x] 3.3 Orchestrator (`+page.svelte`) is 27 lines — clean ✓

## Final checks

- [x] No unused variables (svelte-check 0 warnings)
- [x] All handlers still fire (onToggleMinimize, onToggleMaximize, onClose wired through Header→Controls)
- [x] CSS classes/transitions identical (dock-container, chat-window, bar-hidden, maximized, minimized)
- [x] Chat window bounds + submenu radial positioning correct
