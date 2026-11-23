// 管理画面のパスコードを ADMIN_PASSCODE_HASH 用の文字列 (sha256$<salt>$<hash>) に変換する。
// 入力は画面に表示しない。結果だけを標準出力に出すので、そのまま secret に流し込める:
//   npm run --silent passcode:hash | npx wrangler secret put ADMIN_PASSCODE_HASH
// 照合側は src/auth.rs (HMAC-SHA256(salt, passcode))。
import { createHmac, randomBytes } from 'node:crypto';

const MIN_LENGTH = 12;
const MAX_BYTES = 256;

function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stderr } = process;
    if (!stdin.isTTY) {
      reject(new Error('端末から実行してください (パスコードを画面に出さずに入力するため)'));
      return;
    }
    stderr.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let input = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stderr.write('\n');
          resolve(input);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') input = [...input].slice(0, -1).join('');
        else input += ch;
      }
    };
    stdin.on('data', onData);
  });
}

try {
  const passcode = await readHidden('パスコード: ');
  if ([...passcode].length < MIN_LENGTH) throw new Error(`${MIN_LENGTH}文字以上にしてください`);
  if (Buffer.byteLength(passcode) > MAX_BYTES) throw new Error(`長すぎます (${MAX_BYTES}バイトまで)`);
  const again = await readHidden('もう一度: ');
  if (again !== passcode) throw new Error('一致しません');
  const salt = randomBytes(16);
  const hash = createHmac('sha256', salt).update(passcode).digest('hex');
  process.stdout.write(`sha256$${salt.toString('hex')}$${hash}\n`);
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
