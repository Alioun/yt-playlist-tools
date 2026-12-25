import type { Dispose, Scope } from "../../core/scope"
import { icon, type IconName } from "./icons"
import { musicSkin, tipSkin } from "./skin"

export type HostKind = "row" | "card" | "header" | "bar" | "wiz"
/** One button as drawn. `split` pairs Save's main part with its ▾ (UI-YM-14). */
export type Drawn = {
  readonly id: string
  readonly icon: IconName
  /** The accessible name: the action and the item's title (YM-QA-12). */
  readonly label: string
  readonly tip: string
  readonly disabled: boolean
  readonly pressed: boolean | null
  readonly split: "main" | "more" | null
}
export type Tooltip = { show(target: HTMLElement, text: () => string): void; hide(): void }

// The Wiz miniplayer expands on any click that isn't on a button, and the page's hotkeys must not see ours (YM-QA-14, UI-YM-08).
const isolated = ["click", "dblclick", "auxclick", "pointerdown", "pointerup", "mousedown", "mouseup", "contextmenu", "keydown", "keyup", "keypress"] as const
const tipDelay = 500

/** YouTube's tooltip in one top-level host, 0.5 s after the pointer or focus arrives, above the button (UI-YM-05). */
export function tooltip(document: Document, owner: Scope): Tooltip {
  let host: HTMLElement | null = null, box: HTMLElement | null = null
  let cancel: Dispose = () => {}
  owner.add(() => { cancel(); host?.remove() })
  function hide() { cancel(); cancel = () => {}; host?.remove() }
  return {
    hide,
    show(target, text) {
      hide()
      cancel = owner.timeout(() => {
        if (!target.isConnected) return
        if (!host || !box) {
          host = document.createElement("pp-music-tip")
          const shadow = host.attachShadow({ mode: "open" })
          const style = document.createElement("style"); style.textContent = tipSkin
          box = document.createElement("div"); box.setAttribute("role", "tooltip")
          shadow.append(style, box)
        }
        box.textContent = text()
        const full = document.fullscreenElement
        ;(full && !full.contains(document.body) ? full : document.body).append(host)
        const at = target.getBoundingClientRect(), size = box.getBoundingClientRect()
        host.style.left = `${Math.max(4, at.left + at.width / 2 - size.width / 2)}px`
        host.style.top = `${Math.max(4, at.top - size.height - 8)}px`
      }, tipDelay)
    }
  }
}

/**
 * A host of ours with its buttons. The page sees one element; the buttons live in its open shadow root. Their
 * listeners belong to the feature's scope and end with it, or sooner when the host is disposed.
 */
export function createHost(scope: Scope, document: Document, kind: HostKind, tip: Tooltip, press: (id: string, button: HTMLElement) => void, intent: () => void) {
  const host = document.createElement("pp-music-actions")
  host.dataset.kind = kind
  const shadow = host.attachShadow({ mode: "open" })
  const style = document.createElement("style"); style.textContent = musicSkin
  const set = document.createElement("div"); set.className = "set"
  shadow.append(style, set)
  const stops: Dispose[] = []
  const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement, type: K, fn: (event: HTMLElementEventMap[K]) => void) => { stops.push(scope.on(target, type, fn)) }
  for (const type of isolated) on(host, type, event => event.stopPropagation())
  const buttons = new Map<string, { readonly element: HTMLButtonElement; drawn: Drawn | null }>()
  let split: HTMLElement | null = null

  // The moving host also sits inside cards. A card can open its link during capture, before the button sees the click.
  if (kind === "row" || kind === "card") for (const type of isolated) {
    stops.push(scope.on(document, type, event => {
      if (host.dataset.kind !== "card") return
      const path = event.composedPath()
      if (!path.includes(host)) return
      event.stopPropagation()
      if (type === "auxclick" || type === "dblclick" || type === "contextmenu") event.preventDefault()
      if (type !== "click") return
      event.preventDefault()
      for (const [id, { element }] of buttons) {
        if (!path.includes(element)) continue
        tip.hide()
        press(id, element)
        break
      }
    }, true))
  }

  // Firefox skips blur on removal. YouTube Music needs it on the old row to clear focus-within.
  function blurAction() {
    const active = shadow.activeElement
    if (active instanceof HTMLElement) active.blur()
  }
  function detach() {
    blurAction()
    host.remove()
  }

  function button(id: string) {
    const found = buttons.get(id)
    if (found) return found
    const element = document.createElement("button")
    element.type = "button"
    const entry = { element, drawn: null as Drawn | null }
    on(element, "click", () => { tip.hide(); press(id, element) })
    // Hover intent on a Save preloads the picker's code (YM-SAVE-16).
    const show = () => { if (entry.drawn) tip.show(element, () => entry.drawn?.tip ?? ""); if (entry.drawn?.icon !== undefined && (id === "save" || id === "more" || id === "choose")) intent() }
    on(element, "pointerenter", show)
    on(element, "focus", show)
    on(element, "pointerleave", () => tip.hide())
    on(element, "blur", () => tip.hide())
    buttons.set(id, entry)
    return entry
  }
  return {
    host,
    detach,
    set kind(next: HostKind) { host.dataset.kind = next },
    /** The split Save, where the picker opens below (YM-PICK-2). */
    get anchor(): HTMLElement | null { return split?.isConnected ? split : null },
    draw(entries: readonly Drawn[]) {
      const children: Element[] = []
      for (const drawn of entries) {
        const entry = button(drawn.id)
        const { element } = entry
        if (JSON.stringify(entry.drawn) !== JSON.stringify(drawn)) {
          element.className = drawn.split ?? ""
          element.setAttribute("aria-label", drawn.label)
          element.setAttribute("aria-disabled", String(drawn.disabled))
          if (drawn.pressed === null) element.removeAttribute("aria-pressed")
          else element.setAttribute("aria-pressed", String(drawn.pressed))
          if (entry.drawn?.icon !== drawn.icon) element.replaceChildren(icon(document, drawn.icon))
          entry.drawn = drawn
        }
        if (drawn.split === "main") {
          if (!split) {
            split = document.createElement("div")
            split.className = "split"
            split.append(element, button("more").element)
          }
          children.push(split)
        } else if (!drawn.split) children.push(element)
      }
      for (const child of [...set.children]) if (!children.includes(child)) {
        if (child.contains(shadow.activeElement)) blurAction()
        child.remove()
      }
      children.forEach((child, index) => {
        if (set.children[index] !== child) set.insertBefore(child, set.children.item(index))
      })
    },
    /** Takes the host off the page for good and ends its listeners. */
    dispose() {
      for (const stop of stops.splice(0)) stop()
      detach()
    }
  }
}
export type Host = ReturnType<typeof createHost>
