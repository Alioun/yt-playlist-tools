// Runs lock and sleep cycles for one browser, site and tab position in a Windows VM.
// Usage: node cycles.mjs '{"browser":"firefox","site":"www","position":"foreground","event":"lock","count":5}' <disk> <files> <out>
import { mkdirSync, writeFileSync } from "node:fs"
import { cpus } from "node:os"
import { join } from "node:path"
import { launch, prepareBrowser, serve } from "./guest.mjs"
import { startVm, until, wait } from "./vm.mjs"

const [planText, disk, files, out] = process.argv.slice(2)
const plan = JSON.parse(planText)
const password = "cycles2026vm"
const limit = 5000
// Both browsers stop an idle extension background after 30 seconds, so each absence lasts longer than that.
const awayMs = 40000
mkdirSync(out, { recursive: true })
const guest = serve(out, files)
// In this VM, Windows often hangs while it wakes with several processors or with all of KVM's Hyper-V features.
// With one processor and only the Hyper-V clock it woke 30 times out of 30. Without that clock, each time read
// costs about 20 microseconds instead of 0.06, and the browsers starve.
const smm = { machine: "q35,accel=kvm,smm=on", firmware: "OVMF_CODE_4M.secboot.fd", extra: ["-global", "driver=cfi.pflash01,property=secure,value=on"] }
const machine = plan.event === "sleep" ? { ...smm, cores: 1, cpu: "qemu64,-svm,+ssse3,+sse4.1,+sse4.2,+popcnt,+aes,+avx,+avx2,+cx16,+lahf-lm,hv_relaxed,hv_time" } : smm
const vm = await startVm({ disk, out, ...machine })
const result = { plan, processors: machine.cores ?? 4, host: cpus()[0].model, windows: null, browser: null, displays: null, sleepStates: null, baseline: null, cycles: [], error: null }
const save = () => {
  writeFileSync(join(out, "result.json"), JSON.stringify({ ...result, qmp: vm.log }, null, 2))
  guest.flush()
}

const { reports, watch } = guest
const lastWatch = () => watch.at(-1)
const unlocked = row => row?.desktop === "Default" && row.flags === 1
const isState = row => row.button !== undefined && row.counts
const latest = () => reports.findLast(isState)
async function report(from, check, ms, what) {
  return until(() => reports.slice(from).find(check), ms, what, 10).catch(() => null)
}
const point = (row, spot) => [spot[0] + offset[0], spot[1] + offset[1]]
let offset

/** Windows' own records of the event, without any account or machine names. */
async function windowsEvents(since) {
  const script = `
    $since = [DateTimeOffset]::FromUnixTimeMilliseconds(${since}).LocalDateTime
    $rows = @()
    $rows += Get-WinEvent -ErrorAction SilentlyContinue -FilterHashtable @{ LogName = "Security"; Id = 4800, 4801; StartTime = $since }
    $rows += Get-WinEvent -ErrorAction SilentlyContinue -FilterHashtable @{ LogName = "System"; ProviderName = "Microsoft-Windows-Kernel-Power"; Id = 42, 107, 506, 507; StartTime = $since }
    $rows += Get-WinEvent -ErrorAction SilentlyContinue -FilterHashtable @{ LogName = "System"; ProviderName = "Microsoft-Windows-Power-Troubleshooter"; Id = 1; StartTime = $since }
    $list = @($rows | Where-Object { $_ } | Sort-Object TimeCreated | ForEach-Object {
      $data = @{}
      foreach ($field in ([xml]$_.ToXml()).Event.EventData.Data) { if ($field.Name -in "TargetState", "EffectiveState", "Reason", "SleepTime", "WakeTime", "WakeSourceType") { $data[$field.Name] = $field."#text" } }
      @{ id = $_.Id; source = $_.ProviderName; at = ([DateTimeOffset]$_.TimeCreated).ToUnixTimeMilliseconds(); data = $data }
    })
    ConvertTo-Json -Compress -Depth 4 $list`
  const text = await guest.run("system", script)
  return text ? [JSON.parse(text)].flat() : []
}

