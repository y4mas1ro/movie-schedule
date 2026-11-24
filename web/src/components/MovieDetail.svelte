<script lang="ts">
  import {
    fetchMovie,
    loadSession,
    parseMovieIdParam,
    sourceUrl,
    statusLabel,
    UNCATEGORIZED_LABEL,
    type MovieDetail,
    type Session,
  } from '../lib/api';

  // 静的ビルド時 (SSR) には location が無いので、id とログイン状態はブラウザで読む
  let id = $state<number | null>(null);
  let session = $state<Session | null>(null);
  let detail = $state<MovieDetail | null>(null);
  let notFound = $state(false);
  let loading = $state(true);
  let error = $state<string | null>(null);

  $effect(() => {
    // 初回だけ実行する (state は読まず、ローカル変数から代入する)
    const movieId = parseMovieIdParam(new URLSearchParams(location.search).get('id'));
    const s = loadSession();
    id = movieId;
    session = s;
    if (movieId === null) {
      loading = false;
      return;
    }
    fetchMovie(movieId, s?.token)
      .then((d) => {
        detail = d;
        notFound = d === null;
        if (d) document.title = `${d.movie.title} | 映画スケジュール`;
      })
      .catch((e) => { error = String(e); })
      .finally(() => { loading = false; });
  });

  const movie = $derived(detail?.movie ?? null);
  const link = $derived(movie ? sourceUrl(movie) : null);
</script>

<p class="back"><a href="/">← 一覧に戻る</a></p>

{#if loading}
  <p class="muted">読み込み中…</p>
{:else if id === null}
  <p class="muted">作品が指定されていません。</p>
{:else if error}
  <p class="error">取得に失敗しました: {error}</p>
{:else if notFound || !movie || !detail}
  <p class="muted">作品が見つかりませんでした。</p>
{:else}
  <article class="detail">
    <div class="poster">
      {#if movie.poster_url}
        <img src={movie.poster_url} alt={movie.title} />
      {:else}
        <div class="noimg">No Image</div>
      {/if}
    </div>
    <div class="info">
      <p class="tags">
        <span class="status {movie.status}">{statusLabel[movie.status]}</span>
        <span class="category">{movie.category?.name ?? UNCATEGORIZED_LABEL}</span>
        {#if movie.note?.interested}<span class="badge interested">気になる</span>{/if}
        {#if movie.note?.watched}<span class="badge watched">観た</span>{/if}
      </p>
      <h1>{movie.title}</h1>
      {#if movie.original_title && movie.original_title !== movie.title}
        <p class="original muted">{movie.original_title}</p>
      {/if}

      <dl>
        <dt>公開日</dt>
        <dd>{movie.release_date}</dd>
        {#if movie.end_date}
          <dt>上映終了日</dt>
          <dd>{movie.end_date}</dd>
        {:else if detail.effective_end_date}
          <dt>上映終了日</dt>
          <dd>{detail.effective_end_date} <span class="muted">（目安）</span></dd>
        {/if}
        {#if movie.genres.length}
          <dt>ジャンル</dt>
          <dd>{movie.genres.join(' / ')}</dd>
        {/if}
      </dl>

      {#if movie.overview}
        <section>
          <h2>あらすじ</h2>
          <p class="overview">{movie.overview}</p>
        </section>
      {/if}

      {#if session}
        <section class="memo">
          <h2>感想メモ <span class="muted">（ログイン中のみ表示）</span></h2>
          {#if movie.note?.memo}
            <p class="overview">{movie.note.memo}</p>
          {:else}
            <p class="muted">メモはまだありません。</p>
          {/if}
          <p class="muted"><a href="/admin">管理画面で編集する</a></p>
        </section>
      {/if}

      {#if link}
        <p class="source"><a href={link} target="_blank" rel="noopener noreferrer">映画.com の作品ページ ↗</a></p>
      {/if}
    </div>
  </article>
{/if}

<style>
  a { color: var(--accent); }
  .back { margin: 0 0 16px; font-size: 0.9rem; }
  .back a { text-decoration: none; }
  .detail { display: grid; grid-template-columns: minmax(0, 300px) minmax(0, 1fr); gap: 24px; align-items: start; }
  @media (max-width: 640px) {
    .detail { grid-template-columns: minmax(0, 1fr); }
    .poster { max-width: 260px; }
  }
  .poster img, .noimg { width: 100%; aspect-ratio: 2 / 3; object-fit: cover; display: block; border-radius: 10px; border: 1px solid var(--border); }
  .noimg { display: grid; place-items: center; color: var(--muted); background: var(--border); }
  h1 { font-size: 1.5rem; margin: 4px 0; }
  h2 { font-size: 1rem; margin: 20px 0 6px; }
  .original { margin: 0 0 12px; }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; }
  .tags span { font-size: 0.75rem; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); }
  .status.now_playing { background: var(--accent); border-color: var(--accent); color: #fff; }
  .status.upcoming { border-color: var(--accent); color: var(--accent); }
  .status.ended { color: var(--muted); }
  .badge.interested { color: var(--accent); border-color: currentColor; }
  .badge.watched { color: var(--muted); border-color: currentColor; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; margin: 16px 0 0; }
  dt { color: var(--muted); font-size: 0.85rem; }
  dd { margin: 0; }
  .overview { white-space: pre-wrap; line-height: 1.7; margin: 0; }
  .memo { border-top: 1px solid var(--border); margin-top: 20px; }
  .source { margin-top: 20px; }
  .muted { color: var(--muted); font-size: 0.85rem; }
  .error { color: #dc2626; }
</style>
