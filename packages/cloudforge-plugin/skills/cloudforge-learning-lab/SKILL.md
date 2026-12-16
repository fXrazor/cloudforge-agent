---
name: cloudforge-learning-lab
description: Build interactive educational cloud labs in CloudForge with requirements checklists, resource rationale, and learner-editable variables.
---

# Learning lab

Build interactive educational cloud labs in CloudForge with requirements checklists, resource rationale, and learner-editable variables.

## Match the learner's selected mode

Match the learner's selected mode: hint (guiding questions only), guided (incremental checklist with partial scaffold), or workedExample (complete annotated multi-file lab).

## Map every extracted requirement ID to concrete Terraform

Map every extracted requirement ID to concrete Terraform addresses in the Learning Record so learners can trace why every diagram node exists.

## Expose scale

Expose scale and sizing knobs (region, prefix, node_count, CIDR) as typed, described variables and prefer for_each with stable keys over count.

## Attach only allowlisted HTTPS documentation links

Attach only allowlisted HTTPS documentation links (registry.terraform.io, learn.microsoft.com, docs.aws.amazon.com, cloud.google.com, developer.hashicorp.com, opentofu.org).
