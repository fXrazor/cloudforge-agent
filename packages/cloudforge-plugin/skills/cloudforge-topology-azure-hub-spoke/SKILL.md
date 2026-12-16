---
name: cloudforge-topology-azure-hub-spoke
description: Build Azure Hub-and-Spoke and Landing Zone topologies fast so Technical Graph recognizes the azure-hub-spoke pattern immediately.
---

# Topology azure hub spoke

Build Azure Hub-and-Spoke and Landing Zone topologies fast so Technical Graph recognizes the azure-hub-spoke pattern immediately.

## Start with azurerm_resource_group as the parent container

Start with azurerm_resource_group as the parent container and wire location and resource_group_name on every VNet, NSG, and workload from it.

## Allocate disjoint RFC 1918 supernets

Allocate disjoint RFC 1918 supernets (hub 10.0.0.0/16, spoke_app 10.1.0.0/16, spoke_data 10.2.0.0/16) with non-overlapping /24 subnets so CIDR diagnostics pass with zero warnings.

## Wire bidirectional azurerm_virtual_network_peering blocks using virtual_network_name

Wire bidirectional azurerm_virtual_network_peering blocks using virtual_network_name and remote_virtual_network_id so Technical Graph detects the hub-spoke topology from HCL evidence.

## Attach azurerm_network_security_group blocks to subnets via explicit azurerm_subnet_network_security_group_association

Attach azurerm_network_security_group blocks to subnets via explicit azurerm_subnet_network_security_group_association resources.
