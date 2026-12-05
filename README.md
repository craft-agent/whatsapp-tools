# whatsapp-tools

WhatsApp tools for coding agents: chats, messages, contacts, history, received files, sends and actions on the user's own messages and chats.

It runs in OpenCode, Claude Code, Codex, Grok Build, Antigravity, Hermes Agent
and any other MCP host. The tools need [Node.js](https://nodejs.org/) 24 or
later.

## Install

Install from a release, never from the default branch: only a release tag
carries the built `dist/`. In the commands below, `<version>` is a release's
version (`1.2.3`).

OpenCode takes the package in `opencode.json`:

```json
{
  "plugins": [{ "package": "@craftsamo/whatsapp-tools@<version>" }],
  "permissions": [{ "action": "whatsapp_*", "resource": "*", "effect": "ask" }]
}
```

The other harnesses install it as a plugin:

```sh
# Claude Code
claude plugin marketplace add craft-agent/plugins
claude plugin install whatsapp-tools@craft-agent

# Codex
codex plugin marketplace add craft-agent/plugins
codex plugin add whatsapp-tools@craft-agent

# Grok Build
grok plugin install craft-agent/whatsapp-tools@v<version> --trust

# Antigravity
agy plugin install https://github.com/craft-agent/whatsapp-tools/tree/v<version>

# Hermes Agent installs a commit: <sha> is the one the release tag names
gh api repos/craft-agent/whatsapp-tools/commits/v<version> --jq .sha
hermes plugins install craft-agent/whatsapp-tools --ref <sha>
hermes plugins enable whatsapp-tools
```

[`docs/install.md`](docs/install.md) covers OpenCode V1, pinning Claude Code
and Codex to a release, any other MCP host, and what each harness needs to know
after installing.

## Tools and skills

Each toolset comes with a skill that tells an agent how to use its tools.

| Toolset    | Covers                                                                           |
| ---------- | -------------------------------------------------------------------------------- |
| `account`  | each label's pairing and sync state, read from local state only                  |
| `chats`    | reading chats and messages from the account's local mirror                       |
| `contacts` | searching contacts and checking whether numbers are on WhatsApp                  |
| `history`  | asking the phone for one chat's older messages                                   |
| `files`    | saving received files and sending files; off by default                          |
| `sends`    | sending one text to a person or a group                                          |
| `actions`  | archiving, marking, muting, pinning, deleting, editing, reacting; off by default |
| `grants`   | delegating bounded writes for jobs where no person can answer; off by default    |

[`docs/tools.md`](docs/tools.md) lists every tool with what it does and its
write class.

## Documentation

| Document                           | What it covers                                                                |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| [Install](docs/install.md)         | every harness's install steps and what to know after installing               |
| [Tools](docs/tools.md)             | every tool, by toolset, with what it does and its write class                 |
| [Settings](docs/settings.md)       | the settings, their flags and variables, and where each harness reads them    |
| [Permissions](docs/permissions.md) | which calls each harness asks about, and grants for writes no one can approve |
| [Development](docs/development.md) | adding a tool, declaring its options, and the repository's layout             |
| [Conventions](docs/conventions.md) | how the tools are named and how they behave                                   |
| [Releasing](RELEASING.md)          | how a release is made                                                         |
| [Contributing](CONTRIBUTING.md)    | how to propose a change and get it merged                                     |

## License

[AGPL-3.0 with Commons Clause](LICENSE)
