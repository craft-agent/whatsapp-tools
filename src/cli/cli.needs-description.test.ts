import { beforeEach, describe, expect, test } from "bun:test"
import { z } from "zod"
import { defineTool, type ToolSpec } from "../core"
import { EXIT_FAILED, EXIT_OK } from "./cli"
import { cli, json, specs } from "./testing"

const SHIFT_ID = "demo_thing_shift"

/** How the shift fixture's describer behaves now, and how often it ran. */
const state: { describer: "answer" | "fail" | "hang"; runs: number } = { describer: "answer", runs: 0 }

const shift: ToolSpec = defineTool({
  id: SHIFT_ID,
  title: SHIFT_ID,
  description: SHIFT_ID,
  toolset: "alpha",
  class: "add",
  input: z.object({}),
  output: z.object({ runs: z.number() }),
  targets: () => ["north"],
  needsDescription: true,
  describe: () => {
    if (state.describer === "fail") throw new Error("gone")
    if (state.describer === "hang") return new Promise(() => {})
    return { facts: [{ label: "Value", value: "a" }] }
  },
  async execute() {
    return { runs: ++state.runs }
  },
})

beforeEach(() => {
  state.describer = "answer"
  state.runs = 0
})

/** The command line over the shift fixture, with a short time limit for describing. */
const run = (argv: string[]) => cli(argv, "", { specs: [shift], describeTimeoutMs: 20 })

const target = () => run(["target", SHIFT_ID, "--cwd", "/x"])

describe("a call that needs its description", () => {
  test.each([
    [
      "fail" as const,
      { code: "internal_error", message: "Could not describe this call for its approval, so it did not run." },
    ],
    [
      "hang" as const,
      {
        code: "upstream_error",
        message: "Describing this call for its approval took longer than 0.02 s, so it did not run.",
      },
    ],
  ])("target answers refused when the describer is set to %s", async (describer, refused) => {
    state.describer = describer
    const result = await target()
    expect(result.code).toBe(EXIT_OK)
    expect(json(result)).toEqual({ refused })
  })

  test("run without --pin fails with stale and does not run", async () => {
    const result = await run(["run", SHIFT_ID, "--cwd", "/x"])
    expect(result.code).toBe(EXIT_FAILED)
    expect(json(result).error.code).toBe("stale")
    expect(state.runs).toBe(0)
  })

  test("run --pin runs what target described", async () => {
    const pin = json(await target()).pin as string
    const result = await run(["run", SHIFT_ID, "--cwd", "/x", "--pin", pin])
    expect(result.code).toBe(EXIT_OK)
    expect(json(result)).toEqual({ result: { runs: 1 } })
  })

  test("run --pin fails with the describer's failure, not stale, and does not run", async () => {
    const pin = json(await target()).pin as string
    state.describer = "fail"
    const result = await run(["run", SHIFT_ID, "--cwd", "/x", "--pin", pin])
    expect(result.code).toBe(EXIT_FAILED)
    expect(json(result).error.code).toBe("internal_error")
    expect(state.runs).toBe(0)
  })
})

describe("list with a needed description", () => {
  test("carries needs_description for the tool that declares it, and no key for the others", async () => {
    const result = await cli(["list"], "", { specs: [...specs, shift] })
    expect(result.code).toBe(EXIT_OK)
    const listed: { id: string; needs_description?: boolean }[] = json(result)
    const flags = Object.fromEntries(listed.map((entry) => [entry.id, entry.needs_description]))
    expect(flags[SHIFT_ID]).toBe(true)
    expect(listed.filter((entry) => "needs_description" in entry).map((entry) => entry.id)).toEqual([SHIFT_ID])
  })
})
