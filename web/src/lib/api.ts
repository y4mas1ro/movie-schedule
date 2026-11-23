export type MovieStatus = 'now_playing' | 'upcoming' | 'ended';

export interface Note {
  interested: boolean;
  watched: boolean;
  memo: string | null;
  updated_at: string;
}

export interface NoteInput {
  interested: boolean;
  watched: boolean;
  memo: string | null;
}

export interface Category {
  id: number;
  slug: string;
  name: string;
  sort_order: number;
}

export interface CategoryRef {
  id: number;
  slug: string;
  name: string;
}

export interface Movie {
  id: number;
  source: string;
  external_id: string;
  title: string;
  original_title: string | null;
  overview: string | null;
  poster_url: string | null;
  release_date: string;
  end_date: string | null;
  genres: string[];
  status: MovieStatus;
  updated_at: string;
  note: Note | null;
  category: CategoryRef | null;
}

export interface MovieList {
  today: string;
  count: number;
  movies: Movie[];
}

const API_BASE = (import.meta.env.PUBLIC_API_BASE ?? 'http://localhost:8787').replace(/\/$/, '');

export async function fetchMovies(params: {
  status?: 'all' | 'now_playing' | 'upcoming';
  includeExpired?: boolean;
} = {}): Promise<MovieList> {
  const q = new URLSearchParams();
  if (params.status) q.set('status', params.status);
  if (params.includeExpired) q.set('include_expired', 'true');
  const res = await fetch(`${API_BASE}/api/movies?${q}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function fetchCategories(): Promise<Category[]> {
  const res = await fetch(`${API_BASE}/api/categories`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  const body: { categories: Category[] } = await res.json();
  return body.categories;
}

export interface CategoryGroup {
  /** 未分類は null */
  category: Category | null;
  movies: Movie[];
}

/** カテゴリーの並び順で作品をまとめる。0件のカテゴリーは除き、未分類は最後に置く */
export function groupByCategory(movies: Movie[], categories: Category[]): CategoryGroup[] {
  const groups: CategoryGroup[] = categories.map((c) => ({ category: c, movies: [] }));
  const byId = new Map(groups.map((g) => [g.category!.id, g]));
  const uncategorized: CategoryGroup = { category: null, movies: [] };
  for (const m of movies) {
    const group = (m.category && byId.get(m.category.id)) || uncategorized;
    group.movies.push(m);
  }
  return [...groups, uncategorized].filter((g) => g.movies.length > 0);
}

export const UNCATEGORIZED_LABEL = '未分類';

export const statusLabel: Record<MovieStatus, string> = {
  now_playing: '上映中',
  upcoming: '公開予定',
  ended: '上映終了',
};

export async function saveNote(movieId: number, note: NoteInput, apiKey: string): Promise<Note> {
  const res = await fetch(`${API_BASE}/api/movies/${movieId}/note`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(note),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? `API error: ${res.status}`);
  }
  return res.json();
}

const API_KEY_STORAGE = 'movie-schedule:api-key';

export function loadApiKey(): string {
  try {
    return localStorage.getItem(API_KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

export function storeApiKey(key: string): void {
  try {
    if (key) localStorage.setItem(API_KEY_STORAGE, key);
    else localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    // ストレージが使えない環境では保存しない (このページを開いている間だけ有効)
  }
}
