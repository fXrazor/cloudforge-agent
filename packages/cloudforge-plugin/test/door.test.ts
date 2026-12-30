import { expect, test } from "bun:test"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Graph } from "@cloudforge/context"
import { architectureSnapshot, register, SNAPSHOT_PREFIX } from "../door"

const output = `{"built": true, "agent": "Architect Otter", "proposalId": "prop-1"}`

/** The engine's hooks and one build tool, with CloudForge's answers by step. */
async function open(
  answers: Record<string, object>,
  session: object = {},
  events?: () => AsyncIterable<object>,
  getGraph?: () => Graph.Info | undefined,
) {
  const root = mkdtempSync(path.join(tmpdir(), "cf-door-"))
  writeFileSync(path.join(root, "key"), "k")
  writeFileSync(
    path.join(root, "main.tf"),
    `resource "azurerm_mssql_server" "sql" {\n  administrator_login_password = "hunter2"\n}\n`,
  )
  const asked: { step: string; input?: string }[] = []
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const body = (await request.json()) as { step: string }
      asked.push(body)
      return request.headers.get("authorization") === "Bearer k"
        ? Response.json(answers[body.step] ?? {})
        : new Response("", { status: 401 })
    },
  })
  const hooks = new Map<string, (event: any) => unknown>()
  const built: unknown[] = []
  const hook = (name: string, callback: (event: any) => unknown) => hooks.set(name, callback)
  const build = {
    id: "cloudforge-shop_cloudforge_build",
    execute: async (input: unknown) => (built.push(input), { content: output }),
  }
  const ctx = {
    session: { hook, get: async () => session },
    tool: { hook, list: async () => [build] },
    event: { subscribe: events ?? async function* () {} },
    model: { list: async () => ({ data: [{ providerID: "p", id: "m", variants: [{ id: "high" }, { id: "low" }] }] }) },
  }
  await register(ctx as never, { url: server.url.href, keyFile: path.join(root, "key") }, root, () => "Architect", getGraph)
  const send = async (text: string) => {
    const messages: { text: string }[] = []
    await hooks.get("prompt")!({ sessionID: "s", prompt: { text } })
    await hooks.get("experimental.step")!({ sessionID: "s", first: true, messages })
    return messages.map((message) => message.text)
  }
  return { send, hooks, built, asked, steps: () => asked.map((body) => body.step), stop: () => server.stop(true) }
}

test("builds a plain request itself and tells the model it is done", async () => {
  const input = { title: "Add", hcl: "x" }
  const door = await open({ plan: { input, said: "It is there.", waits: "Press Apply." }, land: { landed: true } })
  const [note] = await door.send("build an azure vm")
  expect(note).toStartWith("[CloudForge] ")
  expect(note).toContain("It is there. Made by Architect Otter.")
  expect(door.built).toEqual([input])
  await door.hooks.get("experimental.idle")!({ sessionID: "s" })
  await Bun.sleep(50)
  // The start is told without waiting for it, so it may arrive after the question.
  expect(door.steps().sort()).toEqual(["begin", "end", "land", "plan"])
  await door.stop()
})

test("passes on a build call while the model writes it, in order, and says when it is over", async () => {
  const say = Promise.withResolvers<void>()
  const event = (kind: string, id: string, more: object) => ({
    type: `session.tool.input.${kind}`,
    data: { sessionID: "s", id, ...more },
  })
  const door = await open({}, {}, async function* () {
    await say.promise
    yield event("started", "other", { name: "read" })
    yield event("delta", "other", { delta: "no" })
    yield event("started", "c", { name: "cloudforge-shop_cloudforge_build" })
    for (const delta of ['{"hcl":', '"resource']) yield event("delta", "c", { delta })
    while (!door.steps().includes("write")) await Bun.sleep(10)
    yield event("delta", "c", { delta: ' x"}' })
  })
  await door.send("add a firewall")
  say.resolve()
  while (door.steps().filter((step) => step === "write").length < 2) await Bun.sleep(10)
  await door.hooks.get("execute.after")!({
    sessionID: "s",
    id: "c",
    tool: "cloudforge-shop_cloudforge_build",
    status: "completed",
    result: { content: output },
  })
  while (door.steps().filter((step) => step === "write").length < 3) await Bun.sleep(10)
  const written = door.asked.filter((body) => body.step === "write")
  expect(written.map((body) => body.input)).toEqual(['{"hcl":"resource', ' x"}', undefined])
  expect(written[0]).toMatchObject({ call: "c", agent: "CloudForge Agent" })
  await door.stop()
})

test("starts a large request from a whole design and leaves the rest to the model", async () => {
  const input = { title: "Hub", use: "design:hub" }
  const door = await open({
    plan: { input, said: "It is there.", waits: "Press Apply.", then: "Add the rest." },
    land: { landed: true },
  })
  const [note] = await door.send("build a hub and spoke network with a bastion")
  expect(note).toContain("It is there. Made by Architect Otter. Add the rest.")
  expect(note).not.toContain("Call no tool")
  expect(door.built).toEqual([input])
  await door.stop()
})

test("gives the model the design without its secrets, once, and lands what it builds", async () => {
  const door = await open({ plan: { change: true, facts: "block:x" }, land: { landed: true } })
  const [note] = await door.send("add a shop")
  expect(note).toContain("azurerm_mssql_server")
  expect(note).toContain("block:x")
  expect(note).not.toContain("hunter2")
  const event = {
    sessionID: "s",
    tool: "cloudforge-shop_cloudforge_build",
    status: "completed",
    result: { content: output },
  }
  await door.hooks.get("execute.after")!(event)
  expect(event.result.content).toContain("on the canvas already")
  expect((await door.send("add another"))[0]).not.toContain("azurerm_mssql_server")
  await door.hooks.get("compaction")!({ sessionID: "s" })
  expect((await door.send("add one more"))[0]).toContain("azurerm_mssql_server")
  await door.stop()
})

