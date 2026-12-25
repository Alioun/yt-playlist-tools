// Sleeps and wakes a machine many times without a browser, to find a setup that always comes back.
import { until, wait } from "./vm.mjs"

export async function probe({ plan, vm, guest, unlock }) {
  const { watch } = guest
  let good = 0
  const clock = await guest.run(
    "user",
    `Add-Type -TypeDefinition 'using System.Diagnostics; public static class Clock { public static string Run() { var w = Stopwatch.StartNew(); for (int i = 0; i < 200000; i++) Stopwatch.GetTimestamp(); var a = w.ElapsedMilliseconds; w.Restart(); double x = 1; for (int i = 0; i < 200000000; i++) x = x * 1.0000001; return "clock " + a * 5 + " ns per read, loop " + w.ElapsedMilliseconds + " ms " + (x > 0); } }'; [Clock]::Run()`
  )
  console.log("PROBE", clock)
  for (let i = 1; i <= plan.probe; i++) {
    const suspended = new Promise(done => vm.events.once("SUSPEND", () => done(true)))
    void guest.run("user", `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend", $false, $false)`, 120000).catch(() => {})
    if (!(await Promise.race([suspended, wait(40000)]))) {
      console.log("PROBE no suspend", i)
      break
    }
    await wait(8000)
    const from = watch.length
    const start = Date.now()
    await vm.qmp("system_wakeup")
    const back = await until(() => watch.length > from, 40000, "wake").catch(() => null)
    console.log("PROBE wake", i, back ? Date.now() - start : "DEAD")
    if (!back) {
      const text = await vm.qmp("human-monitor-command", { "command-line": "info registers -a" })
      console.log("PROBE processors", [...text.matchAll(/[RE]IP=(\S+)[^]*?HLT=(\d)/g)].map(m => m[1] + (m[2] === "1" ? " halted" : "")).join(", "))
      await vm.shot("dead")
      await vm.press("ctrl")
      await vm.move(300, 300)
      console.log(
        "PROBE after input",
        await until(() => watch.length > from, 30000, "late").then(
          () => "alive",
          () => "dead"
        )
      )
      await vm.shot("dead-input")
      break
    }
    await wait(2000)
    const { attempt } = await unlock()
    console.log("PROBE unlocked", i, "attempts", attempt)
    good++
    await wait(3000)
  }
  console.log("PROBE RESULT", good, "of", plan.probe)
}
