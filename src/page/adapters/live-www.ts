import type { GatewayRequestPort } from "../gateway/port"
import { dispatchWwwRequest } from "../gateway/www-request"
import type { PageReadPort } from "../read-port"
import { createWwwResolver } from "./www-resolver"
import type { WwwResolver } from "./www-resolver"

export function createLiveWwwRequests(options: { window: Window; document: Document; page: PageReadPort; resolver?: WwwResolver }): GatewayRequestPort {
  const { window: win, document: doc, page } = options
  const resolver = options.resolver ?? createWwwResolver(win)
  return {
    has(via) {
      if (win.location.origin !== "https://www.youtube.com") return false
      if (via === "command") return resolver.find() !== undefined
      return (via === "signed" || via === "plain") && typeof win.fetch === "function"
    },
    send(via, spec, context) {
      if (win.location.origin !== "https://www.youtube.com") return { kind: "not-sent", cause: "missing" }
      if (via === "command") return resolver.command(spec.endpoint, context)
      if (via !== "signed" && via !== "plain") return { kind: "not-sent", cause: "missing" }
      return dispatchWwwRequest({
        signed: via === "signed",
        spec,
        context,
        port: {
          site: "www",
          origin: () => win.location.origin,
          config: key => page.config(key),
          now: () => Date.now(),
          cookie(name) {
            for (const piece of doc.cookie.split(";")) {
              const index = piece.indexOf("=")
              if (index >= 0 && piece.slice(0, index).trim() === name) return piece.slice(index + 1).trim()
            }
            return null
          },
          sha1: bytes => win.crypto.subtle.digest("SHA-1", new Uint8Array(bytes).buffer),
          async fetch(url, init) {
            const response = await win.fetch(url, init)
            let body: unknown = null
            try {
              body = await response.json()
            } catch {}
            return { http: response.status, body }
          }
        }
      })
    }
  }
}
