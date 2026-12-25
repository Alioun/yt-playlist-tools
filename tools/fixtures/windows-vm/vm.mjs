// Starts QEMU and drives the guest through QMP: hardware-level keys and pointer, screenshots, wake.
import { spawn } from "node:child_process"
import { EventEmitter } from "node:events"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { connect } from "node:net"
import { join, resolve } from "node:path"

export const wait = ms => new Promise(done => setTimeout(done, ms))
export async function until(check, ms, what, every = 50) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw Error("Timed out: " + what)
    await wait(every)
  }
}

const hyperv = "hv_relaxed,hv_vapic,hv_spinlocks=0x1fff,hv_time,hv_vpindex,hv_synic,hv_stimer"
export async function startVm({
  disk,
  out,
  cds = [],
  cores = 4,
  memory = "8G",
  machine = "q35,accel=kvm",
  cpu = "host," + hyperv,
  firmware = "OVMF_CODE_4M.fd",
  display = "virtio-vga,xres=1280,yres=800",
  network = "e1000e",
  extra = []
}) {
  mkdirSync(out, { recursive: true })
  const vars = join(out, "vars.fd")
  // The installer writes the Windows boot entry here, so the image keeps its own copy.
  if (!existsSync(vars)) copyFileSync(existsSync(disk + ".vars") ? disk + ".vars" : "/usr/share/OVMF/OVMF_VARS_4M.fd", vars)
  const socket = resolve(out, "qmp.sock")
  rmSync(socket, { force: true })
  const args = [
    ...["-machine", machine, "-cpu", cpu, "-smp", `${cores},sockets=1,cores=${cores}`, "-m", memory],
    ...["-global", "ICH9-LPC.disable_s3=0", "-global", "ICH9-LPC.disable_s4=1", "-rtc", "base=utc"],
    ...["-drive", "if=pflash,format=raw,unit=0,readonly=on,file=/usr/share/OVMF/" + firmware, "-drive", `if=pflash,format=raw,unit=1,file=${vars}`],
    ...["-drive", `if=none,id=disk,format=qcow2,cache=unsafe,discard=unmap,detect-zeroes=unmap,file=${disk}`, "-device", "ide-hd,drive=disk,bus=ide.0,rotation_rate=1,bootindex=1"],
    ...cds.flatMap((file, i) => ["-drive", `if=none,id=cd${i},media=cdrom,readonly=on,file=${file}`, "-device", `ide-cd,drive=cd${i},bus=ide.${i + 1},bootindex=${i + 2}`]),
    ...["-netdev", "user,id=net", "-device", network + ",netdev=net", "-device", "qemu-xhci", "-device", "usb-tablet", "-vga", "none"],
    "-device",
    display,
    ...["-display", "none", "-serial", "file:" + join(out, "serial.log"), "-qmp", `unix:${socket},server=on,wait=off`],
    // The firmware's own log shows how far a wake gets.
    ...["-chardev", "file,id=firmware,path=" + join(out, "firmware.log"), "-device", "isa-debugcon,iobase=0x402,chardev=firmware", ...extra]
  ]
  const child = spawn("qemu-system-x86_64", args, { stdio: "inherit" })
  const events = new EventEmitter()
  const log = []
  const exited = new Promise(done => child.once("exit", code => done(code)))
  await until(() => existsSync(socket) || child.exitCode !== null, 10000, "QMP socket")
  if (child.exitCode !== null) throw Error("QEMU did not start")
  // Every wait on the guest would hang after an unexpected exit.
  void exited.then(code => code && console.log("QEMU exited with", code))
  const connection = connect(socket)
  const waiting = new Map()
  let buffer = ""
  let serial = 0
  connection.on("error", () => {})
  connection.on("data", chunk => {
    buffer += chunk
    const lines = buffer.split("\n")
    buffer = lines.pop()
    for (const line of lines.filter(x => x.trim())) {
      const message = JSON.parse(line)
      if (message.event) {
        log.push({ at: Date.now(), event: message.event })
        events.emit(message.event)
      } else if (waiting.has(message.id)) {
        waiting.get(message.id)(message)
        waiting.delete(message.id)
      }
    }
  })
  async function qmp(execute, params) {
    const id = ++serial
    const reply = new Promise(done => waiting.set(id, done))
    connection.write(JSON.stringify({ execute, arguments: params, id }) + "\n")
    const { error, return: value } = await reply
    if (error) throw Error(execute + ": " + error.desc)
    return value
  }
  await qmp("qmp_capabilities")

  let screen = { width: 1280, height: 800 }
  const input = events => qmp("input-send-event", { events })
  const key = (name, down) => input([{ type: "key", data: { down, key: { type: "qcode", data: name } } }])
  /** Presses a chord such as `press("alt", "p")` with a human-like hold. */
  async function press(...names) {
    for (const name of names) {
      await key(name, true)
      await wait(25)
    }
    await wait(40)
    for (const name of names.toReversed()) {
      await key(name, false)
      await wait(15)
    }
  }
  const symbols = { " ": "spc", "-": "minus", "=": "equal", "[": "bracket_left", "]": "bracket_right", "\\": "backslash", ";": "semicolon", "'": "apostrophe", ",": "comma", ".": "dot", "/": "slash" }
  const shifted = {
    "!": "1",
    "@": "2",
    "#": "3",
    $: "4",
    "%": "5",
    "&": "7",
    "*": "8",
    "(": "9",
    ")": "0",
    _: "minus",
    "+": "equal",
    "{": "bracket_left",
    "}": "bracket_right",
    "|": "backslash",
    ":": "semicolon",
    '"': "apostrophe",
    "<": "comma",
    ">": "dot",
    "?": "slash"
  }
  /** Types text on a US keyboard. */
  async function type(text) {
    for (const letter of text) {
      if (shifted[letter]) await press("shift", shifted[letter])
      else if (/[A-Z]/.test(letter)) await press("shift", letter.toLowerCase())
      else await press(symbols[letter] ?? letter)
    }
  }
  const move = (x, y) =>
    input([
      { type: "abs", data: { axis: "x", value: Math.round((x * 32767) / (screen.width - 1)) } },
      { type: "abs", data: { axis: "y", value: Math.round((y * 32767) / (screen.height - 1)) } }
    ])
  async function click(x, y) {
    await move(x, y)
    await wait(60)
    for (const down of [true, false]) {
      await input([{ type: "btn", data: { down, button: "left" } }])
      await wait(50)
    }
  }
  let shots = 0
  async function shot(name) {
    const file = `${String(++shots).padStart(3, "0")}-${name}.png`
    mkdirSync(join(out, "screens"), { recursive: true })
    await qmp("screendump", { filename: resolve(out, "screens", file), format: "png" }).catch(error => console.log("screenshot", error.message))
    return file
  }
  /** Reads the Windows sign-in screen at 1280x800: its password field, the letters in it, or the message about a wrong password. */
  async function signIn() {
    const filename = resolve(out, "sign-in.ppm")
    await qmp("screendump", { filename })
    const data = readFileSync(filename)
    rmSync(filename)
    const [head, width] = /^P6\s+(\d+)\s+\d+\s+255\s/.exec(data.subarray(0, 40).toString("latin1"))
    const pixel = (x, y) => [...data.subarray(head.length + (y * width + x) * 3).subarray(0, 3)]
    if (+width !== 1280) return { state: "other" }
    if (pixel(700, 528).every(x => x > 250) && pixel(700, 559).every(x => x > 250)) return { state: "message" }
    if (pixel(700, 477).join() !== "0,120,212") return { state: "other" }
    // Each letter is a dot, 8.65 pixels after the one before it.
    let last = 0
    for (let x = 495; x < 700; x++) for (let y = 450; y < 470; y++) if (pixel(x, y).every(value => value > 170)) last = x
    return { state: "field", letters: last ? Math.round((last - 508) / 8.65) + 1 : 0 }
  }
  return { qmp, signIn, press, type, move, click, shot, events, log, exited, setScreen: size => (screen = size), running: () => child.exitCode === null, kill: () => child.kill() }
}
