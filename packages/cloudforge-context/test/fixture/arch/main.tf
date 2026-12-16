terraform {
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
  }
}

provider "azurerm" {
  features {}
}

resource "azurerm_resource_group" "main" {
  name     = "rg-${var.prefix}"
  location = var.location
}

resource "azurerm_virtual_network" "hub" {
  name                = "vnet-hub"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  address_space       = ["10.0.0.0/16"]
}

resource "azurerm_subnet" "app" {
  name                 = "snet-app"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.hub.name
  address_prefixes     = ["10.0.1.0/24"] # "}" in a comment must not end the block
}

resource "azurerm_storage_account" "logs" {
  name                     = "stlogs${var.prefix}"
  resource_group_name      = azurerm_resource_group.main.name
  location                 = azurerm_resource_group.main.location
  account_tier             = "Standard"
  account_replication_type = "LRS"
  tags = {
    note = "braces { in strings } are fine"
  }
}

resource "azurerm_key_vault_secret" "db" {
  name         = "db-password"
  value        = "hunter2-should-not-leak"
  key_vault_id = "/subscriptions/x/vaults/kv"
}

resource "azurerm_private_endpoint" "logs" {
  name                = "pe-logs"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  subnet_id           = azurerm_subnet.app.id

  private_service_connection {
    name                           = "logs"
    private_connection_resource_id = azurerm_storage_account.logs.id
    is_manual_connection           = false
  }

  depends_on = [azurerm_storage_account.logs]
}

module "spoke" {
  source   = "./modules/net"
  hub_id   = azurerm_virtual_network.hub.id
  location = var.location
}
