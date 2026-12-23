import type { Site } from "../../shared/contracts"
import { pageGlobal } from "../global"
import { installKit, type KitParts } from "./install"

/** Installs the kit once per page, after its site's core (ARC-MAN-09), with the linked Svelte namespaces. */
export function startKit(site: Site, namespaces: unknown, lib: typeof import("./index"), parts: KitParts = {}): void {
  const global = pageGlobal()
  const core = global.core
  // A kit left by an older build's core retired with that core, so the core that replaced it gets a kit of its own.
  if (!core || core.site !== site || core.disposed || global.kit?.core === core) return
  global.svelte = namespaces
  global.kit = installKit(core, lib, parts)
  global.loaded.set(`kit-${site}`, core.build)
}
