import { describe, expect, test } from "bun:test"
import { ToolError, defineTool } from "../core"
import { PIN_ID, PROFILE, pinSpecs, type PinState } from "./testing"
import type { V2Context, V2Tool } from "./types"
import { createV2Setup } from "./v2"

/** Runs the pin fixture, needing its description, through a V2 plugin; `answer` runs where the harness asks. */
async function call(state: PinState, answer: () => void = () => {}) {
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
  const needy = pinSpecs(events, state).map((spec) => defineTool({ ...spec, needsDescription: true }))
  await createV2Setup(needy, { env: {}, profile: PROFILE })(ctx)
  const error = await tools
    .get(PIN_ID)!
    .execute({ area: "north" }, { sessionID: "ses_1", signal: new AbortController().signal })
    .then(
      () => undefined,
      (failure: Error) => failure.message,
    )
  return { events, error }
}

const unreachable = () => new ToolError("upstream_error", "Cannot reach it.")

describe("V2 tool that needs its description", () => {
  test.each<[string, PinState, string]>([
    ["an upstream_error", { value: "a", refusal: unreachable() }, "upstream_error: Cannot reach it."],
    [
      "a plain error",
      { value: "a", failing: true },
      "internal_error: Could not describe this call for its approval, so it did not run.",
    ],
  ])("neither asks nor runs for %s", async (_, state, text) => {
    const run = await call(state)
    expect(run.events).toEqual([])
    expect(run.error).toBe(text)
  })

  test("fails with the describer's error when it fails only after the prompt", async () => {
    const state: PinState = { value: "a" }
    const run = await call(state, () => (state.refusal = unreachable()))
    expect(run.events).toEqual(["assert"])
    expect(run.error).toBe("upstream_error: Cannot reach it.")
  })

  test("asks and runs a described call", async () => {
    const run = await call({ value: "a" })
    expect(run.events).toEqual(["assert", `execute:${PIN_ID}`])
    expect(run.error).toBeUndefined()
  })
})
