<script lang="ts">
  import { fetchMovies, statusLabel, type Movie } from '../lib/api';

  let movies = $state<Movie[]>([]);
  let today = $state('');
  let error = $state<string | null>(null);
  let loading = $state(true);

  // 管理画面は上映終了分も含めて確認する (編集・削除は後続Issue)
  fetchMovies({ status: 'all', includeExpired: true })
    .then((r) => { movies = r.movies; today = r.today; })
    .catch((e) => { error = String(e); })
    .finally(() => { loading = false; });
</script>

{#if loading}
  <p>読み込み中…</p>
{:else if error}
  <p class="error">取得に失敗しました: {error}</p>
{:else}
  <p class="muted">基準日 {today} ・ {movies.length} 件</p>
  <div class="wrap">
    <table>
      <thead>
        <tr><th>状態</th><th>タイトル</th><th>公開日</th><th>終了日</th><th>ソース</th><th>更新</th></tr>
      </thead>
      <tbody>
        {#each movies as m (m.id)}
          <tr class={m.status}>
            <td>{statusLabel[m.status]}</td>
            <td>{m.title}</td>
            <td>{m.release_date}</td>
            <td>{m.end_date ?? '—'}</td>
            <td>{m.source}:{m.external_id}</td>
            <td>{m.updated_at}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}

<style>
  .wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); white-space: nowrap; }
  tr.ended { opacity: 0.5; }
  .muted { color: var(--muted); }
  .error { color: #dc2626; }
</style>
