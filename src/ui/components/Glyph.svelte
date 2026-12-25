<script lang="ts">
  import type { GlyphShape } from "./glyphs"

  let { glyph, class: className = "size-4", strokeWidth = 2 }: { glyph: readonly GlyphShape[]; class?: string; strokeWidth?: number } = $props()
</script>

<svg
  class={className}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#each glyph as shape, index (index)}
    {#if shape.kind === "path"}<path d={shape.d} />{:else}<circle cx={shape.cx} cy={shape.cy} r={shape.r} />{/if}
  {/each}
</svg>
