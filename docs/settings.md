# Settings

Every entry point takes the same settings. A flag wins over its environment
variable, and an option or setting wins over the variable too, except in
Hermes, noted below.

| Setting           | Flag              | Variable                       | Meaning                                                                                                                           |
| ----------------- | ----------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `toolsets`        | `--toolsets`      | `WHATSAPP_TOOLS_TOOLSETS`      | the toolsets that are on, or `all`; default those `src/project.ts` names                                                          |
| `read_only`       | `--read-only`     | `WHATSAPP_TOOLS_READ_ONLY`     | registers no tool that writes; wins over every other setting                                                                      |
| `unattended`      | `--unattended`    | `WHATSAPP_TOOLS_UNATTENDED`    | no person can answer: a write runs only under a grant that covers it; off by default                                              |
| `grants_dir`      | `--grants-dir`    | `WHATSAPP_TOOLS_GRANTS_DIR`    | where grants and their use are kept; default `$XDG_STATE_HOME/whatsapp-tools/grants`, else `~/.local/state/whatsapp-tools/grants` |
| `tools`           | `--tools`         | `WHATSAPP_TOOLS_TOOLS`         | single tools to add by ID, whatever their toolset                                                                                 |
| `exclude_tools`   | `--exclude-tools` | `WHATSAPP_TOOLS_EXCLUDE_TOOLS` | single tools to remove by ID; wins over `tools` and `toolsets`                                                                    |
| `confirm`         | `--confirm`       | `WHATSAPP_TOOLS_CONFIRM`       | MCP server only: `harness` (default) or `elicitation`, as the conventions say                                                     |
| `language`        | `--language`      | `WHATSAPP_TOOLS_LANGUAGE`      | native plugins only: the approval prompt's language, such as `ja`                                                                 |
| `emoji`           | —                 | —                              | Hermes only: the emoji shown beside each toolset, by toolset name (`""` for none)                                                 |
| `require_plugins` | —                 | —                              | Hermes only: the plugins that must be loaded; while one is not, every write is refused before it is approved                      |
| `state_dir`       | `--state-dir`     | `WHATSAPP_TOOLS_STATE_DIR`     | `path`: where every label's state lives; default `$XDG_STATE_HOME/whatsapp-tools`                                                 |
| `download_dir`    | `--download-dir`  | `WHATSAPP_TOOLS_DOWNLOAD_DIR`  | `path`: where received files are saved; default `~/Downloads/whatsapp-tools`                                                      |
| `send_dirs`       | `--send-dirs`     | `WHATSAPP_TOOLS_SEND_DIRS`     | `paths`: the directories files may be sent from, besides the working directory                                                    |
| `exclude_chats`   | `--exclude-chats` | `WHATSAPP_TOOLS_EXCLUDE_CHATS` | `list`: chat JIDs every tool leaves out, as `whatsapp_chat_read` returns them                                                     |

`WHATSAPP_TOOLS_GRANT_KEY` is a variable only, never a flag or a plugin
option. Use at least 32 characters, for example from `openssl rand -hex 32`,
stored where the host keeps secrets. Without it no write runs while
unattended and no grant can be created. Codex forwards it alongside the
settings' variables, as described below.

