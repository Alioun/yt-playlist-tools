import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { createHash, createPublicKey } from "node:crypto"
import { once } from "node:events"
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:https"
import { connect } from "node:net"
import { tmpdir } from "node:os"
import { join, relative, sep } from "node:path"
import { promisify } from "node:util"
import { crc32 } from "node:zlib"
import { chromium, firefox } from "playwright"

const extensionId = "{cc70cd21-2cc6-444b-bd89-496909346091}"

/** Tries `read` until it returns something, for at most `ms`. */
export async function until(read, message, ms = 5000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await read()
    if (value) return value
    assert.ok(Date.now() < end, message)
    await new Promise(resolve => setTimeout(resolve, 40))
  }
}

/**
 * Runs in the background before the untouched background.js. It logs the browser calls recovery makes. A rule holds the
 * calls it names until the rule goes, drops them for good or rejects them. Rules and log live in their own database, so using them never wakes the background.
 */
function fault(api) {
  const opened = new Promise((resolve, reject) => {
    const request = indexedDB.open("fixture", 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore("rules", { keyPath: "id" })
      request.result.createObjectStore("log", { autoIncrement: true })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const inStore = async (name, mode, work) => {
    const store = (await opened).transaction(name, mode).objectStore(name)
    const request = work(store)
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  const channel = new BroadcastChannel("fixture")
  globalThis.fixtureStore = inStore
  globalThis.fixtureChannel = channel
  globalThis.api = api
  if (!globalThis.fixtureBackground) return
  const note = fact => void inStore("log", "readwrite", store => store.add({ at: Date.now(), ...fact }))
  // A changed rule arrives over the channel, which wakes nothing. Only a fresh background reads the kept ones.
  let rules
  const kept = inStore("rules", "readonly", store => store.getAll()).then(all => {
    rules ??= all
  })
  channel.onmessage = ({ data }) => {
    if (!data.rules) return
    rules = data.rules
    channel.postMessage({ taken: true })
  }
  const dropped = []
  const pass = async fact => {
    if (!rules) await kept
    for (let rule; (rule = rules.find(({ match }) => Object.entries(match).every(([key, value]) => fact[key] === value))); await new Promise(resolve => setTimeout(resolve, 25))) {
      if (rule.action === "reject") throw Error("Fixture rejected this call")
      // Firefox fails a request at once when nothing holds its reply any more, so a dropped one stays referenced.
      if (rule.action === "drop") await new Promise(resolve => dropped.push(resolve))
    }
  }
  note({ call: "start" })
  function wrap(owner, name, describe) {
    const native = owner[name].bind(owner)
    owner[name] = async (...args) => {
      const fact = { call: name, ...describe(...args) }
      note(fact)
      await pass(fact)
      return native(...args)
    }
  }
  const site = ([id]) => (id.startsWith("pp-music") ? "music" : "www")
  wrap(api.scripting, "getRegisteredContentScripts", () => ({}))
  wrap(api.scripting, "registerContentScripts", scripts => ({ site: site(scripts.map(script => script.id)) }))
  wrap(api.scripting, "updateContentScripts", scripts => ({ site: site(scripts.map(script => script.id)) }))
  wrap(api.scripting, "unregisterContentScripts", ({ ids }) => ({ site: site(ids) }))
  wrap(api.scripting, "executeScript", ({ target, files }) => ({ tab: target.tabId, file: files?.[0] ?? null }))
  wrap(api.tabs, "query", ({ url }) => ({ scan: Array.isArray(url) && url.length === 2 }))
  wrap(api.tabs, "sendMessage", (tab, message) => ({ tab, kind: message?.kind ?? null, site: message?.payload?.site ?? null }))
  const listen = api.runtime.onMessage.addListener.bind(api.runtime.onMessage)
  api.runtime.onMessage.addListener = listener =>
    listen((message, sender, send) => {
      const fact = {
        call: "message",
        kind: message?.kind ?? null,
        tab: sender.tab?.id ?? null,
        site: message?.payload?.site ?? null,
        recovery: message?.payload?.recovery === true,
        features: !!message?.payload?.features
      }
      note(fact)
      let answered = false
      const kept = listener(message, sender, value => {
        answered = true
        note({ call: "reply", to: fact.kind, tab: fact.tab, empty: (value?.result ?? null) === null })
        void pass(fact).then(
          () => {
            note({ call: "answer", to: fact.kind, tab: fact.tab, result: value?.result?.kind ?? null })
            send(value)
          },
          () => {}
        )
      })
      return kept || answered
    })
}

/** Runs beside the site scripts. It counts feature starts, can fail a first start, and answers the page's key question. */
function observe() {
  const starts = {}
  let state = globalThis.__pp
  const seen = value => {
    if (value === null || typeof value !== "object" || Object.getOwnPropertyDescriptor(value, "core")?.set) return value
    let core = value.core
    Object.defineProperty(value, "core", {
      configurable: true,
      enumerable: true,
      get: () => core,
      set(next) {
        core = next
        const define = next.define
        next.define = definition =>
          define({
            id: definition.id,
            start(context) {
              starts[definition.id] = (starts[definition.id] ?? 0) + 1
              if (starts[definition.id] === 1 && document.documentElement.dataset.failFirst === definition.id) throw Error("Fixture failed this start")
              return definition.start(context)
            }
          })
      }
    })
    return value
  }
  Object.defineProperty(globalThis, "__pp", {
    configurable: true,
    enumerable: true,
    get: () => state,
    set: value => {
      state = seen(value)
    }
  })
  globalThis.fixtureStarts = starts
  document.addEventListener("fixture:sample", () => {
    const core = globalThis.__pp?.core
    const view = core?.link.view
    if (!view || core.disposed || !core.link.confirmed || core.page.state.kind !== "ready") return
    const picker = view.features.find(feature => feature.id === (view.site === "music" ? "music-keys" : "shortcuts"))?.options
    const binding = view.site === "music" ? picker?.keys.picker : picker?.picker
    if (binding?.code === "KeyP" && binding.alt && !core.keys.missing(view)) document.dispatchEvent(new Event("fixture:key-bound"))
  })
}

async function serve(html, log, cache) {
  const folder = await mkdtemp(join(tmpdir(), "recovery-cert-"))
  const [key, cert] = ["key", "cert"].map(name => join(folder, name))
  await promisify(execFile)("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "2",
    "-subj",
    "/CN=www.youtube.com",
    "-addext",
    "subjectAltName=DNS:www.youtube.com,DNS:music.youtube.com",
    "-keyout",
    key,
    "-out",
    cert
  ])
  const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (request, response) => {
    const url = "https://" + request.headers.host + request.url
    if (!request.url.startsWith("/watch?")) return response.writeHead(204).end()
    log.push(url)
    // A restored tab has to ask here again, or its document isn't counted.
    response.writeHead(200, { "content-type": "text/html", "cache-control": cache ? "no-cache" : "no-store" }).end(html)
  })
  await rm(folder, { recursive: true, force: true })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return server
}

/** Marionette takes one command at a time, so calls wait in line. */
async function marionette(profile) {
  const port = await until(() => readFile(join(profile, "MarionetteActivePort"), "utf8").catch(() => null), "Marionette didn't start", 15000)
  const socket = connect(Number(port), "127.0.0.1")
  let buffer = Buffer.alloc(0)
  const waiting = []
  socket.on("data", chunk => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      const colon = buffer.indexOf(":")
      const size = colon < 0 ? NaN : Number(buffer.subarray(0, colon))
      if (!(buffer.length > colon + size)) return
      const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + size))
      buffer = buffer.subarray(colon + 1 + size)
      waiting.shift()?.(message)
    }
  })
  socket.on("close", () => {
    for (const answer of waiting.splice(0)) answer([1, 0, { message: "connection closed" }])
  })
  socket.on("error", () => {})
  await new Promise(resolve => waiting.push(resolve))
  let id = 0
  let line = Promise.resolve()
  const command = (name, params = {}) => {
    const run = line.then(async () => {
      const reply = new Promise(resolve => waiting.push(resolve))
      const body = JSON.stringify([0, ++id, name, params])
      socket.write(Buffer.byteLength(body) + ":" + body)
      const [, , error, result] = await reply
      if (error) throw Error(name + ": " + error.message)
      return result
    })
    line = run.catch(() => {})
    return run
  }
  await command("WebDriver:NewSession", { strictFileInteractability: true, unhandledPromptBehavior: "ignore" })
  await command("WebDriver:SetTimeouts", { script: 30000 })
  let scripts = Promise.resolve()
  const script = (...call) => (scripts = scripts.catch(() => {}).then(() => evaluate(...call)))
  const evaluate = async (context, source, args) => {
    await command("Marionette:SetContext", { value: context })
    const { value } = await command("WebDriver:ExecuteAsyncScript", {
      script: `const done = arguments[arguments.length - 1]; Promise.resolve().then(() => (${source})(...Array.prototype.slice.call(arguments, 0, -1))).then(value => done(JSON.stringify({ value })), error => done(JSON.stringify({ error: String(error) })))`,
      args,
      sandbox: context === "content" ? null : "default",
      newSandbox: true
    })
    const answer = JSON.parse(value)
    if (answer.error) throw Error(answer.error)
    return answer.value
  }
  /** Runs `work` with another tab as the one that takes commands, and goes back to the tab before it. */
  const inTab = (handle, work) =>
    (scripts = scripts
      .catch(() => {})
      .then(async () => {
        const { value: before } = await command("WebDriver:GetWindowHandle")
        await command("WebDriver:SwitchToWindow", { handle, focus: false })
        try {
          return await work()
        } finally {
          await command("WebDriver:SwitchToWindow", { handle: before, focus: false })
        }
      }))
  /** The part of Playwright's page the cases use, for a tab Playwright lost. Clicks and keys are the browser's own input. */
  async function page(url) {
    let handle
    for (const each of await command("WebDriver:GetWindowHandles")) if ((await inTab(each, () => command("WebDriver:GetCurrentURL"))).value === url) handle = each
    assert.ok(handle, "No tab shows " + url)
    const read = (work, arg = null) => inTab(handle, () => evaluate("content", String(work), [arg]))
    const act = actions => inTab(handle, () => command("WebDriver:PerformActions", { actions }))
    const poll = (work, arg) => until(() => read(work, arg), "The page never got there", 15000)
    // A restored tab shows its address before it has loaded the page.
    const loaded = url => location.href === url && document.readyState === "complete"
    await until(() => read(loaded, url).catch(() => false), "The page never loaded", 15000)
    const keys = { Alt: "\uE00A", Shift: "\uE008", Escape: "\uE00C" }
    const point = steps => act([{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions: steps }])
    const move = (x, y) => ({ type: "pointerMove", duration: 0, x: Math.round(x), y: Math.round(y) })
    /** Finds elements through open shadow roots by the steps a locator was built from. */
    const find = ({ steps, box }) => {
      const inside = root => [...root.querySelectorAll("*")].flatMap(element => [element, ...(element.shadowRoot ? inside(element.shadowRoot) : [])])
      let found = [document]
      for (const { css, role, name, text } of steps) {
        found = [...new Set(found.flatMap(root => [...(root.shadowRoot ? inside(root.shadowRoot) : []), ...inside(root)]))].filter(element =>
          css
            ? element.matches(css)
            : role
              ? element.getAttribute("role") === role && new RegExp(name).test(element.textContent.trim())
              : element.textContent.trim() === text && !element.children.length
        )
      }
      const seen = found.map(element => element.getBoundingClientRect()).find(({ width, height }) => width && height)
      return box ? seen && { x: seen.x + seen.width / 2, y: seen.y + seen.height / 2 } : { count: found.length, visible: !!seen }
    }
    const locator = steps => ({
      locator: css => locator([...steps, { css }]),
      getByRole: (role, { name }) => locator([...steps, { role, name: name.source }]),
      getByText: text => locator([...steps, { text }]),
      count: async () => (await read(find, { steps })).count,
      waitFor: ({ state = "visible" } = {}) =>
        until(
          async () => {
            const { count, visible } = await read(find, { steps })
            return state === "detached" ? count === 0 : visible
          },
          "An element never became " + state,
          15000
        ),
      async click() {
        const { x, y } = await poll(find, { steps, box: true })
        await point([move(x, y), { type: "pointerDown", button: 0 }, { type: "pointerUp", button: 0 }])
      }
    })
    return {
      evaluate: read,
      waitForFunction: poll,
      waitForTimeout: ms => new Promise(resolve => setTimeout(resolve, ms)),
      locator: css => locator([{ css }]),
      mouse: { move: (x, y) => point([move(x, y)]) },
      keyboard: {
        press(combination) {
          const pressed = combination.split("+").map(key => keys[key] ?? key)
          return act([{ type: "key", id: "keyboard", actions: [...pressed.map(value => ({ type: "keyDown", value })), ...pressed.toReversed().map(value => ({ type: "keyUp", value }))] }])
        }
      }
    }
  }
  return { command, script, page, close: () => socket.destroy() }
}

