// The plugin's TUI entrypoint (D8, ARCHITECTURE §3.10, §3.11, §3.12).
//
// The server part has no way to tell a user anything: its Effect context carries `event`
// (subscribe only) and `rpc`, and no UI surface. So the sentence a user must not miss — the
// runtime is missing or too old, here is the command — is shown here, where a TUI plugin
// does have `ui.toast.show`.
//
// This is also where `vibe-agent.json` is read, for the same reason the server reads it: the
// host hands a server-reported TUI plugin no plugin options at all
// (`packages/tui/src/plugin/context.tsx`, `serverTuiPlugins`), so an entrypoint that judged
// only `options` judged a different runtime than the server had refused. The file is what
// both parts read.

import type { Plugin } from "@opencode/plugin/tui"
import type { PluginOptions } from "@opencode/plugin"
import { PLUGIN_ID } from "./config.ts"
import { NOTICE_TITLE, Notifier, type NoticeLevel } from "./notify.ts"
import { binarySetting, readSettings, resolveOptions, settingsPath, settingsWarning } from "./settings.ts"
import { resolveRuntime, type LocateOptions, type RuntimeResolution, type VersionProbe } from "./runtime/locate.ts"

export interface StartupToast {
  readonly title: string
  readonly message: string
}

/** One thing the TUI says at startup, at the level it says it at. */
export interface StartupNotice {
  readonly level: NoticeLevel
  readonly message: string
}

/** What the entrypoint reads besides the environment: the file and the probe, injectable. */
export interface StartupOptions extends LocateOptions {
  /** The settings file to read; the environment's own by default. */
  readonly settings?: string
  /** The `--version` probe; injectable so a test spawns nothing, as `resolveRuntime` takes it. */
  readonly run?: VersionProbe
  readonly probeTimeoutMs?: number
}

/** The sentence every resolution failure ends with, so the toast names the way out. */
const PLACEHOLDER_HINT =
  "The Vibe provider stays registered with one placeholder model; select it in a session for the full steps."

/**
 * The runtime notice, or `undefined` when a usable runtime resolved. One function, so every
 * surface words the same failure the same way.
 */
function runtimeNotice(resolved: RuntimeResolution): StartupNotice | undefined {
  if (resolved.runtime !== undefined) return undefined
  return { level: "error", message: `${resolved.error}\n\n${PLACEHOLDER_HINT}` }
}

/**
 * What one TUI startup says, in order: what the settings file had to ignore, what an option
 * this part cannot honour cost, then the runtime. This runs the same `resolveRuntime`
 * activation runs — a second read of the same facts, not a second copy of the rule — and one
 * bounded `--version` spawn at startup.
 */
export async function startupNotices(options: PluginOptions, locate: StartupOptions = {}): Promise<StartupNotice[]> {
  const path = locate.settings ?? settingsPath(locate.env, locate.home)
  const file = readSettings(path)
  const notices: StartupNotice[] = []
  const ignored = settingsWarning(path, file.warnings)
  if (ignored !== undefined) notices.push({ level: "warning", message: ignored })
  const merged = resolveOptions({ pluginOptions: options, file, path })
  for (const message of merged.warnings) notices.push({ level: "warning", message })
  const binary = binarySetting(merged.settings.binary)
  const resolved = await resolveRuntime(binary === undefined ? locate : { ...locate, binary })
  const failure = runtimeNotice(resolved)
  if (failure !== undefined) notices.push(failure)
  return notices
}

/**
 * What one TUI startup says about the runtime alone, or `undefined` when there is nothing to
 * say. Kept apart from `startupNotices` so a caller with no settings file in hand reads the
 * same sentence without reading one.
 */
export async function startupToast(
  options: PluginOptions,
  locate: StartupOptions = {},
): Promise<StartupToast | undefined> {
  const binary = binarySetting(options.binary)
  const resolved = await resolveRuntime(binary === undefined ? locate : { ...locate, binary })
  const notice = runtimeNotice(resolved)
  return notice === undefined ? undefined : { title: NOTICE_TITLE, message: notice.message }
}

// Written against `Definition` rather than through `Plugin.define`, which only returns
// its argument: the package's TUI entry re-exports Solid helpers, and their `solid-js`
// peer exists only inside the host, so importing it here would make this module demand
// the host's dependencies.
const plugin: Plugin.Definition = {
  id: PLUGIN_ID,
  setup: async ({ ui, options }) => {
    // The one surface this plugin has at startup (§3.10): the toast above this session.
    const notifier = new Notifier({ surface: { show: (toast) => ui.toast.show(toast) } })
    for (const notice of await startupNotices(options)) notifier.notify(notice.level, notice.message)
  },
}

export default plugin
