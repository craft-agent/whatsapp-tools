import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { ToolError, invoke, type ErrorCode, type ToolContext, type ToolSpec } from "../core"
import { approvalOf, checkPin } from "./pin"

const CTX: ToolContext = { cwd: "/work" }
const ID = "demo_note_move"
const input = z.object({ name: z.string().default("todo") })
const TIMEOUT_MS = 20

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
const UNDESCRIBED = "Could not describe this call for its approval, so it did not run."
const UNPINNED = `${ID} did not run: it came without the pin of its approval, so nothing tells what its prompt showed. Call it again to be asked again.`
const TOO_LONG = {
  code: "upstream_error",
  message: "Describing this call for its approval took longer than 0.02 s, so it did not run.",
}

type Spec = Pick<ToolSpec, "id" | "class" | "input" | "gate" | "targets" | "describe" | "needsDescription">
type Describer = NonNullable<Spec["describe"]>

const answering =
  (value = "1"): Describer =>
  () => ({ facts: [{ label: "Size", value }] })

/** A write that counts how often its targets and describer run; `overrides` replaces parts of its spec. */
function fixture(describer: Describer = answering(), overrides: Partial<Spec> = {}) {
  const calls = { targets: 0, describe: 0 }
  const spec: Spec = {
    id: ID,
    class: "add",
    input,
    needsDescription: true,
    targets: () => {
      calls.targets++
      return ["/work/todo.md"]
    },
    describe: (args, ctx) => {
      calls.describe++
      return describer(args, ctx)
    },
    ...overrides,
  }
  return { spec, calls }
}

const failing = (error: Error) => () => {
  throw error
}

const abortedByItself = Object.assign(new Error("gave up"), { name: "AbortError" })
const plain = new Error("gone")

/** Describers that fail without refusing, with what a tool that needs its description answers for each. */
const FAILURES: [string, Describer, object][] = [
  ["an upstream_error", failing(new ToolError("upstream_error", "No.")), { code: "upstream_error", message: "No." }],
  ["a plain error", failing(plain), { code: "internal_error", message: UNDESCRIBED, cause: plain }],
  ["a bad shape", () => ({ facts: "nope" }) as never, { code: "internal_error" }],
  ["nothing to show", () => ({ facts: [] }), { code: "internal_error" }],
  ["a hang", () => new Promise(() => {}), TOO_LONG],
  [
    "an abort of its own",
    () => Promise.reject(abortedByItself),
    { code: "internal_error", message: UNDESCRIBED, cause: abortedByItself },
  ],
]

const caught = (pending: Promise<unknown>) =>
  pending.then(
    () => undefined,
    (error: unknown) => error,
  )

const ask = (spec: Spec, args: unknown = {}, ctx = CTX) => approvalOf(spec, args, ctx, TIMEOUT_MS)

const check = (spec: Spec, pin: string | undefined, args: unknown = {}, ctx = CTX) =>
  checkPin(spec, args, ctx, pin, TIMEOUT_MS)

