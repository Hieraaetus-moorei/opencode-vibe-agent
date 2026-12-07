// What Vibe says a turn cost, and what this plugin does with it (ARCHITECTURE §3.6).
//
// Two halves: the arithmetic — the ACP `Cost`, a turn's delta, the step a total is counted in —
// and the turn as the fake runtime reports it, which is the only way to prove the line is written
// at settle, once per turn, and that the step reaches the notifier the plugin wires.

import { describe, expect, test } from "bun:test"
import { costDelta, costFromUpdate, costSteps, money } from "../src/model/cost.ts"
import { MemoryStorage, conversation, harness, userPrompt } from "./lib/harness.ts"

describe("the charge a usage update carries", () => {
  test("is the cumulative USD amount ACP's Cost names", () => {
    expect(costFromUpdate({ cost: { amount: 0.42, currency: "USD" } })).toBe(0.42)
    // A reading of zero is a reading: Vibe sends `null` instead while nothing is spent, and the
    // two mean different things to a turn's delta.
    expect(costFromUpdate({ cost: { amount: 0, currency: "USD" } })).toBe(0)
  })

  test("is no charge when the field is something else", () => {
    // `null` is what the runtime sends while nothing is spent, and the rest is a field no total
    // can be built from: it is skipped rather than read as zero, because a zero would say the
    // session had been charged nothing while a currency nobody adds is not that statement.
    const readings: unknown[] = [
      null,
      undefined,
      {},
      { amount: 1 },
      { currency: "USD" },
      { amount: "1", currency: "USD" },
      { amount: -1, currency: "USD" },
      { amount: Number.NaN, currency: "USD" },
      { amount: Number.POSITIVE_INFINITY, currency: "USD" },
      { amount: 1, currency: "EUR" },
      "USD",
      1,
    ]
    for (const cost of readings) expect(costFromUpdate({ cost })).toBeUndefined()
  })
})

describe("what one turn added", () => {
  test("is the rise in the meter from the reading its prompt left behind", () => {
    expect(costDelta(1.25, 0.75)).toBe(0.5)
    expect(costDelta(1.25, 0)).toBe(1.25)
    // A turn that read the meter twice and spent nothing between the reads added nothing.
    expect(costDelta(0.75, 0.75)).toBe(0)
  })

  test("is the whole reading when the meter restarted under the turn", () => {
    // A session reopened or replaced starts its count at zero, so a reading below the turn's
    // baseline is that new session's own spend — a turn is never a negative charge.
    expect(costDelta(0.4, 5)).toBe(0.4)
    expect(costDelta(0, 5)).toBe(0)
  })

  test("is unknown when the turn reported no reading", () => {
    expect(costDelta(undefined, 5)).toBeUndefined()
    expect(costDelta(undefined, undefined)).toBeUndefined()
  })
})

test("a total is counted in the steps it has crossed", () => {
  expect(costSteps(0.99, 1)).toBe(0)
  expect(costSteps(1, 1)).toBe(1)
  expect(costSteps(2.5, 1)).toBe(2)
  expect(costSteps(5, 2.5)).toBe(2)
  // A total is a sum of decimal deltas, and binary floating point puts `0.7 + 0.3` just under
  // `1`: a step the line states as crossed is the step that is counted.
  expect(costSteps(0.7 + 0.3, 1)).toBe(1)
})

test("a money figure is stated at the precision its reader gets", () => {
  expect(money(0.25, 4)).toBe("$0.2500")
  expect(money(1.5, 2)).toBe("$1.50")
  expect(money(0, 4)).toBe("$0.0000")
})