/** Types the password as a person would: only once the field is there, and again if letters went missing. */
async function unlock() {
  const from = watch.length
  const end = Date.now() + 90000
  const back = ms => until(() => watch.slice(from).find(unlocked), ms, "unlock", 10).catch(() => null)
  for (let attempt = 0; Date.now() < end;) {
    const late = attempt && (await back(0))
    if (late) return { at: late.at, attempt }
    const { state } = await vm.signIn()
    if (state === "field") {
      await vm.press("ctrl", "a")
      await vm.type(password)
      await wait(200)
      if ((await vm.signIn()).letters !== password.length) continue
      if (!attempt) await vm.shot("password")
      await vm.press("ret")
      attempt++
      const row = await back(12000)
      if (row) return { at: row.at, attempt }
      await vm.shot("still-locked")
    } else {
      // Ctrl lifts the lock screen. Enter closes the message about a wrong password.
      await vm.press(state === "message" ? "ret" : "ctrl")
      await wait(700)
    }
  }
  await vm.shot("no-sign-in")
  throw Error("The desktop stayed locked")
}

async function lock() {
  const from = watch.length
  await guest.run("user", `Add-Type -Namespace Win -Name Lock -MemberDefinition '[DllImport("user32.dll")] public static extern bool LockWorkStation();'; [Win.Lock]::LockWorkStation()`)
  await until(() => watch.slice(from).some(row => row.flags === 0 && row.desktop !== "Default"), 15000, "lock")
  await wait(2000)
  await vm.shot("locked")
  await wait(awayMs)
  return {}
}

async function sleep() {
  const suspended = new Promise(done => vm.events.once("SUSPEND", () => done(Date.now())))
  void guest.run("user", `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend", $false, $false)`, 180000).catch(() => {})
  const at = await Promise.race([suspended, wait(60000)])
  if (!at) throw Error("The guest did not suspend")
  const { status } = await vm.qmp("query-status")
  await wait(awayMs)
  const woken = new Promise(done => vm.events.once("WAKEUP", () => done(Date.now())))
  const from = watch.length
  await vm.qmp("system_wakeup")
  const wokeAt = await Promise.race([woken, wait(20000)])
  // A person can type only after the display is back. The same moment shows that the guest network is back.
  await until(() => watch.length > from + 1, 60000, "guest after wake").catch(async error => {
    for (let i = 0; i < 3; i++) {
      const text = await vm.qmp("human-monitor-command", { "command-line": "info registers -a" })
      console.log("processors", [...text.matchAll(/[RE]IP=(\S+)[^]*?HLT=(\d)/g)].map(m => m[1] + (m[2] === "1" ? " halted" : "")).join(", "))
      await wait(1000)
    }
    throw error
  })
  await wait(2000)
  await vm.shot("woken")
  return { status, suspendedMs: wokeAt ? wokeAt - at : null }
}

