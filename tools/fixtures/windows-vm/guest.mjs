// Serves the synthetic sites and the guest agents, and starts a browser with the prepared extension.
import { execFileSync } from "node:child_process"
import { createReadStream, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { createServer as createSecureServer } from "node:https"
import { basename, join } from "node:path"
import { until, wait } from "./vm.mjs"

const here = new URL(".", import.meta.url)
const text = async request => {
  let body = ""
  for await (const chunk of request) body += chunk
  return body
}

// YouTube Music's player bar sits at the bottom of the window, and the picker opens above it.
const bar = "<style>ytmusic-player-bar { position: fixed; inset: auto 0 0; width: auto }</style>"

export function serve(out, files, ports = [8080, 18443]) {
  // The page answers YouTube's requests by replacing fetch, so the recorder's own route to the host is kept first.
  const site = readFileSync(new URL("../installed-recovery/site.html", here), "utf8").replace("<!doctype html>", "$&<script>window.reportFetch = window.fetch.bind(window)</script>")
  const page = site + bar + "<script>" + readFileSync(new URL("recorder.js", here), "utf8") + "</script>"
  const reports = []
  const setup = []
  const watch = []
  const commands = new Map()
  const seen = new Set()
  const log = []
  // A guest that falls asleep drops its open requests.
  const answer = handler => (request, response) => handler(request, response).catch(error => (console.log("request", request.url, error.message), response.destroy()))
  createServer(
    answer(async (request, response) => {
      const [, area, name] = request.url.split("/")
      if (area !== "watch" && log.length < 200) log.push(request.url)
      if (area === "agent") return response.end(readFileSync(new URL(name === "watch" ? "guest/watch.ps1" : "guest/agent.ps1", here)))
      if (area === "file") return createReadStream(join(files, basename(name))).pipe(response)
      if (area === "watch") {
        watch.push({ ...JSON.parse(await text(request)), host: Date.now() })
        return response.end()
      }
      if (area === "next") {
        seen.add(name)
        // Hold the request briefly so that a new command starts at once.
        for (let i = 0; i < 100 && !commands.get(name) && !response.destroyed; i++) await wait(50)
        const command = commands.get(name)
        response.setHeader("Content-Type", "application/json")
        return response.end(JSON.stringify(command ? { id: command.id, script: command.script } : {}))
      }
      if (area === "done") {
        const result = JSON.parse(await text(request))
        const command = commands.get(name)
        if (command?.id === result.id) {
          commands.delete(name)
          command.finish(result)
        }
        return response.end("{}")
      }
      response.statusCode = 404
      response.end()
    })
  ).listen(ports[0])

  execFileSync(
    "bash",
    [
      "-ec",
      `cd "$1"
      openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 30 -subj "/CN=Recovery VM test root" -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign
      openssl req -newkey rsa:2048 -nodes -keyout site.key -out site.csr -subj "/CN=www.youtube.com"
      printf "subjectAltName=DNS:www.youtube.com,DNS:music.youtube.com,DNS:setup.invalid\\nextendedKeyUsage=serverAuth\\n" > ext
      openssl x509 -req -in site.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 30 -extfile ext -out site.crt`,
      "bash",
      files
    ],
    { stdio: "ignore" }
  )
  createSecureServer(
    { key: readFileSync(join(files, "site.key")), cert: readFileSync(join(files, "site.crt")) },
    answer(async (request, response) => {
      const { host } = request.headers
      if (request.url === "/__report") {
        const now = Date.now()
        for (const row of JSON.parse(await text(request))) reports.push({ ...row, host: now })
        return response.end()
      }
      if (request.url === "/__setup") {
        setup.push(await text(request))
        return response.end()
      }
      if (host === "setup.invalid") return response.end("<!doctype html><title>Other tab</title><p>Another tab")
      if (request.url.startsWith("/watch")) {
        response.setHeader("Content-Type", "text/html")
        return response.end(page)
      }
      response.statusCode = 404
      response.end()
    })
  ).listen(ports[1])

  let serial = 0
  async function run(role, script, ms = 180000) {
    await until(() => !commands.has(role), ms, "earlier command of " + role)
    let result
    commands.set(role, { id: "c" + ++serial, script, finish: value => (result = value) })
    await until(() => result, ms, role + " command: " + script.slice(0, 80))
    if (!result.ok) throw Error(role + " command failed: " + result.out)
    return result.out
  }
  const flush = () => {
    for (const [name, rows] of Object.entries({ reports, watch })) writeFileSync(join(out, name + ".jsonl"), rows.map(row => JSON.stringify(row)).join("\n"))
  }
  return { reports, setup, watch, run, seen, log, flush }
}

const bidi = `
$file = "C:\\vm\\profile\\WebDriverBiDiServer.json"
for ($i = 0; $i -lt 1500 -and -not (Test-Path $file); $i++) { Start-Sleep -Milliseconds 100 }
Start-Sleep 1
$port = (Get-Content $file -Raw | ConvertFrom-Json).ws_port
$socket = New-Object System.Net.WebSockets.ClientWebSocket
$none = [Threading.CancellationToken]::None
$socket.ConnectAsync([Uri]"ws://127.0.0.1:$port/session", $none).Wait()
function Send($id, $method, $params) {
  $data = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json @{ id = $id; method = $method; params = $params } -Depth 6 -Compress))
  $socket.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(,$data)), "Text", $true, $none).Wait()
  $buffer = New-Object byte[] 65536
  $got = $socket.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(,$buffer)), $none).Result
  $reply = [Text.Encoding]::UTF8.GetString($buffer, 0, $got.Count)
  if ($reply -notmatch '"type":"success"') { throw "$method $reply" }
  "$method ok"
}
Send 1 "session.new" @{ capabilities = @{} }
Send 2 "webExtension.install" @{ extensionData = @{ type = "path"; path = "C:\\vm\\extension" } }
Send 3 "session.end" @{}
$socket.Dispose()`

const prefs = {
  "network.trr.mode": 5,
  "remote.prefs.recommended": false,
  "browser.aboutwelcome.enabled": false,
  "browser.preonboarding.enabled": false,
  "termsofuse.bypassNotification": true,
  "browser.shell.checkDefaultBrowser": false,
  "browser.startup.page": 0,
  "browser.newtabpage.enabled": false,
  "browser.tabs.warnOnClose": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "datareporting.policy.dataSubmissionPolicyBypassNotification": true,
  "security.enterprise_roots.enabled": true,
  "app.normandy.enabled": false,
  "app.update.auto": false
}

/** Installs one browser in the signed-in session and returns its version. */
export async function prepareBrowser(guest, browser) {
  const { run } = guest
  const get = (from, to) => `(New-Object Net.WebClient).DownloadFile("http://10.0.2.2:8080/file/${from}", "${to}")\n`
  await run(
    "system",
    get("ca.crt", "C:\\vm\\ca.crt") +
      `certutil -addstore -f Root C:\\vm\\ca.crt | Out-Null
      Add-Content C:\\Windows\\System32\\drivers\\etc\\hosts "\`r\`n10.0.2.2 www.youtube.com music.youtube.com setup.invalid"
      icacls C:\\vm /grant "tester:(OI)(CI)F" | Out-Null
      New-Item C:\\vm\\profile -ItemType Directory -Force | Out-Null`
  )
  await run("user", get("extension.zip", "C:\\vm\\extension.zip") + `Expand-Archive C:\\vm\\extension.zip C:\\vm\\extension -Force`, 300000)
  if (browser === "firefox") {
    await run(
      "system",
      get("firefox.exe", "C:\\vm\\firefox-setup.exe") + `Start-Process C:\\vm\\firefox-setup.exe -ArgumentList "/S","/TaskbarShortcut=false","/MaintenanceService=false" -Wait`,
      600000
    )
    const lines = Object.entries(prefs).map(([name, value]) => `user_pref("${name}", ${value});`)
    await run("user", `Set-Content C:\\vm\\profile\\user.js '${lines.join("\n")}'`)
    return run("user", `(Get-Item "C:\\Program Files\\Mozilla Firefox\\firefox.exe").VersionInfo.ProductVersion`)
  }
  await run(
    "user",
    get("chrome.zip", "C:\\vm\\chrome.zip") + `Add-Type -A System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory("C:\\vm\\chrome.zip", "C:\\vm\\chrome")`,
    600000
  )
  return run("user", `(Get-Item C:\\vm\\chrome\\chrome-win64\\chrome.exe).VersionInfo.ProductVersion`)
}

export async function launch(guest, browser) {
  if (browser === "firefox") {
    await guest.run("user", `Start-Process "C:\\Program Files\\Mozilla Firefox\\firefox.exe" -ArgumentList "-no-remote","-foreground","-profile","C:\\vm\\profile","--remote-debugging-port=0"`)
    console.log(await guest.run("user", bidi))
    await until(() => guest.setup.length, 180000, "extension setup")
  } else
    // Chrome sometimes starts on a busy machine without loading the extension. Nothing is measured yet, so it starts again.
    for (let start = 1; !guest.setup.length; start++) {
      if (start > 3) throw Error("Chrome did not load the extension")
      if (start > 1) console.log("chrome start", start)
      await guest.run(
        "user",
        `Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force
        Start-Process C:\\vm\\chrome\\chrome-win64\\chrome.exe -ArgumentList "--user-data-dir=C:\\vm\\profile${start}","--load-extension=C:\\vm\\extension","--no-first-run","--no-default-browser-check","--start-maximized","about:blank"`
      )
      await until(() => guest.setup.length, 120000, "extension setup").catch(() => {})
    }
  if (guest.setup[0] !== "ready") throw Error("Extension setup " + guest.setup[0])
}
