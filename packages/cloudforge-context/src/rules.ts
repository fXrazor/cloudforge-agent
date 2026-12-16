export * as Rules from "./rules.js"

import type { Graph } from "./graph.js"

// CloudForge rule packs: fixed checks over the Terraform text in the graph, so "Improve this architecture" starts from
// findings that are true of the code rather than from what a model guesses. Each rule names the block, the file and
// line, why it matters and what to change. The agent explains and proposes; it does not invent findings.

export type Category = "security" | "reliability" | "cost" | "naming" | "tagging"
export type Severity = "high" | "medium" | "low"

export interface Rule {
  readonly id: string
  readonly pack: "azure" | "aws" | "google" | "general"
  readonly category: Category
  readonly severity: Severity
  readonly title: string
  /** Resource types the rule reads. */
  readonly types: RegExp
  /** A message when the block breaks the rule, otherwise undefined. */
  readonly check: (block: Block) => string | undefined
  readonly fix: string
}

export interface Block {
  readonly address: string
  readonly type: string
  readonly name: string
  readonly body: string
}

export interface Finding {
  readonly rule: Rule
  readonly node: Graph.Node
  readonly message: string
}

// ---------------------------------------------------------------------------------------------------------------
// Small HCL readers. They work on one block's text, which the graph already holds (secrets masked).

/** The raw value of `name = value` anywhere in the text, first match. */
export function attr(text: string, name: string) {
  const match = new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, "m").exec(text)
  return match?.[1]
}

export function isTrue(text: string, name: string) {
  return attr(text, name) === "true"
}

export function isFalse(text: string, name: string) {
  return attr(text, name) === "false"
}

/** The texts of nested blocks called `name`, such as every `ingress { ... }` in a security group. */
export function nested(text: string, name: string) {
  const starts = [...text.matchAll(new RegExp(`^\\s*${name}\\s*\\{`, "gm"))].map((match) => match.index ?? 0)
  return starts.map((start) => {
    const open = text.indexOf("{", start)
    const end = [...text.slice(open)].reduce<{ depth: number; at: number }>(
      (state, char, index) => {
        if (state.at >= 0) return state
        const depth = state.depth + (char === "{" ? 1 : char === "}" ? -1 : 0)
        return { depth, at: depth === 0 ? open + index : -1 }
      },
      { depth: 0, at: -1 },
    ).at
    return text.slice(start, end < 0 ? text.length : end + 1)
  })
}

const internet = /"(0\.0\.0\.0\/0|::\/0|\*|Internet|Any)"/
const adminPorts = ["22", "3389"]

