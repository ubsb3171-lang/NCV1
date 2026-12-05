<!-- src/lib/components/dock/DockBranding.svelte -->
<script lang="ts">
  let { text = 'MOE TECHNOLOGIES' } = $props<{ text?: string }>();
</script>

<div class="dock-section right-aligned">
  <span class="branding">{text}</span>
</div>

<style>
  .right-aligned {
    transition:
      opacity 0.4s cubic-bezier(0.16, 1, 0.3, 1),
      transform 0.4s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .branding {
    font-family: 'Impact', sans-serif;
    color: #00ffcc;
    font-size: 1.2rem;
    font-weight: 800;
    letter-spacing: 3px;
    text-transform: uppercase;
    text-shadow: 0 0 8px rgba(0, 255, 204, 0.8);
    pointer-events: none;
    margin-left: auto;
  }

  :global(.dock-band.bar-hidden) .right-aligned {
    transform: translateX(30px);
    opacity: 0;
    pointer-events: none;
  }
</style>
