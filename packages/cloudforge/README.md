# CloudForge agent engine

Taking over this work? Start with [HANDOFF.md](HANDOFF.md).

`@cloudforge/agent-engine` turns this OpenCode fork into the engine behind CloudForge AI Studio: OpenCode's
headless server compiled into one executable, `cloudforge-agent.exe`, that CloudForge starts in the background.
Nothing outside `packages/cloudforge` is changed, so upstream OpenCode merges stay clean.

## What CloudForge changes

`src/engine.ts` is the only runtime code. It is plain Node so CloudForge's VS Code extension can import it.

| Area                                 | OpenCode default                                              | CloudForge engine                                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Process                              | `opencode serve` on port 4096, or a shared background service | `serve --stdio --port 0`: a free loopback port, a fresh password per launch, exits when CloudForge closes its stdin                                                                        |
| Data                                 | `~/.local/share/opencode`, `~/.config/opencode` and so on     | Everything under CloudForge's own folder (`XDG_*` set per launch), so a separate OpenCode install is never touched                                                                         |
| Updates                              | Self-updater                                                  | Off (`update: disable`, `OPENCODE_DISABLE_AUTOUPDATE`); CloudForge's installer ships the engine                                                                                            |
| Sharing, pairing, remote access      | Available                                                     | Off (`share: disabled`, `experimental.server.pair` denied)                                                                                                                                 |
| Hosted models and web search         | OpenCode Zen free models, OpenCode web search                 | Off (`provider.use opencode` and `websearch.use opencode` denied, `OPENCODE_DISABLE_FREE_MODELS`)                                                                                          |
| models.dev catalogue                 | Fetched at start                                              | Bundled snapshot only (`OPENCODE_DISABLE_MODELS_FETCH`)                                                                                                                                    |
| Project `opencode.json`, `~/.claude` | Loaded                                                        | Not loaded, so a repository cannot loosen CloudForge's rules                                                                                                                               |
| Terraform                            | Any shell command can be approved                             | `terraform`/`tofu`/`terragrunt` `apply`, `destroy`, `import`, state edits, `force-unlock` and any `-auto-approve` are denied by policy, which no agent rule or saved approval can override |
| State files                          | Readable                                                      | `*.tfstate*` reads denied                                                                                                                                                                  |

Deploying stays in CloudForge's Deployment Center, behind its own confirmation. Telemetry is off unless
`OTEL_EXPORTER_OTLP_ENDPOINT` is set, as in upstream.

## Use from CloudForge

```ts
import { OpenCode } from "@opencode/client"
import { Engine } from "@cloudforge/agent-engine"

const engine = await Engine.start({
  command: [path.join(resourcesDir, "cloudforge-agent", "cloudforge-agent.exe")],
  dataRoot: path.join(process.env.LOCALAPPDATA!, "CloudForge", "agent"),
  cwd: workspaceFolder,
})
const client = OpenCode.make({ baseUrl: engine.url, headers: engine.headers })
// ... sessions, prompts, events ...
await engine.stop()
```

## Build and check

From `packages/cloudforge`:

```sh
bun install                 # once, from the repository root
bun test                    # unit tests plus one real engine start from source
bun run build               # dist/cloudforge-agent.exe + dist/cloudforge-agent.json (Windows x64, cross-builds from Linux or macOS)
bun run smoke               # starts dist/cloudforge-agent and checks it without a model
OPENCODE_TARGET=linux-x64 bun run build   # a build that runs on the build machine, for smoke tests in CI or the cloud
```

`dist/cloudforge-agent.json` records the target, OpenCode version, commit, size and SHA-256 for CloudForge's
installer build.

## Upstream sync

The fork tracks `anomalyco/opencode` `dev`. Monthly, with CloudForge's VS Code upstream routine:

1. `git fetch upstream dev && git merge upstream/dev` on the CloudForge branch.
2. `bun install`, then `bun test` and `bun run typecheck` here, then `bun run build` and `bun run smoke`.
3. If `packages/protocol/openapi.json` changed, check CloudForge's harness against the regenerated client.
4. Watch the config schema (`packages/schema/src/config.ts`, `config/policy.ts`), the `serve` flags
   (`packages/cli/src/commands/commands.ts`) and the environment variables read in `packages/cli/src/server-process.ts`.
   `src/engine.ts` depends on all three.

## Licence

OpenCode is MIT licensed (copyright opencode 2025; `packages/desktop` copyright Anomaly 2026). CloudForge's
third-party notices must carry both notices. The product is called CloudForge AI Studio and does not use the
OpenCode name or logo.

## Studio API and bundles (phase C)

`src/studio.ts` is the small surface CloudForge AI Studio uses from the extension host: agents, models, sessions,
prompt, agent and model switch, interrupt, permission replies, and engine events mapped to Studio events (`busy`,
`idle`, `failed`, `text`, `reasoning`, `tool`, `toolInput` (a tool's input while the model writes it), `permission`, `question`, `answered`,
`compacting`, `compacted`, `compactionFailed`). `usage` says how full the chat is and `compact` sums it up. A helper agent's permission
requests and questions carry the session of the chat that started it, with the helper's own in `askedBy`; the reply
goes there. The same holds for the `cloudforge_build` calls of the Builders, so the canvas can draw every part of a project
while it is written. A form the panel cannot show is cancelled at once, so an agent never waits for nobody. `Engine.start({ extras })` takes the plugin, local MCP
servers (CloudForge's service with a scoped grant gives agents `cloudforge_build`) and model providers.

The engine config denies `execute` (Code Mode), so agents get every plugin and MCP tool by its own name. Left on, a
model has to write a JavaScript program to reach CloudForge's tools, which small models cannot do, and AI Studio only
sees `execute` run. OpenCode's session, machine, automation and artifact tools are denied as well.

`bun run bundle` writes what ships next to the engine binary:

- `dist/studio/cloudforge-agent-studio.cjs`: `Engine` and `Studio` for the extension host (Node, CommonJS).
- `dist/plugin/`: CloudForge's plugin as one file plus its skills, loaded by the engine as a local plugin.
- `dist/context/cloudforge-context-mcp.mjs`: the context graph MCP server for the Claude and Codex harnesses.

`test/studio.test.ts` runs a real engine with the plugin against a fake OpenAI-compatible model that calls
`cloudforge_brief` and answers, and checks the streamed events. Another one plans a project of two parts and checks that
both Builders are at work at the same moment and that stopping the chat stops them.
