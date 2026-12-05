<!-- src/lib/features/gesture/components/GesturePreview.svelte -->
<script lang="ts">
  import { gestureStore } from '../stores/gestureStore.svelte';
  import { onMount } from 'svelte';
  import { getTopBoundary } from '$lib/utils/clampToWorkArea';

  let videoEl = $state<HTMLVideoElement | null>(null);
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let bgVideoEl = $state<HTMLVideoElement | null>(null);
  let fsVideoEl = $state<HTMLVideoElement | null>(null);

  let showPreview = $state(true);
  let isFullscreen = $state(false);
  let showAsBackground = $state(false);

  // Connect the live camera stream to all video elements
  $effect(() => {
    const stream = gestureStore.mediaStream;
    if (videoEl && stream) videoEl.srcObject = stream;
    if (bgVideoEl && stream) bgVideoEl.srcObject = stream;
    if (fsVideoEl && stream) fsVideoEl.srcObject = stream;
  });

  let position = $state({ x: 0, y: 30 });
  let isDragging = $state(false);
  let dragOffset = { x: 0, y: 0 };

  function handleDragStart(e: MouseEvent | TouchEvent) {
    const clientX =
      'touches' in e ? (e as TouchEvent).touches[0].clientX : (e as MouseEvent).clientX;
    const clientY =
      'touches' in e ? (e as TouchEvent).touches[0].clientY : (e as MouseEvent).clientY;
    const target = e.target as HTMLElement;
    if (target.closest('.control-btn')) return;
    isDragging = true;
    dragOffset.x = clientX - position.x;
    dragOffset.y = clientY - position.y;
    if (e.cancelable) e.preventDefault();
  }

  function handleDragMove(e: MouseEvent | TouchEvent) {
    if (!isDragging) return;
    const clientX =
      'touches' in e ? (e as TouchEvent).touches[0].clientX : (e as MouseEvent).clientX;
    const clientY =
      'touches' in e ? (e as TouchEvent).touches[0].clientY : (e as MouseEvent).clientY;
    let newX = clientX - dragOffset.x;
    let newY = clientY - dragOffset.y;
    newX = Math.max(10, Math.min(window.innerWidth - 290, newX));
    newY = Math.max(getTopBoundary(), Math.min(window.innerHeight - 250, newY));
    position = { x: newX, y: newY };
  }

  function handleDragEnd() {
    isDragging = false;
  }

  // Draw hand landmarks on the small HUD canvas only
  function drawLandmarks(ctx: CanvasRenderingContext2D, width: number, height: number) {
    ctx.clearRect(0, 0, width, height);
    const landmarks = gestureStore.lastLandmarks;
    if (!landmarks) return;

    let color = '#00f3ff';
    if (gestureStore.isDragging) color = '#39ff14';
    else if (gestureStore.interactionState === 'DRAGGING') color = '#ff8c00';

    const connections = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [0, 5],
      [5, 6],
      [6, 7],
      [7, 8],
      [0, 9],
      [9, 10],
      [10, 11],
      [11, 12],
      [0, 13],
      [13, 14],
      [14, 15],
      [15, 16],
      [0, 17],
      [17, 18],
      [18, 19],
      [19, 20],
      [5, 9],
      [9, 13],
      [13, 17],
    ];

    ctx.lineWidth = 2.5;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.shadowBlur = 4;
    ctx.shadowColor = color;

    for (const [startIdx, endIdx] of connections) {
      const start = landmarks[0]?.[startIdx];
      const end = landmarks[0]?.[endIdx];
      if (start && end) {
        ctx.beginPath();
        ctx.moveTo((1 - start.x) * width, start.y * height);
        ctx.lineTo((1 - end.x) * width, end.y * height);
        ctx.stroke();
      }
    }
    ctx.shadowBlur = 0;
    if (landmarks[0]) {
      for (let i = 0; i < landmarks[0].length; i++) {
        const pt = landmarks[0][i];
        const isTipOrWrist = [0, 4, 8, 12, 16, 20].includes(i);
        const radius = isTipOrWrist ? 4.5 : 3;
        ctx.beginPath();
        ctx.arc((1 - pt.x) * width, pt.y * height, radius, 0, 2 * Math.PI);
        ctx.fillStyle = [4, 8, 12, 16, 20].includes(i) ? color : '#ffffff';
        ctx.fill();
      }
    }
  }

  onMount(() => {
    let active = true;
    position.x = window.innerWidth - 300;
    position.y = Math.max(getTopBoundary(), 30);
    window.addEventListener('mousemove', handleDragMove);
    window.addEventListener('mouseup', handleDragEnd);
    window.addEventListener('touchmove', handleDragMove, { passive: false });
    window.addEventListener('touchend', handleDragEnd);

    function handleResize() {
      const tb = getTopBoundary();
      let newX = Math.max(10, Math.min(position.x, window.innerWidth - 290));
      let newY = Math.max(tb, Math.min(position.y, window.innerHeight - 250));
      position = { x: newX, y: newY };
    }
    window.addEventListener('resize', handleResize);

    function draw() {
      if (!active) return;
      requestAnimationFrame(draw);
      // Only draw skeleton on the small HUD canvas (not in fullscreen)
      const ctx = canvasEl?.getContext('2d');
      if (ctx && canvasEl) drawLandmarks(ctx, canvasEl.width, canvasEl.height);
    }
    requestAnimationFrame(draw);

    return () => {
      active = false;
      window.removeEventListener('mousemove', handleDragMove);
      window.removeEventListener('mouseup', handleDragEnd);
      window.removeEventListener('touchmove', handleDragMove);
      window.removeEventListener('touchend', handleDragEnd);
      window.removeEventListener('resize', handleResize);
    };
  });
