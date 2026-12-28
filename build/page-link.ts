import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, resolve } from "node:path"
import type { Options } from "@sveltejs/vite-plugin-svelte"
import type { Plugin } from "vite"
import type { Entrypoint, WxtHooks } from "wxt"
import { popoversBundle, type EntryOwnership, type PageBundle } from "../src/shared/features/registration.ts"

// Features link to the kit's and the core's library, and the kit links to the core's.
const libraries = new Map([
  ["$kit", "globalThis.__pp.kit.lib"],
  ["$core", "globalThis.__pp.core.lib"]
])
const links = (bundle: PageBundle, id: string) => libraries.has(id) && (bundle.kind === "feature" || (bundle.kind === "kit" && id === "$core"))
const clean = (id: string) => id.replace(/\?.*$/, "").replaceAll("\\", "/")

function classify(entries: readonly Entrypoint[], ownership: EntryOwnership): PageBundle {
  if (!entries.every(entry => entry.type === "unlisted-script")) return { kind: "unrelated" }
  const entry = entries[0]
  if (!entry || entries.length !== 1) throw Error("page-link requires independent unlisted IIFEs")
  const bundle = Object.hasOwn(ownership, entry.name) ? ownership[entry.name] : undefined
  if (!bundle) throw Error(`page-link missing entry ownership ${entry.name}`)
  return bundle
}

// One character outside Latin-1 makes the browser hold a whole script at two bytes a character, in every tab.
const ascii = (code: string) => code.replace(/[^\x00-\x7f]/g, unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)

