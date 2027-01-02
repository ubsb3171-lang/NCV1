<script lang="ts">
  import type { CallPhase } from '../../services/callFlow';

  let {
    audioLevel,
    phase,
    compact = false,
  }: {
    audioLevel: number;
    phase: CallPhase;
    compact?: boolean;
  } = $props();

  const bars = Array.from({ length: 24 }, (_, index) => ({
    index,
    height: 5 + ((index * 7) % 15),
    factor: 0.8 + (index % 4) * 0.18,
  }));
</script>

<div
  class="call-visualizer"
  class:compact
  class:listening={phase === 'listening'}
  class:speaking={phase === 'speaking'}
  class:thinking={phase === 'thinking' || phase === 'transcribing' || phase === 'classifying'}
  style={`--audio-level: ${audioLevel}`}
  role="img"
  aria-label="Voice activity"
>
  <div class="visualizer-ring">
    <div class="wave-bars" aria-hidden="true">
      {#each bars as bar}
        <span
          style={`--bar-index: ${bar.index}; --bar-height: ${bar.height}px; --level-factor: ${bar.factor}`}
        ></span>
      {/each}
    </div>
  </div>
</div>

<style>
  .call-visualizer {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 178px;
  }
  .call-visualizer.compact {
    min-height: 116px;
  }
  .visualizer-ring {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 146px;
    height: 146px;
    border: 2px solid rgba(0, 243, 255, 0.78);
    border-radius: 50%;
    background: radial-gradient(circle, rgba(0, 243, 255, 0.12), rgba(0, 243, 255, 0.025) 68%);
    box-shadow:
      0 0 26px rgba(0, 243, 255, 0.22),
      inset 0 0 22px rgba(0, 243, 255, 0.1);
  }
  .compact .visualizer-ring {
    width: 96px;
    height: 96px;
  }
  .wave-bars {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    height: 58px;
    color: #00f3ff;
  }
  .compact .wave-bars {
    gap: 1px;
    height: 38px;
  }
  .wave-bars span {
    width: 2px;
    height: var(--bar-height);
    border-radius: 3px;
    background: currentColor;
    opacity: 0.42;
    transform: scaleY(calc(0.45 + var(--audio-level) * var(--level-factor)));
    transition:
      transform 120ms ease,
      opacity 160ms ease;
  }
  .speaking {
    color: #a4ffcf;
  }
  .speaking .visualizer-ring,
  .thinking .visualizer-ring {
    border-color: #a4ffcf;
  }
  .speaking .wave-bars span,
  .thinking .wave-bars span {
    animation: call-wave 650ms ease-in-out infinite alternate;
    animation-delay: calc(var(--bar-index) * -24ms);
  }
  .listening .wave-bars span {
    opacity: 0.35;
  }
  @keyframes call-wave {
    from {
      transform: scaleY(0.35);
      opacity: 0.35;
    }
    to {
      transform: scaleY(1.55);
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .wave-bars span {
      animation: none !important;
      transition: none;
    }
  }
</style>
