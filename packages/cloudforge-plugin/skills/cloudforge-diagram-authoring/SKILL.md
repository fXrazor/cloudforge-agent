---
name: cloudforge-diagram-authoring
description: Author clean, readable CloudForge Visual and Technical diagrams that stay 100% synchronized with Terraform HCL.
---

# Diagram authoring

Author clean, readable CloudForge Visual and Technical diagrams that stay 100% synchronized with Terraform HCL.

## Model real cloud containment via explicit HCL references

Model real cloud containment via explicit HCL references (azurerm_resource_group -> azurerm_virtual_network -> azurerm_subnet; aws_vpc -> aws_subnet; google_compute_network -> google_compute_subnetwork) so CloudForge Studio nests containers and inherits location/resource_group_name automatically.

## Keep one cloud provider per infrastructure container

Keep one cloud provider per infrastructure container — CloudForge Studio enforces single-provider containment rules.

## Use typed resource attribute references

Use typed resource attribute references (e.g. azurerm_subnet.app.id, aws_vpc.main.id) instead of hardcoded names or string literals because Technical Graph builds evidence-backed edges only from real HCL references.

## Avoid circular dependencies

Avoid circular dependencies and attach security resources explicitly (NSG associations, route table associations, security group vpc_id) so Technical Graph troubleshooting findings stay clear.
