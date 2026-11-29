// RSS の記事と棚卸しを照合する。版の比較は OSV (https://osv.dev) に任せる。
// 使い方: node scripts/zero-wire/check-facts.mjs
//   入力: inventory/inventory.json, zero-wire/feed.xml（無ければ RSS 取得失敗扱い）, .github/zero-wire-ack.json
//   出力: facts/facts.json, facts/summary.md, zero-wire/items/<slug>.md（要確認・影響ありの記事本文）
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { applyAcks, classify, itemSlug, parseRss, renderFacts } from './lib.mjs';

const OSV = 'https://api.osv.dev/v1';
const BATCH = 500;

async function osvJson(path, body) {
  const res = await fetch(`${OSV}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'user-agent': 'zero-wire-check (GitHub Actions)' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`OSV ${path} HTTP ${res.status}`);
  return res.json();
}

/** lockfile の全パッケージを OSV に問い合わせ、影響を受ける版の組み合わせを返す */
async function queryOsv(packages) {
  const hits = [];
  const ids = new Set();
  for (let i = 0; i < packages.length; i += BATCH) {
    const chunk = packages.slice(i, i + BATCH);
    const res = await osvJson('/querybatch', {
      queries: chunk.map((p) => ({ package: { ecosystem: p.ecosystem, name: p.name }, version: p.version })),
    });
    res.results.forEach((r, j) => {
      if (r.next_page_token) console.log(`::warning::OSV の結果が複数ページあります（${chunk[j].name}）。先頭ページだけ使います`);
      for (const v of r.vulns ?? []) {
        hits.push({ pkg: chunk[j], id: v.id });
        ids.add(v.id);
      }
    });
  }
  const details = new Map();
  for (const id of ids) details.set(id, await osvJson(`/vulns/${encodeURIComponent(id)}`));
  // 取り下げられた (withdrawn) ものは除く
  return hits.map((h) => ({ pkg: h.pkg, vuln: details.get(h.id) })).filter((h) => !h.vuln.withdrawn);
}

const inventory = JSON.parse(readFileSync('inventory/inventory.json', 'utf8'));
let items = [];
let feedError = null;
if (existsSync('zero-wire/feed.xml')) {
  items = parseRss(readFileSync('zero-wire/feed.xml', 'utf8'));
  if (!items.length) feedError = 'RSS に記事がありません（形式が変わった可能性）';
} else {
  feedError = existsSync('zero-wire/feed-error.txt') ? readFileSync('zero-wire/feed-error.txt', 'utf8').trim() : 'feed.xml がありません';
}

let osvHits = [];
let osvError = null;
try {
  osvHits = await queryOsv(inventory.packages);
} catch (e) {
  osvError = String(e.message ?? e);
}

let acks = [];
const ackErrors = [];
if (existsSync('.github/zero-wire-ack.json')) {
  try {
    acks = JSON.parse(readFileSync('.github/zero-wire-ack.json', 'utf8')).acks ?? [];
    if (!Array.isArray(acks)) throw new Error('acks が配列ではありません');
  } catch (e) {
    acks = [];
    ackErrors.push(`.github/zero-wire-ack.json を読めないので確認記録を使わずに判定します (${e.message})`);
  }
}
const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); // JST
const classified = classify({ items, inventory, osvHits });
const applied = applyAcks(classified.results, inventory, acks, today);
const results = applied.results;
const warnings = [...ackErrors, ...applied.warnings];
const facts = { today, feedError, osvError, warnings, results, findings: classified.findings };

mkdirSync('facts', { recursive: true });
mkdirSync('zero-wire/items', { recursive: true });
writeFileSync('facts/facts.json', `${JSON.stringify(facts, null, 2)}\n`);
writeFileSync('facts/summary.md', renderFacts(facts));
const toReview = results.filter((r) => r.verdict === 'NEEDS_REVIEW' || r.verdict === 'AFFECTED');
writeFileSync(
  'zero-wire/items/index.md',
  `# 評価対象の記事\n\n${toReview.map((r) => `- zero-wire/items/${itemSlug(r.item)}.md … ${r.item.title}`).join('\n') || '（なし）'}\n`,
);
for (const r of toReview) {
  writeFileSync(`zero-wire/items/${itemSlug(r.item)}.md`, `# ${r.item.title}\n\nguid: ${r.item.guid}\nlink: ${r.item.link}\n\n${r.item.text}\n`);
}

for (const w of [feedError, osvError, ...warnings].filter(Boolean)) console.log(`::warning::${w}`);
const counts = Object.groupBy(results, (r) => r.verdict);
console.log(
  `items: ${results.length} (${Object.entries(counts).map(([k, v]) => `${k}=${v.length}`).join(', ') || 'none'}), OSV findings: ${facts.findings.length}`,
);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `needs_review=${results.some((r) => r.verdict === 'NEEDS_REVIEW')}\n`);
}
