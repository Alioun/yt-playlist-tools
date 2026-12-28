import { Scope } from "./scope"

declare const owner: Scope
declare const target: HTMLButtonElement

function probes() {
  owner.on(target, "click", event => { event.clientX })
  owner.on(document, "keydown", event => { event.key })
  // @ts-expect-error A click handler cannot consume a keyboard event.
  owner.on(target, "click", (event: KeyboardEvent) => { event.key })
  // @ts-expect-error The click payload has no keyboard key.
  owner.on(target, "click", event => { event.key })
  // @ts-expect-error Window event names are checked at the call.
  owner.on(window, "invented-window-event", () => {})
  // @ts-expect-error A Scope needs its document and cleanup error sink.
  new Scope({ document })
}
void probes
