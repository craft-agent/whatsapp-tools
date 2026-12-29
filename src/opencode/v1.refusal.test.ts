import { describe, expect, test } from "bun:test"
import { ToolError } from "../core"
import { PIN_ID, PROFILE, fixtureSpecs, pinSpecs, type PinState } from "./testing"
import type { V1ToolContext } from "./types"
import { createV1Server } from "./v1"

/** Runs `id` through a V1 plugin; `answer` runs where the harness asks, and may change the state the describer reads. */
async function call(id: string, state: PinState, answer: () => void = () => {}) {
  const events: string[] = []
  const context: V1ToolContext = {
    directory: "/work/project",
    worktree: "/work/project",
    abort: new AbortController().signal,
    async ask() {
      events.push("ask")
      answer()
    },
  }
  const { tool } = await createV1Server([...fixtureSpecs(events), ...pinSpecs(events, state)], {
    env: {},
    profile: PROFILE,
  })({}, {})
  const error = await tool[id]!.execute({ area: "north" }, context).then(
    () => undefined,
    (failure: Error) => failure.message,
  )
  return { events, error }
}

const notFound = () => new ToolError("not_found", "No such thing.", { details: { area: "north" } })
const stale = () => new ToolError("stale", "The thing moved on.")

describe("V1 refusal by a describer", () => {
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
    expect(run.events).toEqual(["ask"])
    expect(run.error).toBe('not_found: No such thing.\n{"area":"north"}')
  })

  test("asks and runs when the describer throws an upstream_error", async () => {
    const run = await call(PIN_ID, { value: "a", refusal: new ToolError("upstream_error", "Cannot reach it.") })
    expect(run.events).toEqual(["ask", `execute:${PIN_ID}`])
    expect(run.error).toBeUndefined()
  })
})