Lists are comma-separated in a flag or a variable. `state_dir`, `download_dir`,
`send_dirs` and `exclude_chats` are this package's own settings, listed in
`options` in `src/project.ts` and read the same way. A `path` is trimmed; `~`
and `~/…` (also with the platform separator) stand for the home directory
(`HOME` when it is absolute, else the account's). It must then be absolute and
reaches the tool normalized, without a filesystem check. A blank path counts
as unset, so the default applies. `paths` is a list of such paths,
comma-separated in a flag or variable and an array of strings in a plugin
option. Blank items are dropped, and a list with none left counts as unset.
Repeated send directories are dropped. Bounds check only a given value, not an
unset option. Refused values are `invalid_argument`, naming the flag, variable
or option and what it must be.
Hermes passes paths and lists to the command line, which checks the paths and
bounds. Where each harness reads them:

- **OpenCode** takes the plugin `options` shown under
  [OpenCode](install.md#opencode), with lists as arrays, `read_only` as a
  boolean, `state_dir` and `download_dir` as paths and `send_dirs` as an array
  of paths, and falls back to the variables. V2 runs plugins in its background
  service, which keeps the environment it started with: a variable set where
  `opencode run` starts has no effect until the service is restarted in that
  environment (`opencode service restart`). V1 runs plugins in its own process.
- **Hermes** takes `plugins.entries.whatsapp-tools.settings` in
  `config.yaml`:

  ```yaml
  plugins:
    entries:
      whatsapp-tools:
        settings:
          read_only: false
          exclude_tools: []
  ```

  Without a `language` setting, the approval card follows Hermes's own
  `display.language` (or `HERMES_LANGUAGE`), the language of its approval
  buttons, and else stays in English. The plugin passes its own environment
  to the command line it runs, so the variables work too. A setting that is
  off or empty (`read_only: false`, `tools: []`, `exclude_tools: []`,
  `send_dirs: []`) passes nothing, so a variable set in that environment
  still applies: `WHATSAPP_TOOLS_READ_ONLY=true` keeps the plugin read-only
  whatever the setting says. A running gateway keeps the environment it
  started with, and `hermes chat` runs the tools there while it runs; restart
  it (`hermes gateway restart`) after changing one.

- **Claude Code, Grok Build and Antigravity** start the plugin's server without
  flags and pass it the client's environment, so set the variables in the
  environment the harness runs in.
- **Codex** passes a plugin's MCP server only a few basic variables (such as
  `PATH` and `HOME`) and those the plugin's manifest names, which are the
  variables above: set them in the environment Codex runs in. A variable the
  tools read besides the settings belongs in `toolVariables` in
  `src/project.ts`; `pnpm run manifests` adds it to the manifest after the
  settings' variables. To pass flags, or to give the server a variable the
  package does not name, add the server under `[mcp_servers]` in Codex's
  `config.toml` instead of using the plugin: flags go in `args`, `env_vars`
  names the variables to forward from Codex's environment, and `env` sets
  fixed values.

  ```toml
  [mcp_servers.whatsapp-tools]
  command = "npx"
  args = ["-y", "@craftsamo/whatsapp-tools@<version>", "--read-only"]
  env_vars = ["WHATSAPP_TOOLS_TOOLSETS"]
  tool_timeout_sec = 330
  ```

`exclude_chats` keeps the named chats out of every tool, by JID exactly as
`list` returns it (no device suffix). Lists, searches and the contact search
leave them out, and `status@broadcast` is the whole status feed. A number
check whose answer is an excluded chat reports `unknown`: that means
unavailable through the tools, not that the number is off WhatsApp. A call
naming an excluded chat is refused in the same words as an unknown chat, and a
send to an excluded phone JID gets the "WhatsApp gave no answer" refusal, as an
unchecked number would. Every row a read returns is checked by the chat it
belongs to. A community's groups are excluded one by one, and the pin limit of
three still counts excluded pinned chats. A malformed entry fails the tools
with `invalid_argument`.

A person may have a phone JID and an `…@lid`, and the tools match JIDs exactly,
so list both for someone who has both, and the phone JID once wacli shows the
chat under it. Messages of an allowed chat keep the sender's JID and name,
quotes and ids; wacli may fill a missing sender name from the contacts as it
reads. The sync service keeps mirroring the excluded chats.

Set it per harness, in that harness's plugin option or setting, not the shared
`WHATSAPP_TOOLS_EXCLUDE_CHATS` variable when only one harness should leave a
chat out. For OpenCode V2, in `opencode.json`:

```json
{
  "plugins": [
    {
      "package": "@craftsamo/whatsapp-tools@<version>",
      "options": { "exclude_chats": ["<jid>@g.us"] }
    }
  ]
}
```

For Hermes, in `config.yaml` (quote each JID):

```yaml
plugins:
  entries:
    whatsapp-tools:
      settings:
        exclude_chats:
          - "<jid>@g.us"
```

OpenCode and Hermes refuse a call naming an excluded chat before asking, and
the MCP clients may still ask first, as
[Reads and writes](../README.md#reads-and-writes) says.
