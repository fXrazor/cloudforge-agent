---
name: cloudforge-validation
description: Check an architecture or a change with CloudForge's own rules, and read validate and plan results.
version: 1.0.0
---

# Validation

Check an architecture or a change with CloudForge's own rules, and read validate and plan results.

## Review with the rules

Run cloudforge_review, on one area or block when the task is about that. Its findings are facts; put the highest severity first and name the block, file and line. Your own ideas come after them, marked as suggestions. No finding means saying so.

CloudForge checks every change by itself against what the providers accept: option values, machine sizes, limits, lengths, ARNs and address ranges. When the person set up TFLint, it runs too. A finding that ends in "(TFLint: rule)" is about a value: it does not exist in that cloud, or is out of date. Both lists can be older than the cloud, so when official documentation shows that the value is right, keep it and say so.

CloudForge also runs OpenTofu's or Terraform's own validate on every change, on a temporary copy. A problem that ends in "(OpenTofu)" or "(Terraform)" is what the engine itself says: correct the block it names. `validate` in the answer of a build or an edit says what the check did. When it says "Not checked", give the user the reason it names, once, and never call the design validated.

## See what a change touches

Before changing or removing a block, run cloudforge_impact on it and say what depends on it. If more than one area is affected, make the change in steps.

## Read a result

Start with the first error: later ones often follow from it. Give the block, the cause in plain words and the smallest fix. A valid configuration can still fail in the cloud (quota, permissions, a name that is taken), so never say that something will deploy; say what was checked. A plan is run by the user in CloudForge.
