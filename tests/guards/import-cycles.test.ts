import { describe, expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { readAliases, readSources, type Source } from "./checker"
import { formatCycle, importCycles, runtimeImportGraph } from "./import-cycles"

const root = fileURLToPath(new URL("../../", import.meta.url))
const aliases = { "@/*": ["./src/*"] }
const cycles = (sources: Source[]) => importCycles(runtimeImportGraph(sources, aliases))

test("no runtime import cycle reaches src/background/store", () => {
  const store = importCycles(runtimeImportGraph(readSources(root), readAliases(root))).filter(cycle => cycle.some(file => file.startsWith("src/background/store/")))
  expect(store.map(formatCycle)).toEqual([])
})

describe("runtime import cycles", () => {
  test("type-only imports and exports add no edge", () => {
    expect(
      cycles([
        { file: "src/a.ts", text: 'import type { B } from "./b"\nexport const a = 1' },
        { file: "src/b.ts", text: 'import { type A } from "./a"\nexport type { C } from "./c"\nexport const b = 1' },
        { file: "src/c.ts", text: 'export { type B } from "./b"\ntype Lazy = import("./a").A\nexport type C = 1' }
      ])
    ).toEqual([])
  })

  test("value imports, re-exports, side-effect imports, dynamic imports and aliases close a cycle", () => {
    expect(
      cycles([
        { file: "src/a.ts", text: 'import { b, type B } from "./b"' },
        { file: "src/b.ts", text: 'export { c } from "./c/index"' },
        { file: "src/c/index.ts", text: 'import "../d.svelte"' },
        { file: "src/d.svelte.ts", text: 'const later = () => import("@/e")' },
        { file: "src/e.ts", text: 'import a from "./a"' },
        { file: "src/f.ts", text: 'import { a } from "./a"' }
      ])
    ).toEqual([["src/a.ts", "src/b.ts", "src/c/index.ts", "src/d.svelte.ts", "src/e.ts"]])
  })

  test("each strongly connected component is reported once, largest first", () => {
    expect(
      cycles([
        { file: "src/a.ts", text: 'import "./b"' },
        { file: "src/b.ts", text: 'import "./a"' },
        { file: "src/x.ts", text: 'import "./y"' },
        { file: "src/y.ts", text: 'import "./z"' },
        { file: "src/z.ts", text: 'import "./x"\nimport "./a"' }
      ])
    ).toEqual([
      ["src/x.ts", "src/y.ts", "src/z.ts"],
      ["src/a.ts", "src/b.ts"]
    ])
  })
})
