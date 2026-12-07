// What activation does with the one channel a surface reads (ARCHITECTURE §3.10, §3.11, §2.4).
//
// The channel is soft by design: a host that publishes no `rpc` group, or one whose domain
// refuses the definition, costs the toasts — never the activation that serves every turn. The
// other half of the contract is that a warning the notifier accepts also reaches
// `registration.events.emit("notice", …)` and `pending`, which is what makes one sender one
// reading on a surface.
//
// Both are driven against the real activation, with a context that answers only what activation
// reads: `binary` is not a path, so the runtime resolution is refused in `optionFailure` and
// nothing is spawned on its strength.

import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin/effect"
import { Cause, Effect, Exit, Stream } from "effect"
import plugin from "../src/plugin.ts"
import { PRESTART_REFUSAL } from "../src/config.ts"
import { NOTICE_TITLE, noticeId, type Notice, type PendingOutput } from "../src/notices.ts"

/** One notice a registration published, under the event it published it on. */
interface Published {
  readonly name: string
  readonly data: Notice
}

/**
 * A host context with only the members activation reads. `rpc` is left out unless the case gives
 * one, which is the first case's whole point: `ctx.rpc.register` on a host that publishes no
 * group throws before an Effect exists.
 */
function context(options: Record<string, unknown>, overrides: { readonly rpc?: unknown } = {}): Plugin.Context {
  const rows = new Map<string, unknown>()
  /** A domain that only records: what activation binds, not what a turn runs. */
  const bound = <T>(add: (draft: { add: (item: T) => void }) => void) =>
    Effect.sync(() => {
      add({ add: () => {} })
      return { dispose: Effect.void }
    })
  return {
    options,
    location: { directory: process.cwd() },
    storage: {
      get: (key: string) => Effect.sync(() => rows.get(key) as never),
      set: (key: string, value: unknown) => Effect.sync(() => void rows.set(key, value)),
      remove: (key: string) => Effect.sync(() => void rows.delete(key)),
    },
    // These cases prompt nothing, ask for no session directory and relay no assertion:
    // activation only binds the domains, so a stub that fails loudly is the honest shape.
    session: {
      get: () => Effect.die(new Error("no session was read")),
      prompt: () => Effect.die(new Error("no session was prompted")),
      hook: () => Effect.succeed({ dispose: Effect.void }),
    },
    permission: {
      assert: () => Effect.die(new Error("no permission was asserted")),
      reply: () => Effect.die(new Error("no permission was replied")),
    },
    skill: { transform: (add: (draft: { add: (skill: unknown) => void }) => void) => bound(add) },
    provider: {
      transform: (add: (draft: { add: (model: unknown) => void }) => void) => bound(add),
      reload: () => Effect.void,
    },
    aisdk: { hook: () => Effect.succeed({ dispose: Effect.void }) },
    command: { transform: (add: (draft: { add: (command: unknown) => void }) => void) => bound(add) },
    event: { subscribe: () => Stream.empty },
    ...overrides,
  } as unknown as Plugin.Context
}

/** The rpc domain a case gives activation: one registration, recorded rather than published. */
function domain() {
  const published: Published[] = []
  let ask: (() => Promise<PendingOutput>) | undefined
  return {
    published,
    /** What a surface calls: the `pending` method the plugin registered on this domain. */
    pending: (): Promise<PendingOutput> => {
      if (ask === undefined) throw new Error("nothing was registered")
      return ask()
    },
    domain: {
      register: (
        _definition: unknown,
        handlers: { readonly pending: () => Effect.Effect<PendingOutput, unknown> },
      ) => {
        ask = () => Effect.runPromise(handlers.pending())
        return Effect.succeed({
          dispose: Effect.void,
          events: {
            emit: (name: string, data: Notice) => Effect.sync(() => void published.push({ name, data })),
          },
        })
      },
    },
  }
}

/** One activation's answer, and every line the notifier wrote to the server's stderr. */
interface Activation {
  readonly exit: Exit.Exit<void, never>
  readonly lines: readonly string[]
}

/**
 * Runs the activation the host runs. The lines are captured from `console.error`, which is the
 * default the notifier writes to and the stream OpenCode records in its own log directory.
 */
