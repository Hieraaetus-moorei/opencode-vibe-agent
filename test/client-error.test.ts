// What a child's own error becomes at the boundary (ARCHITECTURE §5, §3.1).
//
// A `session/prompt` the runtime rejects carries a code, a message and sometimes a `data`
// bag. The code is read: `PRE_ADMISSION` and `refusedBeforeAdmission` decide from it whether
// a turn started, and that decides whether the in-flight marker is cleared. The message is
// shown, so it is sanitised. The `data` bag is read by nothing, and the ACP SDK notes it can
// carry MCP environment and header values — a credential with no reader is a credential that
// should not be copied into an Error the host keeps.

import { describe, expect, test } from "bun:test"
import { harness, userPrompt } from "./lib/harness.ts"

describe("an error a child raised", () => {
  test("its code survives, because admission reads it, and its data does not", async () => {
    const h = harness({
      turns: [
        [
          {
            failPrompt: "upstream refused the turn",
            failCode: -32000,
            failData: { apiKey: "sk-abc123def456", mcp: { Authorization: "bearer abcdef" } },
          },
        ],
      ],
    })
    try {
      const result = await h.settle({ prompt: userPrompt("go") })
      expect(result.error).toBeDefined()
      // SAFETY: `translate` builds the error this provider rejects a turn with, and this is
      // the shape it publishes: `code` when ACP gave one, and nothing else of its own.
      const error = result.error as Error & { code?: number; data?: unknown }
      // The code is a fact about where the failure happened and what may run next.
      expect(error.code).toBe(-32000)
      // Nothing reads the bag, and it can hold what the runtime put in an MCP environment.
      expect(error.data).toBeUndefined()
      expect(Object.keys(error)).toEqual(["code"])
    } finally {
      await h.dispose()
    }
  }, 30_000)

  test("a credential printed into the message is redacted, at any length", async () => {
    // A live 401 printed the key itself. The message is what reaches the user, so the shape
    // rule has to catch it even though nothing named it and it is short (§5).
    const h = harness({
      turns: [[{ failPrompt: "upstream 401: sk-abc123def456 rejected by the gateway", failCode: -32000 }]],
    })
    try {
      const result = await h.settle({ prompt: userPrompt("go") })
      // SAFETY: a rejected turn is an `Error`, which is what the rejection carries.
      const message = String((result.error as Error).message)
      expect(message).toContain("[redacted]")
      expect(message).not.toContain("sk-abc123def456")
    } finally {
      await h.dispose()
    }
  }, 30_000)
})
