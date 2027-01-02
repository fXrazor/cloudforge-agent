# Handoff for cloudforge-agent

Read this first when you take over: Claude, Codex, Antigravity or a person. The handoff of the whole product is `HANDOFF.md` in cloudforge-code, and the reasons behind the design are the numbered decisions in `docs/cloudforge/agent-and-quiz-studio.md` there.

## Where this stands, 27 December 2026, evening

Everything finished is on `dev`, and no pull request is open. Pull requests 30, 31, 33, 34 and 36 came last. They belong with cloudforge-backend 68 to 77 and cloudforge-code 153 to 168: build an installer from all of them. Not in an installer yet.

**28 December, evening:** pull requests 38 and 39 are on `dev` too. They belong with cloudforge-backend 79 to 82 and cloudforge-code 170 to 175. The OpenCode usage graph has its own thread and is not in here.

## A Claude gateway that is not running, 1 January 2027

Branch `claude/project-thread-r3vdqe`. Claude Code's own settings can send it to a gateway on the same computer. When that is not running, a chat said "a firewall or proxy may be blocking it (ECONNREFUSED)". `gatewayDown` in `packages/core/src/plugin/provider/claude-agent/claude/own-sign-in.ts` now names the address and says what to do. Only for an address on this computer, and never with the rest of the URL. Checked: type check and the 127 tests of the Claude provider. Not tried: Windows, a real gateway.

## Sign-in providers: Google AI Ultra, GitHub Copilot, and OpenCode, 29 December 2026

Antigravity, branch `fXrazor/more-signin-providers` (on `5502c868`), draft pull request paired with `cloudforge-code` branch `fXrazor/agent-workspace-providers-and-settings` (not merged, no bundle or installer built).

- **`packages/cloudforge/src/studio.ts`:** Expanded `AccountID` and `accounts` from Claude and ChatGPT to also expose the three OAuth sign-in providers already built into OpenCode core: **Google AI Ultra plan** (`google-ai-plan`, method `google`), **GitHub Copilot** (`github-copilot`, method `device`), and **OpenCode** (`opencode`, method `device`). Added generic `signIn(id, answer?)`, optional `id` parameter on `signInStatus` / `completeSignIn` / `cancelSignIn` (defaulting to `"chatgpt"` for compatibility), `disconnectAccount(id)`, and `label` on `Account`.
- **Checks:** `bun run typecheck` in `packages/cloudforge` (0 errors across 1,191 files) and `bun test test/studio.test.ts` (3 pass, including live engine verification that all 5 sign-in accounts register without counting env API keys). Not run: full `studio.test.ts` suite, live browser OAuth login against external providers, or engine binary bundle build.

## Agents of the chat that work together, 29 December 2026

Pull request 43, merged on 29 December. It goes with cloudforge-code 182 and cloudforge-orca 9. The reasons are decisions 82 and 83 there.

- **`cloudforge_ask_agents`** (`packages/cloudforge-plugin/team.ts`): the agent of the chat gives up to four parts to the Reviewer, the Writer, the Troubleshooter, the Architect or an agent the person wrote. `after` names earlier parts, whose reports it then reads. `helperRules` keeps a helper from changing, running, asking and handing on. The tool is not there in CloudForge Agents, where the engine's `subagent` does this.
- **The Writer** is a new agent. It gives its pages as `<page>` blocks in its report, and the desktop files them. Where it has `cloudforge_write_page` it uses that.
- **`cloudforge_project` takes `pages`**: up to three, written while the Builders build. `pagesNotWritten` in the answer names what failed.
- **CloudForge Agents:** the rule for the window (`choices.ts`) and "Lead several agents" in the skill `cloudforge-live-editing` say who takes a part, with the command that starts another program. The agent no longer loads Orca's long guide first.
- **For the desktop:** `team` on a tool item and its events (who, task, waiting, working, done or failed, what it does now, report), also in a chat that is opened again, and `mates()` for the list.

Checked: type checks, 24 tests of the plugin, 12 of `studio.test.ts` with the real engine and a stand-in model, and the bundle. Not tried: Windows, a real model.

## More of the engine for the workbench chat, 29 December 2026

Pull request 42, merged on 29 December.

`src/studio.ts` has: `history(search, everywhere)` for the chats of every architecture with their `directory`, `rename`, `remove` (refused while another engine works on the chat), `read` with the steps, the thinking and its time, the pictures and the title of a chat, `prompt(…, pictures)` for PNG, JPEG, GIF and WebP as data only, and `pictures` on a model. 

Added later that day, on Dale's word:

- **Side questions:** `aside`, `asides` and `read` of one. `packages/core/src/session/side.ts` refuses every `cloudforge_` tool there that is not on its list of reading tools. That is the one change to OpenCode's own code. A new tool that only reads has to be put on that list by hand.
- **Permission events** say `required: true` when only a person may answer, such as passing something on from a side question. The option "Approve by itself" in the workbench goes by that.
- **CloudForge Agents asks before a command** (`asksForCommands` in `packages/cloudforge-plugin/index.ts`). The engine's own rule runs every command, so "Ask for approval" did nothing for our agents. `orca orchestration` and `orca skills` go without asking.

