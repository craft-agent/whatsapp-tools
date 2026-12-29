import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { ToolError, type ToolContext, type ToolSpec } from "../core"
import { timedDescribedCall } from "./description"

const CTX: ToolContext = { cwd: "/work" }
const input = z.object({})

type Describer = NonNullable<ToolSpec<typeof input>["describe"]>

const describing = (describe: Describer) => ({ input, describe }) as Pick<ToolSpec, "input" | "describe">

const abortError = () => Object.assign(new Error("gave up"), { name: "AbortError" })

describe("timedDescribedCall", () => {
  test.each<[string, () => Error]>([
    ["a refusal", () => new ToolError("forbidden", "No.")],
    ["an abort error", abortError],
    ["a plain error", () => new Error("gone")],
  ])("keeps the time limit's failure for %s thrown after it, leaving none unhandled", async (_, late) => {
    const unhandled: unknown[] = []
    const record = (reason: unknown) => unhandled.push(reason)
    process.on("unhandledRejection", record)
    try {
      let rejected = false
      const spec = describing(
        (_, ctx) =>
          new Promise((_resolve, reject) => {
            ctx.signal?.addEventListener("abort", () => {
              rejected = true
              reject(late())
            })
          }),
      )
      const { failure } = await timedDescribedCall(spec, {}, CTX, 20)
      expect(failure).toMatchObject({ code: "upstream_error" })
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(rejected).toBe(true)
      expect(unhandled).toEqual([])
    } finally {
      process.off("unhandledRejection", record)
    }
  })

  test("rejects with the caller's reason when the describer cancels the call and throws at once", async () => {
    const controller = new AbortController()
    const reason = new Error("stop")
    const spec = describing(() => {
      controller.abort(reason)
      throw new ToolError("forbidden", "No.")
    })
    const pending = timedDescribedCall(spec, {}, { ...CTX, signal: controller.signal })
    await expect(pending).rejects.toBe(reason)
  })
})
