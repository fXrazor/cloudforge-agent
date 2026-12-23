import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Engine } from "../src/engine"
import { sourceEngine } from "./sourceEngine"
import { Studio } from "../src/studio"

const root = path.join(import.meta.dir, "../../cloudforge-context/test/fixture/arch")

describe("Studio", () => {
  test("reports an engine that closes its event stream, but not one Studio closed itself", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response("", { headers: { "content-type": "text/event-stream" } }),
    })
    const studio = Studio.connect({ url: `http://127.0.0.1:${server.port}`, headers: {} }, "/")
    const seen: Studio.Event[] = []
    await studio.events((event) => seen.push(event), new AbortController().signal)
    expect(seen).toMatchObject([{ type: "disconnected" }])
    await studio.events((event) => seen.push(event), AbortSignal.abort())
    expect(seen).toHaveLength(1)
    await server.stop(true)
  })

  // A real engine from source with CloudForge's plugin, driven by a fake OpenAI-compatible model that first calls
  // cloudforge_brief and then answers. Proves the whole chain the Studio panel uses: agents, session, prompt,
  // streamed tool and text events, idle.
  test(
    "runs a prompt through the Architect agent and streams its tool call and answer",
    async () => {
      const model = fakeModel()
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-studio-"))
      const engine = await Engine.start({
        dataRoot,
        cwd: root,
        ...sourceEngine({ CLOUDFORGE_FAKE_MODEL_KEY: "test" }),
        extras: {
          plugin: { dir: path.join(import.meta.dir, "../../cloudforge-plugin") },
          providers: {
            fake: {
              name: "Fake",
              // A configured provider needs a credential before it is offered; a local server ignores the key.
              env: ["CLOUDFORGE_FAKE_MODEL_KEY"],
              package: "@opencode/ai/providers/openai-compatible",
              settings: { baseURL: `${model.url}/v1` },
              models: {
                tiny: {
                  name: "Tiny",
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  // Large enough that a longer system prompt (Windows paths, more skills) never triggers compaction.
                  limit: { context: 200_000, output: 4096 },
                },
              },
            },
          },
        },
      })
      const studio = Studio.connect(engine, root)
      const events: Studio.Event[] = []
      const stop = new AbortController()
      void studio.events((event) => events.push(event), stop.signal)
      const deadline = Date.now() + 60_000
      const agents = async (): Promise<Studio.Agent[]> => {
        const list = await studio.agents()
        if (list.some((agent) => agent.id === "architect") || Date.now() > deadline) return list
        await Bun.sleep(250)
        return agents()
      }
      const list = await agents()
      // Configured providers also load asynchronously.
      const fake = async (): Promise<Studio.Model | undefined> => {
        const found = (await studio.models()).models.find((item) => item.providerID === "fake")
        if (found || Date.now() > deadline) return found
        await Bun.sleep(250)
        return fake()
      }
      const tiny = await fake()
      const session = await studio.create({ agent: "architect", model: tiny })
      await studio.prompt(session.id, "What is in this architecture?")
      const finished = async (): Promise<void> => {
        if (events.some((event) => event.type === "idle" || event.type === "failed") || Date.now() > deadline) return
        await Bun.sleep(100)
        return finished()
      }
      await finished()
      const history = await studio.history()
      expect(history.some(item => item.id === session.id)).toBe(true)
      const transcript = await studio.read(session.id)
      expect(transcript.items.some(item => item.kind === "assistant" && item.text.includes("seven resources"))).toBe(true)
      const branch = await studio.branch(session.id)
      expect(branch.id).not.toBe(session.id)
      await expect(studio.branch(session.id, "unknown")).rejects.toThrow()
      await expect(Studio.connect(engine, dataRoot).read(session.id)).rejects.toThrow()
      stop.abort()
      await engine.stop()
      model.stop()
      await rm(dataRoot, { recursive: true, force: true })

      expect(list[0]?.id).toBe("architect")
      expect(tiny).toBeDefined()
      const mine = events.filter((event) => "sessionID" in event && event.sessionID === session.id)
      expect(mine.find((event) => event.type === "failed")).toBeUndefined()
      const tool = mine.find((event) => event.type === "tool" && event.status === "done")
      expect(tool).toMatchObject({ name: "cloudforge_brief" })
      expect(tool?.type === "tool" ? tool.output : "").toContain("7 resources")
      expect(mine.flatMap((event) => (event.type === "text" ? [event.delta] : [])).join("")).toContain(
        "seven resources",
      )
      expect(mine.at(-1)?.type).toBe("idle")
      // The fake model saw the brief come back as the tool result.
      expect(model.requests.at(-1)).toContain("7 resources")
    },
    { timeout: 90_000 },
  )

  // An OpenAI key in the environment is not a ChatGPT subscription, and Claude needs an explicit connection.
  test(
    "lists Claude and ChatGPT accounts without counting environment keys",
    async () => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-accounts-"))
      const engine = await Engine.start({
        dataRoot,
        cwd: root,
        ...sourceEngine({ OPENAI_API_KEY: "sk-test-not-a-subscription" }),
      })
      const studio = Studio.connect(engine, root)
      const deadline = Date.now() + 60_000
      const listed = async (): Promise<Studio.Account[]> => {
        const list = await studio.accounts().catch(() => [])
        if (list.length === 2 || Date.now() > deadline) return list
        await Bun.sleep(250)
        return listed()
      }
      const list = await listed()
      await engine.stop()
      await rm(dataRoot, { recursive: true, force: true })

      expect(list.map((account) => account.id)).toEqual(["claude", "chatgpt"])
      expect(list.find((account) => account.id === "chatgpt")).toMatchObject({ providerID: "openai", connected: false })
      expect(list.find((account) => account.id === "claude")).toMatchObject({ providerID: "claude-agent" })
    },
    { timeout: 90_000 },
  )
})

function fakeModel() {
  const requests: string[] = []
  const chunk = (delta: object, finish?: string) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "tiny", choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.text()
      requests.push(body)
      const answered = body.includes('"role":"tool"')
      const stream = answered
        ? [
            chunk({ role: "assistant", content: "It has seven resources" }),
            chunk({ content: " in four areas." }),
            chunk({}, "stop"),
          ]
        : [
            chunk({
              role: "assistant",
              tool_calls: [
                { index: 0, id: "call_1", type: "function", function: { name: "cloudforge_brief", arguments: "{}" } },
              ],
            }),
            chunk({}, "tool_calls"),
          ]
      return new Response([...stream, "data: [DONE]\n\n"].join(""), {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, requests, stop: () => server.stop(true) }
}
