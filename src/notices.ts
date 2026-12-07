// One notice, the contract that carries it, and the log a surface replays (ARCHITECTURE §3.10,
// §3.11).
//
// A warning or an error is decided once, in the process that knows it, and read in three
// places: the host's log, a toast in the TUI, and a toast or a system notification in the
// desktop app. The server part is the one that decides, so the two surfaces have to be able to
// ask it. They ask over the plugin's own RPC: an event for what happens while a surface is
// watching, and one method that answers the log for what happened before it started.
//
// Nothing here knows where a notice is shown. The contract is plain Standard Schema — the
// objects a surface validates with — so a host can carry it without this package, and a fake
// surface is the whole rig a test needs.

import type { Rpc } from "@opencode/plugin/rpc"
import { PLUGIN_ID } from "./config.ts"

/** The three things a notice can be; a surface interrupts a session for the last two. */
export type NoticeLevel = "info" | "warning" | "error"

/**
 * One notice: what it says, how loud it is, and which notice it is.
 *
 * `id` is a digest of the level and the message, so the same sentence raised in two windows
 * carries one id. The desktop app shows a system notification at most once per id across its
 * windows, which is what keeps one problem from arriving twice.
 */
export type Notice = {
  readonly id: string
  readonly level: NoticeLevel
  readonly title: string
  readonly message: string
  /** When this process accepted it, in milliseconds. */
  readonly at: number
}

/** The title every notice carries, so one is recognisable at a glance. */
export const NOTICE_TITLE = "Vibe Agent"

/**
 * How long a toast stays up. An error is the one a user has to act on, so it holds for the
 * 20 s §3.10's startup notice used; a warning takes the 8 s OpenCode's own warnings use.
 */
export const NOTICE_DURATION: Readonly<Record<NoticeLevel, number>> = {
  info: 5_000,
  warning: 8_000,
  error: 20_000,
}

/** The levels worth interrupting a session for; `info` is a log line and nothing else. */
export const SURFACED: ReadonlySet<NoticeLevel> = new Set<NoticeLevel>(["warning", "error"])

/**
 * How many notices the log keeps. It is a replay for a surface that just started, not a
 * history: the log line in OpenCode's own log is the record that survives, and a window that
 * opens an hour late must not be shown everything that ever happened.
 */
export const NOTICE_LOG_LIMIT = 50

/** The event a surface subscribes to, and the method it calls once at startup. */
export const NOTICE_EVENT = "notice"
export const NOTICE_METHOD = "pending"

/** The event's full type: `rpc.<plugin id>.<event>`, the name the TUI's bus reports. */
export const NOTICE_EVENT_TYPE = `rpc.${PLUGIN_ID}.${NOTICE_EVENT}` as const

/**
 * The key a repeat is recognised by: the level and the message, never the message alone.
 *
 * The level is part of it, because the same sentence promoted from a warning to an error is a
 * new notice. A separator keeps `warning` + ` a` from colliding with `warning a`.
 */
export function noticeKey(level: NoticeLevel, message: string): string {
  return `${level}\u0000${message}`
}

/** FNV-1a, 32 bits. Enough to name a notice among the handful a session raises. */
function digest(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, "0")
}

/** The id of one notice, from what it says. Two processes agree on it by construction. */
export function noticeId(level: NoticeLevel, message: string): string {
  return `${level}-${digest(message)}`
}

/** One notice, stamped with the process's clock unless a test says otherwise. */
export function notice(level: NoticeLevel, message: string, at: number = Date.now()): Notice {
  return { id: noticeId(level, message), level, title: NOTICE_TITLE, message, at }
}

/**
 * The notices one activation accepted, oldest first, each level and message once.
 *
 * A repeat is dropped because a failure that recurs must leave one line per reason: discovery
 * fails once per activation and again on every refresh, and a session that kept re-raising the
 * same sentence would bury the first line that explained it. The bound drops the oldest entry
 * but remembers its key, so a notice that comes back is still a repeat and cannot push out a
 * newer one to say something a surface has already shown.
 */
export class NoticeLog {
  readonly #notices: Notice[] = []
  readonly #seen = new Set<string>()

