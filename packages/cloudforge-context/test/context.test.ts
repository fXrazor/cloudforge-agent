import { describe, expect, test } from "bun:test"
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { PassThrough } from "node:stream"
import { Context } from "../src/context"
import { Graph } from "../src/graph"
import { Hcl } from "../src/hcl"
import { Mcp } from "../src/mcp"
import { Tools } from "../src/tools"

const fixture = path.join(import.meta.dir, "fixture")
const options = { root: path.join(fixture, "arch"), skillDirs: [path.join(fixture, "skills")] }

describe("Hcl", () => {
  test("finds block ranges past braces in strings, comments and heredocs", () => {
    const blocks = Hcl.blocks(readFileSync(path.join(fixture, "arch/main.tf"), "utf8"))
    const range = (address: string) => blocks.find((block) => block.address === address)
    expect(range("azurerm_subnet.app")).toMatchObject({ line: 26, endLine: 31 })
    expect(range("azurerm_storage_account.logs")).toMatchObject({ line: 33, endLine: 42 })
    expect(range("module.spoke")).toMatchObject({ line: 65, endLine: 69 })
    const module = Hcl.blocks(readFileSync(path.join(fixture, "arch/modules/net/main.tf"), "utf8"))
    expect(module.find((block) => block.kind === "resource")).toMatchObject({ line: 9, endLine: 16 })
  })

  test("masks secrets, including whole-secret blocks and heredocs", () => {
    const text = [
      'resource "azurerm_key_vault_secret" "db" {',
      '  value = "hunter2"',
      "  admin_password = <<EOT",
      "  also secret",
      "  EOT",
      '  name = "kept"',
      "}",
    ].join("\n")
    const masked = Hcl.redact(text)
    expect(masked).not.toContain("hunter2")
    expect(masked).not.toContain("also secret")
    expect(masked).toContain('name = "kept"')
    expect(Hcl.redact('resource "x" "y" {\n  value = "public"\n}')).toContain('"public"')
  })
})

describe("Graph", () => {
  test("indexes blocks, references, module inputs, areas and skill sections from a scan", () => {
    const graph = Graph.build(options)
    const has = (from: string, to: string, kind: Graph.EdgeKind) =>
      graph.edges.some((edge) => edge.from === from && edge.to === to && edge.kind === kind)
    expect(graph.source).toBe("scan")
    expect(has("azurerm_private_endpoint.logs", "azurerm_subnet.app", "references")).toBe(true)
    expect(has("module.spoke", "modules/net::var.hub_id", "references")).toBe(true)
    expect(has("modules/net::azurerm_virtual_network.spoke", "modules/net::var.location", "references")).toBe(true)
    expect(has("modules/net::azurerm_virtual_network.spoke", "var.location", "references")).toBe(false)
    expect(has("azurerm_subnet.app", "area:networking", "in_area")).toBe(true)
    expect(has("skill:azure-network#private-endpoints", "azurerm_private_endpoint.logs", "about")).toBe(true)
    expect(JSON.stringify(graph)).not.toContain("hunter2-should-not-leak")
    expect(JSON.stringify(graph)).not.toContain("not-a-real-password")
  })

  test("takes resources, edges and diagnostics from the engine when it is connected", () => {
    const graph = Graph.build({ ...options, engine: engine() })
    expect(graph.source).toBe("engine")
    expect(graph.revision).toBe("rev-1")
    const ids = graph.nodes.map((node) => node.id)
    expect(ids).toContain("azurerm_subnet.app")
    // The engine did not list the storage account, so the graph must not invent it.
    expect(ids).not.toContain("azurerm_storage_account.logs")
    expect(ids).toContain("var.location")
    expect(graph.edges).toContainEqual({
      from: "azurerm_subnet.app",
      to: "azurerm_virtual_network.hub",
      kind: "references",
    })
    expect(graph.edges).toContainEqual({ from: "diagnostic:1", to: "azurerm_subnet.app", kind: "about" })
  })
})

