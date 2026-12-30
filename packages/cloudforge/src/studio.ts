export * as Studio from "./studio.js"

import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import type { Engine } from "./engine.js"

// The small, stable surface CloudForge AI Studio (a VS Code webview) needs from the engine. It runs in the
// extension host, which is Node, and is bundled with the engine so the extension never depends on OpenCode's
// wider client API directly.

export const supportsContextLease = true

export interface Agent {
  readonly id: string
  readonly name: string
  readonly description?: string
}

export interface Model {
  readonly providerID: string
  readonly id: string
  readonly name: string
  /** How much it can be told to think, least first. Empty when it has no such choice. */
  readonly levels?: readonly string[]
  /** The chosen one of `levels`. Without it the engine decides. */
  readonly level?: string
  /** It can look at pictures. */
  readonly pictures?: boolean
}

/** One of the agents that work for a chat (`Member` in the plugin), in the order they were given their part. */
export interface Member {
  readonly agent: string
  readonly name: string
  readonly task: string
  readonly state: "waiting" | "working" | "done" | "failed"
  /** The places in the list, from 1, of the agents whose reports it waits for. */
  readonly after?: readonly number[]
  readonly doing?: { readonly tool: string; readonly about?: string }
  /** What it reported, or why it failed. Pages it wrote are in it as `<page>`. */
  readonly report?: string
}

/** A picture that goes along with a message. */
export interface Picture {
  /** A `data:` address with the picture in it. */
  readonly uri: string
  readonly name?: string
}

/** One step of a chat that is opened again, in the shape the panel draws while it happens. */
export type Item =
  | {
      readonly kind: "user"
      readonly id: string
      readonly text: string
      readonly reasoning: string
      readonly pictures?: readonly Picture[]
    }
  | {
      readonly kind: "assistant"
      readonly id: string
      readonly text: string
      readonly reasoning: string
      /** How long it thought, in milliseconds, when the model said so. */
      readonly thought?: number
    }
  | {
      readonly kind: "tool"
      readonly id: string
      readonly name: string
      readonly status: "done" | "failed"
      readonly input?: unknown
      readonly output?: string
      readonly team?: readonly Member[]
    }

/**
 * Subscriptions and OAuth sign-ins a person can use in AI Studio besides CloudForge's own model bridge: Claude (Claude
 * Code login), ChatGPT (Codex), Google AI Ultra plan, GitHub Copilot, and OpenCode. Either way the CloudForge agents,
 * tools and edit guard stay the same.
 */
export type AccountID = "claude" | "chatgpt" | "google" | "copilot" | "opencode"
export type OAuthAccountID = Exclude<AccountID, "claude">

export interface Account {
  readonly id: AccountID
  /** Engine provider whose models this account unlocks. */
  readonly providerID: string
  readonly name: string
  readonly connected: boolean
  /** Account or workspace label reported by the engine when signed in. */
  readonly label?: string
  /** Why a connected account cannot be used yet, and where to fix it. */
  readonly problem?: { readonly message: string; readonly url?: string }
}

export interface SignIn {
  readonly attemptID: string
  readonly url: string
  readonly instructions: string
  /** `code`: the person pastes a code or redirect URL back; `auto`: the browser returns to the engine by itself. */
  readonly mode: "auto" | "code"
  readonly expires: number
}

export const accounts = {
  claude: { integrationID: "claude-agent", methodID: "claude-login", providerID: "claude-agent", name: "Claude" },
  chatgpt: {
    integrationID: "openai",
    methodID: "chatgpt-token-sharing",
    localMethodID: "codex-login",
    providerID: "openai",
    name: "ChatGPT (Codex)",
  },
  google: {
    integrationID: "google-ai-plan",
    methodID: "google",
    providerID: "google-ai-plan",
    name: "Google AI Ultra plan",
  },
  copilot: {
    integrationID: "github-copilot",
    methodID: "device",
    providerID: "github-copilot",
    name: "GitHub Copilot",
  },
  opencode: {
    integrationID: "opencode",
    methodID: "device",
    providerID: "opencode",
    name: "OpenCode",
  },
} as const

/** The subscriptions whose own command line has been used on this computer. Only looks whether the files are there. */
export function localLogins(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): ("claude" | "chatgpt")[] {
  const claude = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude")
  const signs: Record<"claude" | "chatgpt", string[]> = {
    claude: [
      path.join(claude, ".credentials.json"),
      path.join(claude, "settings.json"),
      path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json"),
    ],
    chatgpt: [path.join(env.CODEX_HOME || path.join(home, ".codex"), "auth.json")],
  }
  return (Object.keys(signs) as ("claude" | "chatgpt")[]).filter((id) => signs[id].some((file) => existsSync(file)))
}

