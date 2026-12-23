import type { Deadline } from "../../shared/rpc/rpc"

export function returnChecks(options: {
  deadline: Deadline
  eligible(): boolean
  ready(): boolean
  attempt(): Promise<boolean>
  cancel(): void
}) {
  let pending: Promise<boolean> | undefined
  let interrupt = () => {}
  let generation = 0

  function wait(ms: number, work?: () => Promise<boolean>) {
    return new Promise<boolean>(resolve => {
      const finish = (ok: boolean) => { cancelTimer(); resolve(ok) }
      interrupt = () => finish(false)
      const cancelTimer = options.deadline(ms, () => {
        if (work) options.cancel()
        finish(!work)
      })
      if (work) void work().then(finish, () => finish(false))
    })
  }
  async function run(ticket: number, retry: boolean, first: (() => Promise<boolean>) | undefined, budget: number) {
    const current = () => generation === ticket && options.eligible()
    if (!current()) return false
    if (budget <= 0) return false
    if ((!first && options.ready()) || await wait(budget, first ?? options.attempt)) return current()
    if (!retry || !current() || !await wait(1000) || !current()) return false
    return options.ready() || await wait(2000, options.attempt) && current()
  }
  return {
    start(retry = true, first?: () => Promise<boolean>, budget = 2000) {
      if (pending) return pending
      const request = run(generation, retry, first, budget).finally(() => { if (pending === request) pending = undefined })
      pending = request
      return request
    },
    stop() {
      generation++
      interrupt()
      options.cancel()
      pending = undefined
    }
  }
}
