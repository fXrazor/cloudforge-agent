import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Agent } from "@opencode/core/agent"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { PluginHost } from "@opencode/core/plugin/host"
import { PluginPromise } from "@opencode/core/plugin/promise"
import { Tool } from "@opencode/core/tool"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { Effect } from "effect"
import { testEffect } from "../../core/test/lib/effect"
import { PluginTestLayer } from "../../core/test/plugin/fixture"
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission"
import { choices, grounding } from "../choices"
import CloudForge, { guard, scoped } from "../index"
import { load as ownAgents, parse } from "../own-agents"
import { asPart, pagesTask, problem, read, task, type ProjectInput } from "../project"
import { brief, mates, problem as teamProblem, withoutPages, type Task } from "../team"

const it = testEffect(PluginTestLayer)
const root = path.join(import.meta.dir, "../../cloudforge-context/test/fixture/arch")

const load = Effect.fnUntraced(function* (extra: object = {}) {
  const host = yield* PluginHost.make(yield* Plugin.Service, "cloudforge")
  yield* PluginPromise.fromPromise(CloudForge).effect({ ...host, options: { root, ...extra } })
})

/** As in the config of CloudForge: every tool by its own name. */
const byName = Permission.Policy.fromRules([{ action: "execute", resource: "*", effect: "deny" }])

const call = (snapshot: Tool.Snapshot, name: string, input: object) =>
  snapshot
    .execute({
      sessionID: Session.ID.make("ses_cloudforge_plugin"),
      agent: Agent.ID.make("architect"),
      messageID: SessionMessage.ID.make("msg_cloudforge_plugin"),
      call: { type: "tool-call", id: `call_${name}`, name, input },
    })
    .pipe(Effect.map((result) => JSON.stringify(result)))

describe("CloudForge plugin", () => {
  it.live("gives each agent only the files of the architecture it started in", () =>
    Effect.sync(() => {
      const folder = mkdtempSync(path.join(tmpdir(), "cf-plugin-scopes-"))
      const scopesFile = path.join(folder, "scopes.json")
      const hub = path.join(folder, "hub")
      writeFileSync(
        scopesFile,
        JSON.stringify({ [hub]: { engineFile: "hub.json", commentsFile: "hub-comments.json" } }),
      )
      expect(scoped({ scopesFile }, hub + path.sep)).toMatchObject({
        engineFile: "hub.json",
        commentsFile: "hub-comments.json",
      })
      // Subfolders inside an architecture (such as local modules) inherit the enclosing architecture's scope.
      expect(scoped({ scopesFile }, path.join(hub, "modules", "net"))).toMatchObject({
        engineFile: "hub.json",
        commentsFile: "hub-comments.json",
      })
      expect(scoped({ scopesFile, engineFile: "other.json" }, path.join(folder, "spoke")).engineFile).toBeUndefined()
    }),
  )

  it.live("serves the context graph tools with CloudForge's own skills", () =>
    Effect.gen(function* () {
      yield* load()
      const snapshot = yield* (yield* Tool.Service).snapshot()
      expect(yield* call(snapshot, "cloudforge_brief", {})).toContain("7 resources")
      expect(yield* call(snapshot, "cloudforge_node", { ref: "azurerm_subnet.app" })).toContain("address_prefixes")
      expect(yield* call(snapshot, "cloudforge_node", { ref: "azurerm_subnet.app" })).toContain("already sent")
      expect(yield* call(snapshot, "cloudforge_skill", { query: "hub spoke peering" })).toContain(
        "cloudforge-topology-azure-hub-spoke",
      )
    }),
  )

  it.live("hands out a workflow step by step", () =>
    Effect.gen(function* () {
      yield* load()
      const snapshot = yield* (yield* Tool.Service).snapshot()
      expect(yield* call(snapshot, "cloudforge_superpower", { task: "review my network security" })).toContain(
        "Step 1 of 4",
      )
      expect(yield* call(snapshot, "cloudforge_superpower", { outcome: "done" })).toContain("Step 2 of 4")
    }),
  )

  it.live("pins canvas comments with the agent's name", () =>
    Effect.gen(function* () {
      const commentsFile = path.join(mkdtempSync(path.join(tmpdir(), "cf-plugin-comments-")), "comments.json")
      yield* load({ commentsFile })
      const snapshot = yield* (yield* Tool.Service).snapshot()
      expect(
        yield* call(snapshot, "cloudforge_comment", {
          ref: "azurerm_subnet.app",
          text: "No NSG here.",
          severity: "risk",
        }),
      ).toContain("Pinned on the canvas")
      const saved = JSON.parse(readFileSync(commentsFile, "utf8"))
      expect(saved.comments[0]).toMatchObject({ target: "azurerm_subnet.app", author: "Architect", severity: "risk" })
    }),
  )

  it.live("adds grounded agents that cannot edit files", () =>
    Effect.gen(function* () {
      yield* load()
      const agents = yield* Agent.Service
      const architect = yield* agents.get(Agent.ID.make("architect"))
      expect(architect?.mode).toBe("primary")
      expect(String(architect?.instructions)).toContain("cloudforge_brief")
      expect(String(architect?.instructions)).toContain("cloudforge_explore")
      // The index is for the chat too: only what the chat cannot use is taken away.
      expect(architect?.permissions.some((rule) => rule.action.endsWith("cloudforge_explore"))).toBe(false)
      expect(architect?.permissions.at(-1)).toEqual({ action: "edit", resource: "*", effect: "deny" })
      expect((yield* agents.get(Agent.ID.make("reviewer")))?.mode).toBe("subagent")
    }),
  )
})

