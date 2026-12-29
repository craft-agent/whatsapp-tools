import { beforeEach, describe, expect, test } from "bun:test"
import { z } from "zod"
import { ToolError, defineTool, type ToolSpec } from "../core"
import { EXIT_FAILED, EXIT_OK } from "./cli"
import { cli, json, specs } from "./testing"

const STAMP_ID = "demo_thing_stamp"
const REFUSAL = { code: "not_found", message: "No such thing.", details: { area: "north" } } as const

/** What the stamp fixture's describer throws now, and how often it was described and ran. */
const state: { failure: ToolError | undefined; describes: number; runs: number } = {
  failure: undefined,
  describes: 0,
  runs: 0,
}

const stamp: ToolSpec = defineTool({
  id: STAMP_ID,
  title: STAMP_ID,
  description: STAMP_ID,
  toolset: "alpha",
  class: "add",
  input: z.object({}),
  output: z.object({ runs: z.number() }),
  targets: () => ["north"],
  describe: () => {
    state.describes++
    if (state.failure) throw state.failure
    return { facts: [{ label: "Value", value: "a" }] }
  },
  async execute() {
    return { runs: ++state.runs }
  },
})

const refusal = () => new ToolError(REFUSAL.code, REFUSAL.message, { details: REFUSAL.details })

beforeEach(() => {
  state.failure = undefined
  state.describes = 0
  state.runs = 0
})

/** The command line over the fixture specs and the stamp fixture. */
const run = (argv: string[]) => cli(argv, "", { specs: [...specs, stamp] })

describe("a call the describer refuses", () => {
  test("target answers with the refusal alone", async () => {
    state.failure = refusal()
    const result = await run(["target", STAMP_ID, "--cwd", "/x"])
    expect(result.code).toBe(EXIT_OK)
    expect(result.stderr).toBe("")
    expect(json(result)).toEqual({ refused: REFUSAL })
  })

  test("target goes on without a description for an upstream_error", async () => {
    state.failure = new ToolError("upstream_error", "Cannot reach it.")
    const answer = json(await run(["target", STAMP_ID, "--cwd", "/x"]))
    expect(answer.resources).toEqual(["north"])
    expect("refused" in answer).toBe(false)
    expect("description" in answer).toBe(false)
    expect("pin" in answer).toBe(false)
  })

  test("run --pin fails with the refusal, not stale, and does not run", async () => {
    const pin = json(await run(["target", STAMP_ID, "--cwd", "/x"])).pin as string
    state.failure = refusal()
    const result = await run(["run", STAMP_ID, "--cwd", "/x", "--pin", pin])
    expect(result.code).toBe(EXIT_FAILED)
    expect(json(result)).toEqual({ error: REFUSAL })
    expect(state.runs).toBe(0)
  })

  test("run without --pin does not describe, and runs the tool", async () => {
    state.failure = refusal()
    const result = await run(["run", STAMP_ID, "--cwd", "/x"])
    expect(result.code).toBe(EXIT_OK)
    expect(json(result)).toEqual({ result: { runs: 1 } })
    expect(state.describes).toBe(0)
  })
})
