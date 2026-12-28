import { originalArea } from "./storage-snapshot"

type NativeBrowser = typeof import("wxt/browser").browser

const localOwners = new WeakSet<object>()

export function acquireLocalFilterWriterArea(local: NativeBrowser["storage"]["local"]): () => void {
  const area = originalArea(local)
  if (localOwners.has(area)) throw new Error("Local storage already owned")
  localOwners.add(area)
  let owned = true
  return () => {
    if (owned) {
      owned = false
      localOwners.delete(area)
    }
  }
}
