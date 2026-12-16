variable "hub_id" {
  type = string
}

variable "location" {
  type = string
}

resource "azurerm_virtual_network" "spoke" {
  name          = "vnet-spoke"
  location      = var.location
  address_space = ["10.1.0.0/16"]
  description   = <<-EOT
    Spoke network } with a brace in a heredoc
  EOT
}
