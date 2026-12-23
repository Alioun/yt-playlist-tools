import { createLiveReadPort, type LiveReadBindings } from "../live-reads"
import { wwwLiveReads } from "../live-reads/www"
import { createReadGateway } from "../read-gateway"

export function createLiveWwwReads(options: { window: Window; document: Document; bindings?: LiveReadBindings; browser?: "chrome" | "firefox" }) {
  const page = createLiveReadPort({ ...options, site: wwwLiveReads })
  const gateway = createReadGateway({ site: "www", page })
  return {
    gateway,
    dispose() {
      gateway.dispose()
      page.dispose()
    }
  }
}