describe("approvalOf for a tool that needs its description", () => {
  test("answers the resources, the description and a pin for a described call", async () => {
    const approval = await ask(fixture().spec)
    expect(approval.resources).toEqual(["/work/todo.md"])
    expect(approval.description).toEqual({ facts: [{ label: "Size", value: "1" }] })
    expect(approval.pin).toBeString()
  })

  test.each(CODES)("answers the ToolError itself for %s", async (code) => {
    const failure = new ToolError(code, "No.", { details: { reason: "nope" } })
    const approval = await ask(fixture(failing(failure)).spec)
    expect(approval).toEqual({ refused: failure })
    expect(approval.refused).toBe(failure)
    expect(approval.refused?.details).toEqual({ reason: "nope" })
  })

  test.each(FAILURES)("refuses for %s", async (_, describer, refusal) => {
    const approval = await ask(fixture(describer).spec)
    expect(Object.keys(approval)).toEqual(["refused"])
    expect(approval.refused).toMatchObject(refusal)
  })

  test("refuses when there is no describer at all", async () => {
    const approval = await ask(fixture(answering(), { describe: undefined }).spec)
    expect(approval.refused).toMatchObject({ code: "internal_error", message: UNDESCRIBED })
  })

  test("refuses invalid arguments as invoke does, resolving nothing", async () => {
    const { spec, calls } = fixture()
    const approval = await ask(spec, { name: 3 })
    const invoked = (await caught(invoke(spec as ToolSpec, { name: 3 }, CTX))) as ToolError
    expect(invoked.code).toBe("invalid_argument")
    expect(approval.refused).toMatchObject({ code: invoked.code, message: invoked.message })
    expect(calls).toEqual({ targets: 0, describe: 0 })
  })

  test("lets the gate refuse first", async () => {
    const gated = new ToolError("not_found", "No such note.")
    const { spec, calls } = fixture(answering(), { gate: failing(gated) })
    expect((await ask(spec)).refused).toBe(gated)
    expect(calls.describe).toBe(0)
  })

  test("lets the grant check refuse first", async () => {
    const { spec, calls } = fixture()
    const grants = { unattended: true, dir: "/work/grants", key: undefined }
    const approval = await ask(spec, {}, { ...CTX, grants })
    expect(approval.refused?.details).toMatchObject({ reason: "no_key" })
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

  test("rejects with the reason of a cancellation that follows a failed description", async () => {
    const controller = new AbortController()
    const reason = new Error("stop")
    const { spec } = fixture(failing(plain), {
      targets: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        controller.abort(reason)
        return []
      },
    })
    expect(await caught(ask(spec, {}, { ...CTX, signal: controller.signal }))).toBe(reason)
  })

  test("rejects with the reason of a cancellation that the targets answer with an error of their own", async () => {
    const controller = new AbortController()
    const reason = new Error("stop")
    const { spec } = fixture(answering(), {
      targets: () => {
        controller.abort(reason)
        throw new ToolError("forbidden", "No.")
      },
    })
    expect(await caught(ask(spec, {}, { ...CTX, signal: controller.signal }))).toBe(reason)
  })
})

describe("checkPin for a tool that needs its description", () => {
  const pinned = async () => (await ask(fixture().spec)).pin

  test("passes on an unchanged state", async () => {
    await expect(check(fixture().spec, await pinned())).resolves.toBeUndefined()
  })

  test("throws stale when the state changed", async () => {
    expect(await caught(check(fixture(answering("2")).spec, await pinned()))).toMatchObject({ code: "stale" })
  })

  test.each(FAILURES)("throws the failure of the description, not stale, for %s", async (_, describer, failure) => {
    expect(await caught(check(fixture(describer).spec, await pinned()))).toMatchObject(failure)
  })

  test.each<[string, unknown]>([
    ["valid arguments", {}],
    ["invalid arguments", { name: 3 }],
  ])("throws stale without a pin, resolving nothing, for %s", async (_, args) => {
    const { spec, calls } = fixture()
    expect(await caught(check(spec, undefined, args))).toMatchObject({ code: "stale", message: UNPINNED })
    expect(calls).toEqual({ targets: 0, describe: 0 })
  })

  test("rethrows a cancellation without a pin", async () => {
    const reason = new Error("stop")
    const ctx = { ...CTX, signal: AbortSignal.abort(reason) }
    expect(await caught(check(fixture().spec, undefined, {}, ctx))).toBe(reason)
  })

  test.each<[string, boolean]>([
    ["a pin", true],
    ["no pin", false],
  ])("lets the gate refuse first with %s", async (_, withPin) => {
    const gated = new ToolError("not_found", "No such note.")
    const { spec, calls } = fixture(answering(), { gate: failing(gated) })
    expect(await caught(check(spec, withPin ? await pinned() : undefined))).toBe(gated)
    expect(calls).toEqual({ targets: 0, describe: 0 })
  })
})

describe("approvalOf for the same tool without the declaration", () => {
  const without = (describer: Describer) => fixture(describer, { needsDescription: undefined }).spec

  test.each(FAILURES)("goes on without a description for %s", async (_, describer) => {
    expect(await ask(without(describer))).toEqual({ resources: ["/work/todo.md"] })
  })

  test.each<ErrorCode>(["rate_limited", "declined", "internal_error"])("goes on for %s", async (code) => {
    expect(await ask(without(failing(new ToolError(code, "No."))))).toEqual({ resources: ["/work/todo.md"] })
  })

  test("goes on for invalid arguments", async () => {
    expect(await ask(without(answering()), { name: 3 })).toEqual({ resources: ["*"] })
  })
})
