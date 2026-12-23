import { queueButtonText } from "../../../shared/copy"
import { glyph } from "./glyphs"
import type { Dispose } from "../../core/scope"
import { Scope } from "$core"
import { thumbnailCorners, type ThumbnailCorner } from "../../../shared/model/validation"
import { overlaySkin } from "./skin"

export type OverlaySlot = "queue" | "quick-save"
export type OverlayAnchor = { readonly kind: "thumbnail"; readonly link: HTMLElement; readonly corner: ThumbnailCorner }
export type OverlayLease = {
  readonly slot: HTMLElement
  place(anchor: OverlayAnchor | null): void
  tooltip(target: HTMLElement, label: () => string): Dispose
  hideTooltip(): void
  readonly release: Dispose
}
export type OverlayKitOptions = { readonly owner: Scope; readonly document: Document; onError(error: unknown): void }

const slots: readonly OverlaySlot[] = ["queue", "quick-save"]
const inset = 4
const baseLayer = 10
const rowBelow = 100
const tooltipDelay = 500
const isolated = ["click", "dblclick", "auxclick", "pointerdown", "pointerup", "mousedown", "mouseup"] as const

type Live = {
  readonly scope: Scope
  readonly host: HTMLElement
  readonly box: HTMLElement
  readonly tip: HTMLElement
  readonly corners: ReadonlyMap<ThumbnailCorner, HTMLElement>
  readonly slots: ReadonlyMap<OverlaySlot, HTMLElement>
  readonly anchors: Map<OverlaySlot, OverlayAnchor | null>
  gesture: "idle" | "pointer" | "mouse" | "drag"
  latest: OverlayAnchor | null
  cancelTip: Dispose
}

function same(a: OverlayAnchor | null, b: OverlayAnchor | null): boolean {
  if (a === null || b === null) return a === b
  return a.link === b.link
}

function coveringPreview(document: Document, link: HTMLElement): HTMLElement | null {
  const preview = document.querySelector("ytd-app > #video-preview ytd-video-preview")
  const realm = document.defaultView
  if (!realm || !(preview instanceof realm.HTMLElement) || preview.hidden) return null
  const box = preview.getBoundingClientRect(), thumb = link.getBoundingClientRect()
  const x = thumb.left + thumb.width / 2, y = thumb.top + thumb.height / 2
  return box.width > 0 && box.height > 0 && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom ? preview : null
}