async function activate(options: Record<string, unknown>, overrides: { readonly rpc?: unknown } = {}): Promise<Activation> {
  const lines: string[] = []
  const spy = spyOn(console, "error").mockImplementation((line: string) => void lines.push(line))
  try {
    const exit = await Effect.runPromiseExit(Effect.scoped(plugin.effect(context(options, overrides))))
    return { exit, lines }
  } finally {
    spy.mockRestore()
  }
}

/** One tick of the host's own loop, for an emit the activation forked. */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** The options every case starts from: no runtime resolution and no bridge, so nothing spawns. */
const QUIET = { binary: 42, prestart: false, hostTools: null } as const

// Activation reads `$OPENCODE_CONFIG_DIR`, so a case points it at a file it owns rather than at
// whatever the machine running the suite has there.
const directory = mkdtempSync(join(tmpdir(), "vibe-activation-"))
const settingsFile = join(directory, "vibe-agent.json")
const previous = process.env.OPENCODE_CONFIG_DIR

beforeAll(() => {
  process.env.OPENCODE_CONFIG_DIR = directory
})

afterAll(() => {
  if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
  else process.env.OPENCODE_CONFIG_DIR = previous
  rmSync(directory, { recursive: true, force: true })
})

describe("a host with no rpc group", () => {
  test("it activates, and the one line says what the toasts cost", async () => {
    rmSync(settingsFile, { force: true })
    const { exit, lines } = await activate({ ...QUIET })
    expect(exit._tag).toBe("Success")
    expect(lines).toContain("[vibe-agent] notices.unavailable this host publishes no rpc domain")
  })

  test("a domain that refuses the definition costs the toasts, not the activation", async () => {
    // `register` failing is the same soft failure as a missing group: §2.4 makes a surface this
    // part cannot reach a logged line, and the provider keeps serving every turn.
    const rpc = { register: () => Effect.fail(new Error("the definition was refused")) }
    const { exit, lines } = await activate({ ...QUIET }, { rpc })
    expect(exit._tag).toBe("Success")
    expect(lines).toContain("[vibe-agent] notices.unavailable the definition was refused")
  })
})

describe("what activation publishes", () => {
  test("a warning it accepts reaches the surface's event, and its replay", async () => {
    // The settings file's ignored entry is one warning this part raises, and a surface started
    // before it hears the event while one that starts afterwards reads the same notice back.
    writeFileSync(settingsFile, JSON.stringify({ nope: true }), "utf8")
    const rig = domain()
    const { exit, lines } = await activate({ ...QUIET }, { rpc: rig.domain })
    expect(exit._tag).toBe("Success")
    await settled()

    const message = `vibe-agent: ${settingsFile} is partly ignored: unknown key "nope" is ignored`
    // The log line, not the marker: `Notifier` is the place that composes it (§3.11).
    expect(lines.some((line) => line.endsWith(message))).toBe(true)
    // One event, argument for argument: the same notice `Notifier` logged, not a summary of it.
    const published = rig.published.filter((entry) => entry.data.message === message)
    expect(published).toHaveLength(1)
    expect(published[0]?.name).toBe("notice")
    expect(published[0]?.data.level).toBe("warning")
    expect(published[0]?.data.title).toBe(NOTICE_TITLE)
    expect(published[0]?.data.id).toBe(noticeId("warning", message))

    // And the log `pending` answers holds it once, so a late surface is not blind to it.
    const answered = await rig.pending()
    expect(answered.notices.filter((entry) => entry.message === message)).toHaveLength(1)
    expect(answered.notices.map((entry) => entry.id)).toContain(noticeId("warning", message))
  })
})

describe("a plugin option that is refused", () => {
  test("a `prestart` that is neither boolean notifies before it refuses the activation", async () => {
    // The refusal fails activation, and the toast is the only reading of it a user who is not in
    // a session has. §3.11's rule is the one `containment` follows: report, then throw.
    rmSync(settingsFile, { force: true })
    const rig = domain()
    const { exit, lines } = await activate({ ...QUIET, prestart: "yes" }, { rpc: rig.domain })
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isSuccess(exit)) throw new Error("unreachable")
    expect(Cause.squash(exit.cause)).toBeInstanceOf(Error)
    expect((Cause.squash(exit.cause) as Error).message).toBe(PRESTART_REFUSAL)
    expect(lines).toContain(`[vibe-agent] ${PRESTART_REFUSAL}`)
    // Before the throw, so the surface has it even though the activation is gone by then.
    await settled()
    expect(rig.published.map((entry) => entry.data.message)).toContain(PRESTART_REFUSAL)
  })
})
