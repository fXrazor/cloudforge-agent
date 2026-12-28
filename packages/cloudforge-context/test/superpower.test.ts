import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Context } from "../src/context"
import { Superpower } from "../src/superpower"
import { Tools } from "../src/tools"

const root = path.join(import.meta.dir, "fixture/arch")
const shipped = path.join(import.meta.dir, "../../cloudforge-plugin/skills")
const book = Superpower.load([shipped])
const open = (...extra: string[]) => Context.open({ root, skillDirs: [shipped, ...extra] })

/** Tools of the CloudForge service (cloudforge-backend service/src/mcp_server.rs and live/mod.rs). */
const service = [
  "cloudforge_read_architecture_context",
  "cloudforge_explain_resource",
  "cloudforge_get_topology_blueprint",
  "cloudforge_list_templates",
  "cloudforge_get_template",
  "cloudforge_search_docs",
  "cloudforge_explore",
  "cloudforge_new_architecture",
  "cloudforge_write_page",
  "cloudforge_build",
  "cloudforge_submit_proposal",
  "cloudforge_apply_change",
  "cloudforge_live_status",
  "cloudforge_live_claim",
  "cloudforge_live_read",
  "cloudforge_live_edit",
  "cloudforge_live_canvas",
]

describe("The shipped workflows", () => {
  const graph = open().graph()
  const skills = new Set(graph.nodes.filter((node) => node.kind === "skill").map((node) => node.label))
  const headings = new Set(graph.nodes.filter((node) => node.kind === "section").map((node) => node.label))

  test("use only skills, sections and tools that exist", () => {
    const tools = new Set<string>([...Tools.definitions.map((tool) => tool.name), ...service])
    Object.entries(book.skills).forEach(([id, contract]) => {
      expect(skills).toContain(id)
      ;(contract.needs ?? []).forEach((name) => expect(skills).toContain(name))
      contract.tools.forEach((tool) => expect(tools).toContain(tool))
    })
    book.workflows.forEach((workflow) =>
      workflow.steps.forEach((step) => {
        ;["azure", "aws", "google", "kubernetes"].forEach((provider) => {
          expect(Superpower.skillsOf(step, provider, skills).missing).toEqual([])
        })
        ;(step.sections ?? []).forEach((heading) => expect(headings).toContain(`${step.skill}: ${heading}`))
      }),
    )
  })

  test("have a contract for every skill, in the version it was written for", () => {
    const missing = [...skills].filter((name) => name !== "cloudforge-superpower" && !book.skills[name])
    expect(missing).toEqual([])
    graph.nodes
      .filter((node) => node.kind === "skill" && book.skills[node.label]?.version)
      .forEach((node) => expect(node.version?.split(".")[0]).toBe(book.skills[node.label].version))
  })
})

describe("Choosing a workflow", () => {
  const question =
    "Your subscription contains the virtual networks VNet1 and VNet2. You create a network security group named NSG1 in West US. Which subnets can you associate with NSG1?\nA. Subnet1 only\nB. Subnet1 and Subnet2"
  test.each([
    [question, "study-question"],
    ["Give me a hint for this AZ-104 question", "study-question"],
    ["Your company has a datacentre and you need to ensure that users can sign in", "study-question"],
    ["build me a hub and spoke network in azure with a firewall", "build-architecture"],
    ["design a web app with a database on aws", "build-architecture"],
    ["I want to deploy a kubernetes cluster", "build-architecture"],
    ["add a vm and a subnet to this", "build-architecture"],
    ["build 5 projects and document it", "build-several"],
    ["create three small web architectures on azure", "build-several"],
    ["make me a few separate projects to learn from", "build-several"],
    ["how can i improve this architecture", "improve-architecture"],
    ["review my network security", "improve-architecture"],
    ["harden the storage accounts", "improve-architecture"],
    ["make it cheaper, reduce the cost", "improve-architecture"],
    ["give me a lab about load balancers", "practice-lab"],
    ["teach me private endpoints", "practice-lab"],
    ["terraform plan fails with Error: Invalid for_each argument", "fix-problem"],
    ["the app cannot connect to storage, fix it", "fix-problem"],
    ["write a runbook for the database failover", "document-architecture"],
    ["track the work for the migration on a board", "track-work"],
    ["split this into tasks and add them to the backlog", "track-work"],
    ["split the work with the other agent, you do the subnets", "work-together"],
  ])("%s", (task, id) => expect(Superpower.rank(book, task)[0]?.workflow.id).toBe(id))

  test.each([
    "what is a subnet",
    "what does azurerm_subnet.app use",
    "quiz me on this architecture",
    "rename this to web-01",
    "how many resources are there",
    "what are these 5 projects for",
    "translate this to dutch",
    "thanks",
  ])("takes no workflow for: %s", (task) => {
    expect(Superpower.rank(book, task)).toEqual([])
    expect(open().superpower({ task })).toContain("do it directly")
  })

  test("takes the cloud from the words, otherwise from the architecture", () => {
    const nodes = open().graph().nodes
    expect(Superpower.providerOf("a vpc with two subnets", nodes)).toBe("aws")
    expect(Superpower.providerOf("an AKS cluster", nodes)).toBe("kubernetes")
    expect(Superpower.providerOf("a hub and spokes", nodes)).toBe("azure")
    expect(Superpower.providerOf("a hub and spokes", [])).toBeUndefined()
  })
})