/** A signed release isn't needed here. This packs the folder without compression, which Firefox accepts. */
async function pack(folder, target) {
  const parts = []
  const central = []
  let offset = 0
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const name = Buffer.from(relative(folder, file).split(sep).join("/"))
    const data = await readFile(file)
    const header = Buffer.alloc(26)
    header.writeUInt16LE(20, 0)
    header.writeUInt32LE(crc32(data), 10)
    header.writeUInt32LE(data.length, 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt16LE(name.length, 22)
    parts.push(Buffer.from("PK\x03\x04"), header, name, data)
    const place = Buffer.alloc(14)
    place.writeUInt32LE(offset, 10)
    central.push(Buffer.from("PK\x01\x02\x14\x00"), header, place, name)
    offset += 30 + name.length + data.length
  }
  const index = Buffer.concat(central)
  const end = Buffer.alloc(18)
  end.writeUInt16LE(central.length / 4, 4)
  end.writeUInt16LE(central.length / 4, 6)
  end.writeUInt32LE(index.length, 8)
  end.writeUInt32LE(offset, 12)
  await writeFile(target, Buffer.concat([...parts, index, Buffer.from("PK\x05\x06"), end]))
}

/**
 * One disposable profile with the installed build, a local page server and a hand in the extension.
 * `cache` keeps left pages alive, `privateWindows` lets the extension into them, and `restarts` lets it outlive the browser.
 */
