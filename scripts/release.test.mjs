import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { forwardedVariables, grantKeyVariable, settingVariables } from "../src/entry/settings"
import { PROJECT } from "../src/project"
import { CODEX_APPROVAL_MODE, CODEX_MANIFEST } from "./codex-env.mjs"
import { PLUGIN_NAME } from "./package-name.mjs"
import { DESCRIPTION_LIMIT, serverJson } from "./server-json.mjs"
import { VERSION_FILES } from "./version-files.mjs"

const ROOT = fileURLToPath(new URL("../", import.meta.url))
const MCP_ENTRY = "dist/mcp.js"
const CLI_ENTRY = "dist/cli.js"

/** Codex's per-server tool call limit in seconds, which the longest tools' five-minute calls fit in; Codex's own default is 60. */
const CODEX_TOOL_TIMEOUT_SEC = 330

/** Each MCP configuration and the variable its harness expands to the plugin's install directory. */
const MCP_CONFIGS = {
  ".claude-plugin/plugin.json": "${CLAUDE_PLUGIN_ROOT}",
  "mcp_config.json": "${PLUGIN_ROOT}",
  ".mcp.json": "${CLAUDE_PLUGIN_ROOT}",
}

const OPTION_TYPES = ["text", "boolean", "number", "list", "path", "paths"]
const BOUNDED_OPTION_TYPES = ["number", "list", "paths"]

/** A variable name that says it holds a credential. */
const CREDENTIAL_NAME = /(?:^|_)(?:TOKEN|KEY|SECRET|PASSWORD|CREDENTIALS?)$/

/** Each marketplace and the plugin entries it lists. */
const MARKETPLACES = [".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"]

const read = (file) => readFileSync(join(ROOT, file), "utf8")
const readJson = (file) => JSON.parse(read(file))

const pkg = readJson("package.json")

const SERVER_NAME = PLUGIN_NAME
const CLI_NAME = `${PLUGIN_NAME}-cli`
const REPOSITORY_URL = pkg.repository.url.replace(/^git\+/, "").replace(/\.git$/, "")
const [, OWNER, REPOSITORY] = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(REPOSITORY_URL) ?? []
const HERMES_PACKAGE = `src/hermes/${PLUGIN_NAME.replaceAll("-", "_")}_hermes`

/** The paths the release workflow passes as `version-files`, one per line. */
function workflowVersionFiles() {
  const block = read(".github/workflows/release-publish.yml").match(/^( +)version-files: \|\n((?:\1 +\S.*\n)+)/m)
  if (!block) throw new Error("release-publish.yml has no `version-files` block.")
  return block[2]
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
}

/** Whether npm packs `path` for a `files` list: named itself, or inside a directory it names. */
function isPacked(path, files) {
  return files.some((entry) => path === entry || path.startsWith(`${entry}/`))
}

describe("version files", () => {
  const jsonFiles = VERSION_FILES.filter((file) => file.endsWith(".json"))

  test("the release workflow bumps exactly the files manifests.mjs checks", () => {
    expect(workflowVersionFiles()).toEqual(VERSION_FILES)
  })

  test.each(jsonFiles)("%s carries the package's version at its top level", (file) => {
    expect(readJson(file).version).toBe(pkg.version)
  })

  test("plugin.yaml carries the package's version", () => {
    expect(read("plugin.yaml").match(/^version: (.+)$/m)?.[1]).toBe(pkg.version)
  })

  test.each(jsonFiles)("%s names the plugin", (file) => {
    expect(readJson(file).name).toBe(PLUGIN_NAME)
  })
})

