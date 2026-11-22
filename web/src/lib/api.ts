export type MovieStatus = 'now_playing' | 'upcoming' | 'ended';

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

export const statusLabel: Record<MovieStatus, string> = {
  now_playing: '上映中',
  upcoming: '公開予定',
  ended: '上映終了',
};
