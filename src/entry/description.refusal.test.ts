import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { ToolError, type ErrorCode, type ToolContext, type ToolSpec } from "../core"
import { permissionDescription, timedCallDescription } from "./description"

const CTX: ToolContext = { cwd: "/work" }
const input = z.object({})

type Describer = NonNullable<ToolSpec<typeof input>["describe"]>

const REFUSALS: ErrorCode[] = ["invalid_argument", "forbidden", "not_found", "stale", "unauthenticated"]
const OTHERS: ErrorCode[] = ["upstream_error", "rate_limited", "declined", "internal_error"]

const describing = (describe: Describer) => ({ input, describe }) as Pick<ToolSpec, "input" | "describe">

const rejecting = (error: unknown) => describing(() => Promise.reject(error))

const caught = (pending: Promise<unknown>) =>
  pending.then(
    () => undefined,
    (error: unknown) => error,
  )

describe("timedCallDescription with a describer that fails", () => {
  test.each(REFUSALS)("rejects with the refusal for %s", async (code) => {
    const failure = new ToolError(code, "No.")
    expect(await caught(timedCallDescription(rejecting(failure), {}, CTX))).toBe(failure)
  })

  test.each(OTHERS)("gives undefined for %s", async (code) => {
    expect(await timedCallDescription(rejecting(new ToolError(code, "No.")), {}, CTX)).toBeUndefined()
  })

  test("gives undefined for a refusal thrown only after the timeout, leaving none unhandled", async () => {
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
              reject(new ToolError("forbidden", "No."))
            })
          }),
      )
      expect(await timedCallDescription(spec, {}, CTX, 20)).toBeUndefined()
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(rejected).toBe(true)
      expect(unhandled).toEqual([])
    } finally {
      process.off("unhandledRejection", record)
    }
  })
})

describe("permissionDescription", () => {
  test.each(REFUSALS)("gives undefined for %s", async (code) => {
    expect(await permissionDescription(rejecting(new ToolError(code, "No.")), {}, CTX)).toBeUndefined()
  })

  test("rejects with the abort reason when the caller cancels while describing", async () => {
    const controller = new AbortController()
    const reason = new Error("stop")
    const spec = describing(
      (_, ctx) =>
        new Promise((_resolve, reject) => {
          ctx.signal?.addEventListener("abort", () => reject(new ToolError("forbidden", "No.")))
          setTimeout(() => controller.abort(reason), 5)
        }),
    )
    const pending = permissionDescription(spec, {}, { ...CTX, signal: controller.signal })
    expect(await caught(pending)).toBe(reason)
  })
})
