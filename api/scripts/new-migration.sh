#!/bin/sh
# D1 マイグレーションファイルを UTC の日時 ID 付きで作る
#   npm run db:new -- add_tags  →  migrations/20261123010203_add_tags.sql
set -e
name="$1"
if [ -z "$name" ]; then
  echo "usage: npm run db:new -- <説明 (英小文字と _ )>" >&2
  exit 1
fi
case "$name" in
  *[!a-z0-9_]*) echo "説明は英小文字・数字・_ だけにしてください: $name" >&2; exit 1 ;;
esac
dir="$(dirname "$0")/../migrations"
file="$dir/$(date -u +%Y%m%d%H%M%S)_${name}.sql"
if [ -e "$file" ]; then
  echo "既にあります: $file" >&2
  exit 1
fi
printf -- '-- Migration: %s\n' "$name" > "$file"
echo "$file"
