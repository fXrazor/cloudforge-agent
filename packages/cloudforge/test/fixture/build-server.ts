import { appendFileSync } from "node:fs"
import { createInterface } from "node:readline"

// Stands in for CloudForge's service: takes every design and writes down what it was sent.
const text = { type: "string" }
const tool = {
  name: "cloudforge_build",
  description: "Builds a design.",
  inputSchema: {
    type: "object",
    properties: { title: text, summary: text, part: text, finish: { type: "boolean" }, hcl: text },
    required: ["title"],
  },
}

function result(method: string, params: { protocolVersion?: string; arguments?: { part?: string; hcl?: string } }) {
  if (method === "initialize")
    return {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "cloudforge", version: "1" },
    }
  if (method === "tools/list") return { tools: [tool] }
  if (method !== "tools/call") return {}
  appendFileSync(process.env.BUILD_LOG!, `${JSON.stringify(params.arguments)}\n`)
  const kept = params.arguments?.part !== undefined
  const answer = { kept, part: params.arguments?.part, blocks: [params.arguments?.hcl], problems: [] }
  return { content: [{ type: "text", text: JSON.stringify(answer) }] }
}

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.id === undefined) continue
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: result(message.method, message.params ?? {}) })}\n`,
  )
}