test("asks for little thinking once the model has the facts, unless the user chose", async () => {
  const door = await open({ plan: { change: true, facts: "block:x" } })
  const variant = async (chosen?: string) => {
    const event = { sessionID: "s", kind: "primary", model: { providerID: "p", id: "m", variant: chosen } }
    await door.hooks.get("experimental.model.resolve")!(event)
    return event.model.variant
  }
  const before = await variant()
  await door.send("add a shop")
  const during = [await variant("default"), await variant("high")]
  await door.hooks.get("experimental.idle")!({ sessionID: "s" })
  expect([before, ...during, await variant()]).toEqual([undefined, "low", "high", undefined])
  await door.stop()
})

test("leaves CloudForge's own models, helpers and a closed CloudForge alone", async () => {
  const plan = { change: true, facts: "block:x" }
  const own = await open({ plan }, { model: { providerID: "cloudforge" } })
  const helper = await open({ plan }, { parentID: "p" })
  const closed = await open({ plan })
  await closed.stop()
  expect([await own.send("add a shop"), await helper.send("add a shop"), await closed.send("add a shop")]).toEqual([
    [],
    [],
    [],
  ])
  // The start is told without waiting for it.
  await Bun.sleep(50)
  expect([own.steps(), helper.steps()]).toEqual([["begin"], []])
  await Promise.all([own.stop(), helper.stop()])
})

test("sends the numbers in a message along when the model forgets them", async () => {
  const door = await open({ plan: { change: true, facts: "f", quantities: { machine: 5, odd: "x" } } })
  await door.send("add 5 vms behind a load balancer")
  const before = async (input: object, tool = "cloudforge-shop_cloudforge_build", sessionID = "s") => {
    const event = { sessionID, tool, input }
    await door.hooks.get("execute.before")!(event)
    return event.input
  }
  expect(await before({ title: "VMs", hcl: "x" })).toEqual({ title: "VMs", hcl: "x", quantities: { machine: 5 } })
  const own = { title: "VMs", quantities: { machine: 4 } }
  expect(await before(own)).toBe(own)
  expect(await before({ part: "network" })).toEqual({ part: "network" })
  expect(await before({ query: "vm" }, "cloudforge_recall")).toEqual({ query: "vm" })
  expect(await before({ title: "x" }, undefined, "other")).toEqual({ title: "x" })
  await door.send("add a key vault")
  door.stop()
})

test("injects a compact Turn-1 architecture database snapshot once per graph stamp, including for CloudForge own models", async () => {
  let stamp = "stamp-1"
  const graph = (): Graph.Info => ({
    version: 1,
    name: "Project One Architecture 2",
    revision: "rev-abc",
    source: "engine",
    stamp,
    builtAt: "2026-12-30T17:00:00Z",
    nodes: [
      { id: "file:compute.tf", kind: "file", label: "compute.tf", file: "compute.tf", summary: "" },
      { id: "provider.azurerm", kind: "provider", label: "provider.azurerm", summary: "" },
      {
        id: "azurerm_resource_group.az104rg4",
        kind: "resource",
        label: "azurerm_resource_group.az104rg4",
        type: "azurerm_resource_group",
        file: "main.tf",
        line: 1,
        summary: "",
      },
      {
        id: "azurerm_linux_virtual_machine.az104_vm4_1",
        kind: "resource",
        label: "azurerm_linux_virtual_machine.az104_vm4_1",
        type: "azurerm_linux_virtual_machine",
        file: "compute.tf",
        line: 12,
        summary: "",
      },
      { id: "var.location", kind: "variable", label: "var.location", summary: "" },
      { id: "diagnostic:1", kind: "diagnostic", label: "error: missing_arg", file: "compute.tf", line: 15, summary: "size is required" },
    ],
    edges: [
      { from: "azurerm_linux_virtual_machine.az104_vm4_1", to: "azurerm_resource_group.az104rg4", kind: "references" },
    ],
  })

  const snap = architectureSnapshot(graph())!
  expect(snap).toContain("# Project One Architecture 2 (2 blocks, 1 vars, 0 outputs; source: engine; rev: rev-abc)")
  expect(snap).toContain("Providers: azurerm")
  expect(snap).toContain("azurerm_linux_virtual_machine.az104_vm4_1 (compute.tf:12) -> azurerm_resource_group.az104rg4")
  expect(snap).toContain("Diagnostics (1): error: missing_arg @ compute.tf:15: size is required")

  const own = await open({}, { model: { providerID: "cloudforge" } }, undefined, graph)
  const first = await own.send("add two vms")
  expect(first).toHaveLength(1)
  expect(first[0]).toStartWith(SNAPSHOT_PREFIX)
  expect(first[0]).toContain("azurerm_linux_virtual_machine.az104_vm4_1")

  // Same stamp on turn 2: do not repeat the snapshot.
  expect(await own.send("now add a disk")).toEqual([])

  // After an edit changes the graph stamp, send the fresh snapshot once.
  stamp = "stamp-2"
  const refreshed = await own.send("check diagnostics")
  expect(refreshed).toHaveLength(1)
  expect(refreshed[0]).toStartWith(SNAPSHOT_PREFIX)

  // After compaction, re-inject even if stamp did not change.
  await own.hooks.get("compaction")!({ sessionID: "s" })
  expect((await own.send("continue"))[0]).toStartWith(SNAPSHOT_PREFIX)
  await own.stop()
})
