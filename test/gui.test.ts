// The desktop app's entrypoint (ARCHITECTURE §3.10, §3.11).
//
// The bundle is a file the app evaluates as CommonJS text, once per window, so the only honest
// test is the app's own: read the file, evaluate it with a `require` that throws, and drive the
// `setup` it exports with a fake window. What is asserted is what the window was asked to show,
// argument for argument, because a toast whose description is `undefined` is a bug the app would
// display as an empty rectangle rather than as a failure.

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import type { Notice } from "../src/notices.ts"

const SOURCE = readFileSync(new URL("../src/gui-experimental.cjs", import.meta.url), "utf8")

/** One tick of the host's own loop: what a `pending` promise that already resolved needs. */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** One notice as the server raises it, with only what a case cares about spelled out. */
function notice(overrides: Partial<Notice> = {}): Notice {
  return {
    id: "error-1",
    level: "error",
    title: "Vibe Agent",
    message: "runtime.placeholder no runtime was found",
    at: 1,
    ...overrides,
  }
}

/** What the bundle hands `ctx.client.rpc`: the plugin's definition, as the host reads it. */
interface NoticesDefinition {
  readonly id: string
  readonly methods: { readonly pending: unknown }
  readonly events: { readonly notice: unknown }
}

/** The toast the bundle asks a focused window to show. */
interface ToastAsk {
  readonly title: string
  readonly description: string
  readonly variant: "default" | "error"
  readonly duration: number
}

/** The system notification it sends when no window of the app has focus. */
interface NotificationAsk {
  readonly id: string
  readonly title: string
  readonly message: string
  readonly variant: "default" | "error"
}

/** What one window's context is made of, as the bundle touches it. */
interface WindowContext {
  readonly signal: AbortSignal
  readonly client: {
    rpc: (definition: NoticesDefinition) => {
      pending: () => Promise<{ notices: readonly Notice[] }>
      events: { on: (name: string, handler: (event: { data?: unknown }) => void) => () => void }
    }
  }
  readonly toast: { show: (ask: ToastAsk) => { dismiss(): void } }
  readonly attention: { notify: (ask: NotificationAsk) => Promise<{ notification: boolean; sound: boolean }> }
}

/** What the app requires of a GUI bundle's module. */
interface BundleModule {
  exports: { setup?: (ctx: WindowContext) => (() => void) | undefined }
}

/** What a case hands the bus: a notice, or a payload that is deliberately not one. */
type BundlePayload = { readonly [K in keyof Notice]?: Notice[K] | string } | readonly Notice[] | undefined

/**
 * The bundle as the app sees it: evaluated as text with `require` unavailable, then its `setup`
 * handed a window. `pending` is whatever the case wants the server to answer.
 */
function window(options: { pending?: () => Promise<{ notices: readonly Notice[] }>; focused?: boolean } = {}) {
  const module: BundleModule = { exports: {} }
  // The app's contract with a bundle: the text is evaluated with these three names in scope, and
  // `module.exports` is what it assigned. The `require` handed over throws, so a bundle that
  // reached for a module fails the case instead of resolving one.
  new Function("require", "module", "exports", SOURCE)(
    () => {
      throw new Error("a GUI bundle must not require anything")
    },
    module,
    module.exports,
  )
  const toasts: ToastAsk[] = []
  const notifications: NotificationAsk[] = []
  const subscriptions: string[] = []
  const definitions: NoticesDefinition[] = []
  const handlers = new Map<string, (event: { data?: unknown }) => void>()
  let unsubscribed = 0
  const controller = new AbortController()
  // SAFETY: a test process has no DOM, and the bundle reads `document.hasFocus()` only; the stub
  // is installed for the window's lifetime and put back by `close`.
  const globals = globalThis as { document?: { hasFocus: () => boolean } }
  const previous = globals.document
  globals.document = { hasFocus: () => options.focused ?? true }

  const ctx: WindowContext = {
    signal: controller.signal,
    client: {
      rpc: (definition) => {
        definitions.push(definition)
        return {
          pending: options.pending ?? (async () => ({ notices: [] })),
          events: {
            on: (name, handler) => {
              subscriptions.push(name)
              handlers.set(name, handler)
              return () => {
                unsubscribed += 1
              }
            },
          },
        }
      },
    },
    toast: {
      show: (toast) => {
        toasts.push(toast)
        return { dismiss: () => {} }
      },
    },
    attention: {
      notify: async (payload) => {
        notifications.push(payload)
        return { notification: true, sound: true }
      },
    },
  }

  const setup = module.exports.setup
  if (setup === undefined) throw new Error("the bundle exports no setup")
  const cleanup = setup(ctx)

  return {
    exports: module.exports,
    toasts,
    notifications,
    subscriptions,
    definitions,
    get unsubscribed() {
      return unsubscribed
    },
    /** The host disabling or reloading the plugin: the signal aborts before any cleanup runs. */
    abort() {
      controller.abort()
    },
    /** What the bus delivers: an event as the host shapes it, with unvalidated data. */
    deliver(data: BundlePayload) {
      for (const handler of handlers.values()) handler({ data })
    },
    /** The window goes away: the cleanup runs and the case's document stub leaves with it. */
    close() {
      cleanup?.()
      globals.document = previous
    },
  }
}