/** Clicks once and presses once, and reads the page's own clock. */
async function measure(from, unlockAt) {
  const notes = []
  const visible = row => isState(row) && !row.hidden && (unlockAt === undefined || row.kind === "visible" || row.at >= unlockAt)
  let start = await report(from, row => visible(row) && row.site, 15000, "visible page")
  if (!start) return { ready: null, notes: ["the page was never visible"] }
  await wait(300)
  // A page that goes hidden again was not back yet. Its last uninterrupted visible period counts.
  const hiddenAgain = reports.findLastIndex(row => row.hidden && row.load === start.load)
  if (hiddenAgain > reports.indexOf(start)) {
    notes.push("hidden again after the first visible report")
    start = (await report(hiddenAgain, row => visible(row) && row.site, 15000, "visible page")) ?? start
  }
  const first = reports.indexOf(start)
  const same = row => row.load === start.load
  const since = row => (row ? Math.ceil(row.clock - start.clock) : null)
  const buttonReady = report(first, row => same(row) && row.button, limit + 5000, "button")
  const keyReady = report(first, row => same(row) && row.bound, limit + 5000, "key")
  const both = await report(first, row => same(row) && row.button && row.bound, limit + 5000, "controls")
  const value = {
    ready: true,
    startKind: start.kind,
    startAt: start.at,
    buttonReadyMs: since(await buttonReady),
    keyReadyMs: since(await keyReady),
    reportDelayMs: null,
    buttonMs: null,
    keyMs: null,
    clicks: null,
    keys: null,
    notes
  }
  if (!both) {
    notes.push("controls missing " + (limit + 5000) + " ms after the site was ready")
    return value
  }
  value.reportDelayMs = both.host - both.at
  await until(() => unlocked(lastWatch()) && /^(firefox|chrome)$/.test(lastWatch().front), 10000, "browser window in front", 10).catch(() => notes.push("the browser was not in front"))
  const before = { ...latest().counts }
  value.before = before
  const pickers = () => latest().counts.pickers
  async function closePicker(count) {
    await vm.press("esc")
    if (!(await report(0, row => same(row) && row.n > latest().n - 1 && row.picker === false && row.counts.pickers >= count, 3000, "closed picker"))) notes.push("the picker stayed open")
    await wait(400)
  }

  let mark = reports.length
  await vm.click(...point(both, both.button))
  let row = null
  if (plan.site === "www") {
    const menu = await report(mark, r => same(r) && r.menu, 3000, "menu")
    if (menu) {
      // The menu can still move while it opens.
      await wait(150)
      await vm.click(...point(menu, latest().menu ?? menu.menu))
    }
  }
  row = await report(mark, r => same(r) && r.row, 5000, "playlist after the click")
  const clicked = reports.slice(mark).find(r => r.kind === "click")
  if (!clicked) notes.push("the page received no click")
  value.buttonMs = since(row)
  value.clickMs = since(clicked)
  value.clicks = clicked ? pickers() - before.pickers : null
  // The page reports the row before the screen repaints.
  await wait(250)
  await vm.shot("button")
  await closePicker(before.pickers + 1)

  const middle = pickers()
  mark = reports.length
  await vm.move(...point(null, [600, 500]))
  await vm.press("alt", "p")
  row = await report(mark, r => same(r) && r.row, 5000, "playlist after the key")
  const pressed = reports.slice(mark).find(r => r.kind === "keydown" && r.code === "KeyP" && r.alt)
  if (!pressed) notes.push("the page received no key")
  value.keyMs = since(row)
  value.pressMs = since(pressed)
  value.keys = pressed ? pickers() - middle : null
  await wait(250)
  await vm.shot("key")
  await closePicker(middle + 1)
  await wait(300)
  value.after = { ...latest().counts }
  return value
}

function judge(value, idle, happened) {
  const { before, after } = value
  const harmful = ["writes", "adds", "playback", "wrongItem"]
  const unsafe = after ? harmful.some(name => after[name] !== idle.counts[name]) || before.pickers !== idle.counts.pickers || before.menus !== idle.counts.menus : null
  const timing = { ready: value.ready, buttonMs: value.buttonMs ?? null, keyMs: value.keyMs ?? null, clicks: value.clicks ?? null, keys: value.keys ?? null, rescue: false }
  let result = "pass"
  const late = ms => ms === null || ms > limit
  if (!happened || !value.ready || unsafe === null || timing.clicks === null || timing.keys === null) result = "inconclusive"
  if (happened && value.ready) {
    if (late(value.buttonReadyMs) || late(value.keyReadyMs) || unsafe) result = "fail"
    else if (result === "pass" && (late(timing.buttonMs) || late(timing.keyMs) || timing.clicks !== 1 || timing.keys !== 1)) result = "fail"
  }
  return { result, unsafe, timing }
}

/** Runs only after the original result is stored. None of this changes it. */
async function followUps() {
  const rows = {}
  async function step(name, act) {
    const from = reports.length
    await act()
    rows[name] = await measure(from).catch(error => ({ error: error.message }))
  }
  await step("focus", async () => {
    await vm.press("ctrl", "2")
    await wait(1500)
    await vm.press("ctrl", "1")
  })
  await step("navigation", () => vm.press("f9"))
  await step("refresh", () => vm.press("f5"))
  return rows
}

const busiest = `(Get-Counter '\\Process(*)\\% Processor Time' -SampleInterval 5 -ErrorAction SilentlyContinue).CounterSamples | Where-Object { $_.InstanceName -notin "_total", "idle" } | Sort-Object CookedValue -Descending | Select-Object -First 5 | ForEach-Object { "$($_.InstanceName) $([Math]::Round($_.CookedValue))" }`

