import type {} from "@wxt-dev/module-svelte"
import tailwindcss from "@tailwindcss/vite"
import { fileURLToPath } from "node:url"
import { defineConfig } from "wxt"
import { dropAutoImports } from "./build/auto-imports"
import { keepLiveCheckApart, liveCheckManifest, liveCheckMode } from "./build/livecheck"
import { keepActionTitle, perchlingManifest } from "./build/manifest"
import { buildPagesApart, firstViewChunk } from "./build/extension-pages"
import { mangleOwnerProperties } from "./build/owner-properties"
import { createPageLink } from "./build/page-link"
import packageJson from "./package.json"
import { pageLinkEntries } from "./src/shared/features/registration"
import { features } from "./src/shared/features/registry"

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const kitIndex = path("./src/site/kit/index.ts")
const coreLib = path("./src/site/core/lib.ts")
// Page scripts share one copy of each module: features link to the kit, which carries Svelte, and the kit links to the core (06 §6.7.2).
const link = createPageLink({ siteRoot: path("./src/site"), kitIndex, evidenceDir: path("./.output/page-link"), entries: { ...pageLinkEntries(features), "livecheck-agent": { kind: "page" } } })

export default defineConfig({
  srcDir: "src",
  publicDir: "src/public",
  imports: false,
  zip: {
    excludeSources: ["store/**", "site/**", "tools/**"]
  },
  // REQUIRED: WXT defaults Firefox to MV2. We ship MV3 on both browsers.
  manifestVersion: 3,
  modules: ["@wxt-dev/module-svelte"],
  svelte: {
    vite: {
      // Our components use runes; node_modules keep their own setting, since forcing runes breaks Bits UI.
      dynamicCompileOptions(options) {
        const page = link.pageCompileOptions(options)
        return options.filename.includes("/node_modules/") ? page : { ...page, runes: true }
      }
    }
  },
  hooks: {
    ...link.hooks,
    "entrypoints:resolved": keepLiveCheckApart,
    "entrypoints:grouped": (wxt, groups) => {
      buildPagesApart(wxt, groups)
      link.hooks["entrypoints:grouped"](wxt, groups)
    },
    "vite:build:extendConfig": (entries, config) => {
      link.hooks["vite:build:extendConfig"](entries, config)
      firstViewChunk(entries, config)
      const [entry] = entries
      if (entry && entries.length === 1) {
        const site = entry.inputPath.endsWith(".html") ? "ui" : /^(?:core|page)-(www|music)$/.exec(entry.name)?.[1]
        config.define = { ...config.define, __PP_JOB_SITE__: JSON.stringify(site ?? "all") }
      }
      dropAutoImports(config)
      mangleOwnerProperties(entries, config)
    },
    "vite:devServer:extendConfig": dropAutoImports,
    "build:manifestGenerated": keepActionTitle
  },
  vite: ({ mode }) => ({
    plugins: [tailwindcss()],
    define: { "import.meta.env.PP_BUILD": JSON.stringify(`${packageJson.version}-${mode}`) },
    // An inline PostCSS config stops Vite from walking up into a parent checkout's config.
    css: { postcss: {} },
    build: { sourcemap: process.env.PP_SOURCEMAP === "1" },
    resolve: { alias: { $kit: kitIndex, $core: coreLib } }
  }),
  manifest: ({ browser, mode }) => (mode === liveCheckMode ? liveCheckManifest : perchlingManifest)({ browser, mode })
})
