// Zero Wire チェックの判定ロジック。ファイル・ネットワークに触らない純粋関数だけを置き、lib.test.mjs でテストする。

/** 主要コンポーネント。RSS のタイトル・タグ・概要にこれらの語が出たら「要確認」の候補にする */
export const COMPONENT_KEYWORDS = {
  'Node.js': ['node.js', 'nodejs'],
  Rust: ['rust', 'cargo'],
  Astro: ['astro'],
  Svelte: ['svelte'],
  Vite: ['vite'],
  TypeScript: ['typescript'],
  Wrangler: ['wrangler'],
  'Cloudflare Workers': ['cloudflare workers', 'workerd'],
  'Cloudflare D1': ['cloudflare d1'],
  Terraform: ['terraform'],
  'GitHub Actions': ['github actions'],
  'workers-rs': ['workers-rs', 'worker-rs'],
};

/**
 * キーワードのコンポーネントが、棚卸しのどれの版で表されるか（ack の versions に使う）。
 * ここに無いものは、同じ名前（大文字小文字を無視）のコンポーネント・パッケージを探す
 */
const COMPONENT_SOURCES = {
  'GitHub Actions': { components: (name) => name.startsWith('action ') },
  'Cloudflare Workers': { components: (name) => name === 'Cloudflare Workers' },
  'Cloudflare D1': { components: (name) => name === 'Cloudflare Workers' },
  Terraform: { components: (name) => name === 'Terraform' || name.startsWith('terraform provider ') },
  'workers-rs': { packages: (name) => name === 'worker' },
};

/** 一般的な英単語と同じ名前の直接依存。誤検知が多いので名前一致には使わない（OSV の照合では見る） */
const GENERIC_DEP_NAMES = new Set(['worker', 'hmac', 'serde', 'chrono', 'sha2', 'check']);

// ---------- 棚卸し ----------

/** Cargo.lock から crates.io のパッケージを取り出す */
export function parseCargoLock(text) {
  const out = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const name = block.match(/^name = "([^"]+)"/m)?.[1];
    const version = block.match(/^version = "([^"]+)"/m)?.[1];
    const source = block.match(/^source = "([^"]+)"/m)?.[1] ?? '';
    // source が無いのはこのリポジトリ自身のクレート
    if (name && version && source.includes('crates.io')) out.push({ ecosystem: 'crates.io', name, version });
  }
  return out;
}

/** package-lock.json (lockfileVersion 2/3) から npm パッケージを取り出す */
export function parseNpmLock(json) {
  const out = [];
  for (const [path, info] of Object.entries(json.packages ?? {})) {
    if (!path || !info.version || info.link) continue;
    const name = info.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    out.push({ ecosystem: 'npm', name, version: info.version, dev: Boolean(info.dev) });
  }
  return out;
}

/** package.json の直接依存の名前 */
export function directDeps(pkgJson) {
  return Object.keys({ ...(pkgJson.dependencies ?? {}), ...(pkgJson.devDependencies ?? {}) });
}

/** Cargo.toml の [dependencies] の名前 */
export function cargoDirectDeps(text) {
  const section = text.split(/^\[dependencies\]\s*$/m)[1]?.split(/^\[/m)[0] ?? '';
  return [...section.matchAll(/^([A-Za-z0-9_-]+)\s*=/gm)].map((m) => m[1]);
}

/** versions.tf のプロバイダーと Terraform 本体の指定 */
export function parseVersionsTf(text) {
  const out = [];
  const req = text.match(/required_version\s*=\s*"([^"]+)"/)?.[1];
  if (req) out.push({ name: 'Terraform', version: req, note: 'infra/versions.tf の required_version' });
  for (const m of text.matchAll(/source\s*=\s*"([^"]+)"\s*\n\s*version\s*=\s*"([^"]+)"/g)) {
    out.push({ name: `terraform provider ${m[1]}`, version: m[2], note: 'infra/versions.tf' });
  }
  return out;
}

