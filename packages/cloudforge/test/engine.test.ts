import { describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import { ManagedPolicy } from "@opencode/core/managed-policy"
import { ConfigPolicy } from "@opencode/schema/config/policy"
import { Engine } from "../src/engine"
import { sourceEngine } from "./sourceEngine"

describe("config", () => {
  test("turns off OpenCode's cloud features", () => {
    const config = Engine.config()
    expect(config.update).toBe("disable")
    expect(config.share).toBe("disabled")
    expect(config.experimental.home_memory).toBe(false)
    expect(config.policies).toContainEqual({ action: "experimental.server.pair", resource: "*", effect: "deny" })
    expect(config.policies).toContainEqual({ action: "provider.use", resource: "opencode", effect: "deny" })
  })

  test("offers every tool by its own name, without OpenCode's scripting and session tools", () => {
    const denied = Engine.config()
      .permissions.filter((rule) => rule.resource === "*" && rule.effect === "deny")
      .map((rule) => rule.action)
    expect(denied).toContain("execute")
    expect(denied).toContain("opencode_*")
    expect(denied.some((action) => action.startsWith("cloudforge") || action === "*")).toBe(false)
  })

  test("blocks Terraform commands that change real infrastructure", () => {
    const denied = Engine.config()
      .policies.filter((policy) => policy.action === "tool.use" && policy.effect === "deny")
      .map((policy) => policy.resource)
    expect(denied).toContain("shell:terraform apply*")
    expect(denied).toContain("shell:tofu destroy*")
    expect(denied).toContain("shell:* -auto-approve*")
  })
})

test("unscoped conversations have no tools", () => {
  const config = Engine.config({ noTools: true })
  expect(config.permissions.at(-1)).toEqual({ action: "*", resource: "*", effect: "deny" })
  const rules = config.policies.map((policy) => ConfigPolicy.Info.make(policy))
  for (const action of ["shell", "read", "edit", "cloudforge_node"]) {
    expect(ManagedPolicy.toolPolicy(rules, { action, resources: ["example"] })?.effect).toBe("deny")
  }
})

describe("policies", () => {
  const policies = Engine.config().policies.map((policy) => ConfigPolicy.Info.make(policy))
  const decide = (command: string) =>
    ManagedPolicy.toolPolicy(policies, { action: "shell", resources: [command] })?.effect ?? "allow"

  test("the engine's own policy matcher denies changes to real infrastructure", () => {
    expect(decide("terraform apply")).toBe("deny")
    expect(decide("terraform apply -auto-approve tfplan")).toBe("deny")
    expect(decide("tofu destroy -target=azurerm_resource_group.main")).toBe("deny")
    expect(decide("terragrunt run-all apply")).toBe("deny")
    expect(decide("pulumi up -auto-approve")).toBe("deny")
  })

  test("leaves read-only Terraform commands to the normal permission prompts", () => {
    expect(decide("terraform plan -out tfplan")).toBe("allow")
    expect(decide("tofu validate")).toBe("allow")
    expect(decide("terraform fmt -recursive")).toBe("allow")
  })
})

describe("environment", () => {
  test("keeps every engine folder under CloudForge's data root", () => {
    const env = Engine.environment({ dataRoot: path.join("root", "agent"), password: "pw", base: { HOME: "/home/x" } })
    expect(env.XDG_DATA_HOME).toBe(path.join("root", "agent", "data"))
    expect(env.XDG_CONFIG_HOME).toBe(path.join("root", "agent", "config"))
    expect(env.HOME).toBe("/home/x")
    expect(env.OPENCODE_PASSWORD).toBe("pw")
    expect(env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe("1")
    expect(env.OPENCODE_DISABLE_AGENTS_SKILLS).toBe("1")
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "{}")).toEqual(Engine.config())
  })
})

describe("parseUrl", () => {
  test("reads the address line and skips other output", () => {
    expect(Engine.parseUrl('{"url":"http://127.0.0.1:4096"}')).toBe("http://127.0.0.1:4096")
    expect(Engine.parseUrl("server listening")).toBeUndefined()
    expect(Engine.parseUrl("{not json")).toBeUndefined()
    expect(Engine.parseUrl('{"port":1}')).toBeUndefined()
  })
})

describe("start", () => {
  test("fails at once when the engine binary is missing", async () => {
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-engine-"))
    const missing = Engine.start({ command: [path.join(dataRoot, "no-such-engine")], dataRoot, timeoutMs: 60_000 })
    // Bun on Linux says ENOENT; Bun on Windows says "Executable not found in $PATH".
    await expect(missing).rejects.toThrow(/ENOENT|not found/)
    await rm(dataRoot, { recursive: true, force: true })
  })

  test("ends an engine that ignores being asked to stop", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "cf-hung-"))
    const script = path.join(dir, "hung.mjs")
    await writeFile(script, `console.log('{"url":"http://127.0.0.1:1"}'); setInterval(() => {}, 1000)`)
    const engine = await Engine.start({ command: [process.execPath, script], dataRoot: dir, stopTimeoutMs: 200 })
    const began = Date.now()
    await engine.stop()
    expect(Date.now() - began).toBeLessThan(3000)
    expect(() => process.kill(engine.pid!, 0)).toThrow()
  })

  // Starts the real engine from source: one Bun process that loads the whole server, about 5 s locally.
  test(
    "serves the API behind its password and stops when CloudForge closes stdin",
    async () => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-engine-"))
      const engine = await Engine.start({
        ...sourceEngine(),
        dataRoot,
        cwd: dataRoot,
      })
      const client = OpenCode.make({ baseUrl: engine.url, headers: engine.headers })
      const info = await client.server.info()
      const anonymous = await fetch(new URL("/api/info", engine.url))
      await engine.stop()
      await rm(dataRoot, { recursive: true, force: true })
      expect(new URL(engine.url).hostname).toBe("127.0.0.1")
      expect(info).toBeDefined()
      expect(anonymous.status).toBe(401)
    },
    { timeout: 90_000 },
  )

  // Loads packages/cloudforge-plugin into a real engine and waits for its agents, as CloudForge Studio will.
  test(
    "loads CloudForge's plugin with its grounded agents",
    async () => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-engine-"))
      const root = path.join(import.meta.dir, "../../cloudforge-context/test/fixture/arch")
      const engine = await Engine.start({
        ...sourceEngine(),
        dataRoot,
        cwd: root,
        extras: {
          plugin: {
            dir: path.join(import.meta.dir, "../../cloudforge-plugin"),
            options: { cache: path.join(dataRoot, "context", "graph.json") },
          },
        },
      })
      const client = OpenCode.make({ baseUrl: engine.url, headers: engine.headers })
      const deadline = Date.now() + 60_000
      const agents = async (): Promise<string[]> => {
        const ids = (await client.agent.list()).data.map((agent) => String(agent.id))
        if (ids.includes("architect") || Date.now() > deadline) return ids
        await Bun.sleep(250)
        return agents()
      }
      const ids = await agents()
      await engine.stop()
      await rm(dataRoot, { recursive: true, force: true })
      expect(ids).toEqual(expect.arrayContaining(["architect", "teach", "reviewer", "build"]))
    },
    { timeout: 90_000 },
  )
})
