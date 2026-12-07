// What Mistral publishes for a model: its rates and its output cap (ARCHITECTURE §3.7).
//
// Vibe bills a turn at Mistral's own per-model prices, drawn from the plan's included
// usage, and says what a session has spent in `usage_update.cost`
// (`vibe/acp/agent.py:1916-1921`). That number does not reach OpenCode: the host prices
// a turn from its model's `cost` and takes a reported charge only from its own protocol
// mappers, never from an AI SDK provider (`core/src/session/usage.ts:21-49`,
// `core/src/aisdk.ts:879-895`). The rates are therefore published on the model instead,
// which is what every other provider's row carries.
//
// ACP carries no price at all. `build_model_config` names a model's thinking levels and
// nothing else (`vibe/acp/utils.py:191-212`), and the runtime's own table is not a
// contract to read: it ships two defaults (`vibe/core/config/vibe_schema.py:232-259`) and
// lets the remote model catalogue and a GrowthBook filter replace the rest
// (`vibe/core/config/_catalog_filter.py:31-46` prices the settings layer), so nothing
// resolved is on disk. The rates below are Mistral's published ones —
// https://docs.mistral.ai/inference/pricing, read 2026-12-07 — which are what Vibe bills
// at and what the two defaults the runtime ships agree with: `mistral-large-4-0`
// 0.7/2.1/0.07 and `mistral-medium-latest` 1.5/7.5/0.15, USD per million tokens.
//
// The output cap is models.dev's `mistral` row for the same models, read the same day.
// Mistral's model pages publish a context window and a price and never an output limit,
// so it is the only published figure that states one, and it is metadata for the host
// rather than a capability claim: no request is ever sized to it.
//
// A model this table does not name — Vibe's free-plan variant
// `zai-glm-5-3-flash-vibe-free` among them, whose id no price list carries — keeps the
// host's empty cost and its own output default. A zero rate would read as "free" in every
// picker and spend view, which is worse than an unpriced row.

/** The rates Mistral publishes for one model, in USD per million tokens. */
export interface Price {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
}

/** What the published figures establish for one model, when they establish anything. */
export interface Pricing {
  /** The model's rates, absent when no price list names it. */
  readonly cost?: Price
  /** The model's own output cap in tokens, absent when no catalogue states one. */
  readonly output?: number
}

const NOTHING: Pricing = {}

/**
 * The published figures for a model, keyed by the id Vibe advertises. An exact match only:
 * a Vibe id is the model this account runs, while an alias can belong to a second entry
 * (`zai-glm-5-3-flash-vibe-free` lists `zai-glm-5-3-flash`), and pricing one variant with
 * the other's rates would be an invention.
 */
const PUBLISHED = new Map<string, Pricing>([
  // Mistral Large 4 and Mistral Medium 3.5 are the two models the runtime also ships
  // defaults for, and their published rates are those defaults.
  ["mistral-large-4-0", { cost: { input: 0.7, output: 2.1, cacheRead: 0.07 }, output: 262_144 }],
  ["mistral-medium-latest", { cost: { input: 1.5, output: 7.5, cacheRead: 0.15 }, output: 262_144 }],
  ["zai-glm-5-3", { cost: { input: 1.4, output: 4.4, cacheRead: 0.14 }, output: 131_072 }],
  ["zai-glm-5-3-flash", { cost: { input: 0.15, output: 0.5, cacheRead: 0.03 }, output: 131_072 }],
  ["deepseek-v4-1-flash-1017", { cost: { input: 0.3, output: 1.2, cacheRead: 0.007 }, output: 128_000 }],
])

export function pricing(modelID: string): Pricing {
  return PUBLISHED.get(modelID) ?? NOTHING
}
