import type { RuntimePort } from "./runtime"

type NativeListener = Parameters<RuntimePort["onMessage"]["addListener"]>[0]

/**
 * MV3 needs the message listener in the worker's first turn, but the routers exist only once the store is
 * ready. The gate is that first-turn listener: it holds each message until `open()`, then hands it to the
 * routers that listen through `runtime`, as the browser would. A message nobody claims gets `undefined`.
 *
 * Whoever answers without the store listens through `early` instead and hears each message first. The gate never holds a
 * message they claim. The browser takes the first answer, so the gate's `undefined` could beat theirs.
 */
export function createRuntimeGate(native: RuntimePort) {
  const listeners = new Set<NativeListener>()
  const earlyListeners = new Set<NativeListener>()
  const waiting: (() => void)[] = []
  const answered = new Set<() => void>()
  let open = false
  function offer(to: ReadonlySet<NativeListener>, ...delivery: Parameters<NativeListener>): boolean {
    let claimed = false
    for (const listener of [...to]) {
      try {
        if ((listener(...delivery) as unknown) === true) claimed = true
      } catch {}
    }
    return claimed
  }
  function deliver(message: unknown, sender: Parameters<NativeListener>[1], sendResponse: Parameters<NativeListener>[2]): boolean {
    const respond = (value: unknown) => {
      sendResponse(value)
      for (const listener of [...answered]) {
        try {
          listener()
        } catch {}
      }
    }
    return offer(listeners, message, sender, respond)
  }
  native.onMessage.addListener((message, sender, sendResponse) => {
    if (offer(earlyListeners, message, sender, sendResponse)) return true
    if (open) return deliver(message, sender, sendResponse)
    waiting.push(() => {
      if (!deliver(message, sender, sendResponse)) sendResponse(undefined)
    })
    return true
  })
  const port = (to: Set<NativeListener>): RuntimePort => ({
    sendMessage: message => native.sendMessage(message),
    onMessage: {
      addListener(listener) {
        to.add(listener)
      },
      removeListener(listener) {
        to.delete(listener)
      }
    }
  })
  return {
    runtime: port(listeners),
    early: port(earlyListeners),
    /** Runs after each answer, so state that a message changed can be re-read. */
    onAnswered(listener: () => void) {
      answered.add(listener)
      return () => {
        answered.delete(listener)
      }
    },
    open() {
      if (open) return
      open = true
      for (const run of waiting.splice(0)) run()
    }
  }
}