/** What the Studio panel draws. Every event names its session. */
export type Event =
  | { readonly type: "busy"; readonly sessionID: string }
  | { readonly type: "idle"; readonly sessionID: string }
  | { readonly type: "failed"; readonly sessionID: string; readonly message: string }
  | { readonly type: "retrying"; readonly sessionID: string; readonly attempt: number; readonly at: number; readonly message: string }
  /** The engine sums up the start of the chat, by itself or because it was asked to. */
  | { readonly type: "compacting" | "compacted"; readonly sessionID: string }
  | { readonly type: "compactionFailed"; readonly sessionID: string; readonly message: string }
  | { readonly type: "text"; readonly sessionID: string; readonly messageID: string; readonly delta: string }
  | { readonly type: "reasoning"; readonly sessionID: string; readonly messageID: string; readonly delta: string }
  | {
      readonly type: "tool"
      readonly sessionID: string
      /** The Builder's session, when a part of a project is being written for this chat. */
      readonly askedBy?: string
      readonly id: string
      readonly name?: string
      readonly status: "started" | "running" | "done" | "failed"
      readonly input?: unknown
      readonly output?: string
      /** Live step status while a long-running tool is executing. */
      readonly progress?: string
      /** The agents that this call put to work, whenever something about them changes. */
      readonly team?: readonly Member[]
    }
  /** A piece of a tool's input, while the model writes it. */
  | {
      readonly type: "toolInput"
      readonly sessionID: string
      readonly askedBy?: string
      readonly id: string
      readonly name: string
      readonly delta: string
    }
  | {
      readonly type: "permission"
      readonly sessionID: string
      /** The helper's session when an agent this chat started is asking. The answer goes there. */
      readonly askedBy?: string
      readonly id: string
      readonly action: string
      readonly resources: readonly string[]
      readonly message?: string
      /** Only a person may answer this one, also when everything else is approved by itself. */
      readonly required?: boolean
    }
  | {
      /** The agent waits for the person's answer. */
      readonly type: "question"
      readonly sessionID: string
      readonly askedBy?: string
      readonly id: string
      readonly questions: readonly Question[]
    }
  | {
      readonly type: "answered"
      readonly sessionID: string
      readonly askedBy?: string
      readonly id: string
      /** Nobody answered: the person skipped it or stopped the agent. */
      readonly skipped: boolean
    }
  | { readonly type: "disconnected"; readonly message: string }

export interface Question {
  readonly key: string
  readonly title?: string
  readonly text: string
  readonly options: readonly { readonly value: string; readonly label: string; readonly description?: string }[]
  readonly multiple: boolean
}

export interface Part {
  readonly name: string
  readonly tokens: number
}

export interface Breakdown {
  readonly used: number
  /** Whether the model counted `used` itself. */
  readonly measured: boolean
  readonly limit: number
  /** Where the engine sums up the start of the chat by itself. */
  readonly full: number
  readonly rules: readonly Part[]
  readonly tools: readonly Part[]
  readonly talk: readonly { readonly id: string; readonly tokens: number; readonly items: readonly Part[] }[]
}

/** One call of the model: what it read, and how much of that it still had from the call before. */
export interface Step {
  readonly read: number
  readonly added: number
  readonly cached: number
  /** What most of the added part is, by the id of its group. */
  readonly group?: string
  readonly label: string
}

/** Everything the model reads with the next message of a chat, and how it came to that. */
export interface ContextUse extends Breakdown {
  readonly model?: string
  /** What the model counted, against the engine's own estimate of the parts. 0 when it never answered. */
  readonly counted: number
  readonly estimated: number
  readonly groups: readonly {
    readonly id: string
    readonly tokens: number
    readonly count: number
    readonly items: readonly Part[]
  }[]
  /** Tokens of the last answer that were read again at the lower price, and all tokens it read. */
  readonly cache: { readonly last: number; readonly lastAll: number; readonly chat: number; readonly chatAll: number }
  readonly steps: readonly Step[]
  /** How often the start of the chat was summed up. */
  readonly summaries: number
  /** What the chat cost so far in US dollars, when the price of the model is known. */
  readonly cost: number
}

/** A chat in the list of earlier ones. */
export interface Chat {
  readonly id: string
  readonly title: string
  readonly updated: number
  readonly model?: string
  /** An agent works on it in another program, such as CloudForge Agents. */
  readonly elsewhere: boolean
  /** The folder of the architecture it is about. */
  readonly directory: string
}

type Message = Awaited<ReturnType<ReturnType<typeof OpenCode.make>["message"]["list"]>>["data"][number]

