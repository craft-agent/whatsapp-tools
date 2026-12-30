import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { ToolError, type ErrorCode, type ToolContext, type ToolSpec } from "../core"
import { approvalOf, checkPin } from "./pin"

const CTX: ToolContext = { cwd: "/work" }
const ID = "demo_note_write"
const input = z.object({ name: z.string().default("todo") })

const REFUSALS: ErrorCode[] = ["invalid_argument", "forbidden", "not_found", "stale", "unauthenticated"]
const OTHERS: [string, Error][] = [
  ...(["upstream_error", "rate_limited", "declined", "internal_error"] as const).map((code): [string, Error] => [
    code,
    new ToolError(code, "No."),
  ]),
  ["a plain Error", new Error("gone")],
]

type Spec = Pick<ToolSpec, "id" | "class" | "input" | "gate" | "targets" | "describe">

const ANSWER = { facts: [{ label: "Size", value: "1" }] }

/** A write that counts how often its targets and describer run; `describe` answers unless `describer` replaces it. */
function fixture(describer: NonNullable<Spec["describe"]> = () => ANSWER, gate?: Spec["gate"]) {
  const calls = { targets: 0, describe: 0 }
  const spec: Spec = {
    id: ID,
    class: "add",
    input,
    gate,
    targets: () => {
      calls.targets++
      return ["/work/todo.md"]
    },
    describe: (args, ctx) => {
      calls.describe++
      return describer(args, ctx)
    },
  }
  return { spec, calls }
}

const failing = (error: Error) => () => {
  throw error
}

const caught = (pending: Promise<unknown>) =>
  pending.then(
    () => undefined,
    (error: unknown) => error,
  )

describe("approvalOf with a describer that fails", () => {
  test.each(REFUSALS)("answers the refusal alone for %s", async (code) => {
    const failure = new ToolError(code, "No.", { details: { reason: "nope" } })
    const approval = await approvalOf(fixture(failing(failure)).spec, {}, CTX)
    expect(approval).toEqual({ refused: failure })
    expect(approval.refused).toBe(failure)
    expect(approval.refused?.details).toEqual({ reason: "nope" })
  })

  test.each(OTHERS)("goes on without a description for %s", async (_, failure) => {
    expect(await approvalOf(fixture(failing(failure)).spec, {}, CTX)).toEqual({ resources: ["/work/todo.md"] })
  })

  test("lets the gate refuse first, without describing", async () => {
    const gated = new ToolError("not_found", "No such note.")
    const { spec, calls } = fixture(failing(new ToolError("forbidden", "No.")), failing(gated))
    expect((await approvalOf(spec, {}, CTX)).refused).toBe(gated)
    expect(calls.describe).toBe(0)
  })

  test("lets the grant check refuse first, without describing", async () => {
    const { spec, calls } = fixture(failing(new ToolError("forbidden", "No.")))
    const approval = await approvalOf(
      spec,
      {},
      { ...CTX, grants: { unattended: true, dir: "/work/grants", key: undefined } },
    )
    expect(approval.refused?.details).toMatchObject({ reason: "no_key" })
    expect(calls.describe).toBe(0)
  })

  test("does not describe invalid arguments", async () => {
    const { spec, calls } = fixture(failing(new ToolError("forbidden", "No.")))
    expect(await approvalOf(spec, { name: 3 }, CTX)).toEqual({ resources: ["*"] })
    expect(calls.describe).toBe(0)
  })

  test.each<[string, boolean]>([
    ["the describer never settles", false],
    ["the describer refuses at the abort", true],
  ])("rejects with the reason of a cancellation when %s", async (_, refuses) => {
    const controller = new AbortController()
    const reason = new Error("stop")
    const { spec } = fixture(
      (_args, ctx) =>
        new Promise((_resolve, reject) => {
          if (refuses) ctx.signal?.addEventListener("abort", () => reject(new ToolError("forbidden", "No.")))
          setTimeout(() => controller.abort(reason), 5)
        }),
    )
    expect(await caught(approvalOf(spec, {}, { ...CTX, signal: controller.signal }))).toBe(reason)
  })

  test("never throws the refusal, whenever a cancellation lands after it", async () => {
    const outcomes = new Set<unknown>()
    const failure = new ToolError("forbidden", "No.")
    const reason = new Error("stop")
    for (let ticks = 0; ticks < 20; ticks++) {
      const controller = new AbortController()
      const abortLater = async () => {
        for (let tick = 0; tick < ticks; tick++) await null
        controller.abort(reason)
      }
      const { spec } = fixture(async () => {
        void abortLater()
        throw failure
      })
      const approval = approvalOf(spec, {}, { ...CTX, signal: controller.signal })
      outcomes.add(
        await approval.then(
          ({ refused }) => (refused === failure ? "refused" : "approved"),
          (error: unknown) => error,
        ),
      )
    }
    expect(outcomes).toEqual(new Set([reason, "refused"]))
  })
})

describe("checkPin with a describer that fails", () => {
  const pinned = async () => (await approvalOf(fixture().spec, {}, CTX)).pin

  test.each(REFUSALS)("throws the refusal for %s", async (code) => {
    const failure = new ToolError(code, "No.")
    const pin = await pinned()
    expect(pin).toBeString()
    expect(await caught(checkPin(fixture(failing(failure)).spec, {}, CTX, pin))).toBe(failure)
  })

  test.each(OTHERS)("throws stale for %s", async (_, failure) => {
    const error = await caught(checkPin(fixture(failing(failure)).spec, {}, CTX, await pinned()))
    expect(error).toMatchObject({
      code: "stale",
      message: `${ID} did not run: what its approval showed changed before it could run. Call it again to be asked again.`,
    })
  })

  test("resolves nothing without a pin", async () => {
    const { spec, calls } = fixture(failing(new ToolError("forbidden", "No.")))
    await expect(checkPin(spec, {}, CTX, undefined)).resolves.toBeUndefined()
    expect(calls).toEqual({ targets: 0, describe: 0 })
  })
})
