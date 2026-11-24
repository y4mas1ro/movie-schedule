<script lang="ts">
  import {
    fetchCategories,
    fetchMovies,
    groupByCategory,
    movieDetailPath,
    UNCATEGORIZED_LABEL,
    type Category,
    type Movie,
  } from '../lib/api';

  type Tab = 'now_playing' | 'upcoming';
  let tab = $state<Tab>('now_playing');
  let movies = $state<Movie[]>([]);
  let categories = $state<Category[]>([]);
  /** 'all'・カテゴリーの slug・'none' (未分類) のどれか */
  let categoryFilter = $state<string>('all');
  let loading = $state(true);
  let error = $state<string | null>(null);

  // カテゴリーの読み込みに失敗しても一覧は出す (全件が未分類にまとまる)
  fetchCategories()
    .then((c) => { categories = c; })
    .catch(() => { categories = []; });

  $effect(() => {
    const current = tab;
    loading = true;
    error = null;
    fetchMovies({ status: current })
      .then((r) => { if (tab === current) movies = r.movies; })
      .catch((e) => { error = String(e); })
      .finally(() => { loading = false; });
  });

  const allGroups = $derived(groupByCategory(movies, categories));
  const groups = $derived(
    categoryFilter === 'all'
      ? allGroups
      : allGroups.filter((g) => (g.category?.slug ?? 'none') === categoryFilter),
  );
</script>

<div class="tabs" role="tablist">
  <button role="tab" aria-selected={tab === 'now_playing'} onclick={() => (tab = 'now_playing')}>上映中</button>
  <button role="tab" aria-selected={tab === 'upcoming'} onclick={() => (tab = 'upcoming')}>公開予定（3ヶ月以内）</button>
</div>

{#if loading}
  <p class="muted">読み込み中…</p>
{:else if error}
  <p class="error">取得に失敗しました: {error}</p>
{:else if movies.length === 0}
  <p class="muted">該当する映画はありません。</p>
{:else}
  <div class="chips" role="group" aria-label="カテゴリーで絞り込み">
    <button aria-pressed={categoryFilter === 'all'} onclick={() => (categoryFilter = 'all')}>すべて ({movies.length})</button>
    {#each allGroups as g (g.category?.id ?? 'none')}
      {@const key = g.category?.slug ?? 'none'}
      <button aria-pressed={categoryFilter === key} onclick={() => (categoryFilter = key)}>
        {g.category?.name ?? UNCATEGORIZED_LABEL} ({g.movies.length})
      </button>
    {/each}
  </div>
  {#if groups.length === 0}
    <p class="muted">このカテゴリーの映画はありません。</p>
  {/if}
  {#each groups as g (g.category?.id ?? 'none')}
    <section class="group">
      <h2 class="group-title">{g.category?.name ?? UNCATEGORIZED_LABEL} <span class="muted">{g.movies.length}件</span></h2>
      <ul class="grid">
        {#each g.movies as m (m.id)}
          <li class="card">
            <a href={movieDetailPath(m.id)}>
            {#if m.poster_url}
              <img src={m.poster_url} alt={m.title} loading="lazy" />
            {:else}
              <div class="noimg">No Image</div>
            {/if}
            <div class="body">
              {#if m.note?.interested || m.note?.watched}
                <p class="badges">
                  {#if m.note.interested}<span class="badge interested">気になる</span>{/if}
                  {#if m.note.watched}<span class="badge watched">観た</span>{/if}
                </p>
              {/if}
              <h3>{m.title}</h3>
              <p class="muted">{m.release_date} 公開{#if m.end_date} 〜 {m.end_date}{/if}</p>
              {#if m.genres.length}<p class="genres">{m.genres.join(' / ')}</p>{/if}
            </div>
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
{/if}

<style>
  .tabs { display: flex; gap: 8px; margin-bottom: 16px; }
  .tabs button { border: 1px solid var(--border); background: var(--card); color: var(--fg); padding: 8px 14px; border-radius: 999px; cursor: pointer; }
  .tabs button[aria-selected='true'] { background: var(--accent); border-color: var(--accent); color: #fff; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }
  .chips button { border: 1px solid var(--border); background: var(--card); color: var(--fg); padding: 4px 10px; border-radius: 999px; cursor: pointer; font-size: 0.8rem; }
  .chips button[aria-pressed='true'] { border-color: var(--accent); color: var(--accent); }
  .group { margin-bottom: 28px; }
  .group-title { font-size: 1.1rem; margin: 0 0 10px; padding-bottom: 4px; border-bottom: 1px solid var(--border); }
  .grid { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 16px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  .card a { display: block; color: inherit; text-decoration: none; height: 100%; }
  .card:hover { border-color: var(--accent); }
  .card a:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  img, .noimg { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; display: block; }
  .noimg { display: grid; place-items: center; color: var(--muted); background: var(--border); }
  .body { padding: 8px 10px 12px; }
  h3 { font-size: 0.95rem; margin: 0 0 4px; }
  .muted { color: var(--muted); font-size: 0.8rem; margin: 0; }
  .genres { font-size: 0.75rem; color: var(--muted); margin: 4px 0 0; }
  .error { color: #dc2626; }
  .badges { display: flex; gap: 4px; margin: 0 0 4px; }
  .badge { font-size: 0.7rem; padding: 1px 6px; border-radius: 999px; border: 1px solid currentColor; }
  .badge.interested { color: var(--accent); }
  .badge.watched { color: var(--muted); }
</style>