/** True when a port, range or list covers SSH or RDP, or every port. */
function coversAdmin(value: string | undefined) {
  if (!value) return false
  const clean = value.replace(/["[\]\s]/g, "")
  if (clean === "*" || clean === "0" || clean === "-1") return true
  return clean.split(",").some((part) => {
    const [low, high] = part.split("-").map(Number)
    return adminPorts.map(Number).some((port) => port >= low && port <= (high ?? low))
  })
}

// ---------------------------------------------------------------------------------------------------------------
// The packs.

const taggable =
  /^(azurerm_(resource_group|virtual_network|storage_account|(linux|windows)_virtual_machine|kubernetes_cluster|key_vault|mssql_server|public_ip|application_gateway|container_registry)|aws_(instance|vpc|s3_bucket|db_instance|eks_cluster|lb|nat_gateway)|google_(compute_instance|storage_bucket|container_cluster|sql_database_instance))$/

export const rules: readonly Rule[] = [
  // Azure
  {
    id: "azure.nsg-admin-open",
    pack: "azure",
    category: "security",
    severity: "high",
    title: "SSH or RDP open to the internet",
    types: /^azurerm_(network_security_rule|network_security_group)$/,
    check: (block) => {
      const rules = block.type === "azurerm_network_security_group" ? nested(block.body, "security_rule") : [block.body]
      const open = rules.find(
        (rule) =>
          /"Allow"/i.test(attr(rule, "access") ?? "") &&
          /"Inbound"/i.test(attr(rule, "direction") ?? "") &&
          internet.test(attr(rule, "source_address_prefix") ?? "") &&
          (coversAdmin(attr(rule, "destination_port_range")) || coversAdmin(attr(rule, "destination_port_ranges"))),
      )
      return open ? "An inbound Allow rule lets the internet reach port 22 or 3389." : undefined
    },
    fix: "Limit source_address_prefix to known ranges, or use Azure Bastion or Just-in-time access instead.",
  },
  {
    id: "azure.storage-public",
    pack: "azure",
    category: "security",
    severity: "high",
    title: "Storage allows public blobs or plain HTTP",
    types: /^azurerm_storage_account$/,
    check: (block) =>
      isTrue(block.body, "allow_nested_items_to_be_public")
        ? "allow_nested_items_to_be_public = true lets containers be read anonymously."
        : isFalse(block.body, "https_traffic_only_enabled") || isFalse(block.body, "enable_https_traffic_only")
          ? "HTTPS-only traffic is turned off."
          : undefined,
    fix: "Set allow_nested_items_to_be_public = false and keep HTTPS-only traffic on.",
  },
  {
    id: "azure.keyvault-purge",
    pack: "azure",
    category: "reliability",
    severity: "medium",
    title: "Key Vault can be purged",
    types: /^azurerm_key_vault$/,
    check: (block) =>
      isTrue(block.body, "purge_protection_enabled")
        ? undefined
        : "purge_protection_enabled is not true, so a deleted vault and its keys can be lost for good.",
    fix: "Set purge_protection_enabled = true (it cannot be turned off later).",
  },
  {
    id: "azure.sql-public",
    pack: "azure",
    category: "security",
    severity: "medium",
    title: "SQL server reachable from public networks",
    types: /^azurerm_mssql_server$/,
    check: (block) =>
      isFalse(block.body, "public_network_access_enabled")
        ? undefined
        : "public_network_access_enabled is not false, so the server accepts connections from public networks.",
    fix: "Set public_network_access_enabled = false and reach it through a private endpoint.",
  },
  {
    id: "azure.vm-password",
    pack: "azure",
    category: "security",
    severity: "medium",
    title: "Linux VM allows password sign-in",
    types: /^azurerm_linux_virtual_machine$/,
    check: (block) =>
      isFalse(block.body, "disable_password_authentication") ? "disable_password_authentication = false." : undefined,
    fix: "Use admin_ssh_key and set disable_password_authentication = true.",
  },
  {
    id: "azure.public-ip-basic",
    pack: "azure",
    category: "reliability",
    severity: "medium",
    title: "Basic public IP",
    types: /^azurerm_public_ip$/,
    check: (block) =>
      /"Basic"/.test(attr(block.body, "sku") ?? "") ? "Basic SKU public IPs are retired by Azure." : undefined,
    fix: 'Use sku = "Standard" (and allocation_method = "Static").',
  },
  {
    id: "azure.storage-geo-redundant",
    pack: "azure",
    category: "cost",
    severity: "low",
    title: "Geo-redundant storage",
    types: /^azurerm_storage_account$/,
    check: (block) =>
      /"(GRS|RAGRS|GZRS|RAGZRS)"/.test(attr(block.body, "account_replication_type") ?? "")
        ? `account_replication_type is ${attr(block.body, "account_replication_type")}, which stores a second copy in another region.`
        : undefined,
    fix: "Keep it if the data needs a second region; otherwise ZRS or LRS costs less.",
  },
  // AWS
  {
    id: "aws.sg-admin-open",
    pack: "aws",
    category: "security",
    severity: "high",
    title: "SSH or RDP open to the internet",
    types: /^aws_(security_group|security_group_rule|vpc_security_group_ingress_rule)$/,
    check: (block) => {
      const candidates =
        block.type === "aws_security_group"
          ? nested(block.body, "ingress")
          : block.type === "aws_security_group_rule" && !/"ingress"/.test(attr(block.body, "type") ?? "")
            ? []
            : [block.body]
      const open = candidates.find(
        (rule) =>
          internet.test(
            `${attr(rule, "cidr_blocks") ?? ""}${attr(rule, "cidr_ipv4") ?? ""}${attr(rule, "ipv6_cidr_blocks") ?? ""}`,
          ) &&
          (attr(rule, "ip_protocol") === '"-1"' ||
            attr(rule, "protocol") === '"-1"' ||
            adminPorts.some((port) => {
              const low = Number(attr(rule, "from_port") ?? NaN)
              const high = Number(attr(rule, "to_port") ?? low)
              return Number(port) >= low && Number(port) <= high
            })),
      )
      return open ? "Ingress from 0.0.0.0/0 reaches port 22 or 3389 (or all ports)." : undefined
    },
    fix: "Limit the CIDR to known ranges, or use SSM Session Manager instead of open SSH or RDP.",
  },
  {
    id: "aws.s3-public",
    pack: "aws",
    category: "security",
    severity: "high",
    title: "S3 bucket can be public",
    types: /^aws_(s3_bucket|s3_bucket_acl|s3_bucket_public_access_block)$/,
    check: (block) =>
      /"public-read(-write)?"/.test(attr(block.body, "acl") ?? "")
        ? `acl = ${attr(block.body, "acl")} makes objects public.`
        : block.type === "aws_s3_bucket_public_access_block" &&
            ["block_public_acls", "block_public_policy", "ignore_public_acls", "restrict_public_buckets"].some((name) =>
              isFalse(block.body, name),
            )
          ? "A public access block setting is false."
          : undefined,
    fix: "Use private ACLs and set all four public access block settings to true.",
  },
  {
    id: "aws.rds-public",
    pack: "aws",
    category: "security",
    severity: "high",
    title: "Database reachable from the internet",
    types: /^aws_(db_instance|rds_cluster_instance)$/,
    check: (block) => (isTrue(block.body, "publicly_accessible") ? "publicly_accessible = true." : undefined),
    fix: "Set publicly_accessible = false and connect from inside the VPC.",
  },
  {
    id: "aws.rds-unencrypted",
    pack: "aws",
    category: "security",
    severity: "medium",
    title: "Database storage not encrypted",
    types: /^aws_(db_instance|rds_cluster)$/,
    check: (block) => (isTrue(block.body, "storage_encrypted") ? undefined : "storage_encrypted is not true."),
    fix: "Set storage_encrypted = true (needs a new instance for an existing database).",
  },
  {
    id: "aws.rds-no-backups",
    pack: "aws",
    category: "reliability",
    severity: "medium",
    title: "Database backups off",
    types: /^aws_db_instance$/,
    check: (block) =>
      attr(block.body, "backup_retention_period") === "0" ? "backup_retention_period = 0." : undefined,
    fix: "Keep at least 7 days of automated backups.",
  },
  {
    id: "aws.ebs-unencrypted",
    pack: "aws",
    category: "security",
    severity: "medium",
    title: "EBS volume not encrypted",
    types: /^aws_ebs_volume$/,
    check: (block) => (isTrue(block.body, "encrypted") ? undefined : "encrypted is not true."),
    fix: "Set encrypted = true, or turn on EBS encryption by default for the account.",
  },
  {
    id: "aws.imdsv1",
    pack: "aws",
    category: "security",
    severity: "medium",
    title: "Instance metadata v1 allowed",
    types: /^aws_(instance|launch_template)$/,
    check: (block) =>
      /"required"/.test(attr(nested(block.body, "metadata_options")[0] ?? "", "http_tokens") ?? "")
        ? undefined
        : 'metadata_options.http_tokens is not "required", so IMDSv1 is still allowed.',
    fix: 'Add metadata_options { http_tokens = "required" }.',
  },
  {
    id: "aws.gp2",
    pack: "aws",
    category: "cost",
    severity: "low",
    title: "gp2 volumes",
    types: /^aws_(ebs_volume|instance|launch_template)$/,
    check: (block) =>
      /"gp2"/.test(`${attr(block.body, "type") ?? ""}${attr(block.body, "volume_type") ?? ""}`)
        ? "Uses gp2 storage; gp3 is cheaper per GB with better baseline speed."
        : undefined,
    fix: 'Switch to "gp3".',
  },
  // Google Cloud
  {
    id: "google.firewall-admin-open",
    pack: "google",
    category: "security",
    severity: "high",
    title: "SSH or RDP open to the internet",
    types: /^google_compute_firewall$/,
    check: (block) =>
      internet.test(attr(block.body, "source_ranges") ?? "") &&
      nested(block.body, "allow").some((allow) => !attr(allow, "ports") || coversAdmin(attr(allow, "ports")))
        ? "Allows 0.0.0.0/0 to reach port 22 or 3389 (or all ports)."
        : undefined,
    fix: "Limit source_ranges, or use Identity-Aware Proxy (35.235.240.0/20) for SSH and RDP.",
  },
  {
    id: "google.bucket-uniform",
    pack: "google",
    category: "security",
    severity: "medium",
    title: "Bucket without uniform access",
    types: /^google_storage_bucket$/,
    check: (block) =>
      isTrue(block.body, "uniform_bucket_level_access") ? undefined : "uniform_bucket_level_access is not true.",
    fix: "Set uniform_bucket_level_access = true so IAM alone controls access.",
  },
  {
    id: "google.sql-open",
    pack: "google",
    category: "security",
    severity: "high",
    title: "Cloud SQL open to the internet",
    types: /^google_sql_database_instance$/,
    check: (block) =>
      nested(block.body, "authorized_networks").some((network) => internet.test(attr(network, "value") ?? ""))
        ? "An authorized network is 0.0.0.0/0."
        : undefined,
    fix: "Remove the 0.0.0.0/0 network and use private IP or the Cloud SQL Auth Proxy.",
  },
  // General
  {
    id: "general.tags",
    pack: "general",
    category: "tagging",
    severity: "low",
    title: "No tags or labels",
    types: taggable,
    check: (block) =>
      /^\s*(tags|labels|tags_all)\s*=/m.test(block.body) || /^\s*default_tags\s*\{/m.test(block.body)
        ? undefined
        : "No tags or labels, so cost reports and ownership cannot group it.",
    fix: "Add tags (labels on Google Cloud) such as environment, owner and cost_center, or set them once with provider default_tags.",
  },
  {
    id: "general.name",
    pack: "general",
    category: "naming",
    severity: "low",
    title: "Terraform name not in snake_case",
    types: /./,
    check: (block) =>
      /^[a-z][a-z0-9_]*$/.test(block.name) ? undefined : `The name "${block.name}" is not lower snake_case.`,
    fix: "Use lower snake_case names. Renaming moves the resource in state, so plan it as a separate change.",
  },
]

const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 }

/** Runs the packs over resource blocks. `only` narrows to some addresses, such as one area or one block. */
export function review(
  nodes: readonly Graph.Node[],
  options: { readonly categories?: readonly Category[]; readonly only?: ReadonlySet<string> } = {},
): Finding[] {
  // Provider default_tags tag every AWS resource, so the per-block tag rule would only add noise there.
  const defaultTags = nodes.some((node) => node.kind === "provider" && /^\s*default_tags\s*\{/m.test(node.body ?? ""))
  return nodes
    .filter((node) => node.kind === "resource" && node.type && node.body)
    .filter((node) => !options.only || options.only.has(node.id))
    .flatMap((node) => {
      const name = node.id.split(".").at(-1) ?? ""
      const block: Block = { address: node.id, type: node.type!, name, body: node.body! }
      return rules
        .filter((rule) => rule.types.test(block.type))
        .filter((rule) => !options.categories?.length || options.categories.includes(rule.category))
        .filter((rule) => !(defaultTags && rule.id === "general.tags" && block.type.startsWith("aws_")))
        .flatMap((rule) => {
          const message = rule.check(block)
          return message ? [{ rule, node, message }] : []
        })
    })
    .toSorted((a, b) => order[a.rule.severity] - order[b.rule.severity] || a.node.id.localeCompare(b.node.id))
}
