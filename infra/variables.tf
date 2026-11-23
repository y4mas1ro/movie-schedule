variable "account_id" {
  description = "Cloudflare のアカウント ID（ダッシュボード右側の Account ID）"
  type        = string
}

variable "d1_database_name" {
  description = "D1 データベース名。api/wrangler.toml の database_name と一致させる"
  type        = string
  default     = "movie-schedule"
}

variable "api_worker_name" {
  description = "API の Worker 名。api/wrangler.toml の name と一致させる"
  type        = string
  default     = "movie-schedule-api"
}

variable "front_worker_name" {
  description = "フロントの Worker 名。web/wrangler.jsonc の name と一致させる"
  type        = string
  default     = "movie-schedule-front"
}
