import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { ToolContext, ToolSpec } from "../core"
import { whatsappMessageDelete } from "../core/message/delete/tool"
import { CHAT, HELD_MIRROR, MESSAGE_ID } from "../core/message/edit/edit.testing"
import { whatsappMessageEdit } from "../core/message/edit/tool"
import { createSendTest, type SendTest } from "../core/message/send.testing"
import { MESSAGE_DELETE_OP } from "../core/whatsapp/delete"
import { MESSAGE_EDIT_OP } from "../core/whatsapp/edit"
import type { ServiceOperation } from "../core/whatsapp/service-socket"
import { DOCTOR_OK, HANGING_SYNC } from "../core/whatsapp/sync.testing"
import { failure } from "../core/whatsapp/wacli.testing"
import { ALL_TOOLS } from "../tools"
import { approvalOf } from "./pin"

/** One call of each tool that needs its description, on the user's message the mirror holds. */
const CALLS: [string, ToolSpec, object][] = [
  ["a deletion", whatsappMessageDelete, { chat: CHAT, id: MESSAGE_ID }],
  ["an edit", whatsappMessageEdit, { chat: CHAT, id: MESSAGE_ID, text: "See you at 7" }],
]

let t: SendTest
let requests: string[]
let ctx: ToolContext

/** An operation of the sync service that only records that it was asked for. */
const recorded = (name: string): ServiceOperation => ({
  kind: "delegated",
  writes: true,
  run: async () => requests.push(name),
})

beforeEach(async () => {
  requests = []
  t = await createSendTest()
  await t.serve({
    mirror: HELD_MIRROR,
    operations: {
      [MESSAGE_DELETE_OP]: recorded(MESSAGE_DELETE_OP),
      [MESSAGE_EDIT_OP]: recorded(MESSAGE_EDIT_OP),
    },
  })
  ctx = { cwd: t.fixture.stateDir, stateDir: t.fixture.stateDir }
})

afterEach(async () => {
  await t.close()
})

describe("a tool whose arguments do not say what is lost", () => {
  test("is one of these", () => {
    const needing = ALL_TOOLS.filter((spec) => spec.needsDescription).map(({ id }) => id)
    expect(CALLS.map(([, { id }]) => id).sort()).toEqual(needing.sort())
  })

  test.each(CALLS)("is described and pinned over a healthy mirror: %s", async (_what, spec, args) => {
    const approval = await approvalOf(spec, args, ctx)
    expect(approval.refused).toBeUndefined()
    expect(approval.description).toBeDefined()
    expect(approval.pin).toBeString()
  })

  test.each(CALLS)("is refused while the mirror cannot be read, and no one is asked: %s", async (_what, spec, args) => {
    t.fixture.fake.setResponses([
      DOCTOR_OK,
      HANGING_SYNC,
      { args: ["chats", "show"], stderr: failure("disk I/O error"), exit: 1 },
    ])
    const approval = await approvalOf(spec, args, ctx)
    expect(approval.refused?.code).toBe("upstream_error")
    expect(approval.resources).toBeUndefined()
    expect((await t.wacliCalls()).filter((call) => call.argv.includes("show"))).toHaveLength(1)
    expect(requests).toEqual([])
  })
})