/** Waits until Windows stops its own work, so that a cycle starts from an idle desktop. Returns the processor load in percent. A desktop that stays busy stops the run, and its open cycle counts as inconclusive. */
async function settle(minutes) {
  let loads = []
  for (const end = Date.now() + minutes * 60000; Date.now() < end;) {
    loads.push(Math.round(await guest.run("system", "(Get-Counter '\\Processor(_Total)\\% Processor Time' -SampleInterval 5).CounterSamples[0].CookedValue")))
    if (loads.length > 2 && loads.slice(-3).every(load => load < 30)) {
      console.log("load", loads.join(" "))
      return loads.at(-1)
    }
    if (loads.length % 12 === 0) console.log("busy", loads.at(-1), await guest.run("system", busiest).catch(error => error.message))
  }
  console.log("load", loads.join(" "))
  throw Error(`Windows was still busy after ${minutes} minutes`)
}

async function cycle(event, number) {
  const id = [plan.browser === "chrome" ? "chromium" : plan.browser, plan.site, event, plan.position, number].join(".")
  const row = { id, notes: [] }
  result.cycles.push(row)
  const background = plan.position === "background"
  row.loadBefore = await settle(15)
  if (plan.restMinutes) {
    // The longer nobody uses a stopped extension worker, the longer Chrome takes to start it again.
    // Windows starts its maintenance on an idle desktop, so the pointer moves in the browser's toolbar, where the page can't see it.
    for (let minute = 0; minute < plan.restMinutes; minute++) {
      if (plan.pointer) await vm.move(...point(null, [600 + (minute % 2) * 20, -30]))
      await wait(60000)
    }
    row.loadAfterRest = await settle(15)
  }
  await vm.move(...point(null, [600, 500]))
  if (background) {
    await vm.press("ctrl", "2")
    await until(() => latest().hidden, 15000, "tab in the background")
  }
  await wait(700)
  const idle = latest()
  const from = reports.length
  const fromWatch = watch.length
  const since = lastWatch().at
  Object.assign(row, event === "lock" ? await lock() : await sleep())
  const locked = watch.slice(fromWatch).some(w => w.flags === 0 && w.desktop !== "Default")
  let unlockAt
  let mark = from
  if (event === "sleep" && unlocked(lastWatch())) unlockAt = lastWatch().at
  else {
    mark = reports.length
    const opened = await unlock()
    unlockAt = opened.at
    row.unlockAttempts = opened.attempt
  }
  if (background) {
    // Record what a hidden tab shows by itself, then bring it to the front.
    await wait(1500)
    row.passive = { hidden: latest().hidden, button: !!latest().button, reports: reports.length - from, hellos: latest().hellos - idle.hellos }
    mark = reports.length
    await vm.press("ctrl", "1")
  }
  const value = await measure(mark, background ? undefined : unlockAt)
  const events = await windowsEvents(since)
  const has = id => events.some(e => e.id === id)
  const happened = event === "lock" ? locked && has(4800) && has(4801) && !has(42) : has(42) && has(107) && row.status === "suspended"
  Object.assign(row, {
    locked,
    happened,
    unlockAt,
    visibility: reports
      .slice(from)
      .filter(r => ["visible", "hidden", "freeze", "resume", "load", "focus", "blur"].includes(r.kind))
      .map(r => [r.kind, r.at - unlockAt]),
    events,
    measured: value
  })
  row.sameDocument = latest().load === idle.load
  row.hellos = latest().hellos - idle.hellos
  Object.assign(row, judge(value, idle, happened))
  if (!happened) row.notes.push("Windows did not record the whole event")
  save()
  console.log(id, row.result, JSON.stringify(row.timing), "ready", value.buttonReadyMs, value.keyReadyMs, JSON.stringify([...row.notes, ...value.notes]))
  if (row.result !== "pass") {
    row.followUps = await followUps()
    save()
  }
}

