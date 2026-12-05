# Manual Test — Magnetic Cursor

**Date:** 2026-11-21  
**Build:** `pnpm dev` / Tauri dev  
**Preconditions:** Camera working, gesture engine started, hand visible.

---

## 1. Magnet capture

| Step | Expected |
|---|---|
| Enable Gesture in Settings → Gesture | Gesture engine starts, hand cursor visible |
| Confirm "Magnetic cursor" toggle is ON in Settings → Gesture | Toggle shows active |
| Move hand so cursor approaches a **Dock button** from outside, slow | Cursor jumps onto the button center; button gets cyan outline (`data-magnet-active`) |
| Move hand away slowly, staying within ~90 px raw | Cursor stays locked on button, outline persists |
| Move hand clearly away (> 90 px raw from button edge) | Cursor releases; outline disappears; cursor follows hand |

## 2. Click while locked

| Step | Expected |
|---|---|
| Lock cursor on a Dock button (step above) | Button highlighted |
| Perform middle-pinch click (thumb + middle finger) | The locked button activates; click event fires on that button |
| Check cursor position after click | Cursor stays on button (magnet still locked) |
| Pull hand away | Lock releases; cursor returns to raw hand position |

## 3. Drag is unaffected

| Step | Expected |
|---|---|
| Hover near a draggable area | Magnet may lock on a nearby button |
| Perform index-pinch drag (thumb + index) | Magnet drops immediately; drag starts from raw cursor; cursor follows hand freely during drag |
| Release pinch | Drag ends; magnet may re-lock if hand stays near a button |

## 4. Magnet disabled

| Step | Expected |
|---|---|
| Toggle "Magnetic cursor" OFF in Settings | Toggle shows inactive |
| Hover near a Dock button | No snap, no cyan outline; old targetAssist soft-pull resumes |
| Toggle back ON | Snap resumes |

## 5. Edge guard interaction

| Step | Expected |
|---|---|
| Move hand to top/side of frame (edge guard activates, skeleton amber) | Magnet drops lock (frozen during edge guard); cursor returns to raw |
| Move hand back to center | Magnet re-enables; can lock again |

## 6. Mouse takeover

| Step | Expected |
|---|---|
| Mouse cursor locked on a button | Move mouse > 6 px | 
| Expected | Gesture deactivates; `data-magnet-active` attribute removed; OS cursor visible |

## 7. data-magnet-off opt-out

| Step | Expected |
|---|---|
| Hover over the WebView / 3D canvas area (if `data-magnet-off` set on that container) | No magnet snap inside that region |

---

## Tuning notes (gestureConfig.ts `magnet` block)

| Key | Default | Adjust if… |
|---|---|---|
| `captureRadiusPx` | 60 | Snapping too eager → lower; misses buttons → raise |
| `releaseRadiusPx` | 90 | Lock sticks too long → lower; releases too easily → raise |

All values are in `src/lib/features/gesture/config/gestureConfig.ts` under `magnet:`.
