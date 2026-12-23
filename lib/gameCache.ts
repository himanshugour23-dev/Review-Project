import { client, trip, defer,bump ,  dedupe, VERSION } from "./cache";

export const GAME_TTL = 24 * 60 * 60; // 1 day
export const COMMENTS_TTL = 5 * 60; // 5 minutes
export const MAX_CACHED_GAMES = 300;

const RECENT = `${VERSION}game:recent`;
const gameKey = (id: string | number) => `${VERSION}game:${id}`;
const commentsKey = (id: string | number) => `${VERSION}gc:${id}:p1`;

// Static game data only. Live rating numbers come from gameStats.
// shouldCache lets the caller skip caching incomplete games (e.g. IGDB details failed).
export async function cachedGame<T>(
  id: string | number,
  load: () => Promise<T | null>,
  shouldCache: (d: T) => boolean = () => true
): Promise<T | null> {
  const r = client();
  if (!r) return load();
  const key = gameKey(id);

  try {
    const raw = await r.get<string>(key);
    if (raw) {
       bump("game", "hit");
      // refresh recency so frequently opened games stay inside the newest 300
      defer(() => r.zadd(RECENT, { score: Date.now(), member: String(id) }));
      return JSON.parse(raw) as T;
    }
  } catch (err) {
    trip(err);
    return load();
  }


   bump("game", "miss");
  // Miss: concurrent requests for the same game share one load
  const data = await dedupe(key, load);
  if (data && shouldCache(data)) {
    try {
      await r.set(key, JSON.stringify(data), { ex: GAME_TTL });
      await trackGame(String(id));
    } catch (err) {
      trip(err);
    }
  }
  return data;
}

// Keep only the newest 300 opened games: evict the oldest one by one, never a bulk flush.
async function trackGame(id: string) {
  const r = client();
  if (!r) return;
  const [, size] = await r
    .pipeline()
    .zadd(RECENT, { score: Date.now(), member: id })
    .zcard(RECENT)
    .exec<[number, number]>();

  if (size > MAX_CACHED_GAMES) {
    const excess = size - MAX_CACHED_GAMES;
    const oldest = await r.zrange<string[]>(RECENT, 0, excess - 1);
    if (oldest.length > 0) {
      await r
        .pipeline()
        .zremrangebyrank(RECENT, 0, excess - 1)
        .del(...oldest.map((m) => gameKey(m)))
        .exec();
    }
  }
}

// Call when a game's cached copy is out of date (IGDB refresh, edit, rating fallback).
export async function invalidateGame(id: string | number) {
  const r = client();
  if (!r) return;
  try {
    await r.pipeline().del(gameKey(id)).zrem(RECENT, String(id)).exec();
  } catch (err) {
    trip(err);
  }
}

// Review list of a game (first load only), cached for 5 minutes.
export async function cachedComments<T>(
  gameId: string | number,
  load: () => Promise<T>
): Promise<T> {
  const r = client();
  if (!r) return load();
  const key = commentsKey(gameId);

  try {
      bump("comments", "hit");
    const raw = await r.get<string>(key);

    if (raw) return JSON.parse(raw) as T;
  } catch (err) {
    trip(err);
    return load();
  }


    bump("comments", "miss");
  const data = await dedupe(key, load);
  try {
    await r.set(key, JSON.stringify(data), { ex: COMMENTS_TTL });
  } catch (err) {
    trip(err);
  }
  return data;
}

// Call right after a review/comment is created, edited or deleted in Mongo.
export async function invalidateComments(gameId: string | number) {
  const r = client();
  if (!r) return;
  try {
    await r.del(commentsKey(gameId));
  } catch (err) {
    trip(err);
  }
}