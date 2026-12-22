import { client, trip, defer, VERSION } from "./cache";
import { connectToDatabase } from "./db";
import IGDBGame from "@/models/igdbGames";

// One hash for all games. Field = `${igdbId}:${stat}`.
//   n = number of reviews, s = sum of ratings (average = s / n)
const STATS = `${VERSION}gs`;
const DIRTY = `${VERSION}gs:dirty`; // games whose counters changed since the last flush
const LOCK = `${VERSION}gs:flushlock`;
const FIELDS = ["n", "s"] as const;

export type Stat = (typeof FIELDS)[number];
export type Stats = Record<Stat, number>;
export type StatDelta = Partial<Stats>;

export type StatsView = {
  reviewCount: number;
  averageRating: number;
};

// Seeds a game's counters exactly once (atomic, so concurrent first requests can't double-seed).
const SEED = `
if redis.call('HEXISTS', KEYS[1], ARGV[1]..':init') == 1 then return 0 end
redis.call('HSET', KEYS[1], ARGV[1]..':n', ARGV[2])
redis.call('HSET', KEYS[1], ARGV[1]..':s', ARGV[3])
redis.call('HSET', KEYS[1], ARGV[1]..':init', '1')
return 1`;

// Call BEFORE the Mongo write. baseline() returns the game's current (pre-write) numbers.
// Returns true when Redis counters are ready to use.
export async function ensureStats(
  id: number,
  baseline: () => Promise<Partial<Stats>>
): Promise<boolean> {
  const r = client();
  if (!r) return false;
  try {
    if ((await r.hexists(STATS, `${id}:init`)) === 1) return true;
    const b = await baseline();
    await r.eval(SEED, [STATS], [String(id), String(b.n ?? 0), String(b.s ?? 0)]);
    return true;
  } catch (err) {
    trip(err);
    return false;
  }
}

// Call AFTER the Mongo write succeeds (the review row is the source of truth).
//   new rating 4:   { n: 1, s: 4 }
//   edit 4 -> 5:    { s: 1 }
//   delete rating 4:{ n: -1, s: -4 }
// Returns true when Redis took the update; false means the caller must use its DB fallback.
export async function bumpStats(id: number, delta: StatDelta): Promise<boolean> {
  const r = client();
  if (!r) return false;
  try {
    const p = r.pipeline();
    for (const k of FIELDS) {
      const d = delta[k];
      if (d) p.hincrbyfloat(STATS, `${id}:${k}`, d); // float: ratings can be 4.5
    }
    p.sadd(DIRTY, String(id));
    await p.exec();
  } catch (err) {
    trip(err);
    return false;
  }
  defer(maybeFlush);
  return true;
}

async function readStats(ids: number[]): Promise<Map<number, StatsView>> {
  const out = new Map<number, StatsView>();
  const r = client();
  if (!r || ids.length === 0) return out;

  try {
    const names = ["init", ...FIELDS]; // init, n, s
    const fields = ids.flatMap((id) => names.map((k) => `${id}:${k}`));
    /*                                  BuG->That was Fixed
    // automaticDeserialization is false, so hmget returns an array
    // in the same order as `fields`, not an object
    */
    const v = (await r.hmget(STATS, ...fields)) as unknown as
      | (string | null)[]
      | null;
    if (!v) return out;

    ids.forEach((id, i) => {
      const start = i * names.length;
      const [init, rawN, rawS] = v.slice(start, start + names.length);
      if (!init) return; // never seeded -> keep the DB values
      const n = Number(rawN) || 0;
      const s = Number(rawS) || 0;
      out.set(id, {
        reviewCount: n,
        averageRating: n > 0 ? Math.round((s / n) * 100) / 100 : 0,
      });
    });
  } catch (err) {
    trip(err);
  }

  return out;
}

// One HMGET for a whole list page. Games without Redis counters keep their DB values.
export async function overlayStats<T extends { igdbId: number }>(
  games: T[]
): Promise<T[]> {
  const m = await readStats(games.map((g) => g.igdbId));
  return games.map((g) => (m.has(g.igdbId) ? { ...g, ...m.get(g.igdbId)! } : g));
}

export async function getStats(id: number): Promise<StatsView | null> {
  return (await readStats([id])).get(id) ?? null;
}

// Batch write to Mongo. Writes absolute values, so a crashed flush can safely rerun.
export async function flushStats(max = 200): Promise<number> {
  const r = client();
  if (!r) return 0;
  let ids: string[] = [];
  try {
    ids = (await r.spop<string[]>(DIRTY, max)) ?? [];
    if (ids.length === 0) return 0;

    const m = await readStats(ids.map(Number));
    const ops = [...m.entries()].map(([igdbId, v]) => ({
      updateOne: {
        filter: { igdbId },
        update: {
          $set: {
            reviewCount: v.reviewCount,
            averageRating: v.averageRating,
          },
        },
      },
    }));

    if (ops.length > 0) {
      await connectToDatabase();
      await IGDBGame.bulkWrite(ops);
    }
    return ops.length;
  } catch (err) {
    console.error("[stats] flush failed:", (err as Error).message);
    // put the ids back so the next run retries them
    if (ids.length > 0) {
      await r.sadd(DIRTY, ids[0], ...ids.slice(1)).catch(() => {});
    }
    return 0;
  }
}

// Runs after a write. The 60s lock means at most one flush a minute across all instances.
async function maybeFlush() {
  const r = client();
  if (!r) return;
  const got = await r.set(LOCK, "1", { ex: 60, nx: true });
  if (got === "OK") await flushStats();
}