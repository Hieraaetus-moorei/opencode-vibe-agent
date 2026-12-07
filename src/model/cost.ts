// Vibe's own meter, as ACP reports it (ARCHITECTURE §3.6).
//
// Every `usage_update` carries the session's cumulative charge in ACP's `cost` field —
// `Cost(amount=stats.session_cost, currency="USD")`, computed from the active model's own rates
// (`vibe/utils/pricing.py:session_token_cost`, `vibe/acp/agent.py:1916-1924`). It is the one
// figure that says what a turn actually cost, and the host cannot take it: OpenCode prices a turn
// from its model's own rates and accepts a reported charge only from its own protocol mappers,
// never from an AI SDK provider (`packages/core/src/aisdk.ts:879-895`,
// `packages/core/src/session/usage.ts:21-49`). No rate is published on the model either (§3.7),
// because the only input a plugin provider can price is the final internal call's prompt while a
// Vibe turn makes many calls, so a published rate states a number several times too low. So the
// meter stays here and is read by this plugin alone: one line per turn in its own log, and the
// step a surface may announce.

import { Option, Schema } from "effect"
import type { Update } from "./convert.ts"

/**
 * The ACP `Cost` a `usage_update` may carry: a cumulative amount and its ISO 4217 currency
 * (`acp/schema.py:1587-1591`, `amount` = "Total cumulative cost for session").
 *
 * Vibe sends `None` in place of it while the session has spent nothing
 * (`vibe/acp/agent.py:1920-1924`: `Cost(amount=...) if stats.session_cost > 0 else None`), so an
 * update without one is not a reading of zero: it is no reading, which is why a session's first
 * charge is its whole meter and never a delta from an invented baseline.
 */
const CHARGE = Schema.Struct({
  amount: Schema.Finite.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  currency: Schema.Literals(["USD"]),
})

/** The field of a `usage_update` that carries it, decoded so a malformed bag costs nothing. */
const UPDATE = Schema.Struct({ cost: Schema.optional(CHARGE) })

/**
 * What a `usage_update` says this session has spent, or `undefined` when it says nothing this
 * plugin can add up: no `cost` field, a field that is not a `Cost`, a negative or non-finite
 * amount, or a currency other than USD. A reading in another currency is left out rather than
 * added to a USD total — one total cannot be two currencies — and the log states USD because
 * that is the currency the runtime reports.
 */
export function costFromUpdate(update: Update): number | undefined {
  return Option.getOrUndefined(Schema.decodeUnknownOption(UPDATE)(update))?.cost?.amount
}

/**
 * What one turn added: the rise in the meter from the reading its prompt left behind.
 *
 * The meter is cumulative for the Vibe session, so a turn's own charge is a difference of two
 * readings, and a reading the turn never reported leaves it unmeasured rather than guessed. A
 * reading *below* the turn's baseline is a meter that restarted — a session reopened or replaced
 * under the same OpenCode session — and then the whole reading is that new session's spend, which
 * is what this turn ran on: a turn is never a negative charge.
 */
export function costDelta(after: number | undefined, before: number | undefined): number | undefined {
  if (after === undefined) return undefined
  return before === undefined || after < before ? after : after - before
}

/** A charge at the precision this plugin states it: four places in the log, two in a sentence. */
export function money(amount: number, places: number): string {
  return `$${amount.toFixed(places)}`
}

/**
 * How many steps of `step` USD a total has crossed: what a session's spend is announced by.
 *
 * The total is the sum of turn deltas, and a sum of decimals lands where binary floating point
 * puts it (`0.1 + 0.2` is not `0.3`), so it is kept at the four places the log states before it is
 * counted here: a total that reads `$1.0000` in the line is the total that crosses `1`.
 */
export function costSteps(total: number, step: number): number {
  return Math.floor(Number(total.toFixed(4)) / step)
}
