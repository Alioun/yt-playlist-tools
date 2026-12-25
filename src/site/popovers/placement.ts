export type Box = { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
export type Placement = { readonly left: number; readonly maxHeight: number } & ({ readonly top: number } | { readonly bottom: number })
export type PlacementAnchor =
  | { readonly kind: "below" | "on" | "beside" | "player" | "above"; readonly box: Box }
  | { readonly kind: "window" }

const gap = 8
const margin = 8
const maxHeight = 560

export function applyPlacement(host: HTMLElement, panel: HTMLElement, at: Placement): void {
  host.style.left = `${at.left}px`
  host.style.top = "top" in at ? `${at.top}px` : "auto"
  host.style.bottom = "bottom" in at ? `${at.bottom}px` : "auto"
  panel.style.maxHeight = `${at.maxHeight}px`
}

/**
 * YT-PK-12 and UI-PICK-15 in viewport pixels: below the split, flipping above with no room; on the watch-page
 * pill; beside the card's thumbnail on its right, else its left; over the player at its top centre; centred above
 * YouTube Music's player bar (YM-PICK-2); else the window's top centre. The panel never leaves the viewport.
 */
export function placePicker(anchor: PlacementAnchor, panel: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number }): Placement {
  const clampLeft = (left: number) => Math.min(Math.max(left, margin), Math.max(margin, viewport.width - panel.width - margin))
  const room = (inset: number) => Math.max(0, Math.min(maxHeight, viewport.height - inset - margin))
  if (anchor.kind === "window") return { left: clampLeft((viewport.width - panel.width) / 2), top: margin, maxHeight: room(margin) }
  const { box } = anchor
  switch (anchor.kind) {
    case "below": {
      const left = clampLeft(box.left)
      const top = Math.max(margin, box.top + box.height + gap)
      const bottom = Math.max(margin, viewport.height - box.top + gap)
      const below = room(top), above = room(bottom)
      // Keep the edge next to Save fixed while playlists load.
      if (below < panel.height && above > below) return { left, bottom, maxHeight: above }
      return { left, top, maxHeight: below }
    }
    case "on": {
      const top = Math.max(margin, Math.min(box.top, viewport.height - margin - Math.min(panel.height, maxHeight)))
      return { left: clampLeft(box.left), top, maxHeight: room(top) }
    }
    case "beside": {
      const right = box.left + box.width + gap
      const left = right + panel.width <= viewport.width - margin ? right : box.left - gap - panel.width
      const top = Math.max(margin, Math.min(box.top, viewport.height - margin - Math.min(panel.height, maxHeight)))
      return { left: clampLeft(left), top, maxHeight: room(top) }
    }
    case "above": {
      const height = Math.min(panel.height, maxHeight, box.top - gap - margin)
      const top = Math.max(margin, box.top - gap - height)
      return { left: clampLeft(box.left + (box.width - panel.width) / 2), top, maxHeight: Math.max(120, box.top - gap - top) }
    }
    case "player": {
      const top = Math.max(margin, box.top + gap)
      return { left: clampLeft(box.left + (box.width - panel.width) / 2), top, maxHeight: room(top) }
    }
  }
}
