import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { describedCall } from "./describe"
import { ToolError, type ErrorCode } from "./errors"
import type { ToolContext, ToolSpec } from "./tool"

const CTX: ToolContext = { cwd: "/work" }
const input = z.object({ name: z.string().optional() })

type Describer = NonNullable<ToolSpec<typeof input>["describe"]>

const CODES: ErrorCode[] = [
  "invalid_argument",
  "forbidden",
  "not_found",
  "stale",
  "unauthenticated",
  "upstream_error",
  "rate_limited",
  "declined",
  "internal_error",
]
const BAD_SHAPE =
  "The description of this call has another shape than a prompt shows, or nothing to show, so it did not run."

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

describe("describedCall", () => {
  test("gives the description", async () => {
    const answer = { facts: [{ label: "Size", value: "1" }], pins: { hash: "abc" } }
    expect(
      await describedCall(
        describing(() => answer),
        {},
        CTX,
      ),
    ).toEqual({ description: answer })
  })

  test("gives neither without a describer", async () => {
    expect(await describedCall({ input }, {}, CTX)).toEqual({})
  })

  test("gives neither for arguments the schema rejects, without describing", async () => {
    let described = false
    const spec = describing(() => {
      described = true
      return { facts: [] }
    })
    expect(await describedCall(spec, { name: 3 }, CTX)).toEqual({})
    expect(await describedCall(spec, { other: 1 }, CTX)).toEqual({})
    expect(described).toBe(false)
  })

  test.each<[string, unknown]>([
    ["no object", "nope"],
    ["facts that are no array", { facts: "nope" }],
    ["a bad fact", { facts: [{ label: "", value: "1" }] }],
    ["bad pins", { facts: [{ label: "A", value: "1" }], pins: { hash: 1 } }],
    ["nothing to show", { facts: [] }],
    ["pins alone", { facts: [], pins: { hash: "abc" } }],
  ])("fails with internal_error for an answer with %s", async (_, answer) => {
    const { description, failure } = await describedCall(
      describing(() => answer as never),
      {},
      CTX,
    )
    expect(description).toBeUndefined()
    expect(failure).toMatchObject({ code: "internal_error", message: BAD_SHAPE })
  })
})

describe.each(Object.entries(throwing))("describedCall with a describer that fails by %s", (_, specOf) => {
  test.each(CODES)("answers the ToolError itself for %s", async (code) => {
    const error = new ToolError(code, "No.", { details: { reason: "nope" } })
    const { failure } = await describedCall(specOf(error), {}, CTX)
    expect(failure).toBe(error)
  })

  test("wraps any other error as internal_error with its cause", async () => {
    const error = new Error("gone")
    const { failure } = await describedCall(specOf(error), {}, CTX)
    expect(failure).toMatchObject({
      code: "internal_error",
      message: "Could not describe this call for its approval, so it did not run.",
    })
    expect(failure?.cause).toBe(error)
  })

  test("rethrows an abort error", async () => {
    const error = Object.assign(new Error("gave up"), { name: "AbortError" })
    expect(await caught(describedCall(specOf(error), {}, CTX))).toBe(error)
  })

  test("rethrows any error of a cancelled call", async () => {
    const error = new ToolError("upstream_error", "No.")
    expect(await caught(describedCall(specOf(error), {}, { ...CTX, signal: AbortSignal.abort() }))).toBe(error)
  })
})
