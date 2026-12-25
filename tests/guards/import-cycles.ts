import { fileURLToPath } from "node:url"
import ts from "typescript6"
import { moduleTargets, readAliases, readSources, scriptText, type Aliases, type Source } from "./checker"

export type ImportGraph = ReadonlyMap<string, readonly string[]>

const resolutions = ["", ".ts", "/index.ts"]

function runtimeSpecifiers(source: Source): string[] {
  const file = ts.createSourceFile(source.file, scriptText(source), ts.ScriptTarget.Latest, true, source.file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const specifiers: string[] = []
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      const typeOnly =
        clause !== undefined &&
        (clause.isTypeOnly || (!clause.name && bindings !== undefined && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every(element => element.isTypeOnly)))
      if (!typeOnly) specifiers.push(node.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause
      const typeOnly = node.isTypeOnly || (clause !== undefined && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every(element => element.isTypeOnly))
      if (!typeOnly) specifiers.push(node.moduleSpecifier.text)
    } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) {
      specifiers.push(node.moduleReference.expression.text)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
      specifiers.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return specifiers
}

export function runtimeImportGraph(sources: readonly Source[], aliases: Aliases): ImportGraph {
  const files = new Set(sources.map(source => source.file))
  const graph = new Map<string, string[]>()
  for (const source of sources) {
    const targets = new Set<string>()
    for (const specifier of runtimeSpecifiers(source)) {
      for (const target of moduleTargets(source.file, specifier, aliases)) {
        const resolved = resolutions.map(ending => `${target}${ending}`).find(candidate => files.has(candidate))
        if (resolved) targets.add(resolved)
      }
    }
    graph.set(source.file, [...targets].sort())
  }
  return graph
}

// Tarjan's algorithm. Each component with more than one file, or a file that imports itself, is a cycle.
export function importCycles(graph: ImportGraph): string[][] {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const cycles: string[][] = []
  function connect(file: string) {
    index.set(file, index.size)
    low.set(file, index.get(file)!)
    stack.push(file)
    onStack.add(file)
    for (const target of graph.get(file) ?? []) {
      if (!index.has(target)) {
        connect(target)
        low.set(file, Math.min(low.get(file)!, low.get(target)!))
      } else if (onStack.has(target)) low.set(file, Math.min(low.get(file)!, index.get(target)!))
    }
    if (low.get(file) !== index.get(file)) return
    const component: string[] = []
    let member: string
    do {
      member = stack.pop()!
      onStack.delete(member)
      component.push(member)
    } while (member !== file)
    if (component.length > 1 || graph.get(file)?.includes(file)) cycles.push(component.sort())
  }
  for (const file of [...graph.keys()].sort()) if (!index.has(file)) connect(file)
  return cycles.sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!))
}

export function formatCycle(cycle: readonly string[]): string {
  return [`${cycle.length} files:`, ...cycle.map(file => `  ${file}`)].join("\n")
}

if (import.meta.main) {
  const root = fileURLToPath(new URL("../../", import.meta.url))
  const cycles = importCycles(runtimeImportGraph(readSources(root), readAliases(root)))
  console.log(cycles.length === 0 ? "No runtime import cycles under src/." : cycles.map(formatCycle).join("\n\n"))
}
