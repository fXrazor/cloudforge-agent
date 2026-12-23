import { describe, expect } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Agent } from "@opencode/core/agent"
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
import CloudForge, { guard, scoped } from "../index"

const it = testEffect(PluginTestLayer)
const root = path.join(import.meta.dir, "../../cloudforge-context/test/fixture/arch")

const load = Effect.fnUntraced(function* (extra: object = {}) {
  const host = yield* PluginHost.make(yield* Plugin.Service, "cloudforge")
  yield* PluginPromise.fromPromise(CloudForge).effect({ ...host, options: { root, ...extra } })
})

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