</script>

{#if gestureStore.isCameraActive && showAsBackground}
  <video bind:this={bgVideoEl} autoplay playsinline muted class="camera-fullscreen-background"
  ></video>
{/if}

{#if gestureStore.isCameraActive}
  <!-- ═══ FULLSCREEN MODE ═══ -->
  {#if isFullscreen}
    <!-- Camera fills screen, mirrored, behind all app UI (z:5) -->
    <video bind:this={fsVideoEl} autoplay playsinline muted class="fs-camera-bg"></video>

    <!-- Draggable mini HUD panel -->
    <div
      class="gesture-preview-box fs-hud-panel"
      class:active-drag={isDragging}
      style="left: {position.x}px; top: {position.y}px;"
      onmousedown={handleDragStart}
      ontouchstart={handleDragStart}
      role="dialog"
      aria-label="Gesture HUD"
      tabindex="-1"
    >
      <div class="hud-header">
        <div class="header-indicator">
          <span class="status-dot" class:engaged={gestureStore.isHandDetected}></span>
          <span class="header-title">HAND DETECTOR v1.0</span>
        </div>
        <div class="header-actions">
          <button
            class="control-btn gesture-hoverable"
            onclick={() => (isFullscreen = false)}
            title="Exit Fullscreen"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
              ><path
                d="M8 3v5H3m13-5v5h5m-5 13v-5h5M8 21v-5H3"
                stroke-linecap="round"
                stroke-linejoin="round"
              /></svg
            >
          </button>
          <button
            class="control-btn close gesture-hoverable"
            onclick={() => gestureStore.stopGesture()}
            title="Stop Gestures"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
              ><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg
            >
          </button>
        </div>
      </div>

      <div class="hud-body">
        <div class="hud-telemetry">
          <div class="telemetry-item">
            <span class="label">STATE:</span>
            <span class="value state-{gestureStore.interactionState.toLowerCase()}">
              {gestureStore.interactionState}
            </span>
          </div>
          {#if gestureStore.interactionState === 'DRAGGING' && !gestureStore.isDragging}
            <div class="telemetry-item">
              <span class="label" style="color:#ff8c00">GUARD:</span>
              <span class="value" style="color:#ff8c00"
                >{gestureStore.firstBlockingGuard ?? 'unknown'}</span
              >
            </div>
          {/if}
          {#if gestureStore.minEdgeInfo}
            <div class="telemetry-item">
              <span class="label">EDGE:</span>
              <span
                class="value"
                style="color:{gestureStore.edgeGuardActive ? '#ff8c00' : '#00f3ff'}"
              >
                lm{gestureStore.minEdgeInfo.landmarkIdx}
                {gestureStore.minEdgeInfo.edge}
                {(gestureStore.minEdgeInfo.dist * 100).toFixed(1)}%
              </span>
            </div>
          {/if}
          {#if gestureStore.edgeGuardHintActive}
            <div class="telemetry-item hud-hint">
              <span class="value" style="color:#ff4444">↓ Move hand back</span>
            </div>
          {/if}
          <div class="telemetry-item">
            <span class="label">MODEL:</span>
            <span class="value font-mono">READY</span>
          </div>
        </div>
      </div>
    </div>
  {:else}
    <!-- ═══ NORMAL SMALL WINDOW MODE ═══ -->
    {#if gestureStore.debugHudEnabled}
      <div class="gesture-debug-hud" aria-label="Gesture debug metrics">
        <span>FPS {gestureStore.debugMetrics.detectionFps.toFixed(1)}</span>
        <span>Latency {gestureStore.debugMetrics.captureToCursorMs.toFixed(1)} ms</span>
        <span>Hand lost {gestureStore.debugMetrics.handLostRate.toFixed(1)}%</span>
        <span>Drag lag {gestureStore.debugMetrics.dragLagPx.toFixed(1)} px</span>
      </div>
    {/if}
    <div
      class="gesture-preview-box"
      class:minimized={!showPreview}
      class:active-drag={isDragging}
      style="left: {position.x}px; top: {position.y}px;"
      onmousedown={handleDragStart}
      ontouchstart={handleDragStart}
      role="dialog"
      aria-label="Gestures Camera Stream"
      tabindex="-1"
    >
      <div class="hud-header">
        <div class="header-indicator">
          <span class="status-dot" class:engaged={gestureStore.isHandDetected}></span>
          <span class="header-title">HAND DETECTOR v1.0</span>
        </div>
        <div class="header-actions">
          <button
            class="control-btn gesture-hoverable"
            onclick={() => (isFullscreen = true)}
            title="Fullscreen"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
              ><path
                d="M4 14h6v6m10-6h-6v6M4 10h6V4m10 6h-6V4"
                stroke-linecap="round"
                stroke-linejoin="round"
              /></svg
            >
          </button>
          <button
            class="control-btn close gesture-hoverable"
            onclick={() => gestureStore.stopGesture()}
            title="Stop Gestures"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
              ><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg
            >
          </button>
        </div>
      </div>
      {#if showPreview}
        <div class="hud-body">
          <div class="media-container">
            <video bind:this={videoEl} autoplay playsinline muted class="webcam-feed"></video>
            <canvas bind:this={canvasEl} width="280" height="190" class="skeleton-canvas"></canvas>
            <div class="tech-overlay-grid"></div>
          </div>
          <div class="hud-telemetry">
            <div class="telemetry-item">
              <span class="label">STATE:</span>
              <span class="value state-{gestureStore.interactionState.toLowerCase()}">
                {gestureStore.interactionState}
              </span>
            </div>
            {#if gestureStore.interactionState === 'DRAGGING' && !gestureStore.isDragging}
              <div class="telemetry-item">
                <span class="label" style="color:#ff8c00">GUARD:</span>
                <span class="value" style="color:#ff8c00"
                  >{gestureStore.firstBlockingGuard ?? 'unknown'}</span
                >
              </div>
            {/if}
            {#if gestureStore.minEdgeInfo}
              <div class="telemetry-item">
                <span class="label">EDGE:</span>
                <span
                  class="value"
                  style="color:{gestureStore.edgeGuardActive ? '#ff8c00' : '#00f3ff'}"
                >
                  lm{gestureStore.minEdgeInfo.landmarkIdx}
                  {gestureStore.minEdgeInfo.edge}
                  {(gestureStore.minEdgeInfo.dist * 100).toFixed(1)}%
                </span>
              </div>
            {/if}
            {#if gestureStore.edgeGuardHintActive}
              <div class="telemetry-item hud-hint">
                <span class="value" style="color:#ff4444">↓ Move hand back</span>
              </div>
            {/if}
            <div class="telemetry-item">
              <span class="label">MODEL:</span>
              <span class="value font-mono">READY</span>
            </div>
          </div>
        </div>
      {:else}
        <div class="hud-body-minimized">
          <span class="min-status-label">GESTURES RUNNING IN BACKGROUND</span>
        </div>
      {/if}
    </div>
  {/if}
{/if}

<style>
  /* ─── Debug HUD ─────────────────────────────────────────── */
  .gesture-debug-hud {
    position: fixed;
    left: 10px;
    bottom: 10px;
    z-index: 10001;
    display: flex;
    gap: 10px;
    padding: 6px 8px;
    border: 1.5px solid rgba(0, 243, 255, 0.35);
    border-radius: 4px;
    background: rgba(1, 4, 8, 0.85);
    color: #00f3ff;
    font:
      10px 'JetBrains Mono',
      monospace;
    pointer-events: none;
  }

  /* ─── FULLSCREEN CAMERA ──────────────────────────────────── */

  /*
   * z-index: 5 → sits BELOW app UI (chat, dock, settings etc.)
   * pointer-events: none → all mouse/gesture events pass through to the app.
   * Full natural color — no filter, no desaturation — camera-accurate colors.
   * opacity: 0.92 → just barely dimmed so app UI text remains legible on top.
   */
  .fs-camera-bg {
    position: fixed;
    inset: 0;
    width: 100vw;
    height: 100vh;
    object-fit: cover;
    transform: scaleX(-1);
    opacity: 0.92;
    z-index: 5;
    pointer-events: none;
    filter: none; /* no color manipulation — natural camera colors */
    image-rendering: high-quality;
    transition: opacity 0.4s ease;
  }

  /* ─── Draggable mini HUD panel in fullscreen ─────────────── */
  .fs-hud-panel {
    z-index: 9993;
    width: 220px;
  }
  .fs-hud-panel .hud-body {
    background: transparent;
  }
  .fs-hud-panel .hud-telemetry {
    background: rgba(1, 4, 8, 0.6);
    border-top: 1px solid rgba(0, 243, 255, 0.15);
    flex-wrap: wrap;
    gap: 4px;
  }

  /* ─── Normal preview box ────────────────────────────────── */
  .gesture-preview-box {
    position: fixed;
    width: 280px;
    background: rgba(1, 4, 8, 0.85);
    backdrop-filter: blur(10px);
    border: 2px solid rgba(0, 243, 255, 0.35);
    border-radius: 8px;
    box-shadow:
      0 0 20px rgba(0, 243, 255, 0.15),
      inset 0 0 15px rgba(0, 243, 255, 0.05);
    color: #ffffff;
    z-index: 10000;
    font-family: 'JetBrains Mono', monospace;
    font-size: 11px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    user-select: none;
    transition:
      border-color 0.3s ease,
      box-shadow 0.3s ease;
    animation: slideIn 0.4s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .gesture-preview-box.active-drag {
    border-color: #00f3ff;
    box-shadow:
      0 0 30px rgba(0, 243, 255, 0.3),
      inset 0 0 15px rgba(0, 243, 255, 0.1);
    cursor: grabbing;
  }

  @keyframes slideIn {
    from {
      opacity: 0;
      transform: scale(0.9) translateY(10px);
    }
    to {
      opacity: 1;
      transform: scale(1) translateY(0);
    }
  }

  /* ─── HUD Header ────────────────────────────────────────── */
  .hud-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 10px;
    background: rgba(0, 243, 255, 0.08);
    border-bottom: 1.5px solid rgba(0, 243, 255, 0.2);
    cursor: grab;
  }
  .gesture-preview-box.active-drag .hud-header {
    cursor: grabbing;
  }
  .header-indicator {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background-color: #00f3ff;
    box-shadow: 0 0 8px #00f3ff;
    transition:
      background-color 0.2s ease,
      box-shadow 0.2s ease;
  }
  .status-dot.engaged {
    background-color: #ff007f;
    box-shadow: 0 0 8px #ff007f;
  }
  .header-title {
    font-weight: bold;
    letter-spacing: 1px;
    color: #00f3ff;
    text-shadow: 0 0 5px rgba(0, 243, 255, 0.5);
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .control-btn {
    background: none;
    border: none;
    color: rgba(255, 255, 255, 0.6);
    cursor: pointer;
    padding: 2px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition:
      color 0.2s ease,
      transform 0.15s ease;
  }
  .control-btn svg {
    width: 14px;
    height: 14px;
  }
  :global(html:not([data-pointer-source='gesture'])) .control-btn:hover,
  .control-btn:global([data-gesture-hover]) {
    color: #00f3ff;
    transform: scale(1.1);
  }
  :global(html:not([data-pointer-source='gesture'])) .control-btn.close:hover,
  .control-btn.close:global([data-gesture-hover]) {
    color: #ff007f;
  }

  /* ─── HUD Body ──────────────────────────────────────────── */
  .hud-body {
    display: flex;
    flex-direction: column;
  }
  .hud-body-minimized {
    padding: 12px;
    text-align: center;
    color: rgba(0, 243, 255, 0.7);
    font-size: 10px;
    letter-spacing: 0.5px;
    background: rgba(0, 243, 255, 0.03);
  }
  .media-container {
    position: relative;
    width: 280px;
    height: 190px;
    background: #010408;
    overflow: hidden;
  }
  .webcam-feed {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transform: scaleX(-1);
    opacity: 0.6;
    transition: opacity 0.3s ease;
  }
  .skeleton-canvas {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 2;
  }
  .tech-overlay-grid {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background-image:
      linear-gradient(rgba(0, 243, 255, 0.05) 1px, transparent 1px),
      linear-gradient(90deg, rgba(0, 243, 255, 0.05) 1px, transparent 1px);
    background-size: 15px 15px;
    pointer-events: none;
    z-index: 1;
  }
  .hud-telemetry {
    display: flex;
    justify-content: space-between;
    padding: 6px 10px;
    background: rgba(1, 4, 8, 0.9);
    border-top: 1px solid rgba(0, 243, 255, 0.15);
  }
  .telemetry-item {
    display: flex;
    gap: 4px;
  }
  .telemetry-item .label {
    color: rgba(255, 255, 255, 0.4);
  }
  .telemetry-item .value {
    color: #ffffff;
    font-weight: bold;
  }

  /* InteractionState telemetry colors */
  .value.state-idle {
    color: rgba(255, 255, 255, 0.3);
  }
  .value.state-hover {
    color: #00f3ff;
    text-shadow: 0 0 5px rgba(0, 243, 255, 0.4);
  }
  .value.state-dwell_pending {
    color: #ffd700;
    text-shadow: 0 0 5px rgba(255, 215, 0, 0.4);
  }
  .value.state-pinch_index {
    color: #ff8c00;
    text-shadow: 0 0 5px rgba(255, 140, 0, 0.4);
  }
  .value.state-pinch_middle {
    color: #ff007f;
    text-shadow: 0 0 5px rgba(255, 0, 127, 0.4);
  }
  .value.state-dragging {
    color: #39ff14;
    text-shadow: 0 0 5px rgba(57, 255, 20, 0.4);
  }
  .value.state-cooldown {
    color: #bf5fff;
    text-shadow: 0 0 5px rgba(191, 95, 255, 0.4);
  }

  /* ─── Background video (showAsBackground) ───────────────── */
  .camera-fullscreen-background {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    object-fit: cover;
    z-index: -5;
    opacity: 0.12;
    transform: scaleX(-1);
    pointer-events: none;
    filter: grayscale(40%) contrast(115%) brightness(95%);
    transition: opacity 0.5s ease;
  }
</style>
