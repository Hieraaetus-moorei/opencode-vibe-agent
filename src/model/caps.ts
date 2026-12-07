// The one figure a discovered model carries besides its window: its output cap (ARCHITECTURE
// §3.7).
//
// Neither the wire nor the runtime states one. ACP's `build_model_config` names a model's thinking
// levels and nothing else (`vibe/acp/utils.py:191-212`), Vibe's own model settings carry a context
// window and a price and no output limit (`vibe/core/config/vibe_schema.py:232-259`), and the
// catalogue this plugin already reads for the window
// (`<vibe home>/model_catalog_cache.json`) names `max_context_length` alone. So the cap comes from
// models.dev, which is where the figure a model's row carries is published, and it is metadata for
// the host: no request is ever sized to it, and Vibe imposes no cap of its own.
//
// Every row below is one models.dev entry, in the snapshot OpenCode 2.4.3 bundles
// (`packages/core/src/models-dev/snapshot.txt`), under its `mistral` provider — the provider whose
// API Vibe runs on. The rows were read 2026-12-07, and each names its own entry because an entry
// is what a figure belongs to:
//
//   mistral-large-4-0        models.dev `mistral-large-4` (the id Vibe's catalogue names as this
//                            model's alias), `limit.output` 262144
//   mistral-medium-latest    models.dev `mistral-medium-latest`, `limit.output` 262144
//   zai-glm-5-3              models.dev `zai-glm-5-3`, `limit.output` 131072
//   zai-glm-5-3-flash        models.dev `zai-glm-5-3-flash`, `limit.output` 131072
//   deepseek-v4-1-flash-1017 models.dev `deepseek-v4-1-flash-1017`, `limit.output` 128000
//
// A model no entry names — Vibe's free-plan variant `zai-glm-5-3-flash-vibe-free`, whose id no
// list carries — keeps the host's own default. An invented cap would read as a capability the
// model does not have.

/**
 * The published output caps, keyed by the id Vibe advertises. An exact match only, and an alias
 * only where the entry states that alias: a Vibe id is the model this account runs, so a figure
 * another entry states for another model is not this one's.
 */
const CAPS = new Map<string, number>([
  ["mistral-large-4-0", 262_144],
  ["mistral-medium-latest", 262_144],
  ["zai-glm-5-3", 131_072],
  ["zai-glm-5-3-flash", 131_072],
  ["deepseek-v4-1-flash-1017", 128_000],
])

/** A model's output cap in tokens, or `undefined` when no published entry states one. */
export function outputCap(modelID: string): number | undefined {
  return CAPS.get(modelID)
}
