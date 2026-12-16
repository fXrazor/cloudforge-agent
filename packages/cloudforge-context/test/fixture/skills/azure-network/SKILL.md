---
name: azure-network
description: Azure hub and spoke networking with Terraform.
---

# Azure networking

Guidance for hub and spoke virtual networks.

## Subnets

Give every azurerm_subnet its own address range inside the azurerm_virtual_network address space. Do not overlap ranges between hub and spoke.

## Private endpoints

Put azurerm_private_endpoint resources in a dedicated subnet and disable public network access on the target service.

## Peering

Peer the hub and each spoke both ways with azurerm_virtual_network_peering. Allow gateway transit only from the hub.