/** ワークフローで使っている Node.js・Terraform・アクションの版 */
export function parseWorkflow(text, file) {
  const out = [];
  for (const m of text.matchAll(/node-version:\s*['"]?([\w.]+)/g)) {
    out.push({ name: 'Node.js', version: m[1], note: `${file}（CI・ビルド用。本番は Workers ランタイム）` });
  }
  for (const m of text.matchAll(/terraform_version:\s*['"]?([\w.]+)/g)) {
    out.push({ name: 'Terraform', version: m[1], note: `${file}（CI 用）` });
  }
  for (const m of text.matchAll(/uses:\s*([\w.-]+\/[\w.-]+)@([\w.-]+)/g)) {
    out.push({ name: `action ${m[1]}`, version: m[2], note: file });
  }
  return out;
}

/** wrangler 設定の compatibility_date */
export function parseCompatDate(text, file) {
  const d = text.match(/compatibility_date"?\s*[=:]\s*"([\d-]+)"/)?.[1];
  return d ? [{ name: 'Cloudflare Workers', version: `compatibility_date ${d}`, note: `${file}（ランタイム本体は Cloudflare が更新）` }] : [];
}

/** パッケージの重複をまとめる（同じ ecosystem・名前・版は1つに） */
export function dedupePackages(pkgs) {
  const seen = new Map();
  for (const p of pkgs) {
    const key = `${p.ecosystem}|${p.name}|${p.version}`;
    const prev = seen.get(key);
    if (!prev) seen.set(key, { ...p, locations: [...(p.locations ?? [])] });
    else {
      prev.locations = [...new Set([...prev.locations, ...(p.locations ?? [])])];
      prev.dev = prev.dev && p.dev;
    }
  }
  return [...seen.values()];
}

// ---------- RSS ----------

function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function tagText(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  if (!m) return '';
  const cdata = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return cdata ? cdata[1] : decodeEntities(m[1]);
}

/** HTML をざっくりテキストにする（Claude に読ませる用。スクリプト等は捨てる） */
export function htmlToText(html) {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<(br|\/p|\/h\d|\/li|\/pre|\/div)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<h(\d)[^>]*>/gi, (_, n) => `\n${'#'.repeat(Number(n))} `)
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** CVE / GHSA の ID を取り出す */
export function extractIds(text) {
  const ids = new Set();
  for (const m of text.matchAll(/CVE-\d{4}-\d{4,}/gi)) ids.add(m[0].toUpperCase());
  for (const m of text.matchAll(/GHSA(?:-[a-z0-9]{4}){3}/gi)) ids.add(`GHSA${m[0].slice(4).toLowerCase()}`);
  return [...ids].sort();
}

/** Zero Wire の RSS 2.0 をパースする */
export function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const content = tagText(item, 'content:encoded');
    const description = tagText(item, 'description');
    const link = tagText(item, 'link').trim();
    return {
      guid: tagText(item, 'guid').trim() || link,
      title: tagText(item, 'title').trim(),
      link,
      pubDate: tagText(item, 'pubDate').trim(),
      description: htmlToText(description),
      categories: [...item.matchAll(/<category[^>]*>([\s\S]*?)<\/category>/g)].map((m) => decodeEntities(m[1]).trim()),
      ids: extractIds(`${description}\n${content}`),
      text: htmlToText(content),
    };
  });
}

/** 記事の slug（ファイル名用） */
export function itemSlug(item) {
  const base = item.link.split('/').filter(Boolean).pop() || item.guid;
  return base.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80);
}

// ---------- 照合 ----------

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasWord(haystack, word) {
  return new RegExp(`(^|[^a-z0-9])${escapeRe(word.toLowerCase())}($|[^a-z0-9])`).test(haystack);
}

/** RSS 記事のタイトル・タグ・概要に、使っているコンポーネントや直接依存の名前が出るか */
export function matchKeywords(item, inventory) {
  const hay = [item.title, item.description, ...item.categories].join('\n').toLowerCase();
  const hits = new Set();
  for (const [component, words] of Object.entries(COMPONENT_KEYWORDS)) {
    if (words.some((w) => hasWord(hay, w))) hits.add(component);
  }
  for (const name of inventory.direct ?? []) {
    // 短い名前や一般的な単語と同じ名前は誤検知が多いので除く
    if (name.length >= 4 && !GENERIC_DEP_NAMES.has(name) && hasWord(hay, name)) hits.add(name);
  }
  return [...hits].sort();
}

/** OSV の affected から、そのパッケージの修正版を取り出す */
export function fixedVersions(vuln, pkg) {
  const out = new Set();
  for (const a of vuln.affected ?? []) {
    if (a.package?.ecosystem !== pkg.ecosystem || a.package?.name !== pkg.name) continue;
    for (const r of a.ranges ?? []) for (const e of r.events ?? []) if (e.fixed) out.add(e.fixed);
  }
  return [...out];
}

/**
 * 判定の本体。
 * - osvHits: [{ pkg, vuln }] … OSV が「この版は影響を受ける」と返した組み合わせ（版比較は OSV がやる）
 * - RSS 記事の CVE/GHSA がそこに含まれれば「影響あり」、含まれず名前だけ当たれば「要確認」、どちらも無ければ「該当なし」
 */
export function classify({ items, inventory, osvHits }) {
  const findings = osvHits.map(({ pkg, vuln }) => ({
    id: vuln.id,
    aliases: vuln.aliases ?? [],
    summary: vuln.summary ?? '',
    package: pkg.name,
    ecosystem: pkg.ecosystem,
    version: pkg.version,
    dev: Boolean(pkg.dev),
    locations: pkg.locations ?? [],
    fixed: fixedVersions(vuln, pkg),
  }));
  const results = items.map((item) => {
    const affected = findings.filter((f) => [f.id, ...f.aliases].some((id) => item.ids.includes(id)));
    if (affected.length) return { item, verdict: 'AFFECTED', affected, keywords: [] };
    const keywords = matchKeywords(item, inventory);
    if (!keywords.length) return { item, verdict: 'NOT_RELEVANT', affected: [], keywords };
    return { item, verdict: 'NEEDS_REVIEW', affected: [], keywords, ackVersions: componentVersions(inventory, keywords) };
  });
  return { results, findings };
}

// ---------- 確認記録（ack） ----------

const DAY = 24 * 60 * 60 * 1000;
export const MAX_ACK_DAYS = 90;

/**
 * 今の版を表す文字列（ack の versions と比べる）。
 * 棚卸しに版を表すものが無いキーワードは `名前@-` にする（版が変わったかは判定できないが、期限付きで打ち消せる）
 */
export function componentVersions(inventory, keywords) {
  const out = [];
  for (const k of keywords) {
    const lower = k.toLowerCase();
    const src = COMPONENT_SOURCES[k] ?? {
      components: (name) => name.toLowerCase() === lower,
      packages: (name) => name.toLowerCase() === lower,
    };
    const found = [];
    if (src.components) for (const c of inventory.components ?? []) if (src.components(c.name)) found.push(`${c.name}@${c.version}`);
    if (src.packages) for (const p of inventory.packages ?? []) if (src.packages(p.name)) found.push(`${p.name}@${p.version}`);
    out.push(...(found.length ? found : [`${k}@-`]));
  }
  return [...new Set(out)].sort();
}

/** YYYY-MM-DD の実在する日付か */
function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/**
 * 「要確認」だけを、期限と版つきの確認記録で打ち消す。
 * ack: { guid, versions: ["svelte@5.59.1", ...], until: "YYYY-MM-DD", reason }
 * - 期限切れ・期限が今日から90日より先・版が変わった ack は無効（無効なものは warnings に出す）
 * - 「影響あり」は打ち消さない
 */
export function applyAcks(results, inventory, acks, today) {
  const warnings = [];
  const t = Date.parse(`${today}T00:00:00Z`);
  const out = results.map((r) => {
    const ack = acks.find((a) => a.guid === r.item.guid);
    if (!ack) return r;
    if (r.verdict !== 'NEEDS_REVIEW') {
      if (r.verdict === 'AFFECTED') warnings.push(`${r.item.guid}: 「影響あり」は確認記録では打ち消せません`);
      return r;
    }
    const until = isValidDate(ack.until) ? Date.parse(`${ack.until}T00:00:00Z`) : NaN;
    if (Number.isNaN(until) || until < t) {
      warnings.push(`${r.item.guid}: 確認記録の期限 (${ack.until}) が切れています`);
      return r;
    }
    if (until - t > MAX_ACK_DAYS * DAY) {
      warnings.push(`${r.item.guid}: 確認記録の期限は今日から${MAX_ACK_DAYS}日以内にしてください`);
      return r;
    }
    const now = componentVersions(inventory, r.keywords);
    const acked = [...(ack.versions ?? [])].sort();
    if (now.join(',') !== acked.join(',')) {
      warnings.push(`${r.item.guid}: 版が確認時から変わったので再確認が必要です（今: ${now.join(', ')}）`);
      return r;
    }
    return { ...r, verdict: 'ACKED', ack };
  });
  return { results: out, warnings };
}

// ---------- 最終判定 ----------

/** report.md 冒頭の STATUS 行。OK / ACTION_REQUIRED 以外（無い・壊れている）は null */
export function parseReportStatus(report) {
  const line = (report ?? '').split('\n').find((l) => l.trim() !== '');
  const m = line?.trim().match(/^STATUS:\s*(OK|ACTION_REQUIRED)\s*$/);
  return m ? m[1] : null;
}

/**
 * Issue を作るかどうか。
 * - 機械判定で「影響あり」か、OSV で未修正の脆弱性があれば、Claude の判定に関係なく ACTION_REQUIRED
 * - OSV に問い合わせできなかったら ACTION_REQUIRED（機械判定ができていないため）
 * - 「要確認」が残っていれば、Claude が STATUS: OK と答えたときだけ OK。Claude が動かなかった・答えが壊れていたら ACTION_REQUIRED
 */
export function decide({ results, findings, osvError, report, claudeRan, reportProblem = null }) {
  const reasons = [];
  if (reportProblem) reasons.push(reportProblem);
  const affected = results.filter((r) => r.verdict === 'AFFECTED');
  if (affected.length) reasons.push(`Zero Wire の記事 ${affected.length} 件が、使っている版に影響します`);
  if (findings.length) reasons.push(`OSV で未修正の脆弱性が ${findings.length} 件あります`);
  if (osvError) reasons.push(`OSV に問い合わせできず、版の照合ができていません (${osvError})`);
  const review = results.filter((r) => r.verdict === 'NEEDS_REVIEW');
  let claudeStatus = null;
  if (review.length) {
    claudeStatus = claudeRan ? parseReportStatus(report) : null;
    if (claudeStatus !== 'OK') {
      if (!claudeRan) reasons.push(`要確認の記事が ${review.length} 件あります（Claude の評価は動いていません）`);
      else if (claudeStatus === null) reasons.push(`要確認の記事が ${review.length} 件あり、Claude の report.md の STATUS が読めませんでした`);
      else reasons.push(`要確認の記事が ${review.length} 件あり、Claude が対応が必要と判定しました`);
    }
  }
  return { status: reasons.length ? 'ACTION_REQUIRED' : 'OK', reasons, claudeStatus };
}

export const MAX_REPORT_CHARS = 20_000;
const SECRET_RE = /(sk-ant-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

/**
 * Claude の report.md を Issue やサマリーに載せる前の確認。
 * トークンらしい文字列があれば本文は載せない（RSS 経由のプロンプトインジェクションで秘密を書かせる攻撃への備え）
 */
export function sanitizeReport(report) {
  if (report == null) return { text: null, problem: null };
  if (SECRET_RE.test(report)) return { text: null, problem: 'report.md にトークンらしい文字列があったため、本文を載せていません' };
  if (report.length > MAX_REPORT_CHARS) return { text: `${report.slice(0, MAX_REPORT_CHARS)}\n\n…（長いので省略）`, problem: null };
  return { text: report, problem: null };
}

/** 外から来た文字列を Issue に載せるとき、メンションと HTML タグを無効にする */
export function neutralize(text) {
  // メンションになる位置（行頭か、英数字・記号の直後でない）の @ だけ。svelte@5.59.1 や guid の @ は変えない
  return text.replace(/(^|[^A-Za-z0-9_.\/`-])@(?=[A-Za-z0-9])/gm, '$1@\u200b').replace(/</g, '&lt;');
}

/** 同じ内容で毎日コメントしないための指紋 */
export function fingerprint({ results, findings, osvError }) {
  const parts = [
    ...results.filter((r) => r.verdict === 'AFFECTED' || r.verdict === 'NEEDS_REVIEW').map((r) => `${r.verdict}:${r.item.guid}`),
    ...findings.map((f) => `OSV:${f.id}:${f.ecosystem}:${f.package}@${f.version}`),
    osvError ? 'OSV_ERROR' : '',
  ]
    .filter(Boolean)
    .sort();
  let h = 0x811c9dc5;
  for (const ch of parts.join('\n')) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ---------- 出力 ----------

const VERDICT_LABEL = {
  AFFECTED: '影響あり',
  NEEDS_REVIEW: '要確認',
  ACKED: '確認済み（ack）',
  NOT_RELEVANT: '該当なし',
};

/** Claude にも人にも読ませる照合結果のまとめ */
export function renderFacts({ results, findings, osvError, feedError, warnings = [] }) {
  const lines = ['# Zero Wire 照合結果（機械判定）', ''];
  if (feedError) lines.push(`> ⚠️ RSS を取得できませんでした: ${feedError}`, '');
  if (osvError) lines.push(`> ⚠️ OSV に問い合わせできませんでした: ${osvError}`, '');
  for (const w of warnings) lines.push(`> ⚠️ ${w}`);
  if (warnings.length) lines.push('');
  lines.push('## Zero Wire の記事', '');
  if (!results.length) lines.push('（記事なし）');
  for (const r of results) {
    lines.push(`### [${VERDICT_LABEL[r.verdict]}] ${r.item.title}`);
    lines.push(`- guid: \`${r.item.guid}\``, `- link: ${r.item.link}`, `- 公開: ${r.item.pubDate}`);
    if (r.item.ids.length) lines.push(`- ID: ${r.item.ids.join(', ')}`);
    if (r.item.categories.length) lines.push(`- タグ: ${r.item.categories.join(', ')}`);
    if (r.keywords.length) lines.push(`- 名前が一致したもの: ${r.keywords.join(', ')}`);
    if (r.verdict === 'NEEDS_REVIEW' && r.ackVersions) {
      lines.push(`- 確認記録に書く値: \`{"guid": ${JSON.stringify(r.item.guid)}, "versions": ${JSON.stringify(r.ackVersions)}}\``);
    }
    for (const f of r.affected) lines.push(`- 影響: ${f.ecosystem} ${f.package}@${f.version}（修正版: ${f.fixed.join(', ') || '不明'}）`);
    if (r.ack) lines.push(`- 確認記録: ${r.ack.reason ?? ''}（${r.ack.until} まで）`);
    lines.push('');
  }
  lines.push('## OSV で見つかった未修正の脆弱性（lockfile の全パッケージ）', '');
  if (!findings.length) lines.push(osvError ? '（照合できていません）' : '（なし）');
  for (const f of findings) {
    lines.push(
      `- **${f.id}**${f.aliases.length ? `（${f.aliases.join(', ')}）` : ''}: ${f.ecosystem} \`${f.package}@${f.version}\`${f.dev ? '（開発用）' : ''} → 修正版 ${f.fixed.join(', ') || '不明'}。${f.summary}`,
    );
  }
  return `${lines.join('\n').trim()}\n`;
}

export const MAX_ISSUE_CHARS = 60_000;

/** Issue 本文・コメント */
export function renderIssue({ decision, facts, report, fp, runUrl }) {
  const lines = [
    `<!-- zero-wire-fingerprint: ${fp} -->`,
    '## Zero Wire チェックで対応が必要なものがあります',
    '',
    ...decision.reasons.map((r) => `- ${r}`),
    '',
    runUrl ? `実行ログ: ${runUrl}` : '',
    '',
    '<details><summary>機械判定の結果</summary>',
    '',
    neutralize(facts),
    '</details>',
  ];
  if (report) lines.push('', '<details><summary>Claude の評価 (report.md)</summary>', '', neutralize(report), '</details>');
  lines.push(
    '',
    '「要確認」を確認して問題なければ、`.github/zero-wire-ack.json` に guid・今の版・期限（90日以内）を書くと次回から打ち消されます。「影響あり」は依存を更新して解消してください（Renovate の security PR があればそれをマージ）。',
  );
  const body = lines.join('\n').trim();
  // GitHub の本文の上限 (65536 文字) を超えないように切り詰める
  return body.length > MAX_ISSUE_CHARS ? `${body.slice(0, MAX_ISSUE_CHARS)}\n\n…（長いので省略。全文は実行ログのサマリーを見てください）\n` : `${body}\n`;
}