Checked: type checks, 11 tests of `studio.test.ts`, 20 of the plugin, and the built engine in CloudForge Agents on Linux with a stand-in model. Not tried: Windows, a real model.

## The newest OpenCode, and more for the workbench chat, 28 December 2026

Branch `claude/project-thread-7l0z7m`, open. It goes with the same branch in cloudforge-code, and this one goes first.

- **OpenCode `71b3473cb3` is in** (229 changes after `990ce89a6a`). Three files collided, all in `packages/core/src/plugin/provider/claude-agent`: our own sign-in folder stays, with upstream's new `stamp`, `directoryExists` and `spawnFor`. Upstream's tool for its own API needs the permission `opencode_api`, which our agents do not get.
- **The database gets two new tables** (`tool_state`). An older engine on the same data ignores them.
- **`src/studio.ts` has:** `context()` (what fills a chat), `history()` with date and `elsewhere`, `levels` of a model and `level` when a chat is made or switched, and `prompt(…, now)` for an agent at work.
- **`elsewhere`** means that the chat is busy but not in this engine. The chat and CloudForge Agents run two engines on one store.
- **Checked:** type checks, the tests of `cloudforge`, `cloudforge-context` and `cloudforge-plugin`, 1,017 tests of `core` around plugins and tool calls, and two real engines on one store. Not tried: Windows, a real model, all tests of `core`.

## Outside modules are suggestions only, 28 December 2026

`cloudforge_recall` can name a pinned module of Azure Verified Modules, terraform-aws-modules or terraform-google-modules. An agent tells the user about it and never adds it or builds from it. The skill `cloudforge-mcp-workflow` says so.

## Building without a lookup first, 28 December 2026

Branch `claude/project-thread-ku8ok5`, paired with the same branch in cloudforge-backend. An agent read what CloudForge can do before it built, which cost several model calls. The rule in `choices.ts` that needs `cloudforge_get_guide`, and the skill `cloudforge-mcp-workflow`, now say that the guide is only for a user who asks about CloudForge. The chat never had that tool, so it does not get the rule. Not tried with a real model.

## What the agents can do now

- **Look things up with one question.** `cloudforge_explore` returns the Terraform and the pages themselves with their connections. Without a question it is a map for the agent that takes over: what is there, who built what, what waits, what is open. The service makes the index; agents write nothing for it.
- **Build several architectures** in the open project (`cloudforge_new_architecture`, then `architecture` on the build tools) and write a page about each (`cloudforge_write_page`). They reach only the ones they made and the open one. Agents that a person connected by hand do not have this.
- **Get an SSH key without its private half** (`cloudforge_ssh_key`, from cloudforge-backend `own_projects.rs`). The rule in `choices.ts` also says how a password is asked for: a sensitive variable that the person fills with Generate password. `tls_private_key` and `random_password` are never used.
- **Every change is checked against the whole design**, also live edits and proposals, and against the values, sizes and limits the providers accept. TFLint runs too when the person has it. A mistake is told once.
- **OpenTofu's or Terraform's own validate runs on every change** (cloudforge-backend 77). The answer of a build or an edit has a sentence `validate` about it. `cloudforge_get_guide` says what an agent can build with, for a user who asks, and `cloudforge_explain_resource` brings a working example and ready blocks for every type in the library. The skills `cloudforge-validation` and `cloudforge-mcp-workflow` say so.
- **A removal is a removal.** A block that a proposal leaves out leaves the file.
- **Skills and tools can be switched off** by the person. `packages/cloudforge-plugin/choices.ts` reads the choices before each message.
- **Fewer tokens.** The rules are sent once, and OpenCode's `home_memory` is off.

## Where to change what

- The rules every agent works by are the list `rules` in `packages/cloudforge-plugin/choices.ts`, no longer one text in `index.ts`. A rule with `needs` goes away with its tool.
- A new tool of the service also needs a line in `TOOL_GROUPS` in `extensions/cloudforge/src/aiStudio/agentParts.ts` of cloudforge-code. Otherwise the settings show it under "Other tools".
- `packages/cloudforge-context/src/canvas-abilities.json` is made by `pnpm abilities` in cloudforge-code. Do not edit it by hand.

- **One agent or several**: the plugin tells an agent whether it is in the chat or in CloudForge Agents (`only` in `choices.ts`). The chat points to the window for several agents, and an agent in the window leads others with Orca's own commands. Do not add orchestration to the chat.

## Checked and not checked

On the joined code of 27 December: type checks, and the tests of `cloudforge-context` (58), `cloudforge-plugin` (18) and `cloudforge` (20) pass. Not tried: Windows, and a real model with the new tools.

## Next

1. "Build 5 projects and document them" with a real model: does it finish the open points by itself, and what does it cost in tokens?
2. Ask a real model for a machine with an SSH key and a database with a password. It should use `cloudforge_ssh_key` and a sensitive variable, and never write a secret.