export async function launch(engine, output, html, { cache = false, privateWindows = false, restarts = false } = {}) {
  // Chromium needs room for its socket filename under the profile path.
  const temp = await mkdtemp(join(process.platform === "linux" ? "/tmp" : tmpdir(), "recovery-"))
  const path = join(temp, "extension")
  const profile = join(temp, "profile")
  const documents = []
  const server = await serve(html, documents, cache)
  const { port } = server.address()
  await cp(join(output, (engine === "firefox" ? "firefox" : "chrome") + "-mv3"), path, { recursive: true })
  const file = join(path, "manifest.json")
  const manifest = JSON.parse(await readFile(file))
  // Headless browsers can't accept the optional permission prompt.
  manifest.host_permissions.push(...manifest.optional_host_permissions)
  delete manifest.optional_host_permissions
  manifest.content_scripts = [...(manifest.content_scripts ?? []), { matches: manifest.host_permissions, js: ["fixture-observe.js"], run_at: "document_start" }]
  await writeFile(join(path, "fixture-fault.js"), `(${fault.toString()})(globalThis.browser?.runtime?.id ? browser : chrome)`)
  await writeFile(join(path, "fixture-observe.js"), `(${observe.toString()})()`)
  await writeFile(join(path, "fixture-background.js"), "globalThis.fixtureBackground = true")
  // The background answers settings requests only from its own pages, so the setup page is the one that takes over.
  await writeFile(join(path, "onboarding.html"), '<!doctype html><title>fixture</title><script src="fixture-fault.js"></script>')
  if (engine === "firefox") manifest.background.scripts = ["fixture-background.js", "fixture-fault.js", ...manifest.background.scripts]
  else {
    await writeFile(join(path, "fixture-worker.js"), `importScripts("fixture-background.js", "fixture-fault.js", ${JSON.stringify(manifest.background.service_worker)})`)
    manifest.background.service_worker = "fixture-worker.js"
  }
  await writeFile(file, JSON.stringify(manifest))

  const host = { engine, documents, version: () => manifest.version }
  let remote, agent, id

  async function extensionsPage() {
    const settings = await host.context.newPage()
    await settings.goto("chrome://extensions")
    // Chromium disables an unpacked extension on reload unless developer mode is on.
    await settings.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }))
    return settings
  }
  async function developer(work, arg) {
    const settings = await extensionsPage()
    if (work) await settings.evaluate(work, arg)
    await settings.close()
  }
  /**
   * Chromium forgets an unpacked extension that didn't come from its own dialog. It keeps a packed one that lies in the
   * profile's folder for external extensions, and starts it like any installed extension.
   */
  async function keep() {
    await developer(async path => {
      const { status, message } = await chrome.developerPrivate.packDirectory(path)
      if (status !== "SUCCESS") throw Error(message)
    }, path)
    await host.context.close()
    const key = createPublicKey(await readFile(path + ".pem")).export({ type: "spki", format: "der" })
    const name = createHash("sha256")
      .update(key)
      .digest("hex")
      .slice(0, 32)
      .replace(/./g, digit => String.fromCharCode(97 + parseInt(digit, 16)))
    const folder = join(profile, "External Extensions")
    await mkdir(folder)
    await writeFile(join(folder, name + ".json"), JSON.stringify({ external_crx: path + ".crx", external_version: manifest.version }))
    return name
  }
  async function openAgent() {
    if (engine === "chromium") {
      agent = await host.context.newPage()
      return agent.goto(`chrome-extension://${id}/onboarding.html`)
    }
    // The tab this session last used may have closed with the old extension.
    const [first] = await remote.command("WebDriver:GetWindowHandles")
    await remote.command("WebDriver:SwitchToWindow", { handle: first, focus: false })
    const origin = await until(() => remote.script("chrome", "id => WebExtensionPolicy.getByID(id)?.mozExtensionHostname ?? null", [extensionId]), "Firefox didn't start the extension")
    const { handle } = await remote.command("WebDriver:NewWindow", { type: "tab", focus: true })
    await remote.command("Marionette:SetContext", { value: "content" })
    await remote.command("WebDriver:SwitchToWindow", { handle, focus: true })
    await remote.command("WebDriver:Navigate", { url: `moz-extension://${origin}/onboarding.html` })
  }
  async function install() {
    if (!restarts) return remote.command("Addon:Install", { path, temporary: true, allowPrivateBrowsing: privateWindows })
    const archive = join(temp, "extension.xpi")
    await pack(path, archive)
    return remote.command("Addon:Install", { path: archive, temporary: false, allowPrivateBrowsing: privateWindows })
  }
  async function start(first) {
    if (engine === "firefox") {
      const preferences = {
        "marionette.port": 0,
        "network.dns.forceResolve": "127.0.0.1",
        "network.socket.forcePort": "443=" + port,
        "extensions.openPopupWithoutUserGesture.enabled": true,
        "dom.min_background_timeout_value": 4,
        ...(restarts ? { "xpinstall.signatures.required": false, "security.turn_off_all_security_so_that_viruses_can_take_over_this_computer": true } : {}),
        ...(cache ? { "browser.sessionhistory.max_total_viewers": 4 } : {})
      }
      // Playwright sets its preferences after the start, too late for Marionette's port and the add-on rules.
      await mkdir(profile, { recursive: true })
      const lines = Object.entries(preferences).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});`)
      await writeFile(join(profile, "user.js"), lines.join("\n"))
      host.context = await firefox.launchPersistentContext(profile, {
        headless: true,
        ignoreHTTPSErrors: true,
        // This build only takes an unsigned add-on for good while it believes a test drives it, cut off from the network.
        env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1", ...(restarts ? { MOZ_DISABLE_NONLOCAL_CONNECTIONS: "1" } : {}) },
        args: ["--marionette"]
      })
      remote = await marionette(profile)
      // Playwright turns this off at every start.
      if (cache) await remote.script("chrome", `() => Services.prefs.setBoolPref("fission.bfcacheInParent", true)`, [])
      if (first) await install()
    } else {
      const open = () =>
        chromium.launchPersistentContext(profile, {
          channel: "chromium",
          env: { ...process.env, TMPDIR: temp },
          headless: true,
          ignoreHTTPSErrors: true,
          ignoreDefaultArgs: [...(cache ? ["--disable-back-forward-cache"] : []), ...(restarts ? ["--disable-extensions", "--disable-default-apps"] : [])],
          // An extension from the command line is installed anew at every start, so it never sees the browser start.
          args: [
            ...(restarts ? [] : ["--disable-extensions-except=" + path, "--load-extension=" + path]),
            `--host-resolver-rules=MAP www.youtube.com:443 127.0.0.1:${port}, MAP music.youtube.com:443 127.0.0.1:${port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`
          ]
        })
      host.context = await open()
      if (first && restarts) {
        const kept = await keep()
        host.context = await open()
        // macOS leaves an extension from that folder switched off until somebody turns it on.
        await developer(async id => {
          let found
          while (!(found = (await chrome.developerPrivate.getExtensionsInfo()).find(extension => extension.id === id))) await new Promise(resolve => setTimeout(resolve, 50))
          if (found.state !== "ENABLED") await chrome.management.setEnabled(id, true)
        }, kept)
      }
      if (first) {
        const ours = worker => worker.url().endsWith("/fixture-worker.js")
        const worker = host.context.serviceWorkers().find(ours) ?? (await host.context.waitForEvent("serviceworker", ours))
        id = new URL(worker.url()).host
      }
      if (first && privateWindows)
        await developer(async extensionId => {
          await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, incognitoAccess: true })
          while ((await chrome.developerPrivate.getExtensionInfo(extensionId)).state !== "ENABLED") await new Promise(resolve => setTimeout(resolve, 50))
        }, id)
    }
    host.context.setDefaultTimeout(15000)
    await openAgent()
  }

  /** Runs `work` in an extension page. */
  host.agent = (work, arg = null) => (engine === "firefox" ? remote.script("content", String(work), [arg]) : agent.evaluate(`(${work})(${JSON.stringify(arg)})`))
  /** Runs `work` in the isolated world the site scripts use. */
  host.inTab = (tab, work, arg = null) => host.agent(`async ([tabId, arg]) => (await api.scripting.executeScript({ target: { tabId }, func: ${work}, args: [arg] }))[0].result`, [tab, arg])
  host.activate = tab =>
    host.agent(async tab => {
      await api.tabs.update(tab, { active: true })
    }, tab)
  /** Opens a real tab, so the browser itself switches, discards and restores it. Playwright's Firefox would open a window. */
  host.open = async (url, incognito = false) => {
    if (engine === "chromium" && !incognito) {
      // Without access to a site its tab's address stays hidden, so the new ID names the tab.
      const ids = () => host.agent(async () => (await api.tabs.query({})).map(({ id }) => id))
      const before = await ids()
      const page = await host.context.newPage()
      await page.goto(url)
      const tab = (await ids()).find(id => !before.includes(id))
      await host.activate(tab)
      return { tab, page }
    }
    const tab = await host.agent(
      async ([url, incognito]) => {
        if (!incognito) return (await api.tabs.create({ url, active: true })).id
        const window = await api.windows.create({ url, incognito: true })
        return (await api.tabs.query({ windowId: window.id }))[0].id
      },
      [url, incognito]
    )
    return { tab, page: await host.pageAt(url) }
  }
  /** A page the browser unloaded, kept or swapped. Playwright's Firefox loses those. */
  host.direct = url => (engine === "firefox" ? remote.page(url) : host.pageAt(url))
  host.pageAt = async url => {
    const page = await until(() => host.context.pages().findLast(page => page.url() === url), "The tab didn't open", 15000)
    await page.waitForLoadState()
    return page
  }
  host.rules = rules =>
    host.agent(async rules => {
      await fixtureStore("rules", "readwrite", store => {
        store.clear()
        rules.forEach((rule, id) => store.put({ id, ...rule }))
        return store.count()
      })
      // A stopped background doesn't answer. It reads the rules when it starts.
      await new Promise(resolve => {
        fixtureChannel.onmessage = resolve
        fixtureChannel.postMessage({ rules })
        setTimeout(resolve, 300)
      })
    }, rules)
  host.log = async (from = 0) => (await host.agent(() => fixtureStore("log", "readonly", store => store.getAll()))).slice(from)
  host.stopBackground = async () => {
    if (engine === "firefox") return remote.script("chrome", "async id => { await WebExtensionPolicy.getByID(id).extension.terminateBackground({ ignoreDevToolsAttached: true }) }", [extensionId])
    const session = await host.context.newCDPSession(agent)
    await session.send("ServiceWorker.enable")
    await session.send("ServiceWorker.stopAllWorkers")
    await session.detach()
  }
  /** Gets ready to take the extension's access to one site away for good, as the browser's own settings do. The returned function does it at once. */
  host.prepareRevoke = async (origin, keep) => {
    const settings = engine === "chromium" && (await extensionsPage())
    return async () => {
      if (engine === "firefox")
        await remote.script(
          "chrome",
          `async (id, origin) => {
            const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs")
            await ExtensionPermissions.remove(id, { permissions: [], origins: [origin] }, WebExtensionPolicy.getByID(id).extension)
          }`,
          [extensionId, origin]
        )
      else {
        await settings.evaluate(
          async ([extensionId, keep]) => {
            await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, hostAccess: "ON_SPECIFIC_SITES" })
            await chrome.developerPrivate.addHostPermission(extensionId, keep)
          },
          [id, keep]
        )
      }
      await until(() => host.agent(async origin => !(await api.permissions.contains({ origins: [origin] })), origin), "Access wasn't revoked")
    }
  }
  /** Gives the access back, as the browser's own settings do. */
  host.grant = async origin => {
    if (engine === "firefox")
      await remote.script(
        "chrome",
        `async (id, origin) => {
          const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs")
          await ExtensionPermissions.add(id, { permissions: [], origins: [origin] }, WebExtensionPolicy.getByID(id).extension)
        }`,
        [extensionId, origin]
      )
    else {
      const settings = await extensionsPage()
      await settings.evaluate(([extensionId, origin]) => chrome.developerPrivate.addHostPermission(extensionId, origin), [id, origin])
    }
    await until(() => host.agent(origin => api.permissions.contains({ origins: [origin] }), origin), "Access wasn't given back")
  }
  /** Replaces the installed files with a later build and has the browser update to it. */
  host.update = async () => {
    const old = manifest.version + "-production"
    manifest.version = manifest.version.replace(/\d+$/, patch => Number(patch) + 1)
    await writeFile(file, JSON.stringify(manifest))
    for (const name of await readdir(path, { recursive: true })) {
      if (!name.endsWith(".js")) continue
      const code = await readFile(join(path, name), "utf8")
      if (code.includes(old)) await writeFile(join(path, name), code.replaceAll(old, manifest.version + "-production"))
    }
    if (engine === "firefox") await install()
    else {
      await developer()
      const started = host.context.waitForEvent("serviceworker")
      await agent.evaluate(() => chrome.runtime.reload()).catch(() => {})
      await started
    }
    await openAgent()
    // Chromium adds the copy's observer to new pages only.
    if (engine === "chromium")
      await host.agent(async () => {
        for (const { id } of await api.tabs.query({ url: ["https://www.youtube.com/*", "https://music.youtube.com/*"] }))
          await api.scripting.executeScript({ target: { tabId: id }, files: ["fixture-observe.js"] })
      })
    assert.equal(await host.agent(() => api.runtime.getManifest().version), manifest.version)
  }
  host.restart = async () => {
    remote?.close()
    await host.context.close()
    await rm(join(profile, "MarionetteActivePort"), { force: true })
    await start(false)
  }
  host.close = async () => {
    remote?.close()
    await host.context?.close().catch(() => {})
    server.closeAllConnections()
    server.close()
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
  try {
    await start(true)
  } catch (error) {
    await host.close()
    throw error
  }
  return host
}
