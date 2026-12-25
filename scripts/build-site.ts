import { createHash } from "node:crypto"
import { cpSync, mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

export const GECKO_ID = "{cc70cd21-2cc6-444b-bd89-496909346091}"
type BuildSiteOptions = {
  root: string
  out: string
  policyDate: string
  feed: string
  offline?: boolean
}

function policyLine(date: string): string {
  const day = new Date(date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    throw Error("Set PRIVACY_EFFECTIVE_DATE to the verified policy date (YYYY-MM-DD).")
  }
  return "Effective " + day.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
}

function checkFeed(path: string, feed: string): void {
  if (feed === "none" && !existsSync(path)) return
  if (!/^[a-f0-9]{64}$/.test(feed) || !existsSync(path)) throw Error("Set LEGACY_UPDATE_FEED to the verified feed SHA-256 or confirm no installations depend on it.")
  const data = readFileSync(path)
  if (createHash("sha256").update(data).digest("hex") !== feed) throw Error("The verified Firefox update feed changed.")
  const updates = JSON.parse(data.toString("utf8"))?.addons?.[GECKO_ID]?.updates
  if (
    !Array.isArray(updates) ||
    !updates.length ||
    !updates.every(
      entry =>
        typeof entry?.version === "string" &&
        /^\d+\.\d+\.\d+(?:\.\d+)?$/.test(entry.version) &&
        typeof entry.update_link === "string" &&
        new URL(entry.update_link).protocol === "https:" &&
        typeof entry.update_hash === "string" &&
        /^sha256:[a-f0-9]{64}$/i.test(entry.update_hash)
    )
  )
    throw Error("The public Firefox add-on needs a verified signed update.")
}

export function buildSite({ root, out, policyDate, feed, offline }: BuildSiteOptions): void {
  const policy = offline ? "Preview. Effective date pending verification" : policyLine(policyDate)
  if (!offline) checkFeed(join(root, "site/beta/updates.json"), feed)
  if (existsSync(out) && readdirSync(out).length) throw Error("Build into an empty directory.")
  cpSync(join(root, "site"), out, { recursive: true })
  mkdirSync(join(out, "assets"), { recursive: true })
  cpSync(join(root, "assets/icon/icon.svg"), join(out, "assets/icon.svg"))
  for (const name of ["lockup-on-light.svg", "lockup-on-dark.svg"]) cpSync(join(root, "assets/brand", name), join(out, "assets", name))

  for (const path of readdirSync(out, { recursive: true, encoding: "utf8" }).filter(path => path.endsWith(".html"))) {
    const file = join(out, path)
    const html = readFileSync(file, "utf8").replaceAll("{{effective}}", policy)
    if (html.includes("{{")) throw Error("The site contains an unresolved placeholder.")
    writeFileSync(file, html)
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" }, offline: { type: "boolean", default: false } } })
  if (!values.out) throw Error("usage: build-site.ts --out DIR [--offline]")
  buildSite({ root: process.cwd(), out: resolve(values.out), offline: values.offline, policyDate: process.env.PRIVACY_EFFECTIVE_DATE ?? "", feed: process.env.LEGACY_UPDATE_FEED ?? "" })
}
