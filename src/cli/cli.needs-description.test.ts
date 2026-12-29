import { describe, expect, test } from "bun:test"
import { EXIT_OK } from "./cli"
import { NEEDY_ID, cli, json, needySpecs, specs } from "./testing"

const all = [...specs, ...needySpecs]

describe("list with a needed description", () => {
  test("carries needs_description for the tool that declares it, and no key for the others", async () => {
    const run = await cli(["list", "--tools", NEEDY_ID], "", { specs: all })
    expect(run.code).toBe(EXIT_OK)
    const listed: { id: string; needs_description?: boolean }[] = json(run)
    const flags = Object.fromEntries(listed.map((entry) => [entry.id, entry.needs_description]))
    expect(flags[NEEDY_ID]).toBe(true)
    expect(listed.filter((entry) => "needs_description" in entry).map((entry) => entry.id)).toEqual([NEEDY_ID])
  })
})