describe("Context", () => {
  test("answers within budget and stops resending a body already sent", () => {
    const context = Context.open(options)
    // The whole revision, because a proposal that names a shortened one is refused.
    const revision = "20b7e15472c9b7326b2b34173a413a97f40022b4b995dd305d324f38a340cbf4"
    const live = Context.open({ ...options, engine: { ...engine(), sourceRevision: revision } })
    expect(live.brief()).toContain(`baseSourceRevision for a proposal): ${revision}`)
    expect(context.brief()).not.toContain("baseSourceRevision")
    expect(context.brief()).toContain("7 resources")
    expect(context.search({ query: "storage account" }).split("\n")[0]).toContain("azurerm_storage_account.logs")
    expect(context.search({ query: "subnet", budget: 200 }).length).toBeLessThanOrEqual(200 * 4 + 120)
    const seen = new Set<string>()
    expect(context.node({ ref: "azurerm_subnet.app" }, seen)).toContain("address_prefixes")
    expect(context.node({ ref: "azurerm_subnet.app" }, seen)).toContain("already sent")
    expect(
      context.path({ from: "modules/net::azurerm_virtual_network.spoke", to: "azurerm_virtual_network.hub" }),
    ).toBe(
      "modules/net::azurerm_virtual_network.spoke -> modules/net::var.location -> module.spoke -> azurerm_virtual_network.hub",
    )
    expect(context.skill({ query: "private endpoint" })).toContain("dedicated subnet")
    expect(context.skill({ query: "private endpoint" })).not.toContain("Run blocks")
    expect(context.node({ ref: "azurerm_nothing.here" })).toContain("Not in the graph")
  })

  test("rebuilds when a file changes and reuses the cache when nothing did", () => {
    const root = mkdtempSync(path.join(tmpdir(), "cloudforge-context-"))
    cpSync(path.join(fixture, "arch"), root, { recursive: true })
    const cache = path.join(root, ".cloudforge", "graph.json")
    const first = Context.open({ root, cache })
    const stamp = first.graph().stamp
    expect(Context.open({ root, cache }).graph().builtAt).toBe(first.graph().builtAt)
    writeFileSync(path.join(root, "extra.tf"), 'resource "azurerm_dns_zone" "main" {\n  name = "example.com"\n}\n')
    expect(first.graph().stamp).not.toBe(stamp)
    expect(first.search({ query: "dns zone" })).toContain("azurerm_dns_zone.main")
    rmSync(root, { recursive: true, force: true })
  })
})

describe("Mcp", () => {
  test("lists and calls the shared tools over stdio", async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    let allowed = true
    const lines = Mcp.serve(Context.open(options), input, output, "test", () => allowed)
    const replies: { id: number; result?: { tools?: unknown[]; content?: { text: string }[] }; error?: unknown }[] = []
    output.on("data", (chunk: Buffer) =>
      chunk
        .toString()
        .split("\n")
        .filter(Boolean)
        .forEach((line) => replies.push(JSON.parse(line))),
    )
    const send = (message: object) => input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })
    send({ method: "notifications/initialized" })
    send({ id: 2, method: "tools/list" })
    send({ id: 3, method: "tools/call", params: { name: "cloudforge_node", arguments: { ref: "var.location" } } })
    send({ id: 4, method: "tools/call", params: { name: "nope", arguments: {} } })
    send({ id: 6, method: "tools/call", params: { name: "cloudforge_node", arguments: { ref: 5 } } })
    input.write("not json\n")
    await new Promise((resolve) => setImmediate(resolve))
    allowed = false
    send({ id: 5, method: "tools/call", params: { name: "cloudforge_brief" } })
    await new Promise((resolve) => setImmediate(resolve))
    lines.close()
    expect(replies.find((reply) => reply.id === 5)?.error).toBeDefined()
    expect(replies.find((reply) => reply.id === 2)?.result?.tools).toHaveLength(Tools.definitions.length)
    expect(replies.find((reply) => reply.id === 3)?.result?.content?.[0].text).toContain(
      "Azure region for every resource",
    )
    expect(replies.find((reply) => reply.id === 4)?.error).toBeDefined()
    expect(replies.find((reply) => reply.id === 6)?.result?.content?.[0].text).toContain("did not work")
    expect(replies).toHaveLength(7)
  })
})

function engine(): Graph.EngineContext {
  const source = (line: number, endLine: number) => ({ file: "main.tf", line, column: 1, endLine, endColumn: 2 })
  return {
    architectureName: "Hub",
    sourceRevision: "rev-1",
    graph: {
      nodes: [
        {
          id: "node-1",
          kind: "resource",
          resourceType: "azurerm_resource_group",
          name: "main",
          label: "azurerm_resource_group.main",
          source: source(14, 17),
        },
        {
          id: "node-2",
          kind: "resource",
          resourceType: "azurerm_virtual_network",
          name: "hub",
          label: "azurerm_virtual_network.hub",
          source: source(19, 24),
        },
        {
          id: "node-3",
          kind: "resource",
          resourceType: "azurerm_subnet",
          name: "app",
          label: "azurerm_subnet.app",
          source: source(26, 31),
        },
      ],
      edges: [
        { from: "node-2", to: "node-1", kind: "reference" },
        { from: "node-3", to: "node-2", kind: "reference" },
      ],
      diagnostics: [
        { code: "CF001", severity: "warning", message: "Subnet has no NSG", source: { file: "main.tf", line: 27 } },
      ],
    },
  }
}

