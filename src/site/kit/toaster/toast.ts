import type { Site } from "../../../shared/contracts"
import type { LayerHost } from "../layer-host"
import { closePath, errorPath, outlineErrorPath } from "../../core/notice/skin"
import type { Toaster } from "./model"
import type { ToastView } from "./types"

type Shape = readonly [tag: string, attributes: Readonly<Record<string, string | number>>, ...children: Shape[]]
type Glyph = "error" | "pending" | "mark"

function draw(document: Document, [tag, attributes, ...children]: Shape): SVGElement {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value))
  element.append(...children.map(child => draw(document, child)))
  return element
}
const icon = (attributes: Readonly<Record<string, string>>, ...children: Shape[]): Shape => ["svg", { ...attributes, viewBox: "0 0 24 24", "aria-hidden": "true" }, ...children]

function mark(id: string): Shape {
  const cut = { fill: "black" }
  const feather = { ...cut, y: 17.5, width: 4, height: 3.5 }
  return icon({ class: "glyph", "data-glyph": "mark" },
    ["defs", {}, ["mask", { id, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: 24, height: 24 },
      ["rect", { width: 24, height: 24, fill: "white" }], ["circle", { ...cut, cx: 5.3, cy: 3.7, r: 0.95 }],
      ["path", { d: "M11.4 9.4 C13.6 8.6 16.4 8.8 18.4 9.9", fill: "none", stroke: "black", "stroke-width": 0.9, "stroke-linecap": "round" }],
      ["rect", { ...cut, x: 1, y: 15.5, width: 22, height: 0.9 }], ["rect", { ...feather, x: 4 }], ["rect", { ...feather, x: 10 }], ["rect", { ...feather, x: 16 }]]],
    ["g", { fill: "currentColor", mask: `url(#${id})` },
      ["rect", { x: 1, y: 13, width: 22, height: 3, rx: 1 }], ["rect", { x: 2.5, y: 15, width: 19, height: 7.5, rx: 1 }],
      ["path", { d: "M17.6 8.2 L23.4 9.8 L22.9 12.3 L17.3 11.8 Z" }], ["ellipse", { cx: 12.5, cy: 9.6, rx: 6.6, ry: 3.4 }],
      ["path", { d: "M3.8 6.1 L10.1 5.5 L11.3 10 L5.3 10.9 Z" }], ["circle", { cx: 6, cy: 4.3, r: 3.4 }], ["path", { d: "M2.9 3.25 L0.6 4.75 L2.9 5.65 Z" }]])
}

function glyphOf({ content }: ToastView, site: Site): Glyph | null {
  if (content.tone === "failure") return "error"
  if (content.tone === "progress") return "pending"
  return content.auto && content.tone === "confirmation" && site === "www" ? "mark" : null
}

/** Draws the toaster's current toast into its layer and redraws it in place until the layer goes. */
export function mountToast({ source, site, document, layer }: {
  readonly source: Toaster; readonly site: Site; readonly document: Document; readonly layer: LayerHost
}): void {
  const { scope, root, shadow } = layer
  let view = source.read()
  let queued = false
  let glyph: { readonly kind: Glyph; readonly toast: number; readonly element: Element } | null = null
  const toast = document.createElement("div")
  toast.className = "toast"
  toast.setAttribute("aria-atomic", "true")
  const text = document.createElement("span")
  text.className = "text"
  text.dataset.toastText = ""
  const button = () => { const element = document.createElement("button"); element.type = "button"; return element }
  const action = button()
  const dismiss = button()
  dismiss.className = "dismiss"
  dismiss.append(draw(document, icon({}, ["path", { d: closePath }])))
  toast.append(text)

  function drawGlyph(shown: ToastView) {
    const kind = glyphOf(shown, site)
    if (glyph?.kind === kind && (kind !== "mark" || glyph.toast === shown.id)) return
    glyph?.element.remove()
    glyph = null
    if (!kind) return
    let element: Element
    if (kind === "pending") {
      element = document.createElement("span")
      element.className = "spinner"
      element.setAttribute("data-glyph", kind)
      element.setAttribute("aria-hidden", "true")
    } else element = draw(document, kind === "mark" ? mark(`toast-mark-${shown.id}`)
      : icon({ class: "glyph error", "data-glyph": kind }, ["path", { d: site === "music" ? outlineErrorPath : errorPath }]))
    toast.prepend(element)
    glyph = { kind, toast: shown.id, element }
  }
  // A control that stays keeps its place in the document, because moving a focused button would drop its focus.
  function place(element: HTMLElement, shown: boolean, after: Element) {
    if (!shown) element.remove()
    else if (!element.isConnected) after.after(element)
  }
  function redraw() {
    queued = false
    const shown = view
    if (scope.disposed || !shown) return
    const role = shown.content.tone === "failure" ? "alert" : "status"
    if (toast.getAttribute("role") !== role) toast.setAttribute("role", role)
    drawGlyph(shown)
    if (text.textContent !== shown.content.text) text.textContent = shown.content.text
    const label = shown.content.action?.label ?? ""
    if (action.textContent !== label) action.textContent = label
    action.disabled = shown.busy
    if (shown.dismiss) dismiss.setAttribute("aria-label", shown.dismiss.label)
    if (!toast.isConnected) root.append(toast)
    place(action, shown.content.action !== null, text)
    place(dismiss, shown.dismiss !== null, action.isConnected ? action : text)
    source.presented(shown)
    if (!document.hidden) source.pause("focus", shadow.activeElement !== null && toast.contains(shadow.activeElement))
  }
  scope.on(toast, "pointerenter", () => source.pause("hover", true))
  scope.on(toast, "pointerleave", () => source.pause("hover", false))
  scope.on(toast, "focusin", () => source.pause("focus", true))
  scope.on(toast, "focusout", event => {
    if (!(event.relatedTarget instanceof Node && toast.contains(event.relatedTarget))) source.pause("focus", false)
  })
  scope.on(action, "click", () => { void view?.act() })
  scope.on(dismiss, "click", () => view?.dismiss?.run())
  scope.add(source.subscribe(next => {
    if (document.hidden) return
    view = next
    // Several changes in one task draw once, after the model has settled.
    if (!queued) { queued = true; queueMicrotask(redraw) }
  }))
  redraw()
}
