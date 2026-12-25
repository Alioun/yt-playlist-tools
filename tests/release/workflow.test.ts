import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"

type Job = { if: string; needs: string[]; steps: { if?: string; run?: string }[] }
const workflow = readFileSync(".github/workflows/release.yml", "utf8")
const { jobs } = Bun.YAML.parse(workflow) as { jobs: Record<string, Job> }
const gate = {
  "github.event_name": "push",
  "github.ref": "refs/heads/main",
  "needs.meta.outputs.release": "true",
  "needs.meta.outputs.channel": "stable",
  "needs.meta.outputs.cws": "true",
  "needs.check-reviewer-login.result": "success",
  "needs.build.result": "success",
  "needs.rebuild.result": "success",
  "vars.PUBLISH_AMO": "true",
  "vars.PUBLISH_CWS": "false"
}

// Only the comparisons used by these jobs. Reject new syntax instead of guessing its meaning.
function enabled(condition: string, context: Record<string, string>) {
  return condition
    .replace(/^\$\{\{ | \}\}$/g, "")
    .split(" || ")
    .some(group =>
      group.split(" && ").every(term => {
        if (term === "!cancelled()") return true
        if (term === "false") return false
        const match = /^([\w.-]+) (==|!=) '([^']+)'$/.exec(term)
        if (!match || !(match[1]! in context)) throw new Error(`Unhandled release condition: ${term}`)
        return (context[match[1]!] === match[3]) === (match[2] === "==")
      })
    )
}

test("rehearsal has no release, store or site writes", () => {
  const dispatch = { ...gate, "github.event_name": "workflow_dispatch", "needs.meta.outputs.release": "false" }
  expect(enabled(jobs.build!.if, dispatch)).toBe(true)
  expect(jobs.rebuild!.needs).toContain("build")
  expect(Object.keys(jobs).sort()).toEqual(["build", "check-reviewer-login", "fill-reviewer-notes", "github-release", "inspect-amo", "meta", "rebuild", "submit-amo", "verify-amo"])
  expect(workflow).not.toMatch(/cws-submit|wxt submit|deploy-pages|workflow run|--clobber|--draft=false|zip:beta/)
  for (const id of ["inspect-amo", "github-release", "submit-amo", "verify-amo"]) {
    expect(enabled(jobs[id]!.if, gate)).toBe(true)
    for (const overrides of [
      dispatch,
      { "github.ref": "refs/heads/dev" },
      { "needs.meta.outputs.release": "false" },
      { "vars.PUBLISH_AMO": "false" },
      { "vars.PUBLISH_CWS": "true" },
      { "vars.PUBLISH_CWS": "" }
    ]) {
      expect(enabled(jobs[id]!.if, { ...gate, ...overrides })).toBe(false)
    }
  }
})

test("skipped and failed reviewer checks block the draft and listed upload", () => {
  const inspect = jobs["inspect-amo"]!
  const stop = inspect.steps[0]!
  expect(stop.run).toContain("exit 1")
  expect(inspect.needs).toEqual(expect.arrayContaining(["check-reviewer-login", "rebuild"]))
  expect(jobs["github-release"]!.needs).toContain("inspect-amo")
  expect(jobs["submit-amo"]!.needs).toContain("github-release")
  expect(jobs["verify-amo"]!.needs).toContain("fill-reviewer-notes")
  expect(enabled(stop.if!, gate)).toBe(false)
  for (const result of ["skipped", "failure", "cancelled"]) {
    const context = { ...gate, "needs.check-reviewer-login.result": result }
    expect(enabled(stop.if!, context)).toBe(true)
    expect(enabled(jobs["submit-amo"]!.if, context)).toBe(false)
  }
})
