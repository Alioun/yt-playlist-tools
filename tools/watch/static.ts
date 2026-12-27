import { parseArgs } from "node:util"
import { agents, browserFetch, fetchFiles, judgeFiles, judgeNeedle, type Agent, type Files } from "./files"
import { feature, flags, needles } from "./needles"
import { finish, report, type Site } from "./outcome"
import { musicReads, pageConfig, publicReads } from "./public-reads"

const { values } = parseArgs({ options: { json: { type: "string" } } })

const files: Files[] = []
for (const agent of Object.keys(agents) as Agent[]) for (const site of ["YouTube", "YouTube Music"] satisfies Site[]) files.push(await fetchFiles(agent, site, browserFetch(agent)))

const get = browserFetch("Chrome")
const page = (site: Site) => files.map(entry => (entry.site === site && entry.files.page.kind === "read" ? entry.files.page.text : undefined)).find(text => text !== undefined)
const [www, music] = [page("YouTube"), page("YouTube Music")]
const reads = [...(www ? await publicReads(www, get) : []), ...(music ? await musicReads(music, get) : [])]

const notes = files.flatMap(({ agent, site, files: { page } }) => {
  if (page.kind !== "read") return []
  const known = pageConfig(page.text).EXPERIMENT_FLAGS as Record<string, unknown> | undefined
  return flags.map(flag => `${site} serves ${agent} the experiment flag ${flag} as ${JSON.stringify(known?.[flag]) ?? "absent"}`)
})

await finish(report("static", [...judgeFiles(files, Object.values(feature)), ...needles.map(needle => judgeNeedle(needle, files)), ...reads], notes), values.json)
