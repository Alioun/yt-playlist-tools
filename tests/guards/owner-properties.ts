// TypeScript 7's package has no compiler API, so this parser uses the TypeScript 6 alias.
import ts from "typescript6"
import { ownerModule, ownerProperties } from "../../build/owner-properties"
import type { Source } from "./checker"

const listed = new Set(ownerProperties)
const word = new RegExp(`\\b(?:${ownerProperties.join("|")})\\b`, "g")
// The coordinator, its state and the command records: the only objects whose properties the build renames.
const receiver = /^(?:owner|(?:owner\.)?(?:ownerState|ownerCommands\.\w+))$/

/**
 * The background build renames `ownerProperties`, so each name must stay on the owner's own objects. Another file
 * that names one could read or write it under its real name, and an owner object that went into storage or a
 * message would carry a renamed key.
 */
export function ownerPropertyFindings(sources: Source[]): string[] {
  const findings: string[] = []
  const owners = sources.filter(source => ownerModule.test(source.file))
  for (const source of sources) {
    if (ownerModule.test(source.file)) continue
    for (const name of new Set(source.text.match(word))) findings.push(`${source.file} names the owner property ${name}`)
  }
  for (const source of owners) {
    const file = ts.createSourceFile(source.file, source.text, ts.ScriptTarget.Latest, true)
    const report = (node: ts.Node, reason: string) => findings.push(`${source.file}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} ${reason}`)
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteralLike(node) && listed.has(node.text)) report(node, `spells ${node.text} as a string`)
      if (ts.isPropertyAccessExpression(node) && listed.has(node.name.text) && !receiver.test(node.expression.getText(file).replace(/\s/g, ""))) {
        report(node, `reads ${node.name.text} from ${node.expression.getText(file)}`)
      }
      if (ts.isObjectBindingPattern(node) && keys(node.elements).length && !(ts.isVariableDeclaration(node.parent) && node.parent.initializer?.getText(file) === "owner")) {
        report(node, `destructures ${keys(node.elements).join(", ")} from something other than owner`)
      }
      if (ts.isObjectLiteralExpression(node) && keys(node.properties).length && !ownerObject(node)) report(node, `builds an object with ${keys(node.properties).join(", ")}`)
      ts.forEachChild(node, visit)
    }
    visit(file)
  }
  for (const name of ownerProperties) {
    if (!owners.some(source => new RegExp(`\\b${name}\\b`).test(source.text))) findings.push(`no owner module uses ${name}; drop it from build/owner-properties.ts`)
  }
  return findings
}

function keys(members: ts.NodeArray<ts.ObjectLiteralElementLike | ts.BindingElement>): string[] {
  return members.flatMap(member => {
    const key = ts.isBindingElement(member) ? (member.propertyName ?? member.name) : member.name
    return key && ts.isIdentifier(key) && listed.has(key.text) ? [key.text] : []
  })
}

/** The `ownerState` initializer, or the object a `createOwner…` function returns. */
function ownerObject(node: ts.ObjectLiteralExpression): boolean {
  const parent = node.parent
  if (ts.isVariableDeclaration(parent)) return ts.isIdentifier(parent.name) && parent.name.text === "ownerState"
  if (!ts.isReturnStatement(parent)) return false
  const body = parent.parent
  return ts.isBlock(body) && ts.isFunctionDeclaration(body.parent) && (body.parent.name?.text ?? "").startsWith("createOwner")
}
