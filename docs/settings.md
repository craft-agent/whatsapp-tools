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

A flag that is on or off, such as `--read-only`, means `true` alone;
`--read-only=false` turns off what the variable turns on. After the `=` it
takes `true`, `false`, `1` or `0`, as the variable does.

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

  A setting given there wins over its variable, also when it is `false`, an
  empty list or a blank text (except a blank `language`, which counts as left
  out). Leave a setting out to let its variable apply.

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

  Under a gateway that serves several profiles (`gateway.multiplex_profiles`),
  the command line gets the secrets of the profile whose turn calls it, over
  the gateway's own environment. Keep the grant key and the tools' credentials
  in each profile's `.env` or secret source: one set only in the gateway's
  environment reaches no profile but the one the gateway was started for.
  Profiles with different grant keys need a `grants_dir` each, since a grant
  signed with another key counts as tampered with and stops every unattended
  write. Any other variable of the gateway, such as
  `WHATSAPP_TOOLS_READ_ONLY`, holds for every profile that does not set it
  itself.

  This describes plugins that run inside the gateway, Hermes's default. With
  `plugins.isolation: host`, Hermes builds the environment of each profile's
  plugins itself: a secret set only in the gateway's environment can then
  reach every profile, and a setting from the `.env` of the profile the
  gateway was started for reaches no other.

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
[Reads and writes](permissions.md#reads-and-writes) says.

## Accounts and the sync service

The tools use a WhatsApp account as a linked device of the user's phone, the
way WhatsApp Web does, through [wacli](https://github.com/openclaw/wacli),
which you install yourself (`brew install openclaw/tap/wacli`, or a release
binary). They never drive WhatsApp Web or read another client's data.

- **wacli 0.26 or later.** WhatsApp stops serving old clients until wacli
  catches up with its protocol, so keep it updated; after an update, restart
  the sync service so it runs the new release.
- **Each linked device has a label**, 1 to 24 lowercase letters, digits and
  `_` (`default` when pairing names none); `grants` is reserved for the grants
  directory. A tool's `account` argument picks the label; leave it out when
  only one device is paired. The account tool instead lists every label when
  `account` is absent.
- **Each label keeps its state in one directory**, `<state_dir>/<label>/`
  (mode 700): wacli's store (the session keys, its mirror of your messages,
  downloaded media), the sync service's socket, and the copies of files being
  sent. `state_dir` defaults to `$XDG_STATE_HOME/whatsapp-tools`, or
  `~/.local/state/whatsapp-tools`. wacli's own accounts in `~/.wacli` are not
  used. Keep the directory out of backups you share: the keys read and send as
  you.
- **A sync service runs for each label**: it keeps the mirror current, and
  every send and every other write goes through it, so the tools that write
  need it running. Reads work with or without it. History starts when the
  device is paired, with what the phone sends then; older messages can be
  asked of the phone, best effort.
- **WhatsApp unlinks a device unused for 30 days**, and every linked device
  when the phone has been unused for 14; a phone takes four linked devices at
  most. A running service keeps the device in use. An unlinked label is paired
  again from the phone.
- **wacli is not an official client.** WhatsApp has no API for personal
  accounts, and it may limit or ban an account it finds using an unofficial
  one.

## Pairing a device and running the sync service

Install [wacli 0.26 or later](https://github.com/openclaw/wacli) first: on
macOS, `brew install openclaw/tap/wacli`; elsewhere, a release binary. macOS
and Linux are supported; Windows is
[#11](https://github.com/craft-agent/whatsapp-tools/issues/11).

The commands come with the npm package, apart from any harness plugin: a
plugin gives the tools, not a command on your `PATH`. Install the package
globally, at the version of the plugin you use, so that the service it
installs keeps a stable path:

```sh
npm install -g @craftsamo/whatsapp-tools@<version>
```

```sh
# On the phone, WhatsApp > Linked devices > Link a device, then scan the QR.
whatsapp-tools-cli pair --account work

# Start syncing at logon, and restart after a failure.
whatsapp-tools-cli service install --account work
whatsapp-tools-cli service status
```

`--account` may be left out when only one label exists (`pair` names a new
one `default`), except by `remove`, which always needs it; every command takes
`--state-dir` like the tools. With
several labels, add `--account work` to `service status` too.

Every command below follows `whatsapp-tools-cli`:

| Command                                                                             | What it does                                                                                                            |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pair [--account <label>] [--phone <number>] [--full-history [--history-days <n>]]` | pairs this machine from a QR code, or with `--phone` prints a code to enter on the phone, then waits for the first sync |
| `sync [--account <label>]`                                                          | runs the sync service in the foreground, logging to standard error, until stopped                                       |
| `service install \| uninstall \| status [--account <label>]`                        | registers/starts the service as a launchd agent (macOS) or systemd user unit (Linux), removes it, or reports its state  |
| `remove --account <label> [--yes]`                                                  | uninstalls the service, logs the device out when possible and deletes the label's keys and history after confirmation   |

- **The service records this package's paths and Node's**, so run
  `service install` again after updating either. Where Node's path holds its
  version, as under a version manager, `service install` records a `node` on
  `PATH` at a path without it that starts the same Node, and warns when there
  is none. That `node` then runs whichever Node the manager makes current.
  `service status` and `whatsapp_account_read` say when the recorded program
  is gone, once the service has been installed with this version. On macOS its
  log is
  `~/Library/Logs/io.github.craft-agent.whatsapp-tools/<label>.log`; on Linux,
  `journalctl --user -u <unit>` as `service status` shows, and
  `loginctl enable-linger` keeps it running while you are logged out.
- **On macOS, Login Items lists the service as `whatsapp-tools-sync-<label>`**:
  the agent starts through that launcher script, which `service install`
  writes to
  `~/Library/Application Support/io.github.craft-agent.whatsapp-tools/` and
  `service uninstall` deletes. Switching the item off there stops syncing.
- **A phone takes at most four linked devices**, and each label is one of
  them. WhatsApp unlinks a device unused for 30 days, and every linked device
  when the phone has been unused for 14 days; a running service keeps the
  linked device in use, not the phone.
- **`--full-history` asks the phone for its full history** while pairing,
  instead of its recent months; `--history-days` limits how far back. It
  takes effect only while pairing, and the phone keeps sending for a while
  after `pair` ends, which reaches the mirror once the service runs. A
  device already paired gets older messages with `whatsapp_history_backfill`,
  one chat at a time, or by being removed and paired again.
- **To pair a revoked label again**, run `pair` again: the dead session is
  deleted and the mirror is kept. Use a new label for a different account.
- **Removing a label logs the device out when possible.** If it cannot,
  remove the linked device on the phone under WhatsApp > Linked devices too.
- `whatsapp_account_read` tells an agent which step a label needs.

## Skills and toolsets

A skill names its toolset under `metadata` in its frontmatter
(`metadata: { toolset: sends }`, written as a block). OpenCode V2 and Hermes
register it only when the settings register at least one of that toolset's
tools, so a profile with the toolset off, or with all its tools removed, does
not see it; a skill without a toolset is always registered. Claude Code,
Codex, Grok Build and Antigravity install the skill folder whole and pass the
settings only to the MCP server, so they list every skill whatever the
settings select. OpenCode V1 registers no skills, and its copied skills are
all listed too.
