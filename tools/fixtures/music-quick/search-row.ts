import { Scope } from "../../../src/site/core/scope"
import { createHost, tooltip } from "../../../src/site/features/music-actions/host"

const scope = new Scope({
  document,
  onError(error) {
    throw error
  }
})
const record = (action: string) => {
  document.title = [document.title, action].join(" ").trim()
}
const tip = tooltip(document, scope)
const row = document.querySelector<HTMLElement>("ytmusic-responsive-list-item-renderer")!
const card = document.querySelector("#card")!
const actions = createHost(scope, document, "row", tip, record, () => {})
const overlay = createHost(scope, document, "card", tip, record, () => {})
row.querySelector("a")!.onclick = () => record("play")
row.querySelector("ytmusic-menu-renderer")!.before(actions.host)
card.querySelector("a")!.onclick = () => record("card-link")
card.querySelector("button")!.onclick = () => record("card-play")
// A card can navigate in capture, before a button's own listener runs.
for (const type of ["click", "pointerdown", "keydown", "keyup"]) {
  card.addEventListener(
    type,
    event => {
      if (event.composedPath().includes(overlay.host)) record("card-navigation")
    },
    true
  )
}
card.append(overlay.host)

const buttons = (["queue_play_next", "add_to_queue", "album", "artist"] as const).map(icon => ({
  id: icon,
  icon,
  label: icon,
  tip: icon,
  disabled: false,
  pressed: null,
  split: null
}))
actions.draw(buttons)
overlay.draw(buttons)

const output = document.querySelector("output")!
for (const event of ["focus", "blur"])
  row.addEventListener(
    event,
    () => {
      output.value = event
    },
    true
  )
row.addEventListener(
  "keydown",
  event => {
    if (event.key === "Escape") actions.detach()
  },
  true
)