export function createPageLink(options: { siteRoot: string; kitIndex: string; evidenceDir: string; entries: EntryOwnership }) {
  const siteRoot = clean(realpathSync(resolve(options.siteRoot)))
  const kitRoot = clean(realpathSync(dirname(resolve(options.kitIndex))))
  const packageOwners = new Map<string, string | null>()
  const packageOwner = (id: string): string | null => {
    const path = clean(id)
    if (!isAbsolute(path) || !existsSync(path)) return null
    let directory = dirname(realpathSync(path))
    const visited: string[] = []
    let owner: string | null = null
    while (true) {
      if (packageOwners.has(directory)) {
        owner = packageOwners.get(directory) ?? null
        break
      }
      visited.push(directory)
      const manifestPath = resolve(directory, "package.json")
      if (existsSync(manifestPath)) {
        const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"))
        if (typeof manifest === "object" && manifest !== null && "name" in manifest && typeof manifest.name === "string") {
          owner = manifest.name
          break
        }
      }
      const parent = dirname(directory)
      if (parent === directory) break
      directory = parent
    }
    for (const path of visited) packageOwners.set(path, owner)
    return owner
  }
  let pageBuild = false
  let development = false
  let browser = "chrome"
  const pageCompileOptions: NonNullable<Options["dynamicCompileOptions"]> = ({ filename }) => {
    const path = clean(filename)
    return path.startsWith(`${siteRoot}/`) && !path.includes("/node_modules/") ? { css: "injected", runes: true } : pageBuild ? { css: "injected" } : {}
  }
  const linkPageScripts: WxtHooks["vite:build:extendConfig"] = (entries, config) => {
    const bundle = classify(entries, options.entries)
    pageBuild = bundle.kind !== "unrelated"
    if (bundle.kind === "unrelated") return
    const label = entries.map(entry => entry.name).join(",")
    const inheritedExternals = new Map<string, Set<string | undefined>>()
    const composedExternals = new Set<string>()
    const renderedImports = new Map<string | null, Set<string>>()
    config.plugins ??= []
    if (bundle.kind === "feature" || bundle.kind === "kit") {
      config.build ??= {}
      const rollup = (config.build.rollupOptions ??= {})
      const external = rollup.external
      rollup.external = (id, importer, resolved) => {
        if (links(bundle, id)) return true
        const inherited =
          typeof external === "function"
            ? external(id, importer, resolved)
            : typeof external === "boolean"
              ? external
              : (typeof external === "string" ? [external] : external instanceof RegExp ? [external] : (external ?? [])).some(item => {
                  if (typeof item === "string") return item === id
                  const lastIndex = item.lastIndex
                  item.lastIndex = 0
                  const matches = item.test(id)
                  item.lastIndex = lastIndex
                  return matches
                })
        if (inherited) {
          let importers = inheritedExternals.get(id)
          if (!importers) inheritedExternals.set(id, (importers = new Set()))
          importers.add(importer)
        }
        return inherited
      }
      const outputs = Array.isArray(rollup.output) ? rollup.output : [rollup.output ?? {}]
      for (const output of outputs) {
        const globals = output.globals
        output.globals = id => {
          const library = libraries.get(id)
          if (library) return library
          return typeof globals === "function" ? globals(id) : (globals?.[id] ?? id)
        }
      }
      rollup.output = Array.isArray(rollup.output) ? outputs : outputs[0]
    }
    const plugin: Plugin = {
      name: `page-link:${label}`,
      enforce: "post",
      async renderStart() {
        renderedImports.clear()
        composedExternals.clear()
        for (const [id, importers] of [...inheritedExternals]) {
          if (this.getModuleInfo(id)) {
            composedExternals.add(id)
            continue
          }
          for (const importer of importers) {
            const resolved = await this.resolve(id, importer)
            if (!resolved?.external) this.error(`unlistedIifeOnly ${label}: missing external provenance ${id}`)
            composedExternals.add(resolved.id)
          }
        }
      },
      renderChunk: {
        order: "pre",
        handler(_code, chunk) {
          const modules = new Set(chunk.moduleIds)
          for (const moduleId of this.getModuleIds()) {
            if (!modules.has(moduleId)) continue
            const module = this.getModuleInfo(moduleId)
            if (!module) this.error(`unlistedIifeOnly ${label}: missing module provenance ${moduleId}`)
            for (const id of module.importedIds) {
              const dependency = this.getModuleInfo(id)
              if (!dependency || (dependency.code === null && !libraries.has(id) && !composedExternals.has(id))) this.error(`unlistedIifeOnly ${label}: unaccepted external ${id}`)
            }
          }
          renderedImports.set(chunk.facadeModuleId, new Set(chunk.imports))
          return null
        }
      },
      generateBundle(outputOptions, output) {
        if (outputOptions.format !== "iife") this.error(`unlistedIifeOnly ${label}: expected iife output`)
        const chunks: { file: string; modules: string[]; imports: string[]; dynamicImports: string[] }[] = []
        for (const artifact of Object.values(output)) {
          if (artifact.type === "asset") {
            if (artifact.fileName.endsWith(".css")) this.error(`noPageCss ${label}: ${artifact.fileName}`)
            continue
          }
          if (artifact.imports.some(id => !renderedImports.get(artifact.facadeModuleId)?.has(id)) || artifact.dynamicImports.length) this.error(`unlistedIifeOnly ${label}`)
          const modules = Object.keys(artifact.modules).map(clean)
          for (const id of modules) {
            const owner = packageOwner(id)
            if (owner === "svelte" && label !== popoversBundle) this.error(`noPageRuntime ${label}: ${id}`)
            if (id.startsWith(`${kitRoot}/`) && bundle.kind === "feature") this.error(`noFeatureKitImplementation ${label}: ${id}`)
            if (owner === "bits-ui" && label !== popoversBundle) this.error(`lazyBitsOnly ${label}: ${id}`)
          }
          artifact.code = ascii(artifact.code)
          chunks.push({ file: artifact.fileName, modules, imports: artifact.imports, dynamicImports: artifact.dynamicImports })
        }
        if (chunks.length !== 1) this.error(`unlistedIifeOnly ${label}: expected one chunk`)
        const directory = resolve(options.evidenceDir, `${browser}-${development ? "dev" : "build"}`)
        mkdirSync(directory, { recursive: true })
        writeFileSync(
          resolve(directory, `${label}.json`),
          JSON.stringify(
            {
              label,
              bundle,
              development,
              chunks
            },
            null,
            2
          )
        )
      }
    }
    config.plugins.push(plugin)
  }
  const hooks = {
    "config:resolved": wxt => {
      development = wxt.config.command === "serve"
      browser = wxt.config.browser
    },
    "vite:build:extendConfig": linkPageScripts
  } satisfies Partial<WxtHooks>
  return { pageCompileOptions, hooks }
}
