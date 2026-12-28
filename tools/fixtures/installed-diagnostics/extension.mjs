import assert from "node:assert/strict"
import { once } from "node:events"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { chromium, firefox } from "playwright"

/** Runs in the installed extension's onboarding tab: writes these settings and agrees to these features. Only the disposable profile sees them. */
export async function configure(data, selected, scripts) {
  const api = globalThis.browser ?? chrome
  const build = api.runtime.getManifest().version + "-production"
  const send = (kind, payload) => api.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind, payload })
  const ready = await send("ui.heldAgree", { action: "read" })
  if (ready?.result?.kind !== "not-held") throw Error("Profile not ready")
  await api.storage.local.set({ "doc:settings": { v: 1, gen: "seed", by: "fixture", at: 1, data } })
  // The disclosure's version differs between release lines, and the background accepts only its own.
  let outcome
  for (const displayedVersion of [2, 1]) {
    outcome = (await send("ui.change", { change: { kind: "first-run-agree", displayedVersion, selected, syncOn: false, attempt: 1 } }))?.result?.outcome
    if (outcome?.kind === "agreed") break
  }
  if (outcome?.kind !== "agreed") throw Error("Agreement failed: " + JSON.stringify(outcome))
  for (let i = 0; i < 100; i++) {
    if ((await api.scripting.getRegisteredContentScripts()).length === scripts) return
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  throw Error("Registration failed")
}

/** Finds a button by its words or a link by its address, waits until it can be used and presses it. */
export async function press({ button, href }) {
  for (let i = 0; i < 160; i++) {
    const found = href ? document.querySelector(`a[href="${href}"]`) : [...document.querySelectorAll("button:enabled")].find(node => node.textContent.trim().startsWith(button))
    if (found?.getClientRects().length && found.getAttribute("aria-disabled") !== "true") return found.click()
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw Error("Missing " + (button ?? href))
}

/** Opens an extension page in a tab, in this window when one is given. */
async function openTab(file, windowId) {
  const api = globalThis.browser ?? chrome
  return (await api.tabs.create({ url: api.runtime.getURL(file), active: true, ...(windowId === undefined ? {} : { windowId }) })).id
}

/** Opens the toolbar popup over this window. A popup page in a tab isn't one, and the background refuses it. */
async function openPopup(windowId) {
  const api = globalThis.browser ?? chrome
  await api.windows.update(windowId, { focused: true })
  await api.action.openPopup({ windowId })
}

/** Turns on "Allow in Incognito" as a user does on Chromium's own extensions page. That restarts the extension and closes its pages. */
async function allowPrivateWindows(context, first) {
  const onboarding = first.url()
  const page = await context.newPage()
  await page.goto("chrome://extensions")
  const restarted = first.waitForEvent("close", { timeout: 8000 })
  await page.evaluate(async extensionId => {
    // Without developer mode Chromium keeps a restarted unpacked extension off.
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, incognitoAccess: true })
  }, new URL(onboarding).hostname)
  await restarted
  // The extension answers again shortly after its pages closed.
  for (let i = 0; i < 40; i++) {
    if (
      await page.goto(onboarding).then(
        () => true,
        () => false
      )
    )
      return page
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error("The extension didn't restart")
}

