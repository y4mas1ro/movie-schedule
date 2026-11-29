// lockfile などから「このリポジトリで使っているもの」と版を書き出す（読み取りのみ）。
// 使い方: node scripts/zero-wire/collect-inventory.mjs [出力ディレクトリ=inventory]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cargoDirectDeps,
  dedupePackages,
  directDeps,
  parseCargoLock,
  parseCompatDate,
  parseNpmLock,
  parseVersionsTf,
  parseWorkflow,
} from './lib.mjs';

const outDir = process.argv[2] ?? 'inventory';
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);

const packages = [];
const direct = new Set();
const components = [];

const cargoLock = read('api/Cargo.lock');
if (cargoLock) packages.push(...parseCargoLock(cargoLock).map((p) => ({ ...p, locations: ['api/Cargo.lock'] })));
const cargoToml = read('api/Cargo.toml');
if (cargoToml) cargoDirectDeps(cargoToml).forEach((n) => direct.add(n));

for (const dir of ['api', 'web']) {
  const lock = read(join(dir, 'package-lock.json'));
  if (lock) packages.push(...parseNpmLock(JSON.parse(lock)).map((p) => ({ ...p, locations: [`${dir}/package-lock.json`] })));
  const pkg = read(join(dir, 'package.json'));
  if (pkg) directDeps(JSON.parse(pkg)).forEach((n) => direct.add(n));
}

const tf = read('infra/versions.tf');
if (tf) components.push(...parseVersionsTf(tf));
for (const file of ['.github/workflows/ci.yml', '.github/workflows/zero-wire-check.yml']) {
  const text = read(file);
  if (text) components.push(...parseWorkflow(text, file));
}
for (const file of ['api/wrangler.toml', 'web/wrangler.jsonc']) {
  const text = read(file);
  if (text) components.push(...parseCompatDate(text, file));
}
if (cargoToml) components.push({ name: 'Rust', version: 'stable', note: 'ci.yml / Workers Builds で rustup の stable を使用（ビルド用）' });

const compMap = new Map();
for (const c of components) {
  const key = `${c.name}|${c.version}`;
  const prev = compMap.get(key);
  if (!prev) compMap.set(key, { ...c });
  else if (!prev.note.includes(c.note)) prev.note = `${prev.note}、${c.note}`;
}
components.splice(0, components.length, ...compMap.values());

const uniq = dedupePackages(packages).sort((a, b) => `${a.ecosystem}${a.name}`.localeCompare(`${b.ecosystem}${b.name}`));
const inventory = { components, direct: [...direct].sort(), packages: uniq };

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'inventory.json'), `${JSON.stringify(inventory, null, 2)}\n`);

const directLines = uniq.filter((p) => direct.has(p.name)).map((p) => `- ${p.ecosystem} \`${p.name}@${p.version}\`（${p.locations.join(', ')}）`);
const md = [
  '# 棚卸し',
  '',
  'このアプリは Cloudflare Workers（API: Rust/Wasm、フロント: Astro の静的出力）で動いていて、自前のサーバーは無い。',
  '',
  '## コンポーネント',
  ...components.map((c) => `- ${c.name}: ${c.version}（${c.note}）`),
  '',
  '## 直接依存',
  ...directLines,
  '',
  `ほかに間接依存を含めて ${uniq.length} パッケージ（inventory.json）。`,
  '',
].join('\n');
writeFileSync(join(outDir, 'summary.md'), md);
console.log(`inventory: ${components.length} components, ${uniq.length} packages, ${direct.size} direct deps`);
