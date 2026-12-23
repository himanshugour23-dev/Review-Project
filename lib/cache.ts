import { after } from "next/server";
import { redis } from "./redis";

/* Open close */
export const VERSION = "v1:";

export const TTL = {
  PAGE_HARD: 2 * 24 * 60 * 60, 
  PAGE_SOFT: 60 * 60, 
  SEARCH: 24 * 60 * 60, 
  SEARCH_EMPTY: 5 * 60,
};
export const CACHED_PAGES = 2; 
export const MAX_RECENT_SEARCHES = 300;

type Envelope<T> = { t: number; d: T };

// after a Redis failure, skip Redis for 30s so users don't
let downUntil = 0;
export function client() {
  if (!redis || Date.now() < downUntil) return null;
  return redis;
}
export function trip(err: unknown) {
  downUntil = Date.now() + 30_000;
  console.error("[cache] redis unavailable, bypassing for 30s:", (err as Error)?.message);
}


//function after the response has been sent. 
// I do not want user to wait for the cache to be updated, so I will do it in the background.
export function defer(fn: () => Promise<unknown>) {
  const safe = () => fn().catch(() => {});
  try {
    after(safe);
  } catch {
    void safe(); // outside a request scope (scripts/tests)
  }
}

        /* Only For measuring cache hit/miss/stale ratios. Not used in production. */
// Simple counters so you can report a hit ratio: HGETALL v1:metrics:<name>
// Off by default: each counter is one extra Redis command (matters on Upstash's
// free 500K commands/month). Set CACHE_METRICS=1 while benchmarking.
export function bump(name: string, field: "hit" | "miss" | "stale") {
  if (process.env.CACHE_METRICS !== "1") return;
  const r = client();
  if (!r) return;
  defer(() => r.hincrby(`${VERSION}metrics:${name}`, field, 1));
}

        /*--------------------------------------------------------------------------------*/

// Single-flight: concurrent misses for the same key share one load().
const inflight = new Map<string, Promise<unknown>>();
export function dedupe<T>(
    key:string,
    load: () => Promise<T>
): Promise<T>{
    const existing = inflight.get(key) as Promise<T> | undefined;
    if(existing) return existing;
    const p = load().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
}



// ---------- Browse / Discover pages: stale-while-revalidate ----------

export async function cachedPage<T>(key: string, load: () => Promise<T>): Promise<T> {
  const r = client();
  if (!r) return load();
  const fullKey = VERSION + key;
  const name = key.split(":")[0]; // "browse" | "discover"

  let env: Envelope<T> | null = null;
  try {
    const raw = await r.get<string>(fullKey);
    if (raw) env = JSON.parse(raw) as Envelope<T>;
  } catch (err) {
    trip(err);
    return load();
  }

  if (env) {
    if (Date.now() - env.t < TTL.PAGE_SOFT * 1000) {
      bump(name, "hit");
    } else {
      bump(name, "stale");
      // runs via after(): stays alive after the response on Vercel
      defer(() => refreshInBackground(fullKey, load));
    }
    return env.d;
  }

  bump(name, "miss");
  const data = await dedupe(fullKey, load);
  await writePage(fullKey, data);
  return data;
}

async function writePage<T>(fullKey: string, data: T) {
  const r = client();
  if (!r) return;
  try {
    const env: Envelope<T> = { t: Date.now(), d: data };
    await r.set(fullKey, JSON.stringify(env), { ex: TTL.PAGE_HARD });
  } catch (err) {
    trip(err);
  }
}


async function refreshInBackground<T>(fullKey: string, load: () => Promise<T>) {
  const r = client();
  if (!r || inflight.has(fullKey)) return;
  const lockKey = `${VERSION}lock:${fullKey}`;
  try {
    // Cross-instance lock so only one server refreshes a given page.
    const got = await r.set(lockKey, "1", { ex: 30, nx: true });
    if (got !== "OK") return;
    try {
      const data = await dedupe(fullKey, load);
      await writePage(fullKey, data);
    } finally {
      await r.del(lockKey).catch(() => {});
    }
  } catch (err) {
    // Failed Refresh stale value ko wohi rakhega 
    console.error("[cache] background refresh failed:", (err as Error).message);
  }
}

/*       Recent searches: 1-day TTL, bounded size        */

export function normalizeQuery(q: string) {
  return q.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 100);
}

const RECENT_INDEX = `${VERSION}search:recent`;

export async function cachedSearch<T extends unknown[]>(
  rawQuery: string, load: () => Promise<T> ): Promise<T> {
  const r = client();
  if (!r) return load();

  const q = normalizeQuery(rawQuery);
  const fullKey = `${VERSION}search:${q}`;

  try {
    const raw = await r.get<string>(fullKey);
    if (raw) {
      bump("search", "hit");
      // zadd recent search ke sorted set me update karenge, aur score ko current timestamp se update karenge.
      defer(() => r.zadd(RECENT_INDEX, { score: Date.now(), member: q }));
      return JSON.parse(raw) as T;
    }
  } catch (err) {
    trip(err);
    return load();
  }


  bump("search", "miss");
  const data = await dedupe(fullKey, load);


  try {
    const ttl = data.length > 0 ? TTL.SEARCH : TTL.SEARCH_EMPTY;
    await r.set(fullKey, JSON.stringify(data), { ex: ttl });
    if (data.length > 0) await trackRecent(q);
  } catch (err) {
    trip(err);
  }
  return data;
}

// I don't want recent to grow indefinitely, so I will evict the oldest searches when the limit is exceeded.
// evict the oldest one not bulk flush 
async function trackRecent(q: string) {
  const r = client();
  if (!r) return;
  const now = Date.now();

  // One HTTP round trip for: add term, drop index entries older than the TTL
  // (their keys have expired already), read the new size.
  const [, , size] = await r
    .pipeline()
    .zadd(RECENT_INDEX, { score: now, member: q })  //log(n) TC
    // O(log(N)+M) with N being the number of elements in the sorted set and M the number of elements removed by the operation.
    .zremrangebyscore(RECENT_INDEX, 0, now - TTL.SEARCH * 1000)
    .zcard(RECENT_INDEX)
    .exec<[number, number, number]>();

  if (size > MAX_RECENT_SEARCHES) {
    const excess = size - MAX_RECENT_SEARCHES;
    //.zarange Order of Log(n)+M with N being the number of elements in the sorted set and M the number of elements returned by the operation.
    const oldest = await r.zrange<string[]>(RECENT_INDEX, 0, excess - 1);
    if (oldest.length > 0) {
      // Evict the oldest terms AND their cached results, never a bulk flush.
      await r
      //pipeline kyuki mujhe 3 HTTP round trips nahi chahiye, ek hi round trip me karna hai.
        .pipeline()
        .zremrangebyrank(RECENT_INDEX, 0, excess - 1)
        .del(...oldest.map((t) => `${VERSION}search:${t}`))
        .exec();
    }
  }
}