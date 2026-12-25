// Installs Windows into an empty disk without a person. Usage: node install.mjs <disk> <out> <windows.iso> <answers.iso>
import { copyFileSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { startVm, wait } from "./vm.mjs"

const [disk, out, ...cds] = process.argv.slice(2)
const vm = await startVm({ disk, out, cds, gpu: "virtio", memory: "10G" })
const started = Date.now()
// The Windows disc asks for a key before it boots. Later boots start from the disk.
for (let i = 0; i < 30; i++) {
  await vm.press("spc")
  await wait(500)
}
let done = false
void vm.exited.then(() => (done = true))
const serial = () => {
  try {
    return readFileSync(join(out, "serial.log"), "latin1")
  } catch {
    return ""
  }
}
for (let i = 0; !done && Date.now() - started < 60 * 60000; i++) {
  if (i % 6 === 0) await vm.shot("install")
  await Promise.race([vm.exited, wait(5000)])
}
const minutes = ((Date.now() - started) / 60000).toFixed(1)
console.log(serial().replace(/[^\n -~]/g, ""))
if (!done) vm.kill()
if (!done || !serial().includes("setup: complete")) throw Error("The install did not finish after " + minutes + " minutes")
copyFileSync(join(out, "vars.fd"), disk + ".vars")
console.log("Installed in", minutes, "minutes")
