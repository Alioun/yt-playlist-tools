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
const actions = createHost(scope, document, "row", tooltip(document, scope), record, () => {})
document.querySelector("a")!.onclick = () => record("play")
document.querySelector("ytmusic-menu-renderer")!.before(actions.host)
actions.draw(
  (["queue_play_next", "add_to_queue", "album", "artist"] as const).map(icon => ({
    id: icon,
    icon,
    label: icon,
    tip: icon,
    disabled: false,
    pressed: null,
    split: null
  }))
)
