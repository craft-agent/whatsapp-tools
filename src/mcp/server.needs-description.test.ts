import { afterEach, expect, test } from "bun:test"
import { defineTool } from "../core"
import { call, connect, runCleanups, settings, tool, type Call } from "./testing"

afterEach(runCleanups)

test("a tool that needs its description runs though its describer fails: the server never describes", async () => {
  const calls: Call[] = []
  let described = 0
  const needy = defineTool({
    ...tool("demo_thing_move", "alpha", "add", calls),
    needsDescription: true,
    describe: () => {
      described++
      throw new Error("gone")
    },
  })
  const { client } = await connect([needy], settings())
  const result = await call(client, "demo_thing_move", { count: 1 })
  expect(result.isError).toBeUndefined()
  expect(calls.map((entry) => entry.args)).toEqual([{ count: 1 }])
  expect(described).toBe(0)
})