describe("the cost a turn is charged", () => {
  test("is one line per turn, with the turn's own charge and the session's total", async () => {
    const lines: string[] = []
    const h = harness(
      {
        turns: [
          [{ text: "a" }, { usage: { promptTokens: 900, completionTokens: 100, cost: { amount: 0.25, currency: "USD" } } }],
          [{ text: "b" }, { usage: { promptTokens: 1900, completionTokens: 200, cost: { amount: 0.6, currency: "USD" } } }],
        ],
      },
      { record: (line) => lines.push(line) },
    )
    await h.settle({ prompt: userPrompt("one") })
    await h.settle({ prompt: conversation("one", "two") })
    // The meter is cumulative, so the second turn is charged the rise and the total is the meter:
    // a session that reported 0.25 and then 0.6 spent 0.6, of which this turn was 0.35.
    expect(lines).toEqual([
      "cost.turn session=session-1 turn=$0.2500 total=$0.2500 model=test-model",
      "cost.turn session=session-1 turn=$0.3500 total=$0.6000 model=test-model",
    ])
    await h.dispose()
  })

  test("is not charged a session's history when a reopen reports what it spent", async () => {
    // A new Vibe session has spent nothing, and the runtime omits the charge rather than stating
    // zero (`vibe/acp/agent.py:1920-1924`), so the first reading a turn sees is the whole meter —
    // which for a session that just started is this turn's own spend.
    const lines: string[] = []
    const h = harness(
      { turns: [[{ text: "a" }, { usage: { cost: { amount: 0.5, currency: "USD" } } }]] },
      { record: (line) => lines.push(line) },
    )
    await h.settle({ prompt: userPrompt("one") })
    expect(lines).toEqual(["cost.turn session=session-1 turn=$0.5000 total=$0.5000 model=test-model"])
    await h.dispose()
  })

  test("a meter that restarted under a reopened session is the new session's spend", async () => {
    // The row says the Vibe session spent 2.5 before it was closed, and the session it reopens
    // counts again from zero: the turn that reads 0.4 was charged 0.4, not -2.1.
    const storage = new MemoryStorage()
    const first = harness(
      { turns: [[{ text: "a" }, { usage: { cost: { amount: 2.5, currency: "USD" } } }]] },
      { storage },
    )
    await first.settle({ prompt: userPrompt("one") })
    await first.dispose()

    const lines: string[] = []
    const revived = harness(
      {
        load: { replay: [{ usage: { promptTokens: 10, completionTokens: 1, cost: { amount: 2.5, currency: "USD" } } }] },
        turns: [[{ text: "b" }, { usage: { promptTokens: 20, completionTokens: 2, cost: { amount: 0.4, currency: "USD" } } }]],
      },
      { storage, record: (line) => lines.push(line) },
    )
    await revived.settle({ prompt: userPrompt("two") })
    expect(lines).toEqual(["cost.turn session=session-1 turn=$0.4000 total=$0.4000 model=test-model"])
    await revived.dispose()
  })

  test("is not reported when the runtime charges nothing it can add up", async () => {
    // A currency this plugin does not total, the `null` a session that has spent nothing sends, and
    // an amount that is not a number: none of them is a reading, so no turn is charged on it.
    const lines: string[] = []
    const h = harness(
      {
        turns: [
          [{ text: "a" }, { usage: { cost: { amount: 0.5, currency: "EUR" } } }],
          [{ text: "b" }, { usage: { cost: null } }],
          [{ text: "c" }, { usage: { cost: { amount: "0.5", currency: "USD" } } }],
        ],
      },
      { record: (line) => lines.push(line) },
    )
    for (const prompt of ["one", "two", "three"]) await h.settle({ prompt: userPrompt(prompt) })
    expect(lines).toEqual([])
    expect(h.notified).toEqual([])
    await h.dispose()
  })

  test("a turn that failed is still charged what it spent", async () => {
    // Vibe bills the calls a turn made whether or not the turn ends well, and the meter is the only
    // place that says so: a settle that reported a failure still writes the figure it read.
    const lines: string[] = []
    const h = harness(
      {
        turns: [
          [
            { text: "a" },
            { usage: { promptTokens: 10, completionTokens: 1, cost: { amount: 0.3, currency: "USD" } } },
            { failPrompt: "the runtime refused the turn" },
          ],
        ],
      },
      { record: (line) => lines.push(line) },
    )
    const failed = await h.settle({ prompt: userPrompt("one") })
    expect(failed.error).toBeDefined()
    expect(lines).toEqual(["cost.turn session=session-1 turn=$0.3000 total=$0.3000 model=test-model"])
    await h.dispose()
  })
})