describe("guard", () => {
  const evaluation = (action: string, resources: string[]): PermissionEvaluation => ({
    sessionID: Session.ID.make("ses_guard"),
    action,
    resources,
    effect: "allow",
  })

  it.effect("denies direct edits to Terraform files and leaves other files alone", () =>
    Effect.sync(() => {
      const terraform = evaluation("edit", ["/work/main.tf"])
      guard(terraform)
      expect(terraform.effect).toBe("deny")
      ;["/work/prod.tfvars", "/work/terraform.tfstate.backup", "/work/main.tf.json"].forEach((file) => {
        const item = evaluation("edit", [file])
        guard(item)
        expect(item.effect).toBe("deny")
      })
      const readme = evaluation("edit", ["/work/README.md"])
      guard(readme)
      expect(readme.effect).toBe("allow")
      const read = evaluation("read", ["/work/main.tf"])
      guard(read)
      expect(read.effect).toBe("allow")
    }),
  )
})

describe("one agent or several", () => {
  test("the chat leads CloudForge's own agents and points to CloudForge Agents for the rest", () => {
    const [chat, agents] = [grounding([], "chat"), grounding([], "agents")]
    expect(chat).toContain('the command "Open CloudForge Agents"')
    expect(chat).toContain("cloudforge_ask_agents")
    expect(grounding(["cloudforge_ask_agents"], "chat")).not.toContain("You lead the other agents")
    expect(chat).not.toContain("Lead several agents")
    expect(agents).toContain('"Lead several agents" in the skill cloudforge-live-editing')
    expect(agents).toContain("are subagents")
    expect(agents).not.toContain("cloudforge_ask_agents")
  })

  it.live("offers the agents a person can name in the chat, with their own, and none of it in the Agents window", () =>
    Effect.gen(function* () {
      const folder = mkdtempSync(path.join(tmpdir(), "cf-plugin-team-"))
      writeFileSync(path.join(folder, "writer.md"), "---\ndescription: Writes like me.\n---\nText")
      yield* load({ agentDirs: [folder] })
      const { definitions } = yield* (yield* Tool.Service).snapshot(byName)
      const tool = definitions.find((item) => item.name === "cloudforge_ask_agents")
      expect(tool?.description).toContain("- reviewer: ")
      // One of the person that has the name of ours keeps its own.
      expect(tool?.description).toContain("- my-writer: Writes like me.")
    }),
  )

  it.live("leaves this to the engine in the Agents window", () =>
    Effect.gen(function* () {
      yield* load({ scopesFile: "scopes.json" })
      const { definitions } = yield* (yield* Tool.Service).snapshot(byName)
      expect(definitions.map((item) => item.name)).not.toContain("cloudforge_ask_agents")
      expect(definitions.map((item) => item.name)).toContain("cloudforge_project")
    }),
  )

  test("hands a report on to the next agent, and never lets two wait for each other", () => {
    const tasks: Task[] = [
      { agent: "reviewer", task: "Check azurerm_subnet.app" },
      { agent: "writer", task: "Write the runbook", after: [1] },
      { agent: "architect", task: "Work out a cheaper option" },
    ]
    expect(teamProblem(tasks, mates)).toBeUndefined()
    expect(teamProblem([{ agent: "codex", task: "x" }], mates)).toContain('no agent "codex"')
    expect(teamProblem([{ ...tasks[0]!, after: [2] }, tasks[1]!], mates)).toContain("not after task 2")
    expect(teamProblem([{ ...tasks[0]!, after: [1] }], mates)).toContain("not after task 1")
    const name = (id: string) => mates.find((mate) => mate.id === id)!.name
    const text = brief(tasks, 1, "Architect", ["The subnet has no NSG."], name)
    expect(text).toContain('<report from="Reviewer">\nThe subnet has no NSG.')
    expect(text).toContain("at the same time. Leave it to them:\n- Architect: Work out a cheaper option")
    expect(brief(tasks, 1, "Architect", [], name)).toContain("did not finish")
    expect(brief(tasks, 0, "Architect", [], name)).toContain("You cannot change the design")
  })

  test("takes the pages out of what the leading agent reads", () => {
    expect(
      withoutPages('Two pages.\n<page type="note" title="How it works">\n# A\n</page>\n<page title="Restore">\nx'),
    ).toEqual({ text: "Two pages.", pages: ["How it works", "Restore"] })
    expect(withoutPages("Nothing is wrong.")).toEqual({ text: "Nothing is wrong.", pages: [] })
  })
})

