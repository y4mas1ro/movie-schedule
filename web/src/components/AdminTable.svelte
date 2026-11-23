<script lang="ts">
  import {
    checkSession,
    fetchMovies,
    loadSession,
    login,
    saveNote,
    statusLabel,
    storeSession,
    UnauthorizedError,
    UNCATEGORIZED_LABEL,
    type Movie,
    type Session,
  } from '../lib/api';

  const MAX_MEMO = 2000;

  interface Draft {
    interested: boolean;
    watched: boolean;
    memo: string;
    saving: boolean;
    message: string | null;
    failed: boolean;
  }

  let movies = $state<Movie[]>([]);
  let drafts = $state<Record<number, Draft>>({});
  let today = $state('');
  let error = $state<string | null>(null);
  let loading = $state(false);
  let session = $state<Session | null>(loadSession());
  let checking = $state(session !== null);
  let passcode = $state('');
  let loggingIn = $state(false);
  let loginMessage = $state<string | null>(null);

  // 保存済みのトークンがサーバー側でも有効か確かめる (パスコード変更で無効になる)
  if (session) {
    checkSession(session.token)
      .then((ok) => {
        if (ok) load();
        else logout('ログインの有効期限が切れました。もう一度ログインしてください');
      })
      .catch((e) => { error = String(e); })
      .finally(() => { checking = false; });
  }

  function load() {
    loading = true;
    error = null;
    // 管理画面は上映終了分も含めて確認する (削除は後続Issue)
    fetchMovies({ status: 'all', includeExpired: true })
      .then((r) => {
        movies = r.movies;
        today = r.today;
        drafts = Object.fromEntries(
          r.movies.map((m) => [
            m.id,
            {
              interested: m.note?.interested ?? false,
              watched: m.note?.watched ?? false,
              memo: m.note?.memo ?? '',
              saving: false,
              message: null,
              failed: false,
            },
          ]),
        );
      })
      .catch((e) => { error = String(e); })
      .finally(() => { loading = false; });
  }

  async function submitLogin() {
    loggingIn = true;
    loginMessage = null;
    try {
      const r = await login(passcode);
      if (r.ok) {
        session = r.session;
        storeSession(r.session);
        passcode = '';
        load();
      } else {
        loginMessage = r.message;
      }
    } catch (e) {
      loginMessage = `ログインに失敗しました: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      loggingIn = false;
    }
  }

  function logout(message: string | null = null) {
    session = null;
    storeSession(null);
    movies = [];
    drafts = {};
    loginMessage = message;
  }

  async function save(id: number) {
    const d = drafts[id];
    // サーバと同じくコードポイント数で数える (絵文字を2文字と数えない)
    if ([...d.memo.trim()].length > MAX_MEMO) {
      d.message = `メモは${MAX_MEMO}文字以内にしてください`;
      d.failed = true;
      return;
    }
    d.saving = true;
    d.message = null;
    try {
      const note = await saveNote(
        id,
        { interested: d.interested, watched: d.watched, memo: d.memo.trim() || null },
        session!.token,
      );
      d.memo = note.memo ?? '';
      d.message = '保存しました';
      d.failed = false;
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        logout('ログインの有効期限が切れました。もう一度ログインしてください');
        return;
      }
      d.message = `保存に失敗しました: ${e instanceof Error ? e.message : String(e)}`;
      d.failed = true;
    } finally {
      d.saving = false;
    }
  }
</script>

{#if checking}
  <p>確認中…</p>
{:else if !session}
  <section class="login">
    <p>管理画面を使うにはログインしてください。</p>
    <form onsubmit={(e) => { e.preventDefault(); submitLogin(); }}>
      <label>
        パスコード
        <input type="password" bind:value={passcode} autocomplete="current-password" required />
      </label>
      <button type="submit" disabled={!passcode || loggingIn}>{loggingIn ? '確認中…' : 'ログイン'}</button>
    </form>
    {#if loginMessage}<p class="error">{loginMessage}</p>{/if}
  </section>
{:else}
<section class="key">
  <span class="muted">ログイン中（{new Date(session.expires_at).toLocaleDateString('ja-JP')} まで有効）</span>
  <button type="button" onclick={() => logout()}>ログアウト</button>
</section>

{#if loading}
  <p>読み込み中…</p>
{:else if error}
  <p class="error">取得に失敗しました: {error}</p>
{:else}
  <p class="muted">基準日 {today} ・ {movies.length} 件</p>
  <div class="wrap">
    <table>
      <thead>
        <tr>
          <th>状態</th><th>カテゴリー</th><th>タイトル</th><th>公開日</th><th>終了日</th>
          <th>気になる</th><th>観た</th><th>感想メモ</th><th></th>
        </tr>
      </thead>
      <tbody>
        {#each movies as m (m.id)}
          {@const d = drafts[m.id]}
          <tr class={m.status}>
            <td>{statusLabel[m.status]}</td>
            <td>{m.category?.name ?? UNCATEGORIZED_LABEL}</td>
            <td class="title">{m.title}<br /><span class="muted">{m.source}:{m.external_id}</span></td>
            <td>{m.release_date}</td>
            <td>{m.end_date ?? '—'}</td>
            <td><input type="checkbox" bind:checked={d.interested} aria-label="{m.title} 気になる" /></td>
            <td><input type="checkbox" bind:checked={d.watched} aria-label="{m.title} 観た" /></td>
            <td class="memo">
              <textarea bind:value={d.memo} rows="2" aria-label="{m.title} 感想メモ"></textarea>
              {#if d.message}<span class={d.failed ? 'error' : 'ok'}>{d.message}</span>{/if}
            </td>
            <td>
              <button type="button" onclick={() => save(m.id)} disabled={d.saving}>
                {d.saving ? '保存中…' : '保存'}
              </button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
{/if}

<style>
  .key { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; flex-wrap: wrap; }
  .login form { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .login { max-width: 28em; }
  input[type='password'], textarea { background: var(--card); color: var(--fg); border: 1px solid var(--border); border-radius: 6px; padding: 4px 6px; font: inherit; }
  button { border: 1px solid var(--border); background: var(--card); color: var(--fg); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
  button:disabled { opacity: 0.5; cursor: default; }
  .wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); white-space: nowrap; vertical-align: top; }
  td.title { white-space: normal; min-width: 10em; }
  td.memo { min-width: 16em; }
  td.memo textarea { width: 100%; resize: vertical; }
  td.memo span { display: block; font-size: 0.75rem; }
  tr.ended { opacity: 0.6; }
  .muted { color: var(--muted); }
  .error { color: #dc2626; }
  .ok { color: #16a34a; }
</style>
