import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { callDescription, wholeCallDescription } from "./describe"
import { ToolError, type ErrorCode } from "./errors"
import type { ToolContext, ToolSpec } from "./tool"

const CTX: ToolContext = { cwd: "/work" }
const input = z.object({})

type Describer = NonNullable<ToolSpec<typeof input>["describe"]>

const REFUSALS: ErrorCode[] = ["invalid_argument", "forbidden", "not_found", "stale", "unauthenticated"]
const OTHERS: ErrorCode[] = ["upstream_error", "rate_limited", "declined", "internal_error"]

const describing = (describe: Describer) => ({ input, describe }) as Pick<ToolSpec, "input" | "describe">

const throwing = {
  "a sync throw": (error: unknown) =>
    describing(() => {
      throw error
    }),
  "an async rejection": (error: unknown) => describing(() => Promise.reject(error)),
}

const caught = (pending: Promise<unknown>) =>
  pending.then(
    () => undefined,
    (error: unknown) => error,
  )

describe.each(Object.entries(throwing))("a describer that fails by %s", (_, specOf) => {
  test.each(REFUSALS)("wholeCallDescription rethrows %s", async (code) => {
    const failure = new ToolError(code, "No.")
    expect(await caught(wholeCallDescription(specOf(failure), {}, CTX))).toBe(failure)
  })

  test.each(OTHERS)("wholeCallDescription gives undefined for %s", async (code) => {
    expect(await wholeCallDescription(specOf(new ToolError(code, "No.")), {}, CTX)).toBeUndefined()
  })

  test("wholeCallDescription gives undefined for a plain Error", async () => {
    expect(await wholeCallDescription(specOf(new Error("gone")), {}, CTX)).toBeUndefined()
  })

  test.each([...REFUSALS, ...OTHERS])("callDescription gives undefined for %s", async (code) => {
    expect(await callDescription(specOf(new ToolError(code, "No.")), {}, CTX)).toBeUndefined()
  })
})

describe("a refusal of a cancelled call", () => {
  test.each([
    ["wholeCallDescription", wholeCallDescription],
    ["callDescription", callDescription],
  ])("is rethrown by %s", async (_, describeCall) => {
    const controller = new AbortController()
    const failure = new ToolError("forbidden", "No.")
    const spec = describing(() => {
      controller.abort()
      throw failure
    })
    expect(await caught(describeCall(spec, {}, { ...CTX, signal: controller.signal }))).toBe(failure)
  })
})
