# @cloudforge/context

The CloudForge context graph: one small JSON graph of the loaded architecture and CloudForge's skills, which an
agent queries for exactly what a request needs instead of loading whole files and skills into its prompt.

## What goes in

| Source                                                    | Nodes                                                                      | Edges                                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------- |
| CloudForge engine (`read_architecture_context`, optional) | resources, data, modules, diagnostics                                      | references, depends_on, diagnostic about block           |
| `.tf` files under the root (scan)                         | variables, outputs, providers; all blocks when the engine is not connected | references, module inputs, defined_in, uses_provider     |
| Skill folders (`<skill>/SKILL.md`)                        | one node per skill and per `##` section                                    | part_of, about (section mentions a resource type in use) |
| Derived                                                   | areas (Networking, Identity and security, Data and storage, ...)           | in_area                                                  |

When the engine is connected its graph is the truth: the scan never adds a resource the engine did not list.
Blocks in local module folders are scoped by folder (`modules/net::var.location`). Secret-looking values,
`sensitive` variable defaults and `*_secret` resource values are masked before anything is indexed.

## What comes out

Six read-only tools, the same for OpenCode (through `@cloudforge/agent-plugin`) and for any MCP client:

- `cloudforge_brief`: a few hundred tokens: counts, providers, areas, most connected blocks, diagnostics.
- `cloudforge_search`: BM25 search over addresses, types, summaries and text, one line per hit.
- `cloudforge_node`: one block with its location, what it uses, what uses it, and its masked text.
- `cloudforge_neighbors`: blocks up to three hops away.
- `cloudforge_path`: how two blocks connect through references.
- `cloudforge_skill`: only the skill sections that match.

Every answer is cut to a token budget and says what it left out. A block body or skill section already sent in a
conversation is not sent again. An address that does not exist returns "Not in the graph" with the closest
addresses, never a different block.

The graph is rebuilt only when a file, the engine revision or a skill changes (a stat fingerprint), and can be cached
as JSON. A 2,000-block project builds in about 150 ms.

## Use

```ts
import { Context } from "@cloudforge/context"

const context = Context.open({ root, engineFile, skillDirs, cache })
context.brief()
context.search({ query: "private endpoint" })
```

MCP server for the Claude and Codex harnesses, which run under Node:

```sh
bun run build   # dist/cloudforge-context-mcp.js
node dist/cloudforge-context-mcp.js --root <terraform folder> --engine <context.json> --skills <dir> --cache <graph.json> [--comments <comments.json> --author Claude]
```

`bun run measure -- <terraform folder> [skill folder]...` compares loading every file and skill with brief plus
typical asks.

## Canvas comments

`cloudforge_comment` pins a note to a block on the Studio canvas (or replies to one) and `cloudforge_comments` lists
them, including the ones people wrote. They live in one JSON file per architecture (`commentsFile`, `--comments`) that
CloudForge Studio watches; see `src/comments.ts` for the format. A comment only lands on a block that exists in the
graph, open comments are capped at 200, and comments never change Terraform or the architecture's undo history.
