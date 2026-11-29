// 機械判定と Claude の report.md から、Issue を作るかを決める。
// 使い方: CLAUDE_RAN=true|false node scripts/zero-wire/decide.mjs
//   出力: decision.json, issue-body.md, GITHUB_OUTPUT に status / fingerprint
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { decide, fingerprint, renderIssue, sanitizeReport } from './lib.mjs';

const facts = JSON.parse(readFileSync('facts/facts.json', 'utf8'));
const raw = existsSync('report.md') ? readFileSync('report.md', 'utf8') : null;
const { text: report, problem: reportProblem } = sanitizeReport(raw);
const claudeRan = process.env.CLAUDE_RAN === 'true' && report !== null;
const decision = decide({ ...facts, report, claudeRan, reportProblem });
const fp = fingerprint(facts);
const runUrl = process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
  : '';

writeFileSync('decision.json', `${JSON.stringify({ ...decision, fingerprint: fp }, null, 2)}\n`);
// サマリーに載せる用（確認済みの report だけ）
if (report) writeFileSync('report-safe.md', report);
writeFileSync('issue-body.md', renderIssue({ decision, facts: readFileSync('facts/summary.md', 'utf8'), report, fp, runUrl }));
console.log(`status: ${decision.status}`);
for (const r of decision.reasons) console.log(`::warning::${r}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `status=${decision.status}\nfingerprint=${fp}\n`);