describe("the GUI bundle", () => {
  test("it is CommonJS text that exports a setup, and requires nothing", () => {
    // The `require` handed to the evaluator throws: a bundle that reached for a module would fail
    // here, which is the one packaging mistake the app itself reports nowhere.
    const rig = window()
    expect(rig.exports.setup).toBeFunction()
    rig.close()
  })

  test("it asks for the plugin's own rpc, with the contract the server registered", () => {
    const rig = window()
    const definition = rig.definitions[0]
    expect(definition?.id).toBe("opencode-vibe-agent")
    expect(Object.keys(definition?.methods ?? {})).toEqual(["pending"])
    expect(Object.keys(definition?.events ?? {})).toEqual(["notice"])
    expect(rig.subscriptions).toEqual(["notice"])
    rig.close()
  })
})

describe("what the window shows", () => {
  test("an error on a focused window is a toast, argument for argument", () => {
    const rig = window({ focused: true })
    rig.deliver(notice())
    expect(rig.toasts).toEqual([
      {
        title: "Vibe Agent",
        description: "runtime.placeholder no runtime was found",
        variant: "error",
        duration: 20_000,
      },
    ])
    expect(rig.notifications).toEqual([])
    rig.close()
  })

  test("a warning is the neutral tone, because it only costs a guarantee", () => {
    // The window's toast has no `warning`: `error` is for something that failed.
    const rig = window({ focused: true })
    rig.deliver(notice({ id: "warning-1", level: "warning", message: "containment.taskkill kill-on-close is not available" }))
    expect(rig.toasts).toEqual([
      {
        title: "Vibe Agent",
        description: "containment.taskkill kill-on-close is not available",
        variant: "default",
        duration: 8_000,
      },
    ])
    rig.close()
  })

  test("an unfocused window sends a notification instead, and no toast", () => {
    const rig = window({ focused: false })
    rig.deliver(notice())
    expect(rig.toasts).toEqual([])
    expect(rig.notifications).toEqual([
      {
        id: "error-1",
        title: "Vibe Agent",
        message: "runtime.placeholder no runtime was found",
        variant: "error",
      },
    ])
    rig.close()
  })

  test("the replay is shown, and a notice that arrives twice is shown once", async () => {
    // The window starts after activation, so `pending` is the only way the server's log reaches
    // it; the same notice also arrives on the bus, and the host shows one toast per id.
    const rig = window({ pending: async () => ({ notices: [notice()] }) })
    await settled()
    expect(rig.toasts).toHaveLength(1)
    rig.deliver(notice())
    expect(rig.toasts).toHaveLength(1)
    rig.close()
  })

  test("an info notice is the server's log line, and nothing here", () => {
    const rig = window()
    rig.deliver(notice({ id: "info-1", level: "info", message: "runtime.resolved /x/vibe-acp v3.2.0" }))
    expect(rig.toasts).toEqual([])
    expect(rig.notifications).toEqual([])
    rig.close()
  })

  test("a payload that is not a notice is dropped, not shown as undefined", () => {
    const rig = window()
    rig.deliver({ level: "error" })
    rig.deliver(undefined)
    rig.deliver({ ...notice(), at: "yesterday" })
    expect(rig.toasts).toEqual([])
    rig.close()
  })

  test("a server that cannot answer costs the replay, not the subscription", async () => {
    const rig = window({
      pending: async () => {
        throw new Error("the rpc was never registered")
      },
    })
    await settled()
    rig.deliver(notice())
    expect(rig.toasts).toHaveLength(1)
    rig.close()
  })

  test("the cleanup drops the subscription, and nothing is shown afterwards", () => {
    const rig = window()
    const deliver = rig.deliver.bind(rig)
    rig.close()
    expect(rig.unsubscribed).toBe(1)
    deliver(notice())
    expect(rig.toasts).toEqual([])
  })

  test("a window whose signal aborted shows nothing, even before its cleanup runs", async () => {
    // The host aborts the plugin's signal when it is disabled or reloaded, which can happen
    // before the code that owns the subscription reaches its cleanup: a replay that resolves
    // afterwards must land on a window that is already gone.
    const rig = window({ pending: async () => ({ notices: [notice()] }) })
    rig.abort()
    await settled()
    expect(rig.toasts).toEqual([])
    rig.close()
  })
})
