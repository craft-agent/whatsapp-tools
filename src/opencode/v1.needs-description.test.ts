import { describe, expect, test } from "bun:test"
import { ToolError, defineTool } from "../core"
import { PIN_ID, PROFILE, pinSpecs, type PinState } from "./testing"
import type { V1ToolContext } from "./types"
import { createV1Server } from "./v1"

/** Runs the pin fixture, needing its description, through a V1 plugin; `answer` runs where the harness asks. */
async function call(state: PinState, answer: () => void = () => {}) {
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
  const needy = pinSpecs(events, state).map((spec) => defineTool({ ...spec, needsDescription: true }))
  const { tool } = await createV1Server(needy, { env: {}, profile: PROFILE })({}, {})
  const error = await tool[PIN_ID]!.execute({ area: "north" }, context).then(
    () => undefined,
    (failure: Error) => failure.message,
  )
  return { events, error }
}

const unreachable = () => new ToolError("upstream_error", "Cannot reach it.")

describe("V1 tool that needs its description", () => {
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
    expect(run.events).toEqual(["ask"])
    expect(run.error).toBe("upstream_error: Cannot reach it.")
  })

  test("asks and runs a described call", async () => {
    const run = await call({ value: "a" })
    expect(run.events).toEqual(["ask", `execute:${PIN_ID}`])
    expect(run.error).toBeUndefined()
  })
})