describe("what the person turned off", () => {
  it.live("takes a tool and its rule from every agent and hides a skill, also after a change", () =>
    Effect.gen(function* () {
      const choicesFile = path.join(mkdtempSync(path.join(tmpdir(), "cf-plugin-choices-")), "choices.json")
      const choose = (value: object) => writeFileSync(choicesFile, JSON.stringify(value))
      choose({ toolsOff: ["cloudforge_comment", "../x"], skillsOff: ["cloudforge-topology-azure-hub-spoke"] })
      expect(choices(choicesFile).toolsOff).toEqual(["cloudforge_comment"])
      yield* load({ choicesFile })
      const agents = yield* Agent.Service
      const tools = yield* Tool.Service
      const has = Effect.fnUntraced(function* (id: string, tool: string) {
        const agent = (yield* agents.get(Agent.ID.make(id)))!
        const snapshot = yield* tools.snapshot(
          Permission.Policy.fromRules(agent.permissions, [
            // As in the config of CloudForge: every tool by its own name.
            { action: "execute", resource: "*", effect: "deny" },
          ]),
        )
        return snapshot.definitions.some((item) => item.name === tool)
      })
      for (const id of ["architect", "reviewer"]) {
        expect(yield* has(id, "cloudforge_comment")).toBe(false)
        expect(yield* has(id, "cloudforge_comments")).toBe(true)
      }
      const architect = yield* agents.get(Agent.ID.make("architect"))
      expect(String(architect?.instructions)).not.toContain("pin it there with cloudforge_comment")
      const snapshot = yield* tools.snapshot()
      const hub = () => call(snapshot, "cloudforge_skill", { query: "hub spoke peering" })
      expect(yield* hub()).not.toContain("cloudforge-topology-azure-hub-spoke")
      choose({ toolsOff: [], skillsOff: [] })
      expect(yield* hub()).toContain("cloudforge-topology-azure-hub-spoke")
    }),
  )

  it.live("asks before a command in the Agents window, and leads other agents without asking", () =>
    Effect.gen(function* () {
      const folder = mkdtempSync(path.join(tmpdir(), "cf-plugin-asks-"))
      writeFileSync(path.join(folder, "mine.md"), "---\npermission:\n  bash: deny\n---\nText")
      yield* load({ scopesFile: path.join(folder, "scopes.json"), agentDirs: [folder] })
      const agents = yield* Agent.Service
      const effect = Effect.fnUntraced(function* (id: string, command: string) {
        const agent = (yield* agents.get(Agent.ID.make(id)))!
        return Permission.Policy.evaluate(Permission.Policy.fromRules(agent.permissions), "shell", command).effect
      })
      for (const id of ["architect", "reviewer"]) {
        expect(yield* effect(id, "az group delete --name rg-app")).toBe("ask")
        expect(yield* effect(id, "orca orchestration worker-start --spec x")).toBe("allow")
        expect(yield* effect(id, "orca terminal send rm")).toBe("ask")
      }
      expect(yield* effect("mine", "orca orchestration worker-start --spec x")).toBe("deny")
    }),
  )

  it.live("turns nothing off when the file is missing or damaged", () =>
    Effect.sync(() => {
      const file = path.join(mkdtempSync(path.join(tmpdir(), "cf-plugin-choices-")), "choices.json")
      expect(choices(file)).toEqual({ skillsOff: [], toolsOff: [] })
      writeFileSync(file, "{")
      expect(choices(file)).toEqual({ skillsOff: [], toolsOff: [] })
      expect(grounding([], "agents")).toContain("cloudforge_superpower")
      expect(grounding(["cloudforge_superpower"], "agents")).not.toContain("cloudforge_superpower")
      // An agent asks for a key and never makes a secret itself.
      expect(grounding([], "agents")).toContain("never use tls_private_key or random_password")
      expect(grounding(["cloudforge_ssh_key"], "agents")).not.toContain("cloudforge_ssh_key")
      // Looking up what CloudForge can do was the slow first step of a build.
      expect(grounding([], "agents")).toContain("Never call it on the way to a build")
      expect(grounding(["cloudforge_get_guide"], "agents")).not.toContain("cloudforge_get_guide")
    }),
  )
})

