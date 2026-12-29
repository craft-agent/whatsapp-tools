import {
  ENGLISH,
  ToolError,
  isRefusal,
  isToolError,
  parseArguments,
  pinOf,
  undescribed,
  type CallDescription,
  type ToolContext,
  type ToolSpec,
  type Translator,
} from "../core"
import { DESCRIBE_TIMEOUT_MS, shownDescription, timedDescribedCall, type ShownDescription } from "./description"
import { gateRefusal, uncoveredRefusal } from "./gate"
import { permissionResources } from "./permission"

/**
 * What a tool needs for its approval: its schema, its gate, its targets, its
 * describer, whether it needs the description, and what a grant over it checks
 * (`id`, `class`, `bounds`, `measure`).
 */
type ApprovalSpec = Pick<
  ToolSpec,
  "id" | "class" | "input" | "gate" | "targets" | "describe" | "needsDescription" | "bounds" | "measure"
>

/** What an approval is drawn from, or the refusal of the call, which no approval may override (see `approvalOf`). */
export type Approval =
  | { refused: ToolError; resources?: undefined; description?: undefined; pin?: undefined }
  | { refused?: undefined; resources: string[]; description?: ShownDescription; pin?: string }

/**
 * What a call resolves to: its resources and its description as the tool gave
 * it, or the refusal that its arguments or its describer come to.
 */
type ResolvedCall =
  | { refused: ToolError; resources?: undefined; raw?: undefined }
  | { refused?: undefined; resources: string[]; raw?: CallDescription }

/** A refused call, unless the caller has cancelled it: a cancellation wins over a refusal and is thrown. */
function refusedCall(refused: ToolError, ctx: ToolContext): ResolvedCall {
  ctx.signal?.throwIfAborted()
  return { refused }
}

/**
 * The resources of a call and its description, resolved together. A describer's
 * failure refuses the call when it is a refusal (see `isRefusal`), and whatever
 * it is for a tool that needs its description; invalid arguments refuse a call
 * of such a tool before anything is resolved. A cancellation is rethrown, never
 * a refusal.
 */
async function resolveCall(
  spec: ApprovalSpec,
  args: unknown,
  ctx: ToolContext,
  timeoutMs: number,
): Promise<ResolvedCall> {
  if (spec.needsDescription) {
    try {
      parseArguments(spec, args)
    } catch (error) {
      if (!isToolError(error)) throw error
      return refusedCall(error, ctx)
    }
  }
  const [resources, { description, failure }] = await Promise.all([
    permissionResources(spec, args, ctx),
    timedDescribedCall(spec, args, ctx, timeoutMs),
  ]).catch((error: unknown) => {
    // A resolver of the targets can answer the cancellation with an error of its own.
    ctx.signal?.throwIfAborted()
    throw error
  })
  if (failure && (isRefusal(failure) || spec.needsDescription)) return refusedCall(failure, ctx)
  // A spec that `defineTool` did not make can need a description and have no describer.
  if (spec.needsDescription && description === undefined) return refusedCall(undescribed(), ctx)
  return { resources, raw: description }
}

/**
 * What an approval is drawn from: the resources of the call and, when the
 * tool describes it, the description as the prompt shows it (see
 * `permissionDescription`) and the `pin` of what was resolved, taken on the
 * description before the prompt cuts it. A call whose prompt shows no
 * description has no pin. When the tool's gate refuses the call, the answer
 * is `{ refused }` alone: nothing is resolved, and the caller must not ask.
 * So is the answer for a write that no live grant covers while no one can be
 * asked (`ctx.grants.unattended`): there is no one to ask. And so is the answer
 * when the describer refuses the call (see `isRefusal`): the resources are
 * dropped, and the caller must not ask. A tool that needs its description is
 * answered that way for whatever keeps it from being told (see
 * `timedDescribedCall`), and for invalid arguments.
 */
export async function approvalOf(
  spec: ApprovalSpec,
  args: unknown,
  ctx: ToolContext,
  timeoutMs: number = DESCRIBE_TIMEOUT_MS,
  t: Translator = ENGLISH,
): Promise<Approval> {
  const refused = (await gateRefusal(spec, args, ctx)) ?? (await uncoveredRefusal(spec, args, ctx))
  if (refused) return { refused }
  const call = await resolveCall(spec, args, ctx, timeoutMs)
  if (call.refused) return { refused: call.refused }
  const { resources, raw } = call
  if (raw === undefined) return { resources }
  return { resources, description: shownDescription(raw, t), pin: pinOf(resources, raw) }
}

/**
 * Right before a call runs: resolves the resources and the description again
 * and throws `stale` unless they still give `pin` (taken on the description
 * before the prompt cuts it), so the call runs on what its prompt showed and
 * on what it left out. A description that can no longer be told counts as a
 * change. Without a pin it resolves nothing, and returns at once, or throws
 * `stale` for a tool that needs its description. A call the tool's gate
 * refuses throws that refusal first, pin or none, so nothing is resolved for
 * it. When the describer now refuses the call, that refusal is thrown instead
 * of `stale`, and for a tool that needs its description so is whatever now
 * keeps it from being told. A cancellation is rethrown, never turned into
 * `stale`.
 */
export async function checkPin(
  spec: ApprovalSpec,
  args: unknown,
  ctx: ToolContext,
  pin: string | undefined,
  timeoutMs: number = DESCRIBE_TIMEOUT_MS,
): Promise<void> {
  const refused = await gateRefusal(spec, args, ctx)
  if (refused) throw refused
  if (pin === undefined) {
    if (!spec.needsDescription) return
    ctx.signal?.throwIfAborted()
    throw new ToolError(
      "stale",
      `${spec.id} did not run: it came without the pin of its approval, so nothing tells what its prompt showed. Call it again to be asked again.`,
    )
  }
  const call = await resolveCall(spec, args, ctx, timeoutMs)
  if (call.refused) throw call.refused
  if (call.raw !== undefined && pinOf(call.resources, call.raw) === pin) return
  throw new ToolError(
    "stale",
    `${spec.id} did not run: what its approval showed changed before it could run. Call it again to be asked again.`,
  )
}
