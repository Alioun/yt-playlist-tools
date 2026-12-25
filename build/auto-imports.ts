import type { InlineConfig, PluginOption } from "vite"

const isUnimport = (plugin: PluginOption) => typeof plugin === "object" && plugin !== null && "name" in plugin && plugin.name === "unimport"

const withoutUnimport = (plugins: PluginOption[]): PluginOption[] => plugins.filter(plugin => !isUnimport(plugin)).map(plugin => (Array.isArray(plugin) ? withoutUnimport(plugin) : plugin))

/**
 * WXT adds unimport's transform even with `imports: false`, and the Svelte module gives it Svelte's exports. It then
 * imports a name wherever one looks free, such as the badge's `tick()` method, which put Svelte's runtime setup into
 * the background. No script relies on auto-imports, and tests/guards/checker.ts forbids them.
 */
export const dropAutoImports = (config: InlineConfig) => {
  config.plugins = withoutUnimport(config.plugins ?? [])
}
