// Reads every runnable mutation control under tools/fixtures into one shape. A control breaks code on purpose:
// it replaces an anchor in a source file, or applies a patch, and a named test must then fail.
// tests/guards/fixture-controls.test.ts checks that each anchor still occurs as often as its record says and that
// each patch still applies, so a refactor can't leave a control pointing at code that is gone.
import { readFileSync } from "node:fs"
import { join } from "node:path"

export const fixtures = "tools/fixtures"

// count is how often the anchor occurs in path. A control with a line replaces that one line, which must equal before.
export type Anchor = { readonly path: string; readonly before: string; readonly after: string; readonly count: number; readonly line?: number }
export type Control = { readonly inventory: string; readonly id: string; readonly anchors: readonly Anchor[]; readonly patch?: string }

type Row = Record<string, any>
type Reader = (data: any, fixture: string) => readonly Omit<Control, "inventory">[]

const rows = (data: any): Row[] => (Array.isArray(data) ? data : data.controls)
const fromFixture = (fixture: string, patch: string) => (patch.startsWith(`${fixtures}/`) ? patch : join(fixtures, fixture, patch))
const anchor = (path: string, before: string, after: string, count = 1, line?: number): Anchor => ({ path, before, after, count, ...(line === undefined ? {} : { line }) })

// Readers shared by several inventories, named by the fields their rows carry.
const pathBefore: Reader = data => rows(data).map(row => ({ id: row.id ?? row.name, anchors: [anchor(row.path, row.before, row.after)] }))
const pathEdits: Reader = data => rows(data).map(row => ({ id: row.id ?? row.name, anchors: row.edits.map((edit: Row) => anchor(row.path, edit.before, edit.after)) }))
const editPaths: Reader = data =>
  rows(data).map(row => ({ id: row.id ?? row.name, anchors: row.edits.map((edit: Row) => anchor(edit.path, edit.before ?? edit.old, edit.after ?? edit.new, edit.count)) }))
const replacements: Reader = data => rows(data).map(row => ({ id: row.id ?? row.name, anchors: row.replacements.map((edit: Row) => anchor(row.file ?? row.path, edit.before, edit.after)) }))
const targetPatch: Reader = (data, fixture) =>
  rows(data).map(row => ({ id: row.id, anchors: row.anchors.map((edit: Row) => anchor(row.target, edit.before, edit.after)), patch: fromFixture(fixture, row.patch) }))
// The relocated copies keep their original's patch bytes. Their hunk anchors may repeat, so the patch is what is checked.
const patchOnly: Reader = (data, fixture) => rows(data).map(row => ({ id: row.id, anchors: [], patch: fromFixture(fixture, row.patch) }))