describe("the step a session's spend crosses", () => {
  /**
   * One scripted turn per reading, in USD, and the prompt each turn is asked with. OpenCode sends
   * the whole visible conversation on every request, so a second turn carries the first message
   * too: one message alone is a lineage Vibe's session cannot extend, and the plugin would start
   * a new Vibe session instead — a different meter, and not the case here.
   */
  function spent(...amounts: number[]) {
    return {
      script: {
        turns: amounts.map((amount) => [
          { text: "a" },
          { usage: { promptTokens: 10, completionTokens: 1, cost: { amount, currency: "USD" } } },
        ]),
      },
      prompts: amounts.map((_, index) =>
        conversation(...Array.from({ length: index + 1 }, (_, turn) => `message ${turn + 1}`)),
      ),
    }
  }

  test("is announced once per step, with the total Vibe's meter states", async () => {
    // The readings are the meter, cumulative: 0.6 says nothing, 1.5 crosses the first dollar,
    // 2.4 the second, 3.0 the third and 4.2 the fourth — while 3.6 stays inside the third. Six
    // turns, four steps, one notice each.
    const { script, prompts } = spent(0.6, 1.5, 2.4, 3, 3.6, 4.2)
    const h = harness(script)
    for (const prompt of prompts) await h.settle({ prompt })
    expect(h.notified).toEqual([
      {
        level: "info",
        message: "This session has used $1.50 of Vibe credit (Vibe's own count).",
        options: { moment: true, line: "cost.step session=session-1 total=$1.5000 step=1" },
      },
      {
        level: "info",
        message: "This session has used $2.40 of Vibe credit (Vibe's own count).",
        options: { moment: true, line: "cost.step session=session-1 total=$2.4000 step=2" },
      },
      {
        level: "info",
        message: "This session has used $3.00 of Vibe credit (Vibe's own count).",
        options: { moment: true, line: "cost.step session=session-1 total=$3.0000 step=3" },
      },
      {
        level: "info",
        message: "This session has used $4.20 of Vibe credit (Vibe's own count).",
        options: { moment: true, line: "cost.step session=session-1 total=$4.2000 step=4" },
      },
    ])
    await h.dispose()
  })

  test("says nothing inside a step it already announced", async () => {
    const { script, prompts } = spent(1.1, 1.5, 1.9)
    const h = harness(script)
    for (const prompt of prompts) await h.settle({ prompt })
    // Only the first turn crossed a step: the other two are the same dollar.
    expect(h.notified.map((entry) => entry.message)).toEqual([
      "This session has used $1.10 of Vibe credit (Vibe's own count).",
    ])
    await h.dispose()
  })

  test("is off at 0, and the line is written either way", async () => {
    const lines: string[] = []
    const { script, prompts } = spent(1.1, 2.2)
    const h = harness(script, { costNoticeStep: 0, record: (line) => lines.push(line) })
    for (const prompt of prompts) await h.settle({ prompt })
    expect(h.notified).toEqual([])
    expect(lines).toEqual([
      "cost.turn session=session-1 turn=$1.1000 total=$1.1000 model=test-model",
      "cost.turn session=session-1 turn=$1.1000 total=$2.2000 model=test-model",
    ])
    await h.dispose()
  })

  test("follows the step it is given", async () => {
    const { script, prompts } = spent(2.4, 5)
    const h = harness(script, { costNoticeStep: 2.5 })
    for (const prompt of prompts) await h.settle({ prompt })
    // 2.4 is inside the first 2.5 dollars and 5.0 crosses two steps at once, so the sentence
    // states the total once — the step count is not something a user is told.
    expect(h.notified.map((entry) => entry.message)).toEqual([
      "This session has used $5.00 of Vibe credit (Vibe's own count).",
    ])
    await h.dispose()
  })
})