async function chromiumExtension(context, page) {
  // Chromium refuses a grant for one extension origin.
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  const handle = page => ({
    call: (fn, ...args) => page.evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`),
    open: file => page.goto(new URL(file, page.url()).href),
    close: () => page.close()
  })
  const first = handle(page)
  async function find(session, url) {
    for (let i = 0; i < 50; i++) {
      const target = (await session.send("Target.getTargets")).targetInfos.find(info => info.url === url)
      if (target) return target.targetId
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw Error("Missing " + url)
  }
  async function attach(session, targetId) {
    const { sessionId } = await session.send("Target.attachToTarget", { targetId, flatten: false })
    const waiting = new Map()
    session.on("Target.receivedMessageFromTarget", ({ message }) => {
      const { id, result } = JSON.parse(message)
      waiting.get(id)?.(result)
      waiting.delete(id)
    })
    let id = 0
    return async (method, params) => {
      const reply = new Promise((resolve, reject) => {
        waiting.set(++id, resolve)
        setTimeout(() => reject(Error("The page closed")), 20000).unref()
      })
      await session.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) })
      return reply
    }
  }
  const call =
    send =>
    async (fn, ...args) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(${fn.toString()})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true })
      assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description)
      return result.value
    }
  return {
    ...first,
    /** A page of a private window, which Playwright doesn't list. It takes real keys, with Alt held, and real clicks. */
    privatePage: async url => {
      const session = await context.browser().newBrowserCDPSession()
      const send = await attach(session, await find(session, url))
      return {
        call: call(send),
        async press({ code, char }) {
          const facts = { code, key: char, modifiers: 1, windowsVirtualKeyCode: char.toUpperCase().charCodeAt(0) }
          await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...facts })
          await send("Input.dispatchKeyEvent", { type: "keyUp", ...facts, modifiers: 0 })
        },
        async click(x, y) {
          for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 })
        }
      }
    },
    tab: async (file, windowId) => {
      const address = new URL(file, page.url()).href
      const opened = context.waitForEvent("page", { predicate: tab => tab.waitForURL(address).then(() => true) })
      const id = await first.call(openTab, "/" + file, windowId)
      return { ...handle(await opened), id }
    },
    /** Playwright doesn't list the popup, so its messages go through the browser's own session. */
    popup: async windowId => {
      const session = await context.browser().newBrowserCDPSession()
      await first.call(openPopup, windowId)
      const url = new URL("/popup.html", page.url()).href
      const target = await find(session, url)
      const send = await attach(session, target)
      return {
        call: call(send),
        close: async () => {
          // A popup closes by itself once a new tab takes the focus.
          await session.send("Target.closeTarget", { targetId: target }).catch(() => {})
          await session.detach()
        }
      }
    },
    addresses: async () => context.pages().map(tab => tab.url()),
    close: async () => {}
  }
}

/** Whether the extension's background answers this page. */
async function answersPage() {
  if (typeof browser === "undefined") return false
  const build = browser.runtime.getManifest().version + "-production"
  const reply = await browser.runtime.sendMessage({ v: 1, build, id: crypto.randomUUID(), kind: "ui.heldAgree", payload: { action: "read" } }).catch(() => null)
  return Boolean(reply?.result)
}

/** Runs in a Firefox window's own page. WebDriver BiDi can't name a popup, so the code goes into it as a frame script. */
async function inPopup(source, limit) {
  const popup = document.querySelector("browser.webextension-popup-browser")
  if (!popup?.currentURI.spec.endsWith("/popup.html")) return JSON.stringify({ missing: true })
  if (source === null) {
    popup.closest("panel").hidePopup()
    return JSON.stringify({})
  }
  const name = "fixture:" + Math.random()
  const answer = new Promise(resolve => {
    popup.messageManager.addMessageListener(name, function heard({ data }) {
      popup.messageManager.removeMessageListener(name, heard)
      resolve(data)
    })
    if (limit) setTimeout(() => resolve(JSON.stringify({ missing: true })), limit)
  })
  const script = `(async () => {
    let reply
    try {
      const box = new Cu.Sandbox(content, { sandboxPrototype: content, wantXrays: false })
      reply = { value: await Cu.evalInSandbox(${JSON.stringify(source)}, box) }
    } catch (error) {
      reply = { error: String(error) }
    }
    sendAsyncMessage(${JSON.stringify(name)}, JSON.stringify(reply))
  })()`
  popup.messageManager.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false)
  return answer
}

async function firefoxExtension(profile, path, { privateWindows, anyCertificate }) {
  const { ws_port: port } = JSON.parse(await readFile(join(profile, "WebDriverBiDiServer.json"), "utf8"))
  const socket = new WebSocket("ws://127.0.0.1:" + port + "/session")
  let id = 0
  let last = Promise.resolve()
  async function exchange(method, params) {
    socket.send(JSON.stringify({ id: ++id, method, params }))
    const [event] = await once(socket, "message", { signal: AbortSignal.timeout(60000) })
    const reply = JSON.parse(event.data)
    assert.equal(reply.id, id)
    assert.equal(reply.type, "success", method + ": " + reply.message)
    return reply.result
  }
  // One command at a time, because each takes the next message as its reply.
  function command(method, params) {
    const reply = last.then(() => exchange(method, params))
    last = reply.catch(() => {})
    return reply
  }
  await once(socket, "open", { signal: AbortSignal.timeout(10000) })
  await command("session.new", { capabilities: anyCertificate ? { alwaysMatch: { acceptInsecureCerts: true } } : {} })
  const add = () => command("webExtension.install", { extensionData: { type: "path", path }, ...(privateWindows ? { "moz:allowPrivateBrowsing": true } : {}) })
  let { extension } = await add()
  const contexts = async () => (await command("browsingContext.getTree", {})).contexts
  async function find(file, known = []) {
    for (let i = 0; i < 80; i++) {
      const found = (await contexts()).find(entry => !known.includes(entry.context) && entry.url.startsWith("moz-extension:") && entry.url.endsWith("/" + file))
      if (found) return found.context
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw Error("Missing Firefox tab " + file)
  }
  function handle(context) {
    const evaluate = async expression => {
      // Clicks and the clipboard need the activation a person's click would bring.
      const reply = await command("script.evaluate", { expression, target: { context }, awaitPromise: true, userActivation: true })
      assert.equal(reply.type, "success", reply.exceptionDetails?.text)
      return reply.result.value === undefined ? undefined : JSON.parse(reply.result.value)
    }
    return {
      call: (fn, ...args) => evaluate(`Promise.resolve((${fn.toString()})(...${JSON.stringify(args)})).then(value => JSON.stringify(value))`),
      open: async file => {
        await evaluate(`location.assign(${JSON.stringify("/" + file)})`)
        await find(file)
      },
      close: () => command("browsingContext.close", { context })
    }
  }
  let context = await find("onboarding.html").catch(error => error)
  // To let the extension into private windows, Firefox restarts it right after the install. On a busy machine that can come before it opened its first page, which then never opens. Install it afresh.
  for (let i = 0; i < 3 && privateWindows && context instanceof Error; i++) {
    await command("webExtension.uninstall", { extension })
    ;({ extension } = await add())
    context = await find("onboarding.html").catch(error => error)
  }
  if (context instanceof Error) throw context
  const first = handle(context)
  if (privateWindows) {
    // Firefox restarts the extension to let it into private windows. A page that opened before the restart was over never reaches the extension.
    let answers = false
    for (let i = 0; i < 40 && !answers; i++) {
      await new Promise(resolve => setTimeout(resolve, 250))
      await command("browsingContext.reload", { context, wait: "complete" })
      answers = await first.call(answersPage)
    }
    assert.ok(answers, "the extension answers after its restart")
  }
  return {
    ...first,
    tab: async (file, windowId) => {
      const known = (await contexts()).map(entry => entry.context)
      const id = await first.call(openTab, "/" + file, windowId)
      return { ...handle(await find(file, known)), id }
    },
    popup: async windowId => {
      await first.call(openPopup, windowId)
      const { contexts: windows } = await command("browsingContext.getTree", { "moz:scope": "chrome", maxDepth: 0 })
      const reach = async (source, limit = 0) => {
        for (const { context } of windows) {
          const { result } = await command("script.evaluate", { target: { context }, awaitPromise: true, expression: `(${inPopup.toString()})(${JSON.stringify(source)}, ${limit})` })
          const reply = JSON.parse(result.value)
          if (!reply.missing) return reply
        }
      }
      // Firefox replaces the popup's page while it loads, and a script sent to the first one never answers.
      let loaded = false
      for (let i = 0; i < 50 && !loaded; i++) {
        loaded = (await reach("document.readyState", 2000))?.value === "complete"
        if (!loaded) await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.ok(loaded, "the popup opened")
      return {
        call: async (fn, ...args) => {
          const reply = await reach(`(${fn.toString()})(...${JSON.stringify(args)})`)
          assert.ok(reply, "the popup is open")
          assert.equal(reply.error, undefined)
          return reply.value
        },
        close: () => reach(null)
      }
    },
    privatePage: async url => {
      const { context } = (await contexts()).find(tab => tab.url === url)
      return {
        call: handle(context).call,
        press: ({ char }) =>
          command("input.performActions", {
            context,
            actions: [
              {
                type: "key",
                id: "keys",
                actions: [
                  { type: "keyDown", value: "\uE00A" },
                  { type: "keyDown", value: char },
                  { type: "keyUp", value: char },
                  { type: "keyUp", value: "\uE00A" }
                ]
              }
            ]
          }),
        click: (x, y) =>
          command("input.performActions", {
            context,
            actions: [
              {
                type: "pointer",
                id: "mouse",
                actions: [
                  { type: "pointerMove", x: Math.round(x), y: Math.round(y) },
                  { type: "pointerDown", button: 0 },
                  { type: "pointerUp", button: 0 }
                ]
              }
            ]
          })
      }
    },
    addresses: async () => (await contexts()).map(tab => tab.url),
    close: async () => socket.close()
  }
}

/**
 * Installs a copy of the built extension in a disposable profile. `route` answers every web request, and `hosts` are the addresses Firefox may look up.
 * With `proxy`, a port on this machine, every request goes there instead, and the browser accepts its certificate.
 * `prelude` runs in the background before the built script, which stays as it is.
 */
export async function install(engine, { build = ".output", hosts = [], route, proxy, prelude, privateWindows = false }) {
  // Chromium needs room for its socket filename under the profile path.
  const temp = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "installed-"))
  let context, extension
  const close = async () => {
    await extension?.close()
    await context?.close()
    await rm(temp, { recursive: true, force: true })
  }
  try {
    const path = join(temp, "extension")
    const profile = join(temp, "profile")
    await cp(resolve(build, (engine === firefox ? "firefox" : "chrome") + "-mv3"), path, { recursive: true })
    const file = join(path, "manifest.json")
    const manifest = JSON.parse(await readFile(file))
    // Pregrant only the declared Music origin. Headless browsers cannot accept the optional permission prompt.
    assert.deepEqual(manifest.optional_host_permissions, ["https://music.youtube.com/*"])
    manifest.host_permissions.push(...manifest.optional_host_permissions)
    delete manifest.optional_host_permissions
    if (prelude) {
      await writeFile(join(path, "prelude.js"), `(${prelude.toString()})(globalThis.browser ?? chrome)`)
      const { background } = manifest
      if (background.scripts) background.scripts.unshift("prelude.js")
      else {
        await writeFile(join(path, "worker.js"), `importScripts("prelude.js", ${JSON.stringify(background.service_worker)})`)
        background.service_worker = "worker.js"
      }
    }
    await writeFile(file, JSON.stringify(manifest))
    const proxied = proxy && {
      "network.proxy.type": 1,
      "network.proxy.ssl": "127.0.0.1",
      "network.proxy.ssl_port": proxy,
      "network.proxy.http": "127.0.0.1",
      "network.proxy.http_port": proxy,
      // Playwright's build knows that YouTube is always secure, and would refuse this certificate for it.
      "network.stricttransportsecurity.preloadlist": false,
      "security.cert_pinning.enforcement_level": 0
    }
    if (engine === firefox) {
      context = await firefox.launchPersistentContext(profile, {
        headless: true,
        args: ["--remote-debugging-port=0"],
        env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" },
        firefoxUserPrefs: { "network.dns.localDomains": hosts.join(","), "dom.events.testing.asyncClipboard": true, ...proxied },
        ignoreHTTPSErrors: Boolean(proxy)
      })
      if (route) await context.route(/^https?:/, route)
      extension = await firefoxExtension(profile, path, { privateWindows, anyCertificate: Boolean(proxy) })
    } else {
      context = await chromium.launchPersistentContext(profile, {
        channel: "chromium",
        env: { ...process.env, TMPDIR: temp },
        headless: true,
        args: [
          "--disable-extensions-except=" + path,
          "--load-extension=" + path,
          ...(proxy ? [`--proxy-server=http://127.0.0.1:${proxy}`, "--ignore-certificate-errors"] : ["--host-resolver-rules=MAP * ~NOTFOUND"])
        ]
      })
      if (route) await context.route(/^https?:/, route)
      const page = context.pages().find(p => p.url().endsWith("/onboarding.html")) ?? (await context.waitForEvent("page", { timeout: 8000 }))
      await page.waitForURL("**/onboarding.html", { timeout: 5000 })
      extension = await chromiumExtension(context, privateWindows ? await allowPrivateWindows(context, page) : page)
    }
    return { context, extension, version: manifest.version, close }
  } catch (error) {
    await close()
    throw error
  }
}
