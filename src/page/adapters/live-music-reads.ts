import { createLiveReadPort, type LiveReadBindings } from "../live-reads"
import { musicLiveReads } from "../live-reads/music"
import { createReadGateway } from "../read-gateway"
import { createLiveMusicBindings } from "./live-music"

export function createLiveMusicReads(options: { window: Window; document: Document; browser?: "chrome" | "firefox"; bindings?: LiveReadBindings }) {
  const page = createLiveReadPort({ ...options, site: musicLiveReads, bindings: { ...createLiveMusicBindings(options), ...options.bindings } })
  const gateway = createReadGateway({ site: "music", page })
  return {
    gateway,
    dispose() {
      gateway.dispose()
      page.dispose()
    }
  }
}
