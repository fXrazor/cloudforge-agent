import { describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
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
      expect(history.some((item) => item.id === session.id)).toBe(true)
      const transcript = await studio.read(session.id)
      expect(transcript.items.some((item) => item.kind === "assistant" && item.text.includes("seven resources"))).toBe(
        true,
      )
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
      // The model can call CloudForge's tools by name; it does not have to write a script to reach them.
      const offered = model.requests.flatMap((body) =>
        ((JSON.parse(body).tools ?? []) as { function: { name: string } }[]).map((item) => item.function.name),
      )
      expect(offered).toContain("cloudforge_brief")
      expect(offered).not.toContain("execute")
      expect(mine.flatMap((event) => (event.type === "text" ? [event.delta] : [])).join("")).toContain(
        "seven resources",
      )
      expect(mine.at(-1)?.type).toBe("idle")
      // The fake model saw the brief come back as the tool result.
      expect(model.requests.at(-1)).toContain("7 resources")
    },
    { timeout: 90_000 },
  )

  // A question used to be lost: the panel never heard of it and the agent waited for good.
  test(
    "shows what an agent asks and carries the answer back",
    async () => {
      const ask = {
        questions: [
          {
            question: "Which region?",
            header: "Region",
            options: [
              { label: "UK South", description: "London" },
              { label: "West Europe", description: "Netherlands" },
            ],
          },
        ],
      }
      const model = fakeModel({ name: "question", arguments: JSON.stringify(ask) })
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-question-"))
      const engine = await Engine.start({
        dataRoot,
        cwd: root,
        ...sourceEngine({ CLOUDFORGE_FAKE_MODEL_KEY: "test" }),
        extras: {
          providers: {
            fake: {
              name: "Fake",
              env: ["CLOUDFORGE_FAKE_MODEL_KEY"],
              package: "@opencode/ai/providers/openai-compatible",
              settings: { baseURL: `${model.url}/v1` },
              models: {
                tiny: {
                  name: "Tiny",
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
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
      const until = async <T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> => {
        const deadline = Date.now() + 20_000
        while (Date.now() < deadline) {
          const found = await read()
          if (found) return found
          await Bun.sleep(100)
        }
        throw new Error(`Timed out: ${JSON.stringify(events)}`)
      }
      const tiny = await until(async () => (await studio.models()).models.find((item) => item.providerID === "fake"))
      const session = await studio.create({ agent: "build", model: tiny })
      const asked = (turn: number) =>
        until(() => events.filter((event) => event.type === "question")[turn] as Studio.Event & { type: "question" })
      const idle = (turn: number) => until(() => events.filter((event) => event.type === "idle")[turn])

      await studio.prompt(session.id, "Add a storage account")
      const first = await asked(0)
      expect(first).toMatchObject({ sessionID: session.id })
      expect(first.questions).toEqual([
        {
          key: "q0",
          title: "Region",
          text: "Which region?",
          options: [
            { value: "UK South", label: "UK South", description: "London" },
            { value: "West Europe", label: "West Europe", description: "Netherlands" },
          ],
          multiple: false,
        },
      ])
      await studio.answer(session.id, first.id, { q0: "UK South" })
      await idle(0)
      expect(events).toContainEqual({ type: "answered", sessionID: session.id, id: first.id, skipped: false })
      expect(model.requests.at(-1)).toContain("UK South")

      model.ask()
      await studio.prompt(session.id, "And another")
      const second = await asked(1)
      await studio.skip(session.id, second.id)
      await idle(1)
      expect(events).toContainEqual({ type: "answered", sessionID: session.id, id: second.id, skipped: true })
      expect(model.requests.at(-1)).toContain("skipped this question")

      stop.abort()
      await engine.stop()
      model.stop()
      await rm(dataRoot, { recursive: true, force: true })
    },
    { timeout: 120_000 },
  )

  test("brings what a helper agent asks into the chat that started it", () => {
    const parents = new Map([
      ["helper", "chat"],
      ["deeper", "helper"],
    ])
    const permission = { type: "permission", id: "p", action: "shell", resources: ["ls"] } as const
    expect(Studio.raise({ ...permission, sessionID: "deeper" }, parents)).toEqual({
      ...permission,
      sessionID: "chat",
      askedBy: "deeper",
    })
    expect(Studio.raise({ ...permission, sessionID: "chat" }, parents)).toEqual({ ...permission, sessionID: "chat" })
    // Its text and its end are its own: they must not end the chat.
    const idle = { type: "idle", sessionID: "helper" } as const
    expect(Studio.raise(idle, parents)).toBe(idle)
  })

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

  test("sees which command lines were used on this computer", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "cloudforge-home-"))
    expect(Studio.localLogins({}, home)).toEqual([])
    await writeFile(path.join(home, ".claude.json"), "{}")
    await writeFile(path.join(home, "auth.json"), "{}")
    expect(Studio.localLogins({ CODEX_HOME: home }, home)).toEqual(["claude", "chatgpt"])
    await rm(home, { recursive: true, force: true })
  })

  // The point of the whole path: someone who uses Codex already has models in CloudForge without signing in again.
  test(
    "uses the Codex sign-in on this computer and leaves its file alone",
    async () => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-codex-"))
      const file = path.join(dataRoot, "auth.json")
      const signedIn = (exp: number) => {
        const access = `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`
        return JSON.stringify({
          tokens: { id_token: "i", access_token: access, refresh_token: "keep", account_id: "acc" },
        })
      }
      const text = signedIn(Math.floor(Date.now() / 1000) + 3600)
      await writeFile(file, text)
      const start = () =>
        Engine.start({ dataRoot, cwd: root, ...sourceEngine({ CODEX_HOME: dataRoot, OPENAI_API_KEY: "" }) })
      const until = async <T>(read: () => Promise<T>, good: (value: T) => boolean) => {
        const deadline = Date.now() + 40_000
        while (true) {
          const value = await read().catch(() => undefined)
          if (value !== undefined && (good(value) || Date.now() > deadline)) return value
          if (Date.now() > deadline) throw new Error("The engine did not answer")
          await Bun.sleep(200)
        }
      }
      const engine = await start()
      const studio = Studio.connect(engine, root)
      await until(
        () => studio.accounts(),
        (list) => list.length === 2,
      )
      expect(await studio.connectLocal(["chatgpt"])).toEqual(["chatgpt"])
      const chatgpt = (await studio.accounts()).find((account) => account.id === "chatgpt")
      expect(chatgpt).toMatchObject({ connected: true, problem: undefined })
      const { models } = await until(
        () => studio.models(),
        (list) => list.models.some((m) => m.providerID === "openai"),
      )
      expect(models.filter((model) => model.providerID === "openai").length).toBeGreaterThan(0)
      // Connected now, so nothing is tried again.
      expect(await studio.connectLocal(["chatgpt"])).toEqual([])
      await engine.stop()
      expect(await readFile(file, "utf8")).toBe(text)

      await writeFile(file, signedIn(1))
      const later = await start()
      const again = Studio.connect(later, root)
      const list = await until(
        () => again.accounts(),
        (all) => all.some((account) => account.problem),
      )
      expect(list.find((account) => account.id === "chatgpt")?.problem?.message).toContain("Open Codex once")
      await later.stop()
      await rm(dataRoot, { recursive: true, force: true, maxRetries: 3 })
    },
    { timeout: 120_000 },
  )
})

/** Calls one tool, then answers. `ask` makes it call the tool again. */
function fakeModel(call: { name: string; arguments: string } = { name: "cloudforge_brief", arguments: "{}" }) {
  const requests: string[] = []
  let calling = true
  const chunk = (delta: object, finish?: string) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "tiny", choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.text()
      requests.push(body)
      // The request that names the conversation offers no tools.
      const answered = !calling || !body.includes(`"name":"${call.name}"`)
      if (!answered) calling = false
      const stream = answered
        ? [
            chunk({ role: "assistant", content: "It has seven resources" }),
            chunk({ content: " in four areas." }),
            chunk({}, "stop"),
          ]
        : [
            chunk({
              role: "assistant",
              tool_calls: [{ index: 0, id: `call_${requests.length}`, type: "function", function: call }],
            }),
            chunk({}, "tool_calls"),
          ]
      return new Response([...stream, "data: [DONE]\n\n"].join(""), {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    ask: () => {
      calling = true
    },
    stop: () => server.stop(true),
  }
}