describe("MCP configurations", () => {
  test.each(Object.entries(MCP_CONFIGS))("%s launches dist/mcp.js through %s", (file, root) => {
    expect(readJson(file).mcpServers).toEqual({
      [SERVER_NAME]: expect.objectContaining({ command: "node", args: [`${root}/${MCP_ENTRY}`] }),
    })
  })

  test("Codex's legacy manifest launches dist/mcp.js from the plugin root, asks before every write, forwards every variable the server reads and allows long calls", () => {
    const manifest = readJson(CODEX_MANIFEST)
    expect(manifest.mcpServers).toEqual({
      [SERVER_NAME]: {
        command: "node",
        args: [MCP_ENTRY],
        cwd: ".",
        default_tools_approval_mode: CODEX_APPROVAL_MODE,
        env_vars: forwardedVariables(),
        tool_timeout_sec: CODEX_TOOL_TIMEOUT_SEC,
      },
    })
    expect(manifest.skills).toBe("./skills")
  })

  // Codex reads a root plugin.json with an agent-plugins.org $schema first and
  // then applies the Agent Plugin tool budget to the plugin.
  test("no root manifest makes Codex load the plugin as an Agent Plugin", () => {
    expect(existsSync(join(ROOT, "plugin.json"))).toBe(false)
    expect(existsSync(join(ROOT, "mcp.json"))).toBe(false)
  })

  test("every MCP configuration declares exactly one server and all use the same name", () => {
    for (const file of [...Object.keys(MCP_CONFIGS), CODEX_MANIFEST]) {
      const servers = Object.keys(readJson(file).mcpServers ?? {})
      expect(servers).toEqual([SERVER_NAME])
    }
  })

  test("the package runs the MCP server, and the package with -cli the command line", () => {
    expect(pkg.bin).toEqual({ [PLUGIN_NAME]: MCP_ENTRY, [CLI_NAME]: CLI_ENTRY })
    // npx runs the bin named like the unscoped package name when a package provides several bins.
    expect(pkg.bin[PLUGIN_NAME]).toBe(MCP_ENTRY)
  })

  test("src/project.ts gives the program the names package.json does", () => {
    expect(PROJECT.name).toBe(PLUGIN_NAME)
    expect(PROJECT.cli).toBe(CLI_NAME)
  })

  test("every tool variable is a variable name, listed once and not a setting's", () => {
    for (const variable of PROJECT.toolVariables) {
      expect(variable).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/)
      expect(settingVariables()).not.toContain(variable)
    }
    expect(new Set(PROJECT.toolVariables).size).toBe(PROJECT.toolVariables.length)
  })

  test("the package's options are typed snake_case settings shared with Hermes", () => {
    for (const [name, spec] of Object.entries(PROJECT.options)) {
      expect(name).toMatch(/^[a-z]+(?:_[a-z]+)*$/)
      const { type, ...bounds } = typeof spec === "string" ? { type: spec } : spec
      expect(OPTION_TYPES).toContain(type)
      for (const [key, value] of Object.entries(bounds)) {
        if (key === "integer") {
          expect(type).toBe("number")
          expect(value).toBe(true)
        } else {
          expect(["min", "max"]).toContain(key)
          expect(BOUNDED_OPTION_TYPES).toContain(type)
          expect(Number.isFinite(value)).toBe(true)
        }
      }
      if (bounds.min !== undefined && bounds.max !== undefined) expect(bounds.min).toBeLessThanOrEqual(bounds.max)
    }
    const declaration = read(`${HERMES_PACKAGE}/project.py`).match(
      /^OPTIONS: dict\[str, str \| dict\[str, object\]\] = (\{.*\})$/m,
    )
    expect(declaration).not.toBeNull()
    expect(JSON.parse(declaration[1].replace(/\bTrue\b/g, "true"))).toEqual(PROJECT.options)
  })

  test("the Hermes plugin's secrets hold the grant key, every tool variable named like a credential and no setting", () => {
    const declaration = read(`${HERMES_PACKAGE}/project.py`).match(/^SECRET_VARIABLES: list\[str\] = (\[.*\])$/m)
    expect(declaration).not.toBeNull()
    const entries = JSON.parse(declaration[1])
    const variables = [grantKeyVariable(), ...PROJECT.toolVariables]
    const isSecret = (variable) =>
      entries.some((entry) => (entry.endsWith("*") ? variable.startsWith(entry.slice(0, -1)) : variable === entry))
    for (const entry of entries) {
      expect(entry).toMatch(/^[A-Za-z_][A-Za-z0-9_]*\*?$/)
      if (!entry.includes("*")) expect(variables).toContain(entry)
    }
    expect(variables.filter((variable) => CREDENTIAL_NAME.test(variable) && !isSecret(variable))).toEqual([])
    expect(settingVariables().filter(isSecret)).toEqual([])
  })
})

describe("marketplaces", () => {
  test.each(MARKETPLACES)("%s lists the plugin once, from the repository root", (file) => {
    const entries = readJson(file).plugins
    expect(entries.map((entry) => entry.name)).toEqual([PLUGIN_NAME])
    const [{ source }] = entries
    expect(typeof source === "string" ? source : source.path).toBe("./")
  })
})

describe("package files", () => {
  const manifests = [...VERSION_FILES, ...Object.keys(MCP_CONFIGS), ...MARKETPLACES, "__init__.py", HERMES_PACKAGE]

  test.each(["dist", ...manifests])("%s is packed", (path) => {
    expect(isPacked(path, pkg.files)).toBe(true)
  })

  test("the Hermes tests are not packed", () => {
    expect(isPacked("src/hermes/tests", pkg.files)).toBe(false)
  })

  // The builds bundle everything they import, and plugin installs that clone
  // the repository install no packages (Claude Code reports the pnpm lockfile).
  test("the package installs no runtime dependencies", () => {
    expect(pkg.dependencies ?? {}).toEqual({})
  })
})

describe("server.json", () => {
  test("is built from package.json", () => {
    const server = serverJson(pkg)
    expect(server).toMatchObject({ name: pkg.mcpName, version: pkg.version })
    expect(server.packages).toEqual([
      { registryType: "npm", identifier: pkg.name, version: pkg.version, transport: { type: "stdio" } },
    ])
    expect(server.repository).toEqual({ url: REPOSITORY_URL, source: "github" })
  })

  test("names the registry namespace the repository's owner holds", () => {
    expect(pkg.mcpName).toBe(`io.github.${OWNER}/${REPOSITORY}`)
  })

  test("takes the description from package.json, within the registry's limit", () => {
    expect(serverJson(pkg).description).toBe(pkg.description)
    expect(pkg.description.length).toBeLessThanOrEqual(DESCRIPTION_LIMIT)
    expect(() => serverJson({ ...pkg, description: "x".repeat(DESCRIPTION_LIMIT + 1) })).toThrow(/description/)
    expect(() => serverJson({ ...pkg, description: undefined })).toThrow(/description/)
  })

  test("the script writes the same document", () => {
    const dir = mkdtempSync(join(tmpdir(), "server-json-"))
    try {
      const output = join(dir, "server.json")
      const run = spawnSync(process.execPath, [join(ROOT, "scripts/server-json.mjs"), output], { encoding: "utf8" })
      expect(run.status).toBe(0)
      expect(JSON.parse(readFileSync(output, "utf8"))).toEqual(serverJson(pkg))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("refuses a package without mcpName", () => {
    expect(() => serverJson({ ...pkg, mcpName: undefined })).toThrow(/mcpName/)
  })
})
