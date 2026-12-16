import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Context } from "../src/context"
import { Graph } from "../src/graph"
import { Rules } from "../src/rules"
import { Tools } from "../src/tools"

const fixture = path.join(import.meta.dir, "fixture")
const options = { root: path.join(fixture, "arch"), skillDirs: [path.join(fixture, "skills")] }

function resource(type: string, name: string, body: string): Graph.Node {
  return {
    id: `${type}.${name}`,
    kind: "resource",
    label: `${type}.${name}`,
    type,
    file: "main.tf",
    line: 1,
    summary: type,
    body: `resource "${type}" "${name}" {\n${body}\n}`,
  }
}

const ids = (nodes: readonly Graph.Node[], categories?: readonly Rules.Category[]) =>
  Rules.review(nodes, { categories }).map((finding) => `${finding.rule.id} ${finding.node.id}`)

describe("Rules", () => {
  test("flags admin ports open to the internet on every cloud, and only those", () => {
    const nodes = [
      resource(
        "azurerm_network_security_group",
        "web",
        `  security_rule {
    name                       = "ssh"
    access                     = "Allow"
    direction                  = "Inbound"
    source_address_prefix      = "*"
    destination_port_range     = "22"
  }
  security_rule {
    name                       = "https"
    access                     = "Allow"
    direction                  = "Inbound"
    source_address_prefix      = "*"
    destination_port_range     = "443"
  }
  tags = {}`,
      ),
      resource(
        "azurerm_network_security_rule",
        "rdp_range",
        `  access = "Allow"\n  direction = "Inbound"\n  source_address_prefix = "Internet"\n  destination_port_range = "3000-4000"`,
      ),
      resource(
        "azurerm_network_security_rule",
        "office",
        `  access = "Allow"\n  direction = "Inbound"\n  source_address_prefix = "203.0.113.0/24"\n  destination_port_range = "22"`,
      ),
      resource(
        "aws_security_group",
        "bastion",
        `  ingress {\n    from_port = 22\n    to_port = 22\n    protocol = "tcp"\n    cidr_blocks = ["0.0.0.0/0"]\n  }`,
      ),
      resource(
        "aws_security_group",
        "web",
        `  ingress {\n    from_port = 443\n    to_port = 443\n    protocol = "tcp"\n    cidr_blocks = ["0.0.0.0/0"]\n  }`,
      ),
      resource(
        "google_compute_firewall",
        "ssh",
        `  source_ranges = ["0.0.0.0/0"]\n  allow {\n    protocol = "tcp"\n    ports = ["22"]\n  }`,
      ),
    ]
    expect(ids(nodes, ["security"])).toEqual([
      "aws.sg-admin-open aws_security_group.bastion",
      "azure.nsg-admin-open azurerm_network_security_group.web",
      "azure.nsg-admin-open azurerm_network_security_rule.rdp_range",
      "google.firewall-admin-open google_compute_firewall.ssh",
    ])
  })

  test("reads booleans, nested blocks and missing settings", () => {
    const nodes = [
      resource("aws_db_instance", "main", `  publicly_accessible = true\n  backup_retention_period = 0`),
      resource("aws_instance", "app", `  metadata_options {\n    http_tokens = "required"\n  }\n  tags = { a = "b" }`),
      resource("aws_ebs_volume", "data", `  type = "gp2"\n  encrypted = true`),
      resource("azurerm_key_vault", "kv", `  purge_protection_enabled = true\n  tags = {}`),
      resource("azurerm_public_ip", "old", `  sku = "Basic"\n  tags = {}`),
    ]
    expect(ids(nodes)).toEqual([
      "aws.rds-public aws_db_instance.main",
      "aws.rds-unencrypted aws_db_instance.main",
      "aws.rds-no-backups aws_db_instance.main",
      "azure.public-ip-basic azurerm_public_ip.old",
      "general.tags aws_db_instance.main",
      "aws.gp2 aws_ebs_volume.data",
    ])
  })

  test("names and nested block helpers", () => {
    expect(ids([resource("azurerm_subnet", "AppSubnet", "")], ["naming"])).toEqual([
      "general.name azurerm_subnet.AppSubnet",
    ])
    expect(Rules.nested("a {\n b { c = 1 }\n}\nb {\n d = 2\n}", "b").map((text) => text.trim())).toEqual([
      "b { c = 1 }",
      "b {\n d = 2\n}",
    ])
    expect(Rules.attr('  x = "y"  ', "x")).toBe('"y"')
  })
})

describe("Context review and impact", () => {
  test("reviews the fixture, scoped by area or block, and reports what depends on a block", () => {
    const context = Context.open(options)
    const all = context.review({})
    expect(all).toContain("general.tags azurerm_resource_group.main (main.tf:")
    expect(all).toContain("Fix:")
    expect(context.review({ ref: "azurerm_storage_account.logs" })).toContain("0 findings")
    expect(context.review({ ref: "area:networking", categories: ["tagging"] })).toContain("azurerm_virtual_network.hub")
    expect(context.review({ ref: "area:networking", categories: ["tagging"] })).not.toContain(
      "azurerm_resource_group.main",
    )
    expect(context.review({ ref: "azurerm_nothing.here" })).toContain("Not in the graph")

    const impact = context.impact({ ref: "azurerm_resource_group.main" })
    expect(impact).toContain("azurerm_virtual_network.hub")
    expect(impact).toContain("azurerm_private_endpoint.logs")
    expect(context.impact({ ref: "azurerm_private_endpoint.logs" })).toContain("breaks no references")
    expect(Tools.call(context, "cloudforge_impact", { ref: "azurerm_subnet.app", depth: 1 })).toContain(
      "azurerm_private_endpoint.logs",
    )
    expect(Tools.definitions.map((definition) => definition.name)).toContain("cloudforge_review")
  })
})
