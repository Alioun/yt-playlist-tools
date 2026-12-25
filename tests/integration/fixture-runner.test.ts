import { expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const runner = resolve(import.meta.dir, "../../scripts/run-fixture-gates.ts")

for (const kill of [false, true])
  test(`negatives leave tracked files untouched ${kill ? "after SIGKILL" : "during checking and clean up afterwards"}`, async () => {
    const root = mkdtempSync(join(tmpdir(), "fixture-runner-test-"))
    const at = (file: string) => join(root, file)
    const target = "tools/fixtures/clear-all/isolated-negative.ts"
    const original = "export const value: number = 1\n"
    const broken = 'export const value: number = "broken"\n'
    let child: ReturnType<typeof Bun.spawn> | undefined
    let isolated: string | undefined
    try {
      mkdirSync(at("tools/fixtures/clear-all"), { recursive: true })
      mkdirSync(at("bin"))
      writeFileSync(at(target), original)
      writeFileSync(at("tools/fixtures/clear-all/negative-tsconfig.json"), "{}")
      writeFileSync(at("tools/fixtures/clear-all/probe.template"), broken)
      writeFileSync(at("tools/fixtures/clear-all/negatives.json"), JSON.stringify([{ id: "probe", template: "probe.template", materializeAs: target, line: 1, expectedCodes: [2322] }]))
      // The checker pauses with the broken input in place so the test observes the active case.
      writeFileSync(
        at("bin/node"),
        `#!${process.execPath}
import { existsSync, readFileSync, writeFileSync } from "node:fs";
if (readFileSync(${JSON.stringify(target)}, "utf8") !== ${JSON.stringify(broken)}) process.exit(2);
writeFileSync(${JSON.stringify(at("ready"))}, process.cwd());
const deadline = Date.now() + 5000;
while (!existsSync(${JSON.stringify(at("release"))}) && Date.now() < deadline) await Bun.sleep(5);
console.log(${JSON.stringify(`${target}(1,1): error TS2322: probe`)});
writeFileSync(${JSON.stringify(at("finished"))}, "");
process.exit(1);
`
      )
      chmodSync(at("bin/node"), 0o755)
      for (const command of [
        ["git", "init", "-q"],
        ["git", "add", "."]
      ]) {
        const result = Bun.spawnSync(command, { cwd: root, stdout: "pipe", stderr: "pipe" })
        expect(result.exitCode).toBe(0)
      }
      const status = () => Bun.spawnSync(["git", "status", "--porcelain", "--untracked-files=no"], { cwd: root }).stdout.toString()
      const before = status()
      const running = Bun.spawn([process.execPath, "--no-env-file", runner, "--only", "clear-all negatives", "--logs", at("logs")], {
        cwd: root,
        env: { ...process.env, PATH: `${at("bin")}:${process.env.PATH}` },
        stdout: "pipe",
        stderr: "pipe"
      })
      child = running
      const stdout = new Response(running.stdout).text()
      const stderr = new Response(running.stderr).text()
      const waitFor = async (file: string) => {
        const deadline = Date.now() + 5000
        while (!existsSync(at(file)) && Date.now() < deadline) await Bun.sleep(5)
        expect(existsSync(at(file))).toBe(true)
      }
      await waitFor("ready")
      isolated = readFileSync(at("ready"), "utf8")
      expect(isolated).not.toBe(root)
      expect(status()).toBe(before)
      expect(readFileSync(at(target), "utf8")).toBe(original)
      expect(readFileSync(join(isolated, target), "utf8")).toBe(broken)
      if (kill) child.kill("SIGKILL")
      writeFileSync(at("release"), "")
      await child.exited
      await waitFor("finished")
      expect(status()).toBe(before)
      expect(readFileSync(at(target), "utf8")).toBe(original)
      if (!kill) {
        expect(child.exitCode).toBe(0)
        expect(await stdout).toContain("1 of 1 negatives")
        expect(await stderr).toBe("")
        expect(existsSync(isolated)).toBe(false)
      } else {
        await Promise.all([stdout, stderr])
      }
    } finally {
      writeFileSync(at("release"), "")
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
      if (isolated) rmSync(isolated, { recursive: true, force: true })
      rmSync(root, { recursive: true, force: true })
    }
  }, 15000)