describe("projects and own agents", () => {
  it.live("adds the agents a person wrote, without giving them more rights", () =>
    Effect.gen(function* () {
      const folder = mkdtempSync(path.join(tmpdir(), "cf-plugin-own-"))
      const write = (name: string, text: string) => writeFileSync(path.join(folder, name), text)
      write(
        "Cost Helper.md",
        "---\ndescription: Finds what costs most.\nmode: subagent\nmodel: other/model\ntools:\n  webfetch: false\npermission:\n  bash: allow\n  edit: allow\n---\nLook at sizes first.",
      )
      write("architect.md", "I am another architect.")
      write("broken.md", "---\ndescription: [\n---\nText")
      write("README.md", "How this folder works.")
      expect(ownAgents([folder, path.join(folder, "missing")]).map((agent) => agent.id)).toEqual([
        "cost-helper",
        "architect",
      ])
      yield* load({ agentDirs: [folder] })
      const all = yield* (yield* Agent.Service).list()
      const agent = (id: string) => all.find((item) => String(item.id) === id)!
      const cost = agent("cost-helper")
      expect([String(cost.name), cost.mode, cost.description]).toEqual(["Cost helper", "all", "Finds what costs most."])
      expect(String(cost.instructions)).toEndWith("Look at sizes first.")
      expect(String(cost.instructions)).toContain("CloudForge architecture")
      const denied = cost.permissions.filter((rule) => rule.effect === "deny").map((rule) => rule.action)
      expect(denied).toContain("shell")
      expect(denied).toContain("edit")
      expect(denied).toContain("webfetch")
      expect(cost.permissions.some((rule) => rule.effect === "allow" && rule.action === "shell")).toBe(false)
      // CloudForge's own agent keeps its place.
      expect(String(agent("architect").name)).toBe("Architect")
      expect(String(agent("my-architect").instructions)).toEndWith("I am another architect.")
    }),
  )

  it.live("reads OpenCode's agent files", () =>
    Effect.sync(() => {
      expect(parse("a.md", "---\ndisable: true\n---\nText")).toBeUndefined()
      expect(parse("a.md", "---\ndescription: Only a head\n---\n")).toBeUndefined()
      expect(
        parse("b.md", "---\r\nname: Bee\r\npermissions:\r\n  - { action: grep, effect: deny }\r\n---\r\nText"),
      ).toMatchObject({ id: "b", name: "Bee", instructions: "Text", denied: ["grep"] })
    }),
  )

  it.live("plans a project so that no block is written twice", () =>
    Effect.sync(() => {
      const input: ProjectInput = {
        title: "Shop",
        shared: "Azure, uksouth",
        parts: [
          { name: "network", task: "Network", blocks: ["azurerm_subnet.app"] },
          { name: "data", task: "Database", blocks: ["azurerm_mssql_server.main"], use: "design:sql" },
        ],
      }
      expect(problem(input)).toBeUndefined()
      expect(problem({ ...input, parts: [input.parts[0], { ...input.parts[1], name: "Network" }] })).toContain(
        "same name",
      )
      expect(
        problem({ ...input, parts: [input.parts[0], { ...input.parts[1], blocks: ["azurerm_subnet.app"] }] }),
      ).toContain('azurerm_subnet.app is in the parts "network" and "data"')
      const text = task(input, input.parts[1])
      expect(text).toContain("Your part: data")
      expect(text).toContain("- network: azurerm_subnet.app")
      expect(text).toContain("design:sql")
      const pages = pagesTask({ ...input, architecture: "Web shop" }, [{ title: 'The "shop"', about: "Orders" }])
      expect(pages).toContain(`type note, title "The 'shop'": Orders`)
      expect(pages).toContain("cloudforge_write_page: Web shop")
      expect(pages).toContain("Blocks: azurerm_subnet.app")
      expect(read([{ type: "text", text: '{"kept":true,"blocks":["a.b"],"problems":[]}' }])).toMatchObject({
        kept: true,
        blocks: ["a.b"],
      })
      // The part goes where the Architect said, whatever the Builder wrote.
      const sent = { hcl: "x", finish: true, title: "Mine", architecture: "Elsewhere" }
      expect(asPart(sent, { title: "Shop", part: "data" })).toEqual({ hcl: "x", title: "Shop", part: "data" })
      expect(Object.entries(asPart(sent, { title: "Shop", part: "data", architecture: "Web shop" }))[0]).toEqual([
        "architecture",
        "Web shop",
      ])
      expect(read("not json")).toEqual({ kept: false })
    }),
  )
})
