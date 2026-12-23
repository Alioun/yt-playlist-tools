import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import axe from "axe-core"
import { chromium, firefox } from "playwright"
import { unexpectedMotion } from "./motion.mjs"

async function scan() {
  const deadline = performance.now() + 5000
  while (!document.querySelector('[role="switch"]')?.getClientRects().length) {
    if (performance.now() > deadline) throw Error("No visible feature switch")
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  await document.fonts.ready
  const { violations } = await window.axe.run()
  return JSON.stringify(violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) })))
}

async function checkMotion(sample) {
  async function observe(expected) {
    const deadline = performance.now() + 5000
    let visibleSince
    while (performance.now() < deadline) {
      // Headless Chromium can throttle animation frames past the lifetime of the ring.
      await new Promise(resolve => setTimeout(resolve, 16))
      const problem = sample()
      if (problem) throw Error(problem)
      if (document.querySelector(expected)?.getClientRects().length) {
        visibleSince ??= performance.now()
        if (performance.now() - visibleSince >= 200) return
      } else visibleSince = undefined
    }
    throw Error("Missing " + expected)
  }
  if (location.pathname === "/popup.html") {
    document.querySelector('[role="switch"]').click()
    await observe("dialog[open] button")
    // A popup opened as a tab cannot submit consent. Seed only this disposable profile.
    document.querySelector("dialog[open]").close()
    const { runtime, storage } = globalThis.browser ?? chrome
    const send = runtime.sendMessage
    let release
    const hold = new Promise(resolve => {
      release = resolve
    })
    runtime.sendMessage = async function (message, ...args) {
      if (message.kind === "ui.accountInView") await hold
      return send.call(this, message, ...args)
    }
    try {
      await storage.local.set({ schema: 1, device: { id: "fixture", consent: { v: 1, at: 1 }, syncOn: false } })
      await observe('header [aria-label="Reading the account in this tab"]')
    } finally {
      runtime.sendMessage = send
      release()
    }
  } else if (location.pathname === "/options.html") {
    location.hash = "feature-auto-add"
    await observe("#feature-auto-add[data-ring]")
  } else {
    document.querySelector('[role="checkbox"]').click()
    await observe('[role="checkbox"][aria-checked="true"]')
  }
}

async function check(engine, visit, evaluate) {
  for (const file of ["onboarding.html", "options.html", "popup.html"]) {
    try {
      await visit(file)
      const violations = JSON.parse(await evaluate(`${axe.source}\n;(${scan.toString()})()`))
      for (const { id, nodes } of violations) {
        for (const { target, failureSummary } of nodes) console.error(engine, file, id, target, failureSummary)
      }
      if (violations.length) process.exitCode = 1
      else console.log("PASS", engine, file, "axe")
      await evaluate(`(${checkMotion.toString()})(${unexpectedMotion.toString()})`)
      console.log("PASS", engine, file, "reduced motion")
    } catch (error) {
      console.error("FAIL", engine, file, error)
      process.exitCode = 1
    }
  }
}

async function checkFirefox(profile, path) {
  const { ws_port: port } = JSON.parse(await readFile(join(profile, "WebDriverBiDiServer.json"), "utf8"))
  const socket = new WebSocket("ws://127.0.0.1:" + port + "/session")
  let id = 0
  async function command(method, params) {
    socket.send(JSON.stringify({ id: ++id, method, params }))
    const [event] = await once(socket, "message", { signal: AbortSignal.timeout(15000) })
    const reply = JSON.parse(event.data)
    assert.equal(reply.id, id)
    assert.equal(reply.type, "success", method + ": " + reply.message)
    return reply.result
  }
  try {
    await once(socket, "open", { signal: AbortSignal.timeout(10000) })
    await command("session.new", { capabilities: {} })
    await command("webExtension.install", { extensionData: { type: "path", path } })
    async function tab(file) {
      const deadline = performance.now() + 8000
      while (performance.now() < deadline) {
        const { contexts } = await command("browsingContext.getTree", {})
        const page = contexts.find(c => c.url.startsWith("moz-extension:") && c.url.endsWith("/" + file))
        if (page) return page
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      throw Error("Missing Firefox tab " + file)
    }
    const { context } = await tab("onboarding.html")
    async function evaluate(expression) {
      const reply = await command("script.evaluate", { expression, target: { context }, awaitPromise: true })
      assert.equal(reply.type, "success", reply.exceptionDetails?.text)
      return reply.result.value
    }
    await check(
      "firefox",
      async file => {
        if (file !== "onboarding.html") {
          await evaluate(`location.assign(${JSON.stringify(file)})`)
          await tab(file)
        }
      },
      evaluate
    )
  } finally {
    socket.close()
  }
}

async function run(engine) {
  const profile = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "accessibility-"))
  const path = resolve(".output", engine === firefox ? "firefox-mv3" : "chrome-mv3")
  let context
  try {
    context = await engine.launchPersistentContext(
      profile,
      engine === firefox
        ? { args: ["--remote-debugging-port=0"], reducedMotion: "reduce", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } }
        : { channel: "chromium", reducedMotion: "reduce", env: { ...process.env, TMPDIR: profile }, args: ["--disable-extensions-except=" + path, "--load-extension=" + path] }
    )
    context.setDefaultTimeout(10000)
    await context.route(/^https?:/, route => route.abort())
    console.log(engine.name(), context.browser()?.version(), "axe", axe.version)
    if (engine === firefox) await checkFirefox(profile, path)
    else {
      const page = context.pages().find(p => p.url().endsWith("/onboarding.html")) ?? (await context.waitForEvent("page"))
      await page.waitForURL("**/onboarding.html")
      await page.bringToFront()
      await check(
        "chromium",
        file => page.goto(new URL(file, page.url()).href),
        expression => page.evaluate(expression)
      )
    }
  } finally {
    await context?.close()
    await rm(profile, { recursive: true, force: true })
  }
}

for (const engine of [chromium, firefox]) {
  try {
    await run(engine)
  } catch (error) {
    console.error("FAIL", engine.name(), error)
    process.exitCode = 1
  }
}
