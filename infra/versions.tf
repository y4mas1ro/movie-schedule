terraform {
  required_version = ">= 1.6.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.25.0"
    }
  }
}

# API トークンは環境変数 CLOUDFLARE_API_TOKEN で渡す（ファイルには書かない）
provider "cloudflare" {}