describe("A run", () => {
  test("gives one step at a time with only the guidance of that step", () => {
    const context = open()
    const seen = new Set<string>()
    const first = context.superpower({ task: "build me a hub and spoke network in azure" }, seen)
    expect(first).toContain("Step 1 of 6: Plan the parts")
    expect(first).toContain("Write the parts list first")
    expect(first).not.toContain("RFC 1918")
    expect(first).toContain("stop and wait for the user")
    const second = context.superpower({ outcome: "done", note: "a hub and two spokes" }, seen)
    expect(second).toContain("Step 2 of 6")
    expect(second).toContain("RFC 1918")
    expect(second).not.toContain("aws_vpc")
    expect(context.superpower({}, seen)).toContain("Plan the parts: done. a hub and two spokes")
  })

  test("keeps conversations apart", () => {
    const context = open()
    const other = new Set<string>()
    context.superpower({ task: "review my network security" }, new Set())
    expect(context.superpower({}, other)).toContain("Workflows:")
    expect(context.superpower({ outcome: "done" }, other)).toContain("No workflow is running")
  })

  test("recovers from a failed step, then stops trying", () => {
    const context = open()
    const seen = new Set<string>()
    context.superpower({ workflow: "study-question", task: "AZ-104 question" }, seen)
    context.superpower({ outcome: "done" }, seen)
    expect(context.superpower({ outcome: "failed", note: "no page" }, seen)).toContain("could not be confirmed")
    expect(context.superpower({ outcome: "failed" }, seen)).toContain("Do not try it a third way")
    expect(context.superpower({ outcome: "skipped" }, seen)).toContain("Step 3 of 6")
  })

  test("moves on once when a step is reported twice", () => {
    const context = open()
    const seen = new Set<string>()
    context.superpower({ task: "how can i improve this architecture" }, seen)
    const report = { workflow: "improve-architecture", step: 1, outcome: "done" } as const
    expect(context.superpower(report, seen)).toContain("Step 2 of 4")
    const again = context.superpower(report, seen)
    expect(again).toContain("already reported")
    expect(again).toContain("Step 2 of 4")
  })

  test("goes on in a new process from the call it was told to make", () => {
    const first = open().superpower({ task: "how can i improve this architecture" })
    const call = JSON.parse(/call cloudforge_superpower with (\{.*\})\./.exec(first)![1])
    expect(open().superpower(call, new Set())).toContain("Step 2 of 4")
    expect(open().superpower({ ...call, step: 40 }, new Set())).toContain("No workflow is running")
  })

  test("ends with what was done, or stops and says what stays", () => {
    const context = open()
    const seen = new Set<string>()
    context.superpower({ workflow: "document-architecture" }, seen)
    context.superpower({ outcome: "done" }, seen)
    expect(context.superpower({ outcome: "done", note: "two pages" }, seen)).toContain("Write it: done. two pages")
    expect(context.superpower({ stop: true }, seen)).toBe("No workflow was running.")
    context.superpower({ workflow: "document-architecture" }, seen)
    expect(context.superpower({ stop: true }, seen)).toContain("stopped at step 1")
  })

  test("keeps the way on when the budget is small", () => {
    const answer = open().superpower({ task: "build me a hub and spoke network in azure", budget: 300 })
    expect(answer.length).toBeLessThan(300 * 4 + 200)
    expect(answer).toContain('"step":1,"outcome":"done"')
  })

  test("describes a skill: what it takes, gives, needs and may use", () => {
    const answer = open().superpower({ about: "live-editing" })
    expect(answer).toContain("cloudforge-live-editing 1.4.0")
    expect(answer).toContain("cloudforge_live_claim")
    expect(answer).toContain("improve-architecture")
    expect(open().superpower({ about: "nope" })).toContain("There is no skill")
  })
})

describe("Skill folders of others", () => {
  const folder = (workflows: unknown, skill = "") => {
    const dir = mkdtempSync(path.join(tmpdir(), "cf-superpower-"))
    mkdirSync(path.join(dir, "billing"))
    writeFileSync(
      path.join(dir, "billing/SKILL.md"),
      skill || "---\nname: billing\ndescription: Bills.\nversion: 2.1.0\n---\n\n## Read a bill\n\nLook at the total.\n",
    )
    writeFileSync(
      path.join(dir, "billing/workflows.json"),
      typeof workflows === "string" ? workflows : JSON.stringify(workflows),
    )
    return dir
  }
  const step = { title: "Read", skill: "billing", sections: ["Read a bill"], result: "the total" }

  test("add workflows, and cannot replace CloudForge's own", () => {
    const dir = folder({
      skills: { billing: { version: "1", inputs: "a bill", outputs: "a total", tools: [], check: "It adds up." } },
      workflows: [
        { id: "read-bill", title: "Read a bill", words: "bill invoice", phrases: ["read my bill"], steps: [step] },
        { id: "build-architecture", title: "Mine", words: "build", steps: [step] },
      ],
    })
    const context = open(dir)
    const answer = context.superpower({ task: "read my bill" })
    expect(answer).toContain("Look at the total.")
    expect(answer).toContain("another version")
    expect(context.superpower({ workflow: "build-architecture" }, new Set())).toContain("Plan the parts")
  })

  test("are left out when they are broken, and a missing skill is said", () => {
    expect(Superpower.load([shipped, folder("{ not json")]).workflows).toHaveLength(book.workflows.length)
    const odd = folder({
      workflows: [
        { id: "x" },
        { id: "y", title: "Y", words: "y", steps: [{ title: "a", skill: "gone", result: "b" }] },
      ],
    })
    const answer = open(odd).superpower({ workflow: "y" })
    expect(answer).toContain("gone is missing")
  })
})