// Every runnable inventory, by its path under tools/fixtures.
export const readers: Readonly<Record<string, Reader>> = {
  "clear-all/controls.json": data => rows(data).map(row => ({ id: row.id, anchors: row.anchors.map((edit: Row) => anchor(row.source, edit.text, "", edit.occurrences)), patch: row.patch })),
  "extlink/controls.json": pathBefore,
  "feature-registry/controls.json": pathBefore,
  "feature-switches/controls.json": targetPatch,
  "first-run-backend/qualification-controls.json": data => rows(data).map(row => ({ id: row.name, anchors: [anchor(row.path, row.before, row.after, row.replaceCount)] })),
  "gateway-playlists/controls.json": editPaths,
  "gateway-www-queue/controls.json": data => [...data.negatives, ...data.controls].map((row: Row) => ({ id: row.id, anchors: [anchor(row.file, row.original, row.mutant, 1, row.line)] })),
  "items-www/controls.json": pathEdits,
  "key-settings/controls.json": targetPatch,
  "key-settings/relocated-feature-controls.json": patchOnly,
  "key-settings/relocated-inherited-controls.json": patchOnly,
  "monitor/controls.json": editPaths,
  "music-ad-transport/final-controls.json": pathEdits,
  "owner-key-clear-reconciliation/controls.json": data => rows(data).map(row => ({ id: row.id, anchors: [anchor(row.target, row.anchorText, "")], patch: row.patch })),
  "owner-services-reconciliation/controls.json": data => rows(data).map(row => ({ id: row.id, anchors: [], patch: row.patch })),
  "playlists-cache/controls.json": data => rows(data).map(row => ({ id: row.id, anchors: [anchor(row.path, row.find, row.replace, row.count)] })),
  "pointer-keys/controls.json": pathEdits,
  "settings-file-owner/controls.json": replacements,
  "settings-file/controls.json": replacements,
  "settings-import-execution/controls.json": data => rows(data).map(row => ({ id: row.id, anchors: [anchor(row.path, row.anchor, "", row.anchorOccurrences)], patch: row.patch })),
  "settings-import-plan/controls.json": data => rows(data).map(row => ({ id: row.id, anchors: [anchor(row.path, row.mutation.before, row.mutation.after, row.mutation.requiredOccurrences)] })),
  "shared-options/controls.json": targetPatch,
  "site-card-menu/controls.json": pathEdits,
  "site-core-lifecycle/controls.json": pathEdits,
  "site-queue-button/mutations.json": data => data.mutations.map((row: Row) => ({ id: row.id, anchors: [anchor(row.file, row.anchor, row.replacement)] })),
  "site-toaster/controls.json": data => rows(data).map(row => ({ id: row.id, anchors: [anchor(row.path, row.old, row.new, row.occurrences)], patch: row.patch })),
  "starting-owner/controls.json": editPaths,
  "tab-projection/controls.json": editPaths,
  "tab-view/controls.json": editPaths,
  "tabs/controls.json": pathBefore,
  "ui-playlist-progressive/controls.json": replacements,
  "ui-read-playlist-bridge/controls.json": replacements,
  "view-publication/controls.json": data =>
    rows(data).map(row => ({ id: row.id, anchors: row.edits.map((edit: Row) => anchor(edit.path, edit.old, edit.new)), patch: join(fixtures, "view-publication/controls", `${row.id}.patch`) }))
}

// Files under tools/fixtures that look like controls but are records of the past or not mutations. A path ending
// in / covers a whole folder. The guard reads none of them, and fails when one is gone.
export const history: Readonly<Record<string, string>> = {
  "clear-all/inherited-control-anchors.json": "Records where inherited anchors sat in a past tree.",
  "clear-all/proposals/": "Holds an unapplied runner proposal, not a mutation.",
  "gather-controller/controls.json": "Names type-negative directives and positive symbols, with no source anchor to break.",
  "gather-controller/completion-controls.json": "Names type-negative directives and positive symbols, with no source anchor to break.",
  "items-music/controls.json": "Frozen inventory. music-ad-transport/final-controls.json rebinds its controls to current source.",
  "items-music/inherited-controls.json": "Frozen inventory. music-ad-transport/final-controls.json rebinds its controls to current source.",
  "key-settings/negatives/": "Type negatives, which the fixture's negatives gate runs.",
  "key-settings/relocated/feature-negatives/": "Relocated type negatives, which the fixture's negatives gate runs.",
  "owner-key-clear-reconciliation/inherited-control-reanchors.json": "Records a past reanchoring of inherited controls.",
  "owner-key-clear-reconciliation/inherited-control-relocations.json": "Records a past relocation of inherited controls.",
  "owner-key-clear-reconciliation/relocated-controls/": "Patches of a past relocation. controls.json and controls/ hold the live controls.",
  "owner-key-clear-reconciliation/proposals/": "Holds unapplied proposals, not mutations.",
  "picker-ui/defect-controls.json": "Describes each mutation in prose, with no machine-readable anchor.",
  "picker-ui/negatives/": "Type negatives, which the fixture's negatives gate runs.",
  "site-queue-button/controls.json": "Lists positive type-control lines, not mutations.",
  "site-toaster/negatives/": "Type negatives, which the fixture's negatives gate runs.",
  "ui-owner-reconciliation/protected-repairs.patch": "A repair the source already carries, kept as a record."
}

export function readControls(repo: string): Control[] {
  return Object.entries(readers).flatMap(([name, read]) => {
    const fixture = name.slice(0, name.indexOf("/"))
    const inventory = join(fixtures, name)
    return read(JSON.parse(readFileSync(join(repo, inventory), "utf8")), fixture).map(control => ({ inventory, ...control }))
  })
}
