import { describe, expect, test } from "bun:test"
import { ToolError } from "../core"
import { PIN_ID, PROFILE, fixtureSpecs, pinSpecs, type PinState } from "./testing"
import type { V2Context, V2Tool } from "./types"
import { createV2Setup } from "./v2"

/** Runs `id` through a V2 plugin; `answer` runs where the harness asks, and may change the state the describer reads. */
async function call(id: string, state: PinState, answer: () => void = () => {}) {
  const events: string[] = []
  const tools = new Map<string, V2Tool>()
  const ctx: V2Context = {
    options: {},
    session: { get: async () => ({ location: { directory: "/work/project" } }) },
    permission: {
      async assert() {
        events.push("assert")
        answer()
      },
    },
    tool: { transform: async (callback) => callback({ add: (tool) => tools.set(tool.name, tool) }) },
    skill: { transform: async () => {} },
  }
  await createV2Setup([...fixtureSpecs(events), ...pinSpecs(events, state)], { env: {}, profile: PROFILE })(ctx)
  const error = await tools
    .get(id)!
    .execute({ area: "north" }, { sessionID: "ses_1", signal: new AbortController().signal })
    .then(
      () => undefined,
      (failure: Error) => failure.message,
    )
  return { events, error }
}

const notFound = () => new ToolError("not_found", "No such thing.", { details: { area: "north" } })
const stale = () => new ToolError("stale", "The thing moved on.")

describe("V2 refusal by a describer", () => {
  test.each<[string, ToolError, string]>([
    ["not_found with details", notFound(), 'not_found: No such thing.\n{"area":"north"}'],
    ["stale without details", stale(), "stale: The thing moved on."],
  ])("neither asks nor runs for %s", async (_, refusal, text) => {
    const run = await call(PIN_ID, { value: "a", refusal })
    expect(run.events).toEqual([])
    expect(run.error).toBe(text)
  })

  test("fails with the refusal, not stale, when the describer refuses after the prompt", async () => {
    const state: PinState = { value: "a" }
    const run = await call(PIN_ID, state, () => (state.refusal = notFound()))
    expect(run.events).toEqual(["assert"])
    expect(run.error).toBe('not_found: No such thing.\n{"area":"north"}')
  })

  test("asks and runs when the describer throws an upstream_error", async () => {
    const run = await call(PIN_ID, { value: "a", refusal: new ToolError("upstream_error", "Cannot reach it.") })
    expect(run.events).toEqual(["assert", `execute:${PIN_ID}`])
    expect(run.error).toBeUndefined()
  })
})
