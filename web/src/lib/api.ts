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

export interface MovieDetail {
  today: string;
  /** 上映終了日。end_date が無ければ公開日からの目安 */
  effective_end_date: string | null;
  movie: Movie;
}

/** 作品1件。存在しなければ null。token を付けるとログイン中として感想メモも返る */
export async function fetchMovie(id: number, token?: string): Promise<MovieDetail | null> {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${API_BASE}/api/movies/${id}`, { headers });
  if (res.status === 404) return null;
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

/** 詳細ページの URL */
export function movieDetailPath(id: number): string {
  return `/movie?id=${id}`;
}

/** URL の id パラメータを作品IDとして読む (正の整数のみ) */
export function parseMovieIdParam(v: string | null): number | null {
  if (!v || !/^[1-9][0-9]*$/.test(v)) return null;
  const id = Number(v);
  return Number.isSafeInteger(id) ? id : null;
}

/** 掲載元の作品ページ。今は映画.com のみ */
export function sourceUrl(m: Pick<Movie, 'source' | 'external_id'>): string | null {
  if (m.source === 'eiga.com' && /^[0-9]+$/.test(m.external_id)) {
    return `https://eiga.com/movie/${m.external_id}/`;
  }
  return null;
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

export class UnauthorizedError extends Error {}

async function errorFrom(res: Response): Promise<Error> {
  const body = await res.json().catch(() => null);
  const msg = body?.error ?? `API error: ${res.status}`;
  return res.status === 401 ? new UnauthorizedError(msg) : new Error(msg);
}

export async function saveNote(movieId: number, note: NoteInput, token: string): Promise<Note> {
  const res = await fetch(`${API_BASE}/api/movies/${movieId}/note`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(note),
  });
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

export interface Session {
  token: string;
  expires_at: string;
}

export type LoginResult =
  | { ok: true; session: Session }
  | { ok: false; message: string };

export async function login(passcode: string): Promise<LoginResult> {
  const res = await fetch(`${API_BASE}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
  if (res.ok) return { ok: true, session: await res.json() };
  if (res.status === 401) return { ok: false, message: 'パスコードが違います' };
  if (res.status === 429) {
    const sec = Number(res.headers.get('Retry-After'));
    const min = Number.isFinite(sec) && sec > 0 ? Math.ceil(sec / 60) : null;
    return {
      ok: false,
      message: `失敗が続いたため一時的にロックしています。${min ? `${min}分ほど` : 'しばらく'}待ってから試してください`,
    };
  }
  if (res.status === 503) return { ok: false, message: 'ログインが未設定です（ADMIN_PASSCODE_HASH）' };
  return { ok: false, message: (await errorFrom(res)).message };
}

/** トークンがまだ有効か。通信エラーは例外にする (ログアウト扱いにしない) */
export async function checkSession(token: string): Promise<boolean> {
  const res = await fetch(`${API_BASE}/api/session`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) return false;
  if (!res.ok) throw await errorFrom(res);
  return true;
}

const SESSION_STORAGE = 'movie-schedule:session';
/** 以前は管理画面で API キーを保存していた。ログイン方式に変えたので残っていれば消す */
const LEGACY_API_KEY_STORAGE = 'movie-schedule:api-key';

export function loadSession(): Session | null {
  try {
    localStorage.removeItem(LEGACY_API_KEY_STORAGE);
    const raw = localStorage.getItem(SESSION_STORAGE);
    if (!raw) return null;
    const s: Session = JSON.parse(raw);
    if (typeof s?.token !== 'string' || Date.parse(s.expires_at) <= Date.now()) {
      localStorage.removeItem(SESSION_STORAGE);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

export function storeSession(session: Session | null): void {
  try {
    if (session) localStorage.setItem(SESSION_STORAGE, JSON.stringify(session));
    else localStorage.removeItem(SESSION_STORAGE);
  } catch {
    // ストレージが使えない環境では保存しない (このページを開いている間だけ有効)
  }
}