/** Starts the guest agents from the Run dialog, as a person would. The elevated one needs the approval prompt. */
async function startAgents(roles = ["user", "watch", "system"]) {
  await wait(30000)
  for (const role of roles) {
    for (let attempt = 1; !(role === "watch" ? watch.length : guest.seen.has(role)); attempt++) {
      if (attempt > 8) throw Error("The guest agent did not start: " + role)
      await vm.press("esc")
      await vm.press("meta_l", "r")
      await wait(2500)
      await vm.type("conhost --headless powershell -ep bypass -file c:\\vm\\boot.ps1 " + role)
      if (role === "system") {
        await vm.press("ctrl", "shift", "ret")
        await wait(5000)
        await vm.shot("approval")
        await vm.press("alt", "y")
      } else await vm.press("ret")
      await until(() => (role === "watch" ? watch.length : guest.seen.has(role)), 15000, "agent").catch(() => vm.shot("no-" + role))
    }
    console.log("agent", role)
  }
  // The Run dialog can drop the first characters while it opens. Windows then opens the script in Notepad, over the page.
  await guest.run("user", "Stop-Process -Name Notepad -ErrorAction SilentlyContinue")
  await until(() => unlocked(lastWatch()), 10000, "unlocked desktop")
}

try {
  await startAgents()
  await vm.shot("desktop")
  result.windows = await guest.run("system", `$v = Get-ItemProperty "HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"; "10.0.$($v.CurrentBuild).$($v.UBR) $($v.DisplayVersion) $($v.EditionID)"`)
  result.security = await guest.run(
    "system",
    '$g = Get-CimInstance -Namespace root/Microsoft/Windows/DeviceGuard Win32_DeviceGuard; "virtualization-based security $($g.VirtualizationBasedSecurityStatus), hypervisor $((Get-CimInstance Win32_ComputerSystem).HypervisorPresent), $((Get-CimInstance Win32_Processor).Name)"'
  )
  console.log("host", result.host, "guest", result.security)
  result.clock = await guest.run(
    "user",
    `Add-Type -TypeDefinition 'using System.Diagnostics; public static class Clock { public static long Run() { var w = Stopwatch.StartNew(); for (int i = 0; i < 200000; i++) Stopwatch.GetTimestamp(); return w.ElapsedMilliseconds * 5; } }'; "$([Clock]::Run()) ns per clock read"`
  )
  console.log(result.clock)
  result.sleepStates = await guest.run("system", "powercfg /a")
  result.displays = await guest.run(
    "system",
    `Get-CimInstance Win32_VideoController | ForEach-Object { "$($_.Name) $($_.DriverVersion) $($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" }`
  )
  const [width, height] = (await guest.run("user", `Add-Type -AssemblyName System.Windows.Forms; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; "$($b.Width)x$($b.Height)"`))
    .split("x")
    .map(Number)
  vm.setScreen({ width, height })
  console.log(result.windows, "\n" + result.displays, width, height, "\n" + result.sleepStates)
  save()
  await settle(30)
  result.browser = await prepareBrowser(guest, plan.browser)
  console.log(plan.browser, result.browser)
  await launch(guest, plan.browser)
  await until(() => latest()?.button && latest().bound, 180000, "first controls")
  // The window can still be painting, and a browser drops clicks until then.
  await wait(8000)
  await settle(15)
  await vm.shot("browser")
  // A click on an empty part of the page puts the keyboard there and shows where the page sits on the screen.
  for (let i = 0; i < 5 && !offset; i++) {
    await vm.click(Math.round(width / 2), Math.round(height * 0.7))
    offset = await until(() => reports.findLast(row => row.kind === "click")?.offset, 4000, "calibration click").catch(() => null)
  }
  if (!offset) throw Error("The page received no calibration click")
  await wait(500)
  const idle = latest()
  result.baseline = await measure(reports.length - 1)
  result.baseline.result = judge(result.baseline, idle, true).result
  console.log("baseline", JSON.stringify(result.baseline))
  save()
  if (result.baseline.result !== "pass") throw Error("The baseline did not work")
  for (let i = 1; i <= plan.count; i++) await cycle(plan.event, i)
} catch (error) {
  result.error = error.message
  console.log("::error::" + error.stack)
  process.exitCode = 1
} finally {
  await vm.shot("end")
  save()
  vm.kill()
  await Promise.race([vm.exited, wait(5000)])
  process.exit()
}