  /** Whether this notice was news; a repeat is not kept and not replayed. */
  append(entry: Notice): boolean {
    const key = noticeKey(entry.level, entry.message)
    if (this.#seen.has(key)) return false
    this.#seen.add(key)
    this.#notices.push(entry)
    if (this.#notices.length > NOTICE_LOG_LIMIT) this.#notices.shift()
    return true
  }

  /** The log, oldest first, so a surface that replays it shows the newest last. */
  list(): readonly Notice[] {
    return [...this.#notices]
  }

  get size(): number {
    return this.#notices.length
  }
}

/** What `pending` answers: the log as it stood when the surface asked. */
export type PendingOutput = { readonly notices: readonly Notice[] }

/**
 * A Standard Schema that runs `check` and passes the value through unchanged. The host
 * validates every input and output with it; `types` only carries T for TypeScript.
 */
type PortableSchema<T> = {
  readonly "~standard": {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) => { readonly value: T } | { readonly issues: readonly { readonly message: string }[] }
    readonly types?: { readonly input: T; readonly output: T }
  }
}

const VENDOR = PLUGIN_ID

function schema<T>(check: (value: unknown) => string | null): PortableSchema<T> {
  return {
    "~standard": {
      version: 1,
      vendor: VENDOR,
      validate: (value) => {
        const issue = check(value)
        if (issue !== null) return { issues: [{ message: issue }] }
        // SAFETY: `check` accepts only values of this schema's own shape, which is the whole
        // of what it validates before the value travels.
        return { value: value as T }
      },
    },
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const LEVELS: readonly NoticeLevel[] = ["info", "warning", "error"]

function checkLevel(value: unknown): string | null {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value)
    ? null
    : "a notice's level is info, warning or error"
}

/** Whether a value is a whole notice, as a surface receives one off the bus. */
export function isNotice(value: unknown): value is Notice {
  if (!isObject(value)) return false
  if (typeof value.id !== "string" || value.id.length === 0) return false
  if (checkLevel(value.level) !== null) return false
  if (typeof value.title !== "string" || typeof value.message !== "string") return false
  return typeof value.at === "number" && Number.isFinite(value.at)
}

function checkNotice(value: unknown): string | null {
  if (!isObject(value)) return "event must be an object"
  const level = checkLevel(value.level)
  if (level !== null) return level
  return isNotice(value) ? null : "each notice must be a complete notice"
}

/**
 * The contract between the server part and a surface (ARCHITECTURE §3.10).
 *
 * `pending` is the replay: a surface calls it once, when it starts, and shows what it answers.
 * `notice` is the live channel: every notice accepted afterwards is emitted as
 * `rpc.opencode-vibe-agent.notice`. The id is the plugin's, so one plugin's events cannot be
 * mistaken for another's.
 */
export const NOTICES_RPC = {
  id: PLUGIN_ID,
  methods: {
    pending: {
      input: schema<undefined>((value) => (value === undefined ? null : "the pending method takes no input")),
      output: schema<PendingOutput>((value) => {
        if (!isObject(value)) return "output must be an object"
        const notices = value.notices
        if (!Array.isArray(notices)) return "output must be an object"
        return notices.every((entry) => isNotice(entry)) ? null : "each notice must be a complete notice"
      }),
    },
  },
  events: {
    notice: { schema: schema<Notice>(checkNotice) },
  },
} satisfies Rpc.PortableDefinition

/**
 * The server part's end of §3.10: the log a surface replays, and the live channel it listens on.
 *
 * `accept` is the notifier's sink, so everything this part raises lands here whether or not a
 * surface is reachable: the log is the record, and `attach` is what makes a notice also travel.
 */
export class NoticeChannel {
  readonly #log = new NoticeLog()
  #emit: ((notice: Notice) => void) | undefined

  /** Keeps the notice if it is news, then tells the surfaces that are listening. */
  accept(entry: Notice): void {
    if (!this.#log.append(entry)) return
    this.#emit?.(entry)
  }

  /** What `pending` answers: the log as it stood when a surface asked. */
  pending(): PendingOutput {
    return { notices: this.#log.list() }
  }

  /**
   * Publishes every accepted notice to `emit`, and answers the way to stop: the registration is
   * cleared at teardown, so an emit never outlives the rpc it belongs to.
   */
  attach(emit: (notice: Notice) => void): () => void {
    this.#emit = emit
    return () => {
      if (this.#emit === emit) this.#emit = undefined
    }
  }
}

/**
 * The sentence every resolution failure ends with, so the notice names the way out instead of
 * only what is wrong.
 */
export const PLACEHOLDER_HINT =
  "The Vibe provider stays registered with one placeholder model; select it in a session for the full steps."

/**
 * The one wording of a resolution failure (§3.10). Activation raises it, and a surface that
 * cannot reach the activation raises it too, so one missing runtime never arrives as two
 * toasts that disagree.
 */
export function runtimePlaceholder(error: string): string {
  return `${error}\n\n${PLACEHOLDER_HINT}`
}
