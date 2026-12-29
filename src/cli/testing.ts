import { z } from "zod"
import { ToolError, abortError, defineTool, isWithin, type ToolSpec, type Translations, type WriteClass } from "../core"
import type { EntryProfile } from "../entry/profile"
import { NOTE_OPTION } from "../entry/options.testing"
import { PROJECT } from "../project"
import { runCli, type CliIo } from "./cli"

/** Fixtures the command-line tests share. */

/** The profile the test command lines are built with: `alpha` is on by default, `beta` is not. */
export const PROFILE: EntryProfile = {
  name: "demo-tools",
  envPrefix: "DEMO",
  options: { ...PROJECT.options, [NOTE_OPTION]: "text" },
  toolsets: { names: ["alpha", "beta"], defaults: ["alpha"] },
}

const input = z.object({
  area: z.string().describe("The area the call works in.").optional(),
  count: z.number().int().optional(),
})
const output = z.object({
  tool: z.string(),
  cwd: z.string(),
  count: z.number().optional(),
  own_dir: z.string().optional(),
})
const writeInput = input.extend({ parent: z.string().optional() })

export const READ_ID = "demo_thing_read"
export const ADD_ID = "demo_thing_comment"
export const ADMIN_ID = "demo_other_publish"
export const MISSING_ID = "demo_thing_close"
export const BROKEN_ID = "demo_thing_reopen"
export const SLOW_ID = "demo_thing_lock"
export const DETAILED_ID = "demo_thing_check"
export const DESCRIBED_ID = "demo_thing_label"
export const HANGING_DESCRIBE_ID = "demo_thing_pin"

/**
 * The add fixture writes to its `area` (the working directory without one) and
 * its `parent`; in the install directory it cannot tell without an `area`.
 */
async function areaTargets(args: z.output<typeof writeInput>, ctx: { cwd: string; ownDir?: string }) {
  if (args.area === undefined && ctx.ownDir !== undefined && (await isWithin(ctx.cwd, ctx.ownDir))) {
    throw new Error("the install directory is not a project")
  }
  return [args.area ?? ctx.cwd, ...(args.parent === undefined ? [] : [args.parent])]
}

function fixture(id: string, toolset: string, writeClass: WriteClass): ToolSpec {
  return defineTool({
    id,
    title: `Title of ${id}`,
    description: `Description of ${id}`,
    toolset,
    class: writeClass,
    ...(id === ADD_ID && { targets: areaTargets }),
    input: id === ADD_ID ? writeInput : input,
    output,
    async execute(args, ctx) {
      return { tool: id, cwd: ctx.cwd, count: args.count, own_dir: ctx.ownDir }
    },
  })
}

function failingWith(id: string, writeClass: WriteClass, fail: (signal?: AbortSignal) => Promise<never>) {
  return defineTool({
    id,
    title: id,
    description: id,
    toolset: "alpha",
    class: writeClass,
    input,
    output,
    execute: (_args, ctx) => fail(ctx.signal),
  })
}

export const specs: ToolSpec[] = [
  fixture(READ_ID, "alpha", "read"),
  fixture(ADD_ID, "alpha", "add"),
  fixture(ADMIN_ID, "beta", "administrative"),
  failingWith(MISSING_ID, "overwrite", async () => {
    throw new ToolError("not_found", "No such thing.")
  }),
  failingWith(BROKEN_ID, "overwrite", async () => {
    throw new TypeError("boom")
  }),
  failingWith(SLOW_ID, "idempotent", (signal) => {
    return new Promise((_resolve, reject) => {
      if (signal?.aborted) reject(abortError(signal))
      signal?.addEventListener("abort", () => reject(abortError(signal)))
    })
  }),
  failingWith(DETAILED_ID, "overwrite", async () => {
    throw new ToolError("invalid_argument", "The thing has problems.", {
      details: { problems: [{ field: "name", reason: "empty" }] },
    })
  }),
  defineTool({
    id: DESCRIBED_ID,
    title: DESCRIBED_ID,
    description: DESCRIBED_ID,
    toolset: "alpha",
    class: "add",
    input: writeInput,
    output,
    targets: areaTargets,
    describe: (args) => ({
      headline: { text: "Label the area {area}", values: { area: args.area ?? "here" } },
      facts: [{ label: "Area", value: args.area ?? "here" }],
      text: { label: "Body", body: "Body\u202E line\r\nnext" },
    }),
    async execute(args, ctx) {
      return { tool: DESCRIBED_ID, cwd: ctx.cwd, count: args.count, own_dir: ctx.ownDir }
    },
  }),
  defineTool({
    id: HANGING_DESCRIBE_ID,
    title: HANGING_DESCRIBE_ID,
    description: HANGING_DESCRIBE_ID,
    toolset: "alpha",
    class: "add",
    input: writeInput,
    output,
    targets: areaTargets,
    describe: () => new Promise(() => {}),
    async execute(args, ctx) {
      return { tool: HANGING_DESCRIBE_ID, cwd: ctx.cwd, count: args.count, own_dir: ctx.ownDir }
    },
  }),
]

