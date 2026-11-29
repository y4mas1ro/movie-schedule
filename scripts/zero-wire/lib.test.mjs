import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyAcks,
  cargoDirectDeps,
  classify,
  decide,
  extractIds,
  fingerprint,
  matchKeywords,
  parseCargoLock,
  parseCompatDate,
  parseNpmLock,
  parseReportStatus,
  parseRss,
  parseVersionsTf,
  parseWorkflow,
  componentVersions,
  neutralize,
  renderIssue,
  sanitizeReport,
} from './lib.mjs';

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
<title>Zero Wire | Cloudflare Radar</title>
<item>
<title>phpAfterShell and six other PHP critical flaws</title>
<link>https://radar.cloudflare.com/zero-wire/php-shell</link>
<guid isPermaLink="false">php-shell@2026-11-19</guid>
<pubDate>Thu, 19 Nov 2026 00:00:00 GMT</pubDate>
<dc:creator>Cloudforce One</dc:creator>
<description>Prioritize patching. Upgrade to PHP 8.4.28.</description>
<content:encoded><![CDATA[<p><strong>Prioritize patching</strong></p><h2>Details</h2><p>See CVE-2026-126714 and GHSA-abcd-efgh-jkmp.</p>]]></content:encoded>
<category domain="https://radar.cloudflare.com/zero-wire/tag/php">PHP</category>
<category domain="https://radar.cloudflare.com/zero-wire/tag/runtime">Runtime</category>
</item>
<item>
<title>Svelte SSR XSS &amp; friends</title>
<link>https://radar.cloudflare.com/zero-wire/svelte-xss</link>
<guid isPermaLink="false">svelte-xss@2026-11-20</guid>
<pubDate>Fri, 20 Nov 2026 00:00:00 GMT</pubDate>
<description>Update affected systems.</description>
<content:encoded><![CDATA[<h2>Affected deployments</h2><ul><li>svelte before 5.60.0 (cve-2026-200001)</li></ul>]]></content:encoded>
<category domain="https://radar.cloudflare.com/zero-wire/tag/svelte">Svelte</category>
</item>
<item>
<title>Vite dev server file read</title>
<link>https://radar.cloudflare.com/zero-wire/vite-read</link>
<guid isPermaLink="false">vite-read@2026-11-21</guid>
<pubDate>Sat, 21 Nov 2026 00:00:00 GMT</pubDate>
<description>Prioritize patching.</description>
<content:encoded><![CDATA[<p>CVE-2026-300003</p>]]></content:encoded>
<category>JavaScript</category>
</item>
</channel>
</rss>`;

const inventory = {
  components: [
    { name: 'Node.js', version: '22', note: 'ci' },
    { name: 'Cloudflare Workers', version: 'compatibility_date 2026-11-01', note: 'wrangler' },
  ],
  direct: ['astro', 'svelte', 'serde', 'worker', 'wrangler'],
  packages: [
    { ecosystem: 'npm', name: 'svelte', version: '5.59.1', dev: false, locations: ['web/package-lock.json'] },
    { ecosystem: 'npm', name: 'vite', version: '7.0.0', dev: false, locations: ['web/package-lock.json'] },
    { ecosystem: 'crates.io', name: 'serde', version: '1.0.229', locations: ['api/Cargo.lock'] },
  ],
};

const viteVuln = {
  id: 'GHSA-xxxx-yyyy-zzzz',
  aliases: ['CVE-2026-300003'],
  summary: 'Vite file read',
  affected: [{ package: { ecosystem: 'npm', name: 'vite' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '7.0.5' }] }] }],
};

test('parseRss: タイトル・guid・タグ・CVE/GHSA ID・本文を取り出す', () => {
  const items = parseRss(RSS);
  assert.equal(items.length, 3);
  assert.equal(items[0].guid, 'php-shell@2026-11-19');
  assert.deepEqual(items[0].categories, ['PHP', 'Runtime']);
  assert.deepEqual(items[0].ids, ['CVE-2026-126714', 'GHSA-abcd-efgh-jkmp']);
  assert.match(items[0].text, /## Details/);
  assert.equal(items[1].title, 'Svelte SSR XSS & friends');
  assert.deepEqual(items[1].ids, ['CVE-2026-200001']);
  assert.match(items[1].text, /- svelte before 5\.60\.0/);
});

test('extractIds: 大文字小文字をそろえ重複を除く', () => {
  assert.deepEqual(extractIds('cve-2026-1234 CVE-2026-1234 GHSA-ABCD-EFGH-JKMP'), ['CVE-2026-1234', 'GHSA-abcd-efgh-jkmp']);
});

test('parseCargoLock: crates.io のものだけ', () => {
  const lock = `version = 4

