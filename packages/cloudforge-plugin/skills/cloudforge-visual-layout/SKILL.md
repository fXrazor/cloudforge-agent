---
name: cloudforge-visual-layout
description: Structure multi-file Terraform architectures so CloudForge's Visual canvas, Technical Graph, and focused three-way saves stay clean and fast.
---

# Visual layout

Structure multi-file Terraform architectures so CloudForge's Visual canvas, Technical Graph, and focused three-way saves stay clean and fast.

## Partition non-trivial architectures by responsibility

Partition non-trivial architectures by responsibility (versions.tf, variables.tf, network.tf, security.tf, compute.tf, data.tf, outputs.tf) so CloudForge's file links and focused save diffs stay compact.

## Use descriptive

Use descriptive, stable Terraform labels (hub, spoke_app, private_app) so resource addresses read cleanly in Visual cards, Technical Graph WhyPanel, and Terraform state summaries.

## Include short single-line comments above key blocks explaining

Include short single-line comments above key blocks explaining design intent; CloudForge's focused three-way merge preserves all comments and formatting across canvas edits.
