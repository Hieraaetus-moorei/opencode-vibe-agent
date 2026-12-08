// What the plugin answers OpenCode's compaction request with (ARCHITECTURE §3.3).
//
// Vibe's own summary never crosses ACP: `/compact` answers with a checkpoint pair whose
// detail is its length alone (`vibe/acp/commands/controller.py:211-240`,
// `vibe/acp/utils.py:228-262`), and `session/load` replays no summary either. So the host's
// checkpoint is written from the request it would have sent, and from nothing else: the
// objective the conversation opened with and the asks it ended on. The plugin stores none of
// it — the row is the host's own.

import { requestLines } from "../model/prompt.ts"

/** One request message as the `compaction` hook carries it. */
export interface CompactMessage {
  readonly role?: unknown
  readonly content?: unknown
}

/** The longest objective the summary carries. */
const OBJECTIVE_MAX = 800
/** The longest one recent ask carries. */
const RECENT_MAX = 300
/** How many of the newest asks the summary keeps. */
const RECENT_KEPT = 3
/** What one line says when the request carried no user text to draw on. */
const EMPTY = "Earlier conversation, summarized by Mistral Vibe before its own compaction."

/** `text`, cut to `max` characters with an ellipsis when it was longer. */
function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/**
 * One request message's own text, or none: another role carries no ask, and a compaction
 * checkpoint is the host's earlier summary rather than something the user said.
 */
function asked(message: CompactMessage): string | undefined {
  if (message.role !== "user") return undefined
  const lines = requestLines(message.content)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const first = lines[0]
  if (first === undefined || first.startsWith("<conversation-checkpoint>")) return undefined
  return lines.join("\n")
}

/**
 * The summary the plugin hands OpenCode for a compaction it answered itself. Deterministic
 * and bounded: the objective, then the newest asks the conversation ended on, which is what
 * a model reading the checkpoint later needs and what the host's own tail keeps verbatim.
 */
export function compactSummary(messages: ReadonlyArray<CompactMessage>): string {
  const asks: string[] = []
  for (const message of messages) {
    const text = asked(message)
    if (text !== undefined) asks.push(text)
  }
  const objective = asks[0]
  if (objective === undefined) return EMPTY
  const recent = asks.slice(1).slice(-RECENT_KEPT)
  const lines = [EMPTY, "", "Objective:", cut(objective, OBJECTIVE_MAX)]
  if (recent.length > 0) {
    lines.push("", "Latest requests:", ...recent.map((text) => `- ${cut(text, RECENT_MAX)}`))
  }
  return lines.join("\n")
}
