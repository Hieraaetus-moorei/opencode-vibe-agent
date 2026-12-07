// Every warning and error this plugin raises says one thing twice (ARCHITECTURE §3.11):
// a line in the host's log, which is what a support report starts from, and a toast on
// the surface that can show one. A repeat is dropped, because a discovery that fails on
// every request would otherwise bury the log it is meant to be read in.
//
// The toast shape asserted here is the one OpenCode's own toast takes
// (`@opencode/plugin/dist/tui/context.d.ts`, `ToastOptions`): a title, the message, a
// variant from that union and a duration in milliseconds.

import { describe, expect, test } from "bun:test"
import { NOTICE_TITLE, Notifier, type NoticeLevel, type ToastOptions } from "../src/notify.ts"

/** One notifier and both readings it produces, so a case can assert the pair in one place. */
function rig(surface?: { show: (options: ToastOptions) => void }) {
  const lines: string[] = []
  const shown: ToastOptions[] = []
  const recording = surface ?? { show: (options: ToastOptions) => shown.push(options) }
  return { lines, shown, surface: recording, notifier: new Notifier({ surface: recording, write: (line) => lines.push(line) }) }
}

describe("one notice", () => {
  test("it logs the message under the plugin's own marker", () => {
    const { lines, notifier } = rig()
    expect(notifier.notify("warning", "hostTools.disabled no JavaScript runtime")).toBe(true)
    expect(lines).toEqual(["[vibe-agent] hostTools.disabled no JavaScript runtime"])
  })

  test("it reaches the surface as the toast the host takes", () => {
    const { shown, notifier } = rig()
    notifier.notify("error", "runtime.placeholder no runtime found")
    expect(shown).toEqual([
      {
        title: NOTICE_TITLE,
        message: "runtime.placeholder no runtime found",
        variant: "error",
        duration: 20_000,
      },
    ])
  })

  test("a warning is a warning toast, and it stays up long enough to read", () => {
    const { shown, notifier } = rig()
    notifier.notify("warning", "containment.taskkill kill-on-close is not available")
    expect(shown[0]?.variant).toBe("warning")
    expect(shown[0]?.duration).toBe(8_000)
  })

  test("an info notice is a log line only", () => {
    // Nothing is wrong, so there is nothing to interrupt a session for. The level exists
    // so a caller does not have to choose between silence and a lie.
    const { lines, shown, notifier } = rig()
    expect(notifier.notify("info", "runtime.resolved /usr/local/bin/vibe-acp v3.2.0")).toBe(true)
    expect(lines).toHaveLength(1)
    expect(shown).toEqual([])
  })
})

describe("a repeated notice", () => {
  test("the second one is dropped: one line, one toast", () => {
    const { lines, shown, notifier } = rig()
    expect(notifier.notify("error", "discovery.failed stopped by the child")).toBe(true)
    expect(notifier.notify("error", "discovery.failed stopped by the child")).toBe(false)
    expect(lines).toHaveLength(1)
    expect(shown).toHaveLength(1)
  })

  test("the same message at another level is a different notice", () => {
    // The level is part of what a notice says: an error promoted from a warning once the
    // retry is gone must not disappear into the earlier warning's dedup.
    const { shown, notifier } = rig()
    const levels: readonly NoticeLevel[] = ["warning", "error"]
    for (const level of levels) notifier.notify(level, "catalog.empty discovery returned no models")
    expect(shown.map((toast) => toast.variant)).toEqual(["warning", "error"])
  })

  test("a level and a message cannot forge another notice's key", () => {
    // `warning` + " a" and `warning a` are the same string under a plain concatenation.
    const { shown, notifier } = rig()
    notifier.notify("warning", "a")
    notifier.notify("warning", "a")
    expect(shown).toHaveLength(1)
  })
})

describe("a surface that fails", () => {
  test("it costs the log line nothing", () => {
    // A TUI that was disposed under a notice must not turn a warning into an exception in
    // the code that raised it (§2.4: a notice is not worth failing a turn for).
    const { lines, notifier } = rig({
      show: () => {
        throw new Error("the renderer is gone")
      },
    })
    expect(notifier.notify("error", "runtime.placeholder no runtime found")).toBe(true)
    expect(lines).toEqual(["[vibe-agent] runtime.placeholder no runtime found"])
  })
})