/** The plugin's own words in English, as `target` answers without a language. */
export const ENGLISH_WORDS = {
  details: "Details",
  target: "Target",
  more: "(+{count} more)",
  more_character: "(+{count} more character)",
  more_characters: "(+{count} more characters)",
}

/** Japanese words for the described fixture's title, headline, fact label and text label. */
export const TRANSLATIONS: Translations = {
  ja: {
    [DESCRIBED_ID]: "ラベル付け",
    "Label the area {area}": "エリア {area} にラベルを付ける",
    Area: "エリア",
    Body: "本文",
  },
}

export const INTENT_ID = "demo_thing_touch"
export const INTENT = "About to touch the thing"

/** The Japanese of the intent fixture's intent. */
export const INTENT_TRANSLATIONS: Translations = { ja: { [INTENT]: "モノに触れようとしています" } }

/** The tools that carry an intent, to add after `specs`, which has none. */
export const intentSpecs: ToolSpec[] = [
  defineTool({
    id: INTENT_ID,
    title: INTENT_ID,
    intent: INTENT,
    description: INTENT_ID,
    toolset: "alpha",
    class: "add",
    input: writeInput,
    output,
    targets: areaTargets,
    async execute(args, ctx) {
      return { tool: INTENT_ID, cwd: ctx.cwd, count: args.count, own_dir: ctx.ownDir }
    },
  }),
]

export const GATED_ID = "demo_thing_guard"

/** The tool that has a gate refusing every call with `forbidden`, to add after `specs`, which has none. */
export const gatedSpecs: ToolSpec[] = [
  defineTool({
    id: GATED_ID,
    title: GATED_ID,
    description: GATED_ID,
    toolset: "alpha",
    class: "add",
    input: writeInput,
    output,
    targets: areaTargets,
    gate() {
      throw new ToolError("forbidden", "Out of reach.")
    },
    async execute(args, ctx) {
      return { tool: GATED_ID, cwd: ctx.cwd, count: args.count, own_dir: ctx.ownDir }
    },
  }),
]

export const NEEDY_ID = "demo_thing_move"

/** The tool that needs its description, to add after `specs`, which has none. */
export const needySpecs: ToolSpec[] = [
  defineTool({
    id: NEEDY_ID,
    title: NEEDY_ID,
    description: NEEDY_ID,
    toolset: "alpha",
    class: "add",
    input: writeInput,
    output,
    targets: areaTargets,
    needsDescription: true,
    describe: (args) => ({ facts: [{ label: "Area", value: args.area ?? "here" }] }),
    async execute(args, ctx) {
      return { tool: NEEDY_ID, cwd: ctx.cwd, count: args.count, own_dir: ctx.ownDir }
    },
  }),
]

export type Run = { code: number; stdout: string; stderr: string }

/** Runs the command line over the fixture specs and collects what it writes. */
export async function cli(argv: string[], stdin = "", overrides: Partial<CliIo> = {}): Promise<Run> {
  let stdout = ""
  let stderr = ""
  const code = await runCli(argv, {
    specs,
    env: {},
    profile: PROFILE,
    readStdin: async () => stdin,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    ...overrides,
  })
  return { code, stdout, stderr }
}

export const json = (run: Run): any => JSON.parse(run.stdout)