describe("Comments", () => {
  test("pins comments to real blocks only, replies, dedupes and lists them", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cf-comments-"))
    const commentsFile = path.join(dir, "comments.json")
    const context = Context.open({ ...options, commentsFile })
    const pinned = Tools.call(
      context,
      "cloudforge_comment",
      { ref: "azurerm_subnet.app", text: "Add an NSG to this subnet.", severity: "warning" },
      undefined,
      "Architect",
    )
    expect(pinned).toContain("Pinned on the canvas")
    expect(Tools.call(context, "cloudforge_comment", { ref: "azurerm_subnet.nope", text: "x" })).toContain(
      "Not in the graph",
    )
    expect(
      Tools.call(context, "cloudforge_comment", { ref: "azurerm_subnet.app", text: "Add an NSG to this subnet." }),
    ).toContain("already on the canvas")
    const saved = JSON.parse(readFileSync(commentsFile, "utf8"))
    expect(saved.comments).toHaveLength(1)
    expect(saved.comments[0]).toMatchObject({
      target: "azurerm_subnet.app",
      severity: "warning",
      author: "Architect",
      resolved: false,
      line: 26,
    })
    const id = saved.comments[0].id
    expect(Tools.call(context, "cloudforge_comment", { reply_to: id, text: "Done in the proposal." })).toContain(
      "Replied",
    )
    const listed = Tools.call(context, "cloudforge_comments", { ref: "azurerm_subnet.app" }) ?? ""
    expect(listed).toContain("1 open comments on azurerm_subnet.app")
    expect(listed).toContain("Done in the proposal.")
    expect(Tools.call(Context.open(options), "cloudforge_comments", {})).toContain("not available")
    rmSync(dir, { recursive: true, force: true })
  })

  test("opens a quiz only when every question is complete and about real blocks", () => {
    const commentsFile = path.join(mkdtempSync(path.join(tmpdir(), "cf-quiz-")), "abc.json")
    const context = Context.open({ ...options, commentsFile })
    const file = path.join(path.dirname(commentsFile), "abc.quiz.json")
    const question = {
      question: "What does azurerm_subnet.app give out?",
      options: ["Private addresses", "Public addresses"],
      answer: 0,
      why: "A subnet is a private range.",
    }
    const ask = (...questions: unknown[]) => Tools.call(context, "cloudforge_quiz", { title: "Subnets", questions })
    expect(ask()).toContain("Give 1 to 15")
    expect(ask({ ...question, answer: 2 })).toContain("counted from 0")
    expect(ask({ ...question, options: ["a", "A"] })).toContain("same option twice")
    expect(ask({ ...question, why: "" })).toContain("needs question and why")
    expect(ask(question, { ...question, why: "See azurerm_subnet.nope." })).toContain("azurerm_subnet.nope")
    expect(existsSync(file)).toBe(false)
    expect(ask(question)).toContain("is open in AI Studio with 1 questions")
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      version: 1,
      title: "Subnets",
      questions: [question],
    })
    expect(Tools.call(Context.open(options), "cloudforge_quiz", { questions: [question] })).toContain("not available")
  })

  test("looks up canvas edits and keeps proposed ones on the comment for the user to apply", () => {
    const commentsFile = path.join(mkdtempSync(path.join(tmpdir(), "cf-edits-")), "comments.json")
    const context = Context.open({ ...options, commentsFile })
    expect(Tools.call(context, "cloudforge_canvas", { query: "connect this to the vm" })).toContain(
      "connect: Draws a line",
    )
    expect(Tools.call(context, "cloudforge_canvas", { query: "change the name" })).toContain("rename:")
    expect(Tools.call(context, "cloudforge_canvas", {})).toContain("add_lanes")
    const post = (edits: readonly unknown[], more = {}) =>
      Tools.call(context, "cloudforge_comment", { ref: "azurerm_subnet.app", text: "I would do this.", edits, ...more })
    expect(post([{ do: "explode" }])).toContain('"explode" is not an edit')
    expect(post([{ do: "connect", from: "this", colour: "red" }])).toContain('"to" is missing')
    expect(post([])).toContain("at least one edit")
    expect(existsSync(commentsFile)).toBe(false)
    const edits = [{ do: "rename", on: "this", to: "snet-web" }]
    expect(post(edits)).toContain("1 proposed changes wait for the user")
    const saved = JSON.parse(readFileSync(commentsFile, "utf8")).comments[0]
    expect(saved.edits).toEqual(edits)
    const better = [{ do: "add_note", text: "Ask first", near: "this" }]
    expect(post(better, { ref: undefined, reply_to: saved.id })).toContain("Replied")
    expect(JSON.parse(readFileSync(commentsFile, "utf8")).comments[0].edits).toEqual(better)
  })
})

test("limited MCP brief distinguishes withheld diagnostics and providers from absence", () => {
  const root = mkdtempSync(path.join(tmpdir(), "limited-"))
  try {
    const brief = Context.open({
      root,
      engine: { limited: true, graph: { nodes: [], edges: [], diagnostics: [] } },
    }).brief()
    expect(brief).toContain("Diagnostics: not shared")
    expect(brief).not.toContain("none declared")
    expect(brief).not.toContain("0 files")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