export function connect(engine: Pick<Engine.Running, "url" | "headers">, directory: string) {
  const client = OpenCode.make({ baseUrl: engine.url, headers: { ...engine.headers } })
  const location = { directory }
  const names = new Map<string, string>()

  const local = (dir: string) => path.relative(directory, dir) === ""
  async function checked(sessionID: string) {
    const session = await client.session.get({ sessionID })
    if (!local(session.location.directory)) throw new Error("Session belongs to another architecture")
    return session
  }

  /** Everything that was said, oldest first. The model's own context starts at the last summary, so it is not the whole chat. */
  async function conversation(sessionID: string, found: Message[] = [], cursor?: string): Promise<Message[]> {
    const page = await client.message.list({ sessionID, limit: 200, ...(cursor ? { cursor } : { order: "desc" }) })
    const listed = [...found, ...page.data]
    if (page.data.length < 200 || !page.cursor.next || listed.length >= 2000) return listed.toReversed()
    return conversation(sessionID, listed, page.cursor.next)
  }

  /** The engine loads its providers in the background, so a sign-in method can be missing for the first seconds. */
  async function offered(id: AccountID, method?: string) {
    const wanted = method ?? (id === "chatgpt" ? accounts.chatgpt.localMethodID : accounts[id].methodID)
    for (const deadline = Date.now() + 15_000; Date.now() < deadline; ) {
      const list = await client.integration.list({ location })
      const info = list.data.find((item) => String(item.id) === accounts[id].integrationID)
      if (info?.methods.some((item) => "id" in item && String(item.id) === wanted)) return true
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return false
  }

  /** The chats this engine works on. CloudForge Agents has engines of its own on the same data. */
  const active = () =>
    client.session.active().then(
      (list) => new Set(Object.keys(list)),
      () => new Set<string>(),
    )
  type Times = { readonly busy?: number; readonly idle?: number }
  // The engine that runs a chat writes down when it began and when it ended. Two engines must not work on one chat.
  const elsewhere = (id: string, time: Times, own: ReadonlySet<string>) =>
    time.busy !== undefined && time.busy > (time.idle ?? 0) && !own.has(id)

  return {
    /** `everywhere`: the chats of all architectures, not only the ones of this folder. */
    async history(search?: string, everywhere = false): Promise<Chat[]> {
      const [page, own] = await Promise.all([
        client.session.list({
          ...(everywhere ? {} : { directory }),
          search,
          limit: everywhere ? 200 : 100,
          order: "desc",
        }),
        active(),
      ])
      return page.data
        .filter((s) => (everywhere || local(s.location.directory)) && !s.parentID && !chatOf(s))
        .map((s) => ({
          id: String(s.id),
          title: s.title ?? "Untitled chat",
          updated: Number(s.time.updated),
          model: s.model ? String(s.model.id) : undefined,
          elsewhere: elsewhere(String(s.id), s.time, own),
          directory: s.location.directory,
        }))
    },

    async rename(sessionID: string, title: string) {
      await checked(sessionID)
      await client.session.update({ sessionID, title })
    },

    /** Deletes a chat with the ones of its helpers. A chat that another engine works on stays. */
    async remove(sessionID: string) {
      const session = await checked(sessionID)
      if (elsewhere(sessionID, session.time, await active())) throw new Error("An agent is still working on this chat")
      await client.session.remove({ sessionID })
    },

    async read(sessionID: string) {
      const session = await checked(sessionID)
      const messages = await conversation(sessionID)
      // A side question starts with a copy of its chat. Its own part begins after the note about that.
      const own = messages.findLastIndex(
        (message) => message.type === "synthetic" && message.metadata?.notice === "side-thread",
      )
      const items = messages.slice(own + 1).flatMap(shown)
      return {
        items,
        title: session.title,
        agent: session.agent,
        model: session.model,
        elsewhere: elsewhere(sessionID, session.time, await active()),
      }
    },

    /**
     * Asks something beside the chat. The answer comes in a chat of its own that knows this one and can look things up,
     * but is refused every tool that changes something. The agent of this chat goes on meanwhile.
     */
    async aside(sessionID: string, question: string) {
      await checked(sessionID)
      return { id: String((await client.experimental.session.side.create({ sessionID, question })).id) }
    },

    /** The side questions of a chat, newest first. */
    async asides(sessionID: string) {
      await checked(sessionID)
      const list = await client.experimental.session.side.list({ sessionID })
      return list.map((side) => ({
        id: String(side.id),
        title: side.title ?? "Side question",
        updated: Number(side.time.updated),
      }))
    },

    // Fork before a user message. Reverting a session can restore files and is never appropriate here.
    async branch(sessionID: string, before?: string) {
      await checked(sessionID)
      if (before) {
        const messages = await conversation(sessionID)
        const index = messages.findIndex((m) => m.type === "user" && m.id === before)
        if (index < 1 || !messages.slice(0, index).some((m) => m.type === "assistant"))
          throw new Error("Choose a completed turn")
      }
      const child = await client.session.fork({ sessionID, before })
      return { id: String(child.id) }
    },

    /** Agents a person can pick: primary agents that are not hidden, CloudForge's first. */
    async agents(): Promise<Agent[]> {
      const list = await client.agent.list({ location })
      return list.data
        .filter((agent) => agent.mode !== "subagent" && !agent.hidden)
        .map((agent) => ({ id: String(agent.id), name: String(agent.name), description: agent.description }))
        .toSorted((a, b) => rank(a.id) - rank(b.id))
    },

    /** The agents that the one in the chat can hand work to, as its tool lists them. A person names them with "@". */
    async mates(): Promise<Agent[]> {
      const list = await client.agent.list({ location })
      return list.data
        .filter((agent) => mates.includes(agent.id) || (agent.mode === "all" && !agent.hidden))
        .map((agent) => ({ id: String(agent.id), name: String(agent.name), description: agent.description }))
        .toSorted((a, b) => place(a.id) - place(b.id))
    },

    async models(): Promise<{ readonly models: Model[]; readonly default?: Model }> {
      const [list, chosen] = await Promise.all([client.model.list({ location }), client.model.default({ location })])
      const shape = (model: {
        id: string
        providerID: string
        name: string
        variants?: readonly { readonly id: string }[]
        capabilities?: { readonly input: readonly string[] }
      }): Model => ({
        providerID: String(model.providerID),
        // Not `modelID`: a speed of a model ("…-fast") shares that with the model itself.
        id: model.id,
        name: model.name,
        levels: (model.variants ?? []).map((variant) => String(variant.id)),
        pictures: model.capabilities?.input.some((kind) => kind === "image" || kind.startsWith("image/")) ?? false,
      })
      return { models: list.data.map(shape), default: chosen.data ? shape(chosen.data) : undefined }
    },

    /**
     * Subscription and OAuth accounts as the engine sees them. OAuth providers count only OAuth credentials: an API key
     * in the environment is not a subscription and must not route prompts by surprise.
     */
    async accounts(): Promise<Account[]> {
      const list = await client.integration.list({ location })
      return (Object.keys(accounts) as AccountID[]).map((id) => {
        const spec = accounts[id]
        const info = list.data.find((item) => String(item.id) === spec.integrationID)
        const connections = (info?.connections ?? []).filter((connection) =>
          id === "claude" ? true : connection.type === "credential" && connection.method === "oauth",
        )
        // The first connection is the one in use; a problem of an older one does not matter.
        const first = connections[0]
        const status = first?.status
        const label = first && "label" in first && typeof first.label === "string" && first.label ? first.label : undefined
        return {
          id,
          providerID: spec.providerID,
          name: spec.name,
          connected: connections.length > 0,
          ...(label ? { label } : {}),
          problem: status ? { message: status.message, url: status.url } : undefined,
        }
      })
    },

    /**
     * Connects the subscriptions this computer is already signed in to, without asking: Claude Code and Codex. Returns
     * what it tried to connect; `accounts` then says whether it works. An account that is connected is left alone.
     */
    async connectLocal(login: readonly AccountID[] = localLogins()): Promise<AccountID[]> {
      const missing = (await this.accounts()).filter(
        (account) => !account.connected && (account.id === "claude" || account.id === "chatgpt") && login.includes(account.id),
      )
      const tried = await Promise.all(
        missing.map(async (account) => {
          if (!(await offered(account.id))) return []
          if (account.id === "claude")
            return this.connectClaude().then(
              () => [account.id],
              () => [],
            )
          return this.connectCodex().then(
            (connected) => (connected ? [account.id] : []),
            () => [],
          )
        }),
      )
      return tried.flat()
    },

    /** Uses the ChatGPT sign-in of Codex on this computer. The engine reads Codex's file and never changes it. */
    async connectCodex(): Promise<boolean> {
      const attempt = await client.integration.oauth.connect({
        location,
        integrationID: accounts.chatgpt.integrationID,
        methodID: accounts.chatgpt.localMethodID,
      })
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        const { status } = await this.signInStatus(String(attempt.data.attemptID), "chatgpt")
        if (status !== "pending") return status === "complete"
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      return false
    },

    /** Uses the Claude Code login on this computer (`claude auth login`); no key is stored by CloudForge. */
    async connectClaude() {
      await client.integration.connect.external({
        location,
        integrationID: accounts.claude.integrationID,
        methodID: accounts.claude.methodID,
      })
    },

    /** Starts an OAuth browser or device-code sign-in for ChatGPT, Google AI Ultra, GitHub Copilot, or OpenCode. */
    async signIn(id: OAuthAccountID, answer?: Readonly<Record<string, string>>): Promise<SignIn> {
      const spec = accounts[id]
      if (!(await offered(id, spec.methodID))) {
        throw new Error(`${spec.name} sign-in is not available in this engine yet.`)
      }
      const attempt = await client.integration.oauth.connect({
        location,
        integrationID: spec.integrationID,
        methodID: spec.methodID,
        ...(answer ? { answer } : {}),
      })
      return {
        attemptID: String(attempt.data.attemptID),
        url: attempt.data.url,
        instructions: attempt.data.instructions,
        mode: attempt.data.mode,
        expires: attempt.data.time.expires,
      }
    },

    /** Starts "Sign in with ChatGPT". Open `url` in a browser, then poll `signInStatus` (or `completeSignIn` with a code). */
    async signInChatGPT(): Promise<SignIn> {
      return this.signIn("chatgpt")
    },

    async signInStatus(
      attemptID: string,
      id: OAuthAccountID = "chatgpt",
    ): Promise<{ readonly status: string; readonly message?: string }> {
      const result = await client.integration.oauth.status({
        location,
        integrationID: accounts[id].integrationID,
        attemptID,
      })
      return { status: result.data.status, message: "message" in result.data ? result.data.message : undefined }
    },

    async completeSignIn(attemptID: string, code?: string, id: OAuthAccountID = "chatgpt") {
      await client.integration.oauth.complete({
        location,
        integrationID: accounts[id].integrationID,
        attemptID,
        code,
      })
    },

    async cancelSignIn(attemptID: string, id: OAuthAccountID = "chatgpt") {
      await client.integration.oauth.cancel({ location, integrationID: accounts[id].integrationID, attemptID })
    },

    /** Disconnects an engine-managed OAuth account by removing its stored credential(s). */
    async disconnectAccount(id: AccountID): Promise<boolean> {
      const spec = accounts[id]
      const list = await client.integration.list({ location })
      const info = list.data.find((item) => String(item.id) === spec.integrationID)
      const credentials = (info?.connections ?? []).filter(
        (connection) =>
          connection.type === "credential" &&
          (id === "claude" || connection.method === "oauth") &&
          "id" in connection &&
          typeof connection.id === "string",
      )
      await Promise.all(
        credentials.map((connection) =>
          client.credential.remove({ credentialID: String((connection as { readonly id: string }).id) }),
        ),
      )
      return credentials.length > 0
    },

    async create(input: { readonly agent?: string; readonly model?: Model; readonly title?: string }) {
      const session = await client.session.create({
        location,
        agent: input.agent,
        title: input.title,
        model: input.model ? chosen(input.model) : undefined,
      })
      return { id: String(session.id) }
    },

    /** `now` hands it to an agent that is at work, before its next step. Otherwise it waits for its turn. */
    async prompt(sessionID: string, text: string, now = false, pictures: readonly Picture[] = []) {
      // Only pictures that are here already. A path or an address would let the page make the engine read a file.
      if (pictures.some((picture) => !/^data:image\/(png|jpeg|gif|webp);base64,/.test(picture.uri)))
        throw new Error("Only PNG, JPEG, GIF and WebP pictures can be added")
      await client.session.prompt({
        sessionID,
        text,
        ...(pictures.length ? { files: pictures.map(({ uri, name }) => ({ uri, name })) } : {}),
        ...(now ? { delivery: "steer" as const } : {}),
      })
    },

    async switchAgent(sessionID: string, agent: string) {
      await client.session.switchAgent({ sessionID, agent })
    },

    async switchModel(sessionID: string, model: Model) {
      await client.session.switchModel({ sessionID, model: chosen(model) })
    },

    async interrupt(sessionID: string) {
      await client.session.interrupt({ sessionID })
    },

    /** How much of what the model can read at once the chat takes. `full` is where the engine sums up the start by itself. */
    async usage(sessionID: string) {
      const { window, estimatedTotal } = await client.experimental.session.contextUsage({ sessionID, topItems: 1 })
      // What the model wrote last is read again with the next message.
      const used = window.measured ? window.measured + window.lastOutput : estimatedTotal
      return { used, limit: window.limit, full: window.compactionTrigger ?? window.limit }
    },

    /**
     * What one message of this chat consists of, for the agent settings: the rules, each tool's description, and what the
     * conversation holds. The engine estimates each part; `used` is what the model itself counted, when it did.
     */
    async breakdown(sessionID: string): Promise<Breakdown> {
      const usage = await client.experimental.session.contextUsage({ sessionID, topItems: 50 })
      const { window, prompt, buckets } = usage
      const part = (item: { readonly label: string; readonly tokens: number }) => ({
        name: item.label,
        tokens: item.tokens,
      })
      return {
        used: window.measured ? window.measured + window.lastOutput : usage.estimatedTotal,
        measured: window.measured > 0,
        limit: window.limit,
        full: window.compactionTrigger ?? window.limit,
        rules: prompt.system.map(part),
        tools: prompt.tools.map(part),
        talk: buckets.map((bucket) => ({ id: bucket.id, tokens: bucket.tokens, items: bucket.items.map(part) })),
      }
    },

    /** The same with all groups, each call of the model and what was read again: the page about one chat. */
    async context(sessionID: string): Promise<ContextUse> {
      const [usage, session] = await Promise.all([
        client.experimental.session.contextUsage({ sessionID, topItems: 12 }),
        client.session.get({ sessionID }),
      ])
      const { window, prompt, cache } = usage
      const part = (item: { readonly label: string; readonly tokens: number }) => ({
        name: item.label,
        tokens: item.tokens,
      })
      const all = (tokens: typeof cache.last) => tokens.input + tokens.cacheRead + tokens.cacheWrite
      const groups = usage.buckets.map((bucket) => ({
        id: bucket.id,
        tokens: bucket.tokens,
        count: bucket.count,
        items: bucket.items.map(part),
      }))
      return {
        used: window.measured ? window.measured + window.lastOutput : usage.estimatedTotal,
        measured: window.measured > 0,
        limit: window.limit,
        full: window.compactionTrigger ?? window.limit,
        rules: prompt.system.map(part),
        tools: prompt.tools.map(part),
        talk: groups,
        model: window.model ? String(window.model.id) : undefined,
        counted: window.measured,
        estimated: usage.estimatedTotal,
        groups,
        cache: {
          last: cache.last.cacheRead,
          lastAll: all(cache.last),
          chat: cache.session.cacheRead,
          chatAll: all(cache.session),
        },
        steps: usage.steps.map((step) => ({
          read: step.prompt,
          added: step.delta,
          cached: step.cacheRead,
          group: step.primary,
          label: step.label,
        })),
        summaries: usage.compactionCount,
        cost: session.cost,
      }
    },

    /** Sums up the chat so far, so that there is room again. */
    async compact(sessionID: string) {
      await client.session.compact({ sessionID })
    },

    async reply(sessionID: string, requestID: string, decision: "once" | "always" | "reject") {
      await client.permission.reply({ sessionID, requestID, decision })
    },

    async answer(sessionID: string, questionID: string, answer: Readonly<Record<string, string | readonly string[]>>) {
      await client.session.form.reply({ sessionID, formID: questionID, answer })
    },

    /** The agent goes on without an answer. */
    async skip(sessionID: string, questionID: string) {
      await client.session.form.cancel({
        sessionID,
        formID: questionID,
        message: "The user skipped this question. Go on with what you know and say what you assumed.",
      })
    },

    /** Streams engine events as Studio events until `signal` aborts. */
    async events(listener: (event: Event) => void, signal: AbortSignal) {
      const parents = new Map<string, string>()
      try {
        for await (const event of client.event.subscribe({ signal })) {
          if (event.type === "session.created") {
            const parent = event.data.parentID ?? chatOf(event.data)
            if (parent) parents.set(String(event.data.sessionID), String(parent))
          }
          if (event.type === "form.created" && !answerable(event.data.form)) {
            // Nobody would ever see it, and the agent would wait for good.
            const form = event.data.form
            await client.session.form
              .cancel({ sessionID: form.sessionID, formID: form.id, message: "This cannot be asked in CloudForge." })
              .catch(() => undefined)
            continue
          }
          const mapped = translate(event, names)
          if (mapped) listener(raise(mapped, parents))
        }
        // An engine that exits closes the stream without an error; Studio still has to hear about it.
        if (!signal.aborted) listener({ type: "disconnected", message: "The AI engine closed the connection." })
      } catch (error) {
        if (!signal.aborted)
          listener({ type: "disconnected", message: error instanceof Error ? error.message : String(error) })
      }
    },
  }
}

export type Connection = ReturnType<typeof connect>

function chosen(model: Model) {
  return { id: model.id, providerID: model.providerID, ...(model.level ? { variant: model.level } : {}) }
}

/** `mates` in the plugin. The agents a person added have the mode "all". */
const mates = ["reviewer", "writer", "troubleshooter", "architect"]
const place = (id: string) => (mates.includes(id) ? mates.indexOf(id) : mates.length)

const order = ["architect", "troubleshooter", "build", "plan", "teach"]

function rank(id: string) {
  const index = order.indexOf(id)
  return index === -1 ? order.length : index
}

/** Long results are of no use on screen, and a chat can hold hundreds of them. */
const MAX_OUTPUT = 20_000

/** What a person sees of one message of a chat that is opened again. */
export function shown(message: Message): Item[] {
  if (message.type === "user") {
    const pictures = (message.files ?? []).flatMap((file) =>
      "data" in file && file.mime.startsWith("image/")
        ? [{ uri: `data:${file.mime};base64,${file.data}`, name: file.name }]
        : [],
    )
    return [
      {
        kind: "user",
        id: String(message.id),
        text: message.text,
        reasoning: "",
        ...(pictures.length ? { pictures } : {}),
      },
    ]
  }
  if (message.type !== "assistant") return []
  const said = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
  const thoughts = message.content.filter((part) => part.type === "reasoning")
  const reasoning = thoughts.map((part) => part.text).join("")
  const thought = thoughts.reduce(
    (sum, { time }) => sum + (time?.completed ? Number(time.completed) - Number(time.created) : 0),
    0,
  )
  const steps = message.content.flatMap((part): Item[] => {
    if (part.type !== "tool") return []
    const state = part.state
    const done = state.status === "completed"
    // One that never ended was cut off with its engine.
    const output = done ? text(state.content) : state.status === "error" ? state.error.message : undefined
    return [
      {
        kind: "tool",
        id: part.id,
        name: part.name,
        status: done ? "done" : "failed",
        input: state.status === "streaming" ? undefined : state.input,
        output: output?.slice(0, MAX_OUTPUT),
        ...(state.status === "completed" || state.status === "error" ? teamOf(state.metadata) : {}),
      },
    ]
  })
  return [
    ...(said || reasoning.trim()
      ? [
          {
            kind: "assistant" as const,
            id: String(message.id),
            text: said,
            reasoning,
            ...(thought > 0 ? { thought } : {}),
          },
        ]
      : []),
    ...steps,
  ]
}

/** The chat a Builder writes a part of a project for (`forChat` in the plugin). Its session is not a child of the chat. */
function chatOf(session: { readonly metadata?: Readonly<Record<string, unknown>> }) {
  const chat = session.metadata?.cloudforgeChat
  return typeof chat === "string" ? chat : undefined
}

const states = new Set(["waiting", "working", "done", "failed"])

/** The agents in the metadata of a tool call. Any plugin can write metadata, so what does not fit is left out. */
function teamOf(metadata: unknown): { team?: Member[] } {
  const list = (metadata as { team?: unknown } | undefined)?.team
  if (!Array.isArray(list)) return {}
  const team = list.flatMap((item: Partial<Member> | null): Member[] => {
    if (typeof item?.agent !== "string" || typeof item.name !== "string" || !states.has(String(item.state))) return []
    return [
      {
        agent: item.agent,
        name: item.name,
        task: typeof item.task === "string" ? item.task : "",
        state: item.state!,
        ...(Array.isArray(item.after) ? { after: item.after.filter((at) => Number.isInteger(at)) } : {}),
        ...(typeof item.doing?.tool === "string"
          ? {
              doing: {
                tool: item.doing.tool,
                ...(typeof item.doing.about === "string" ? { about: item.doing.about } : {}),
              },
            }
          : {}),
        ...(typeof item.report === "string" ? { report: item.report } : {}),
      },
    ]
  })
  return team.length ? { team } : {}
}

type Raw = { readonly type: string; readonly data?: unknown }

/** Maps one engine event to a Studio event. `names` remembers tool names, which only the start event carries. */
export function translate(event: Raw, names: Map<string, string>): Event | undefined {
  const data = (event.data ?? {}) as Record<string, unknown> & { sessionID: string }
  const sessionID = String(data.sessionID ?? "")
  if (event.type === "session.execution.started") return { type: "busy", sessionID }
  if (event.type === "session.execution.succeeded" || event.type === "session.execution.interrupted")
    return { type: "idle", sessionID }
  if (event.type === "session.execution.failed")
    return { type: "failed", sessionID, message: String((data.error as { message?: string })?.message ?? "Failed") }
  if (event.type === "session.retry.scheduled")
    return {
      type: "retrying",
      sessionID,
      attempt: Number(data.attempt ?? 1),
      at: Number(data.at ?? Date.now()),
      message: String((data.error as { message?: string })?.message ?? ""),
    }
  if (event.type === "session.compaction.started") return { type: "compacting", sessionID }
  if (event.type === "session.compaction.ended") return { type: "compacted", sessionID }
  if (event.type === "session.compaction.failed")
    return {
      type: "compactionFailed",
      sessionID,
      message: String((data.error as { message?: string })?.message ?? "Failed"),
    }
  if (event.type === "session.text.delta" || event.type === "session.reasoning.delta")
    return {
      type: event.type === "session.text.delta" ? "text" : "reasoning",
      sessionID,
      messageID: String(data.assistantMessageID),
      delta: String(data.delta),
    }
  if (event.type === "session.tool.input.started") {
    names.set(String(data.id), String(data.name))
    return { type: "tool", sessionID, id: String(data.id), name: String(data.name), status: "started" }
  }
  if (event.type === "session.tool.input.delta")
    return {
      type: "toolInput",
      sessionID,
      id: String(data.id),
      name: names.get(String(data.id)) ?? "",
      delta: String(data.delta),
    }
  if (event.type === "session.tool.called")
    return {
      type: "tool",
      sessionID,
      id: String(data.id),
      name: names.get(String(data.id)),
      status: "running",
      input: data.input,
    }
  if (event.type === "session.tool.progress") {
    const found = teamOf(data.metadata)
    const meta = (data.metadata ?? {}) as Record<string, unknown>
    const rawProgress = [meta.progress, meta.status, meta.message].find(
      (value): value is string => typeof value === "string" && !!value.trim(),
    )
    const progress = rawProgress ? rawProgress.trim().slice(0, 160) : undefined
    if (!found.team && !progress) return undefined
    return {
      type: "tool",
      sessionID,
      id: String(data.id),
      name: names.get(String(data.id)),
      status: "running",
      ...(progress ? { progress } : {}),
      ...found,
    }
  }
  if (event.type === "session.tool.success" || event.type === "session.tool.failed") {
    const name = names.get(String(data.id))
    names.delete(String(data.id))
    const failed = event.type === "session.tool.failed"
    return {
      type: "tool",
      sessionID,
      id: String(data.id),
      name,
      status: failed ? "failed" : "done",
      output: failed ? String((data.error as { message?: string })?.message ?? "") : text(data.content),
      ...teamOf(data.metadata),
    }
  }
  if (event.type === "form.created") {
    const form = data.form as { id: string; sessionID: string; title: string; fields: readonly Field[] }
    return {
      type: "question",
      sessionID: String(form.sessionID),
      id: String(form.id),
      questions: form.fields.map(question),
    }
  }
  if (event.type === "form.replied" || event.type === "form.cancelled")
    return { type: "answered", sessionID, id: String(data.id), skipped: event.type === "form.cancelled" }
  if (event.type === "permission.asked") {
    const about = (data.metadata ?? {}) as { readonly message?: unknown; readonly required?: unknown }
    const message = [data.message, about.message].find((item) => typeof item === "string")
    return {
      type: "permission",
      sessionID,
      id: String(data.id),
      action: String(data.action),
      resources: Array.isArray(data.resources) ? data.resources.map(String) : [],
      message: message as string | undefined,
      ...(about.required === true ? { required: true } : {}),
    }
  }
  return undefined
}

interface Field {
  readonly key: string
  readonly type: string
  readonly title?: string
  readonly description?: string
  readonly options?: readonly { readonly value: string; readonly label: string; readonly description?: string }[]
}

function answerable(form: { readonly fields: readonly Field[] }) {
  return form.fields.every((field) => field.type === "string" || field.type === "multiselect")
}

function question(field: Field): Question {
  return {
    key: field.key,
    title: field.title,
    text: field.description ?? field.title ?? field.key,
    options: (field.options ?? []).map((option) => ({
      value: option.value,
      label: option.label,
      description: option.description,
    })),
    multiple: field.type === "multiselect",
  }
}

/**
 * A helper agent (the Reviewer, a Builder) works in a session of its own. What it asks belongs in the chat that started
 * it, and so does the part of a design it writes, which the canvas draws while it is written.
 */
export function raise(event: Event, parents: ReadonlyMap<string, string>): Event {
  const written = (event.type === "tool" || event.type === "toolInput") && event.name?.endsWith("cloudforge_build")
  if (!written && event.type !== "permission" && event.type !== "question" && event.type !== "answered") return event
  const root = (id: string): string => {
    const parent = parents.get(id)
    return parent ? root(parent) : id
  }
  const sessionID = root(event.sessionID)
  return sessionID === event.sessionID ? event : { ...event, sessionID, askedBy: event.sessionID }
}

function text(content: unknown) {
  if (!Array.isArray(content)) return undefined
  return content
    .flatMap((part: { type?: string; text?: string }) => (part.type === "text" && part.text ? [part.text] : []))
    .join("\n")
}
