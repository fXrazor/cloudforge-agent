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
      // How full the chat is, and making room in it.
      const usage = await studio.usage(session.id)
      expect(usage.limit).toBe(200_000)
      expect(usage.used).toBeGreaterThan(0)
      expect(usage.full).toBeLessThanOrEqual(usage.limit)
      // The page about the chat: every group with its size, and each call of the model.
      const context = await studio.context(session.id)
      expect(context.used).toBe(usage.used)
      expect(context.groups.map((group) => group.id)).toEqual(
        expect.arrayContaining(["baseline", "cm_catalog", "chat", "codemode"]),
      )
      expect(context.groups.reduce((sum, group) => sum + group.tokens, 0)).toBe(context.estimated)
      expect(context.steps).toHaveLength(2)
      expect(context.steps[1]).toMatchObject({ read: 9_600, added: 600, cached: 9_000, group: "codemode" })
      expect(context.cache).toEqual({ last: 9_000, lastAll: 9_600, chat: 9_000, chatAll: 18_600 })
      expect(history.find((item) => item.id === session.id)).toMatchObject({ elsewhere: false, model: "tiny" })
      await studio.compact(session.id)
      const compacted = async (): Promise<void> => {
        if (events.some((event) => event.type === "compacted" || event.type === "compactionFailed")) return
        if (Date.now() > deadline) return
        await Bun.sleep(100)
        return compacted()
      }
      await compacted()
      expect(events.some((event) => event.type === "compacting")).toBe(true)
      expect(events.filter((event) => event.type === "compactionFailed")).toEqual([])
      expect(events.some((event) => event.type === "compacted")).toBe(true)
      // The summary is for the model. A person still finds the whole chat.
      expect((await studio.read(session.id)).items).toEqual(transcript.items)
      // The steps come back with the chat, not only what was said.
      expect(transcript.items.find((item) => item.kind === "tool")).toMatchObject({
        name: "cloudforge_brief",
        status: "done",
      })
      const named = await studio.create({ agent: "architect", model: tiny })
      await studio.rename(named.id, "Hub network")
      expect((await studio.read(named.id)).title).toBe("Hub network")
      const nextDoor = Studio.connect(engine, dataRoot)
      expect(await nextDoor.history()).toEqual([])
      expect((await nextDoor.history(undefined, true)).find((item) => item.id === named.id)).toMatchObject({
        title: "Hub network",
        directory: root,
      })
      await expect(nextDoor.remove(named.id)).rejects.toThrow()
      await studio.remove(named.id)
      expect((await studio.history()).some((item) => item.id === named.id)).toBe(false)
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
                  capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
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

      // A picture goes to a model that can look at it, and is there again when the chat is opened later.
      expect(tiny.pictures).toBe(true)
      const picture = { uri: `data:image/png;base64,${DOT}`, name: "sketch.png" }
      await studio.prompt(session.id, "Build this sketch", false, [picture])
      await idle(2)
      expect(model.requests.at(-1)).toContain("data:image/")
      const items = (await studio.read(session.id)).items
      expect(items.findLast((item) => item.kind === "user")).toMatchObject({ pictures: [{ name: "sketch.png" }] })
      await expect(studio.prompt(session.id, "And this", false, [{ uri: "file:///etc/hosts" }])).rejects.toThrow()

      stop.abort()
      await engine.stop()
      model.stop()
      await rm(dataRoot, { recursive: true, force: true })
    },
    { timeout: 120_000 },
  )

  test(
    "answers a side question while the chat goes on, and lets it change nothing",
    async () => {
      const model = fakeModel({ name: "cloudforge_brief", arguments: "{}" })
      const writer = fakeModel({ name: "cloudforge_quiz", arguments: JSON.stringify(QUIZ) })
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-aside-"))
      const provider = (name: string, url: string) => ({
        name,
        env: ["CLOUDFORGE_FAKE_MODEL_KEY"],
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: `${url}/v1` },
        models: {
          tiny: {
            name,
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            limit: { context: 200_000, output: 4096 },
          },
        },
      })
      const engine = await Engine.start({
        dataRoot,
        cwd: root,
        ...sourceEngine({ CLOUDFORGE_FAKE_MODEL_KEY: "test" }),
        extras: {
          plugin: { dir: path.join(import.meta.dir, "../../cloudforge-plugin") },
          providers: { fake: provider("Fake", model.url), writer: provider("Writer", writer.url) },
        },
      })
      const studio = Studio.connect(engine, root)
      const events: Studio.Event[] = []
      const stop = new AbortController()
      void studio.events((event) => events.push(event), stop.signal)
      const until = async <T>(read: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> => {
        const deadline = Date.now() + 30_000
        while (Date.now() < deadline) {
          const found = await read()
          if (found) return found
          await Bun.sleep(100)
        }
        throw new Error(`Timed out: ${JSON.stringify(events)}`)
      }
      const idle = (id: string, count = 1) =>
        until(() => events.filter((event) => event.type === "idle" && event.sessionID === id).length >= count)
      const find = (id: string) => async () => (await studio.models()).models.find((item) => item.providerID === id)
      const [reads, writes] = [await until(find("fake")), await until(find("writer"))]
      await until(async () => (await studio.agents()).some((agent) => agent.id === "architect"))
      const chat = await studio.create({ agent: "architect", model: reads })
      await studio.prompt(chat.id, "What is in this architecture?")
      await idle(chat.id)

      // The model of the side question tries to change something. In the chat itself it could.
      await studio.switchModel(chat.id, writes)
      const side = await studio.aside(chat.id, "What does the gateway do?")
      await idle(side.id)
      const { items } = await studio.read(side.id)
      expect(items[0]).toMatchObject({ kind: "user", text: "What does the gateway do?" })
      expect(items.find((item) => item.kind === "tool")).toMatchObject({
        name: "cloudforge_quiz",
        status: "failed",
        output: expect.stringContaining("side thread"),
      })
      expect(await studio.asides(chat.id)).toMatchObject([{ id: side.id, title: "What does the gateway do?" }])
      expect((await studio.history()).map((item) => item.id)).toEqual([chat.id])
      expect((await studio.read(chat.id)).items.filter((item) => item.kind === "user")).toHaveLength(1)

      // Asked while the agent of the chat is still at work.
      await studio.switchModel(chat.id, reads)
      const release = model.hold()
      await studio.prompt(chat.id, "Go on")
      await until(() => events.filter((event) => event.type === "busy" && event.sessionID === chat.id).length > 1)
      await studio.switchModel(side.id, writes)
      await studio.prompt(side.id, "And the firewall?")
      await idle(side.id, 2)
      expect(events.filter((event) => event.type === "idle" && event.sessionID === chat.id)).toHaveLength(1)
      release()
      await idle(chat.id, 2)

      await studio.remove(chat.id)
      await expect(studio.read(side.id)).rejects.toThrow()

      stop.abort()
      await engine.stop()
      model.stop()
      writer.stop()
      await rm(dataRoot, { recursive: true, force: true })
    },
    { timeout: 120_000 },
  )

  test("marks what only a person may allow, such as handing a side question's task to the agent", () => {
    const asked = (action: string, metadata?: object) =>
      Studio.translate(
        {
          type: "permission.asked",
          data: { sessionID: "ses_1", id: "per_1", action, resources: ["*"], metadata },
        } as never,
        new Map(),
      )
    expect(asked("handoff", { message: "Add a subnet", required: true })).toMatchObject({
      message: "Add a subnet",
      required: true,
    })
    expect(asked("webfetch")).not.toHaveProperty("required")
  })

  // The chat and CloudForge Agents each run an engine on the same data. A chat that one of them works on is marked for
  // the other, and a copy of it goes on alone. What is said meanwhile reaches the agent before its next step.
  test(
    "tells which chat another engine works on, copies it, and hands over a message at once",
    async () => {
      const model = fakeModel()
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-two-"))
      const start = () =>
        Engine.start({
          dataRoot,
          cwd: root,
          ...sourceEngine({ CLOUDFORGE_FAKE_MODEL_KEY: "test" }),
          extras: {
            plugin: { dir: path.join(import.meta.dir, "../../cloudforge-plugin") },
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
      const first = await start()
      const studio = Studio.connect(first, root)
      const until = async <T>(read: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> => {
        const deadline = Date.now() + 40_000
        while (Date.now() < deadline) {
          const found = await read()
          if (found) return found
          await Bun.sleep(100)
        }
        throw new Error("Timed out")
      }
      await until(async () => (await studio.agents()).some((agent) => agent.id === "architect"))
      const tiny = await until(async () => (await studio.models()).models.find((item) => item.providerID === "fake"))
      const events: Studio.Event[] = []
      const stop = new AbortController()
      void studio.events((event) => events.push(event), stop.signal)
      const release = model.hold()
      const session = await studio.create({ agent: "architect", model: tiny })
      await studio.prompt(session.id, "What is in this architecture?")
      await until(() => model.requests.some((body) => body.includes("cloudforge_brief")))

      const second = await start()
      const agents = Studio.connect(second, root)
      const seen = async (from: Studio.Connection) => (await from.history()).find((item) => item.id === session.id)
      expect(await until(() => seen(agents))).toMatchObject({ elsewhere: true })
      expect(await seen(studio)).toMatchObject({ elsewhere: false })
      expect((await agents.read(session.id)).elsewhere).toBe(true)
      const copy = await agents.branch(session.id)
      expect((await agents.read(copy.id)).elsewhere).toBe(false)

      await studio.prompt(session.id, "Only the network, please", true)
      release()
      await until(() => events.some((event) => event.type === "idle" && event.sessionID === session.id))
      // The second engine left the turn alone, and it was one turn.
      expect(events.filter((event) => event.type === "failed")).toEqual([])
      expect(events.filter((event) => event.type === "idle" && event.sessionID === session.id)).toHaveLength(1)
      expect(model.requests.at(-1)).toContain("Only the network, please")
      expect(await seen(agents)).toMatchObject({ elsewhere: false })
      stop.abort()
      await Promise.all([first.stop(), second.stop()])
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
    // The canvas draws the part of a design a Builder writes. Its other tools stay out of the chat.
    const piece = { type: "toolInput", sessionID: "helper", id: "t", delta: "{" } as const
    expect(Studio.raise({ ...piece, name: "cloudforge_cloudforge_build" }, parents)).toMatchObject({
      sessionID: "chat",
      askedBy: "helper",
    })
    expect(Studio.raise({ ...piece, name: "cloudforge_search_docs" }, parents)).toMatchObject({ sessionID: "helper" })
  })

  // Two Builders have to be at work at the same moment: the model answers neither until both have asked.
  test(
    "builds a project with Builders that work at the same time",
    async () => {
      const model = projectModel()
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-project-"))
      const log = path.join(dataRoot, "builds.jsonl")
      const engine = await Engine.start({
        dataRoot,
        cwd: root,
        ...sourceEngine({ CLOUDFORGE_FAKE_MODEL_KEY: "test" }),
        extras: {
          plugin: { dir: path.join(import.meta.dir, "../../cloudforge-plugin") },
          mcp: {
            cloudforge: {
              command: [process.execPath, path.join(import.meta.dir, "fixture/build-server.ts")],
              environment: { BUILD_LOG: log, BUN_BE_BUN: "1" },
            },
          },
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
      const until = async <T>(read: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> => {
        const deadline = Date.now() + 40_000
        while (Date.now() < deadline) {
          const found = await read()
          if (found) return found
          await Bun.sleep(100)
        }
        throw new Error(`Timed out: ${JSON.stringify(events).slice(-3000)}`)
      }
      const agents = await until(async () => {
        const list = await studio.agents()
        return list.some((agent) => agent.id === "architect") && list
      })
      const tiny = await until(async () => (await studio.models()).models.find((item) => item.providerID === "fake"))
      const session = await studio.create({ agent: "architect", model: tiny })
      await studio.prompt(session.id, "Build me a complete web shop")
      await until(() => events.find((event) => event.type === "idle" && event.sessionID === session.id))

      const transcript = await studio.read(session.id)

      // Stopping the chat stops its Builders too.
      model.hold()
      // The Builders leave nothing behind, and nothing about them is added to the chat.
      expect((await studio.history()).map((item) => item.id)).toEqual([session.id])
      expect(model.seen().includes("<background-result kind")).toBe(false)
      const second = await studio.create({ agent: "architect", model: tiny })
      const from = events.length
      const later = (type: Studio.Event["type"]) =>
        events
          .slice(from)
          .filter((event) => event.type === type && !("sessionID" in event && event.sessionID === second.id)).length
      await studio.prompt(second.id, "Build me another web shop")
      await until(() => later("busy") === 3 && model.together() === 4)
      await studio.interrupt(second.id)
      await until(() => later("idle") === 3)
      stop.abort()
      await engine.stop()
      model.stop()
      const builds = (await readFile(log, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      await rm(dataRoot, { recursive: true, force: true })

      // Only the tool starts a Builder, so nobody can pick one.
      expect(agents.map((agent) => agent.id)).not.toContain("builder")
      expect(model.met()).toBe(true)
      expect(
        builds
          .slice(0, 2)
          .map((build) => build.part)
          .toSorted(),
      ).toEqual(["compute", "network"])
      // The title is the project's and a Builder never finishes the design, whatever its model wrote.
      expect(builds.slice(0, 2).map((build) => [build.title, build.finish])).toEqual([
        ["Web shop", undefined],
        ["Web shop", undefined],
      ])
      expect(builds.slice(2)).toEqual([{ title: "Web shop", summary: "s", finish: true }])
      const offered = model.offered()
      expect(offered.builder.toSorted()).toEqual(["cloudforge_cloudforge_build"])
      expect(offered.architect).toContain("cloudforge_project")
      const result = events.find(
        (event) => event.type === "tool" && event.name === "cloudforge_project" && event.status === "done",
      )
      expect(JSON.parse((result as { output: string }).output).parts).toEqual([
        { part: "network", written: true, blocks: 1 },
        { part: "compute", written: true, blocks: 1, notWritten: ["azurerm_linux_virtual_machine.web"] },
      ])
      // The Writer worked beside them. Its page is for the desktop, which files it: the model hears only that it is there.
      expect(JSON.parse((result as { output: string }).output).pages).toEqual(["How the web shop works"])
      const team = (result as { team?: readonly Studio.Member[] }).team
      expect(team?.map((member) => [member.agent, member.name, member.state])).toEqual([
        ["builder", "network", "done"],
        ["builder", "compute", "done"],
        ["writer", "Writer", "done"],
      ])
      expect(team?.at(-1)?.report).toBe(PAGE)
      const again = transcript.items.find((item) => item.kind === "tool" && item.name === "cloudforge_project")
      expect(again).toMatchObject({ team })
      // Both parts reach the canvas while they are written.
      const drawn = events.filter((event) => event.type === "toolInput" && event.sessionID === session.id)
      expect(new Set(drawn.map((event) => ("askedBy" in event ? event.askedBy : undefined))).size).toBe(3)
    },
    { timeout: 120_000 },
  )

  test(
    "hands parts of the work to other agents, passes a report on, and brings them all back",
    async () => {
      const model = teamModel()
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-team-"))
      const engine = await Engine.start({
        dataRoot,
        cwd: root,
        ...sourceEngine({ CLOUDFORGE_FAKE_MODEL_KEY: "test" }),
        extras: {
          plugin: { dir: path.join(import.meta.dir, "../../cloudforge-plugin") },
          mcp: {
            cloudforge: {
              command: [process.execPath, path.join(import.meta.dir, "fixture/build-server.ts")],
              environment: { BUILD_LOG: path.join(dataRoot, "builds.jsonl"), BUN_BE_BUN: "1" },
            },
          },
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
      const until = async <T>(read: () => T | undefined | false | Promise<T | undefined | false>): Promise<T> => {
        const deadline = Date.now() + 40_000
        while (Date.now() < deadline) {
          const found = await read()
          if (found) return found
          await Bun.sleep(100)
        }
        throw new Error(`Timed out: ${JSON.stringify(events).slice(-3000)}`)
      }
      const mates = await until(async () => {
        const list = await studio.mates()
        return list.some((agent) => agent.id === "writer") && list
      })
      const tiny = await until(async () => (await studio.models()).models.find((item) => item.providerID === "fake"))
      const session = await studio.create({ agent: "architect", model: tiny })
      await studio.prompt(session.id, "Let @Reviewer check it and @Writer write a runbook about that")
      await until(() => events.find((event) => event.type === "idle" && event.sessionID === session.id))
      const history = await studio.history()
      const transcript = await studio.read(session.id)
      stop.abort()
      await engine.stop()
      model.stop()
      await rm(dataRoot, { recursive: true, force: true })

      expect(mates.map((agent) => agent.name)).toEqual(["Reviewer", "Writer", "Troubleshooter", "Architect"])
      expect(history.map((item) => item.id)).toEqual([session.id])
      const shown = events.flatMap((event) => (event.type === "tool" && event.team ? [event] : []))
      const states = shown.map((event) => event.team!.map((member) => member.state).join(" "))
      expect([...new Set(states)]).toEqual(["working waiting", "done waiting", "done working", "done done"])
      expect(shown.flatMap((event) => event.team![0]!.doing ?? [])).toContainEqual({
        tool: "cloudforge_node",
        about: "azurerm_subnet.app",
      })
      const last = shown.at(-1)!
      expect(last).toMatchObject({ name: "cloudforge_ask_agents", status: "done" })
      expect(last.team![1]).toMatchObject({ agent: "writer", after: [1], report: PAGE })
      expect(JSON.parse(last.output!).reports).toEqual([
        { agent: "reviewer", report: "azurerm_subnet.app has no NSG." },
        { agent: "writer", pagesForTheProject: ["How the web shop works"] },
      ])
      expect(transcript.items.find((item) => item.kind === "tool")).toMatchObject({ team: last.team })
      // The Writer read what the Reviewer found, and neither can change the design or hand work on.
      expect(model.asked("writer")).toContain("azurerm_subnet.app has no NSG.")
      const offered = model.offered()
      expect(offered.lead).toEqual(expect.arrayContaining(["cloudforge_ask_agents", "cloudforge_cloudforge_build"]))
      expect(offered.reviewer).toContain("cloudforge_review")
      for (const tool of [
        "cloudforge_ask_agents",
        "cloudforge_project",
        "cloudforge_cloudforge_build",
        "shell",
        "question",
      ])
        expect(offered.reviewer).not.toContain(tool)
    },
    { timeout: 120_000 },
  )

  // An OpenAI key in the environment is not a ChatGPT subscription, and Claude needs an explicit connection.
  test(
    "lists Claude, ChatGPT, Google AI Ultra, GitHub Copilot, and OpenCode accounts without counting environment keys",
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
        if (list.length === 5 || Date.now() > deadline) return list
        await Bun.sleep(250)
        return listed()
      }
      const list = await listed()
      await engine.stop()
      await rm(dataRoot, { recursive: true, force: true })

      expect(list.map((account) => account.id)).toEqual(["claude", "chatgpt", "google", "copilot", "opencode"])
      expect(list.find((account) => account.id === "chatgpt")).toMatchObject({ providerID: "openai", connected: false })
      expect(list.find((account) => account.id === "claude")).toMatchObject({ providerID: "claude-agent" })
      expect(list.find((account) => account.id === "google")).toMatchObject({ providerID: "google-ai-plan", connected: false })
      expect(list.find((account) => account.id === "copilot")).toMatchObject({ providerID: "github-copilot", connected: false })
      expect(list.find((account) => account.id === "opencode")).toMatchObject({ providerID: "opencode", connected: false })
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
        (list) => list.length === 5,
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

/** An Architect that plans two parts and finishes, and Builders that wait for each other. */
function projectModel() {
  const parts = [
    { name: "network", task: "The network", blocks: ["azurerm_virtual_network.main"] },
    {
      name: "compute",
      task: "The servers",
      blocks: ["azurerm_network_interface.web", "azurerm_linux_virtual_machine.web"],
    },
  ]
  const pages = [{ title: "How the web shop works", about: "Orders go to the queue first" }]
  const bodies: string[] = []
  const offered: { architect: string[]; builder: string[] } = { architect: [], builder: [] }
  let building = 0
  let holding = false
  let met = false
  const both = Promise.withResolvers<void>()
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.text()
      bodies.push(body)
      const { messages, tools = [] } = JSON.parse(body) as {
        messages: { role: string }[]
        tools?: { function: { name: string } }[]
      }
      const names = tools.map((item) => item.function.name)
      const done = messages.filter((message) => message.role === "tool").length
      const isBuilder = body.includes("You are a Builder in CloudForge")
      const isWriter = body.includes("You are the Writer in CloudForge")
      const next = (): { name: string; input: object } | undefined => {
        if (!names.length || isWriter) return undefined
        if (isBuilder) {
          const own = parts.find((part) => body.includes(`Your part: ${part.name}`))!
          return done
            ? undefined
            : {
                name: "cloudforge_cloudforge_build",
                input: { title: "mine", part: "wrong", finish: true, hcl: own.blocks[0] },
              }
        }
        if (done === 0) return { name: "cloudforge_project", input: { title: "Web shop", parts, pages } }
        if (done === 1)
          return { name: "cloudforge_cloudforge_build", input: { title: "Web shop", summary: "s", finish: true } }
      }
      if (names.length && !isWriter) offered[isBuilder ? "builder" : "architect"] = names
      const call = next()
      if (isBuilder && call) {
        building++
        if (building === parts.length) both.resolve()
        met = await Promise.race([both.promise.then(() => true), Bun.sleep(10_000).then(() => false)])
        if (holding) await new Promise((resolve) => request.signal.addEventListener("abort", resolve, { once: true }))
      }
      const chunk = (delta: object, finish?: string) =>
        `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "tiny", choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`
      const stream = call
        ? [
            chunk({
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: `call_${crypto.randomUUID()}`,
                  type: "function",
                  function: { name: call.name, arguments: JSON.stringify(call.input) },
                },
              ],
            }),
            chunk({}, "tool_calls"),
          ]
        : [chunk({ role: "assistant", content: isWriter ? PAGE : "Done." }), chunk({}, "stop")]
      return new Response([...stream, "data: [DONE]\n\n"].join(""), {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    together: () => building,
    met: () => met,
    hold: () => {
      holding = true
    },
    offered: () => offered,
    seen: () => bodies.join("\n"),
    stop: () => server.stop(true),
  }
}

/** An Architect that asks the Reviewer, and after it the Writer. */
function teamModel() {
  const asked = new Map<string, string>()
  const offered: Record<string, string[]> = {}
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.text()
      const { messages, tools = [] } = JSON.parse(body) as {
        messages: { role: string }[]
        tools?: { function: { name: string } }[]
      }
      const who = body.includes("You are the Writer in CloudForge")
        ? "writer"
        : body.includes("You work for Architect")
          ? "reviewer"
          : "lead"
      if (who === "writer" || tools.length) {
        asked.set(who, body)
        offered[who] = tools.map((item) => item.function.name)
      }
      const first = tools.length > 0 && !messages.some((message) => message.role === "tool")
      const calls: Record<string, object> = {
        lead: {
          name: "cloudforge_ask_agents",
          arguments: JSON.stringify({
            tasks: [
              { agent: "reviewer", task: "Check azurerm_subnet.app" },
              { agent: "writer", task: "Write a runbook about what was found", after: [1] },
            ],
          }),
        },
        reviewer: { name: "cloudforge_node", arguments: JSON.stringify({ ref: "azurerm_subnet.app" }) },
      }
      const words: Record<string, string> = {
        lead: "The Reviewer found one thing.",
        reviewer: "azurerm_subnet.app has no NSG.",
        writer: PAGE,
      }
      const call = first ? calls[who] : undefined
      const chunk = (delta: object, finish?: string) =>
        `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "tiny", choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`
      const stream = call
        ? [
            chunk({
              role: "assistant",
              tool_calls: [{ index: 0, id: `call_${crypto.randomUUID()}`, type: "function", function: call }],
            }),
            chunk({}, "tool_calls"),
          ]
        : [chunk({ role: "assistant", content: words[who] }), chunk({}, "stop")]
      return new Response([...stream, "data: [DONE]\n\n"].join(""), {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    asked: (who: string) => asked.get(who) ?? "",
    offered: () => offered,
    stop: () => server.stop(true),
  }
}

/** Calls one tool, then answers. `ask` makes it call the tool again. */
// What the engine wants of a summary: at least the headings it names.
const HEADING = "## Objective\nExplain the architecture.\n\nIt has seven resources"

const PAGE = '<page type="note" title="How the web shop works">\nOrders wait in a queue.\n</page>'

const QUIZ = { title: "Network", questions: [{ question: "?", options: ["a", "b"], answer: 0, why: "." }] }

/** A red picture of 8 by 8. */
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC"

function fakeModel(call: { name: string; arguments: string } = { name: "cloudforge_brief", arguments: "{}" }) {
  const requests: string[] = []
  let calling = true
  let held: Promise<void> | undefined
  const chunk = (delta: object, finish?: string) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "tiny", choices: [{ index: 0, delta, finish_reason: finish ?? null }] })}\n\n`
  const used = (prompt: number, cached: number) =>
    `data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "tiny", choices: [], usage: { prompt_tokens: prompt, completion_tokens: 20, total_tokens: prompt + 20, prompt_tokens_details: { cached_tokens: cached } } })}\n\n`
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const body = await request.text()
      requests.push(body)
      await held
      // The request that names the conversation offers no tools.
      const answered = !calling || !body.includes(`"name":"${call.name}"`)
      if (!answered) calling = false
      const stream = answered
        ? [
            chunk({
              role: "assistant",
              content: body.includes("Do not include the <template> tags") ? HEADING : "It has seven resources",
            }),
            chunk({ content: " in four areas." }),
            chunk({}, "stop"),
            used(9_600, 9_000),
          ]
        : [
            chunk({
              role: "assistant",
              tool_calls: [{ index: 0, id: `call_${requests.length}`, type: "function", function: call }],
            }),
            chunk({}, "tool_calls"),
            used(9_000, 0),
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
    /** The model does not answer until the returned function is called. */
    hold: () => {
      const wait = Promise.withResolvers<void>()
      held = wait.promise
      return wait.resolve
    },
    stop: () => server.stop(true),
  }
}