export function createOverlayKit(options: OverlayKitOptions) {
  const { owner, document } = options
  const leases = new Map<OverlaySlot, { readonly scope: Scope }>()
  let live: Live | null = null

  function start(): Live {
    const scope = new Scope({ document, onError: options.onError })
    const host = document.createElement("pp-overlay")
    const shadow = host.attachShadow({ mode: "open" })
    const style = document.createElement("style"); style.textContent = overlaySkin
    const box = document.createElement("div"); box.className = "box"
    const tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true; tip.setAttribute("aria-hidden", "true")
    const groups = new Map<ThumbnailCorner, HTMLElement>()
    for (const corner of thumbnailCorners) {
      const group = document.createElement("div"); group.className = "corner"; group.dataset.corner = corner
      groups.set(corner, group); box.append(group)
    }
    const owned = new Map<OverlaySlot, HTMLElement>()
    for (const name of slots) {
      const slot = document.createElement("div"); slot.className = "slot"; slot.dataset.slot = name; slot.hidden = true
      owned.set(name, slot); groups.get("top-left")?.append(slot)
    }
    box.append(tip)
    shadow.append(style, box)
    host.style.cssText = `all: initial; position: absolute; z-index: ${baseLayer}; display: block; pointer-events: none;`
    for (const type of isolated) scope.on<EventTarget, string>(host, type, event => event.stopPropagation())
    const mirror = () => host.toggleAttribute("dark", document.documentElement.hasAttribute("dark"))
    mirror()
    scope.observe(document.documentElement, { attributes: true, attributeFilter: ["dark"] }, mirror)
    scope.observe(document.getElementById("video-preview") ?? document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "class"] }, records => {
      if (current.latest && records.some(record => !host.contains(record.target))) layout(current)
    })
    scope.add(() => host.remove())
    const current: Live = { scope, host, box, tip, corners: groups, slots: owned, anchors: new Map(), gesture: "idle", latest: null, cancelTip: () => {} }
    const suspend = (event: Event, gesture: "pointer" | "mouse" | "drag") => {
      if (event.composedPath().includes(host)) return
      if (current.gesture !== "drag") current.gesture = gesture
      layout(current)
    }
    const resume = () => { current.gesture = "idle"; layout(current) }
    const release = (gesture: "pointer" | "mouse") => { if (current.gesture === gesture) resume() }
    scope.on(document, "pointerdown", event => suspend(event, "pointer"), true)
    scope.on(document, "mousedown", event => suspend(event, "mouse"), true)
    scope.on(document, "dragstart", event => suspend(event, "drag"), true)
    scope.on(document, "drop", resume, true)
    scope.on(document, "dragend", resume, true)
    const window = document.defaultView
    if (window) {
      scope.on(window, "pointerup", () => release("pointer"), true)
      scope.on(window, "mouseup", () => release("mouse"), true)
      scope.on(window, "pointercancel", resume, true)
      scope.on(window, "blur", resume)
    }
    return current
  }
  function stop() {
    const current = live
    live = null
    current?.scope.dispose()
  }
  function hideTip(current: Live) {
    current.cancelTip(); current.cancelTip = () => {}
    current.tip.hidden = true
  }
  function layout(current: Live) {
    const anchor = current.latest
    if (current.gesture !== "idle" || !anchor || !anchor.link.isConnected) { hideTip(current); current.host.remove(); return }
    const preview = coveringPreview(document, anchor.link)
    const parent = preview ?? anchor.link.parentElement
    if (!parent) { current.host.remove(); return }
    if (preview) { if (current.host.parentElement !== parent || parent.lastElementChild !== current.host) parent.append(current.host) }
    else if (anchor.link.nextElementSibling !== current.host) anchor.link.after(current.host)
    const padding = preview ? getComputedStyle(preview) : null
    // A lockup's link pads its image, 8 to 16 px on the right in a row and 8 or 12 px below in a grid, so the image
    // is the link's content box.
    const own = getComputedStyle(anchor.link)
    const edge = (side: "Top" | "Right" | "Bottom" | "Left") => (parseFloat(own[`padding${side}`]) || 0) + (parseFloat(own[`border${side}Width`]) || 0)
    const width = anchor.link.offsetWidth - edge("Left") - edge("Right")
    const height = anchor.link.offsetHeight - edge("Top") - edge("Bottom")
    const top = inset + edge("Top") + (padding ? parseFloat(padding.paddingTop) : anchor.link.offsetTop)
    const left = inset + edge("Left") + (padding ? parseFloat(padding.paddingLeft) : anchor.link.offsetLeft)
    current.host.style.top = `${top}px`
    current.host.style.left = `${left}px`
    // The thumbnail's box, also inside the preview, whose own box can hold metadata below the video.
    current.host.style.width = `${Math.max(0, width - 2 * inset)}px`
    current.host.style.height = `${Math.max(0, height - 2 * inset)}px`
    current.host.toggleAttribute("data-row", height > 0 && height < rowBelow)
    // The host is the link's sibling, so it stacks above a link with its own z-index, as the player's end-screen cards have.
    const below = preview ? NaN : parseInt(getComputedStyle(anchor.link).zIndex, 10)
    current.host.style.zIndex = String(Number.isFinite(below) ? Math.max(baseLayer, below + 1) : baseLayer)
    group(current)
  }
  // Moving a node drops its focus, so a slot that changes corner gives focus back to its button.
  function group(current: Live) {
    for (const [index, name] of slots.entries()) {
      const slot = current.slots.get(name)
      const target = current.corners.get(current.anchors.get(name)?.corner ?? "top-left")
      if (!slot || !target || slot.parentElement === target) continue
      const focused = current.host.shadowRoot?.activeElement
      const later = slots.slice(index + 1).map(other => current.slots.get(other)).find(other => other?.parentElement === target)
      target.insertBefore(slot, later ?? null)
      if (focused instanceof HTMLElement && slot.contains(focused)) focused.focus({ preventScroll: true })
    }
  }
  owner.add(() => { leases.clear(); stop() })

  return {
    glyph,
    queueButtonText,
    use(consumer: Scope, name: OverlaySlot): OverlayLease | null {
      if (owner.disposed || consumer.disposed || leases.has(name)) return null
      const current = live ?? (live = start())
      const lease = { scope: consumer }
      leases.set(name, lease)
      const slot = current.slots.get(name)
      if (!slot) throw new Error("Overlay slot is unavailable")
      const active = () => live === current && leases.get(name) === lease && !consumer.disposed
      const release = consumer.add(() => {
        if (leases.get(name) !== lease) return
        leases.delete(name)
        current.anchors.delete(name)
        slot.replaceChildren(); slot.hidden = true
        if (current.latest && ![...current.anchors.values()].some(anchor => same(anchor, current.latest))) {
          current.latest = [...current.anchors.values()].find(anchor => anchor !== null) ?? null
          if (live === current) layout(current)
        }
        if (!leases.size && live === current) stop()
      })
      return {
        slot,
        release,
        place(anchor) {
          if (!active()) return
          current.anchors.set(name, anchor)
          slot.hidden = anchor === null
          if (anchor) current.latest = anchor
          else if (!same(current.latest, null) && ![...current.anchors.values()].some(other => same(other, current.latest))) {
            current.latest = [...current.anchors.values()].find(other => other !== null) ?? null
          }
          layout(current)
        },
        tooltip(target, label) {
          if (!active()) return () => {}
          const show = () => {
            if (!active()) return
            hideTip(current)
            current.cancelTip = current.scope.timeout(() => {
              if (!active() || !target.isConnected) return
              current.tip.textContent = label()
              const box = current.box.getBoundingClientRect(), shown = target.getBoundingClientRect()
              const right = target.closest(".corner")?.getAttribute("data-corner")?.endsWith("right") === true
              current.tip.style.top = `${shown.top - box.top}px`
              current.tip.style.left = right ? "" : `${shown.right - box.left + 8}px`
              current.tip.style.right = right ? `${box.right - shown.left + 8}px` : ""
              current.tip.hidden = false
            }, tooltipDelay)
          }
          const hide = () => { if (live === current) hideTip(current) }
          const releases = [
            consumer.on(target, "pointerenter", show), consumer.on(target, "focus", show),
            consumer.on(target, "pointerleave", hide), consumer.on(target, "blur", hide), consumer.on(target, "click", hide)
          ]
          return () => { for (const stopListening of releases) stopListening(); hide() }
        },
        hideTooltip() { if (active()) hideTip(current) }
      }
    },
    readHost: () => live?.host ?? null
  }
}
export type OverlayKit = ReturnType<typeof createOverlayKit>