[[package]]
name = "serde"
version = "1.0.229"
source = "registry+https://github.com/rust-lang/crates.io-index"

[[package]]
name = "movie-schedule-api"
version = "0.1.0"
`;
  assert.deepEqual(parseCargoLock(lock), [{ ecosystem: 'crates.io', name: 'serde', version: '1.0.229' }]);
});

test('parseNpmLock: ルートとリンクを除き、ネストした node_modules の名前を取る', () => {
  const lock = {
    packages: {
      '': { name: 'web', version: '0.0.0' },
      'node_modules/astro': { version: '7.4.13' },
      'node_modules/astro/node_modules/vite': { version: '7.0.0', dev: true },
      'node_modules/local': { link: true, version: '1.0.0' },
    },
  };
  assert.deepEqual(parseNpmLock(lock), [
    { ecosystem: 'npm', name: 'astro', version: '7.4.13', dev: false },
    { ecosystem: 'npm', name: 'vite', version: '7.0.0', dev: true },
  ]);
});

test('Cargo.toml / versions.tf / workflow / wrangler 設定の読み取り', () => {
  assert.deepEqual(cargoDirectDeps('[package]\nname = "x"\n\n[dependencies]\nworker = { version = "0.9" }\nserde = "1"\n\n[profile.release]\nlto = true\n'), [
    'worker',
    'serde',
  ]);
  const tf = parseVersionsTf('required_version = ">= 1.6.0"\n cloudflare = {\n source  = "cloudflare/cloudflare"\n version = "5.25.0"\n }');
  assert.deepEqual(tf.map((c) => `${c.name}@${c.version}`), ['Terraform@>= 1.6.0', 'terraform provider cloudflare/cloudflare@5.25.0']);
  const wf = parseWorkflow('- uses: actions/checkout@v4\n  with:\n    node-version: 22\n', 'ci.yml');
  assert.deepEqual(wf.map((c) => `${c.name}@${c.version}`), ['Node.js@22', 'action actions/checkout@v4']);
  assert.equal(parseCompatDate('compatibility_date = "2026-11-01"', 'a')[0].version, 'compatibility_date 2026-11-01');
  assert.equal(parseCompatDate('"compatibility_date": "2026-11-01",', 'b')[0].version, 'compatibility_date 2026-11-01');
});

test('matchKeywords: タイトル・タグの単語として一致したものだけ', () => {
  const [php, svelte] = parseRss(RSS);
  assert.deepEqual(matchKeywords(php, inventory), []);
  assert.deepEqual(matchKeywords(svelte, inventory), ['Svelte', 'svelte']);
  // "asteroid" は astro に一致しない
  assert.deepEqual(matchKeywords({ title: 'asteroid', description: '', categories: [] }, inventory), []);
});

test('classify: OSV の結果と ID が重なれば影響あり、名前だけなら要確認、どちらも無ければ該当なし', () => {
  const items = parseRss(RSS);
  const { results, findings } = classify({ items, inventory, osvHits: [{ pkg: inventory.packages[1], vuln: viteVuln }] });
  assert.deepEqual(
    results.map((r) => r.verdict),
    ['NOT_RELEVANT', 'NEEDS_REVIEW', 'AFFECTED'],
  );
  assert.equal(results[2].affected[0].package, 'vite');
  assert.deepEqual(results[2].affected[0].fixed, ['7.0.5']);
  assert.equal(findings.length, 1);
});

test('applyAcks: 期限内・版が同じ ack だけ要確認を打ち消す', () => {
  const items = parseRss(RSS);
  const { results } = classify({ items, inventory, osvHits: [{ pkg: inventory.packages[1], vuln: viteVuln }] });
  const ok = { guid: 'svelte-xss@2026-11-20', versions: ['svelte@5.59.1'], until: '2026-12-31', reason: 'SSR を使っていない' };

  let r = applyAcks(results, inventory, [ok], '2026-11-29');
  assert.equal(r.results[1].verdict, 'ACKED');
  assert.deepEqual(r.warnings, []);

  r = applyAcks(results, inventory, [{ ...ok, until: '2026-11-28' }], '2026-11-29');
  assert.equal(r.results[1].verdict, 'NEEDS_REVIEW');
  assert.match(r.warnings[0], /期限/);

  r = applyAcks(results, inventory, [{ ...ok, until: '2027-06-01' }], '2026-11-29');
  assert.equal(r.results[1].verdict, 'NEEDS_REVIEW');
  assert.match(r.warnings[0], /90日以内/);

  r = applyAcks(results, inventory, [{ ...ok, versions: ['svelte@5.50.0'] }], '2026-11-29');
  assert.equal(r.results[1].verdict, 'NEEDS_REVIEW');
  assert.match(r.warnings[0], /版が確認時から変わった/);

  // 影響ありは打ち消せない
  r = applyAcks(results, inventory, [{ guid: 'vite-read@2026-11-21', versions: ['vite@7.0.0'], until: '2026-12-01' }], '2026-11-29');
  assert.equal(r.results[2].verdict, 'AFFECTED');
  assert.match(r.warnings[0], /打ち消せません/);
});

test('parseReportStatus: 先頭行が OK / ACTION_REQUIRED のときだけ', () => {
  assert.equal(parseReportStatus('\nSTATUS: OK\n\n...'), 'OK');
  assert.equal(parseReportStatus('STATUS: ACTION_REQUIRED'), 'ACTION_REQUIRED');
  assert.equal(parseReportStatus('STATUS: MAYBE'), null);
  assert.equal(parseReportStatus('メモ\nSTATUS: OK'), null);
  assert.equal(parseReportStatus(null), null);
});

test('decide: 機械判定の結果が優先され、Claude が動かない・壊れたときは対応が必要側に倒す', () => {
  const review = { verdict: 'NEEDS_REVIEW', item: { guid: 'a' } };
  const none = { verdict: 'NOT_RELEVANT', item: { guid: 'b' } };
  const base = { findings: [], osvError: null };

  assert.equal(decide({ ...base, results: [none], report: null, claudeRan: false }).status, 'OK');
  assert.equal(decide({ ...base, results: [review], report: 'STATUS: OK', claudeRan: true }).status, 'OK');
  assert.equal(decide({ ...base, results: [review], report: 'STATUS: ACTION_REQUIRED', claudeRan: true }).status, 'ACTION_REQUIRED');
  assert.equal(decide({ ...base, results: [review], report: 'なんとなく大丈夫', claudeRan: true }).status, 'ACTION_REQUIRED');
  assert.equal(decide({ ...base, results: [review], report: null, claudeRan: false }).status, 'ACTION_REQUIRED');
  // 影響あり・OSV の未修正・OSV エラーは Claude が OK でも ACTION_REQUIRED
  assert.equal(decide({ ...base, results: [{ verdict: 'AFFECTED', item: { guid: 'c' } }], report: 'STATUS: OK', claudeRan: true }).status, 'ACTION_REQUIRED');
  assert.equal(decide({ results: [none], findings: [{ id: 'X' }], osvError: null, report: 'STATUS: OK', claudeRan: true }).status, 'ACTION_REQUIRED');
  assert.equal(decide({ results: [none], findings: [], osvError: 'HTTP 500', report: null, claudeRan: false }).status, 'ACTION_REQUIRED');
});

test('fingerprint: 中身が同じなら同じ、変われば変わる', () => {
  const a = { results: [{ verdict: 'NEEDS_REVIEW', item: { guid: 'x' } }], findings: [], osvError: null };
  const b = { results: [{ verdict: 'NEEDS_REVIEW', item: { guid: 'x' } }, { verdict: 'NOT_RELEVANT', item: { guid: 'y' } }], findings: [], osvError: null };
  const c = { results: [{ verdict: 'NEEDS_REVIEW', item: { guid: 'z' } }], findings: [], osvError: null };
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint(c));
});

test('matchKeywords: 一般的な単語と同じ名前の依存（worker, hmac）は名前一致に使わない', () => {
  const item = { title: 'nginx worker process HMAC bypass', description: '', categories: [] };
  assert.deepEqual(matchKeywords(item, { ...inventory, direct: ['worker', 'hmac'] }), []);
  assert.deepEqual(matchKeywords({ title: 'workers-rs panic', description: '', categories: [] }, inventory), ['workers-rs']);
});

test('componentVersions: 版の出どころを対応付け、無ければ 名前@- にする', () => {
  const inv = {
    components: [
      { name: 'action actions/checkout', version: 'v4' },
      { name: 'Cloudflare Workers', version: 'compatibility_date 2026-11-01' },
      { name: 'Node.js', version: '22' },
    ],
    packages: [
      { ecosystem: 'crates.io', name: 'worker', version: '0.9.0' },
      { ecosystem: 'npm', name: 'svelte', version: '5.59.1' },
    ],
  };
  assert.deepEqual(componentVersions(inv, ['GitHub Actions']), ['action actions/checkout@v4']);
  assert.deepEqual(componentVersions(inv, ['Cloudflare D1']), ['Cloudflare Workers@compatibility_date 2026-11-01']);
  assert.deepEqual(componentVersions(inv, ['workers-rs']), ['worker@0.9.0']);
  assert.deepEqual(componentVersions(inv, ['Svelte', 'Node.js']), ['Node.js@22', 'svelte@5.59.1']);
  assert.deepEqual(componentVersions(inv, ['Vite']), ['Vite@-']);
});

test('applyAcks: 版を表すものが無いキーワードも 名前@- で打ち消せる・存在しない日付は無効', () => {
  const item = { guid: 'gha@1', title: 'tj-actions compromise in GitHub Actions', description: '', categories: [], ids: [] };
  const { results } = classify({ items: [item], inventory: { components: [], direct: [], packages: [] }, osvHits: [] });
  assert.deepEqual(results[0].keywords, ['GitHub Actions']);
  const ack = { guid: 'gha@1', versions: ['GitHub Actions@-'], until: '2026-12-31' };
  assert.equal(applyAcks(results, { components: [], packages: [] }, [ack], '2026-11-29').results[0].verdict, 'ACKED');
  const bad = applyAcks(results, { components: [], packages: [] }, [{ ...ack, until: '2026-02-30' }], '2026-01-29');
  assert.equal(bad.results[0].verdict, 'NEEDS_REVIEW');
});

test('sanitizeReport: トークンらしい文字列があれば本文を捨て、長すぎれば切る', () => {
  assert.equal(sanitizeReport(null).text, null);
  assert.equal(sanitizeReport('STATUS: OK').text, 'STATUS: OK');
  const leaked = sanitizeReport('STATUS: OK\nghs_' + 'a'.repeat(36));
  assert.equal(leaked.text, null);
  assert.match(leaked.problem, /トークン/);
  assert.equal(sanitizeReport('sk-ant-oat01-abcdefghijklmnop').text, null);
  assert.ok(sanitizeReport('x'.repeat(30_000)).text.length < 21_000);
  // 問題があれば Claude が OK でも ACTION_REQUIRED
  const d = decide({ results: [], findings: [], osvError: null, report: null, claudeRan: false, reportProblem: leaked.problem });
  assert.equal(d.status, 'ACTION_REQUIRED');
});

test('renderIssue: メンションとタグを無効にし、長すぎる本文は切る', () => {
  assert.equal(neutralize('@octocat </details>'), '@\u200boctocat &lt;/details>');
  assert.equal(neutralize('cc @octocat'), 'cc @\u200boctocat');
  // 版や guid の @ は変えない（確認記録にコピーできるように）
  assert.equal(neutralize('今: svelte@5.59.1, action actions/checkout@v4, `svelte-xss@2026-11-20`'), '今: svelte@5.59.1, action actions/checkout@v4, `svelte-xss@2026-11-20`');
  const decision = { reasons: ['x'] };
  const body = renderIssue({ decision, facts: '@someone', report: '<img src=x>', fp: 'abc', runUrl: '' });
  assert.match(body, /zero-wire-fingerprint: abc/);
  assert.ok(!body.includes('@someone'));
  assert.ok(!body.includes('<img'));
  assert.ok(renderIssue({ decision, facts: 'y'.repeat(70_000), report: null, fp: 'a', runUrl: '' }).length < 61_000);
});

test('renderFacts: 要確認の記事に確認記録に書く値を JSON で出す', async () => {
  const { renderFacts } = await import('./lib.mjs');
  const { results, findings } = classify({ items: parseRss(RSS), inventory, osvHits: [] });
  assert.deepEqual(results[1].ackVersions, ['svelte@5.59.1']);
  const md = renderFacts({ results, findings, osvError: null, feedError: null });
  assert.ok(md.includes('`{"guid": "svelte-xss@2026-11-20", "versions": ["svelte@5.59.1"]}`'));
  assert.ok(neutralize(md).includes('"svelte-xss@2026-11-20"'));
});
