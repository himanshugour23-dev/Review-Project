import mongoose from "mongoose";
import IGDBGame from "../models/igdbGames";
import Review from "../models/review";
import { flushStats } from "../lib/gameStats";
import { redis } from "../lib/redis";

async function main() {
  await mongoose.connect(process.env.MONGO_URI!);
  if (!/loadtest/i.test(mongoose.connection.name)) {
    throw new Error(`Refusing to run on "${mongoose.connection.name}": DB name must contain "loadtest"`);
  }

  // push everything still waiting in Redis into Mongo
  let flushed = 0;
  let n = 0;
  do {
    n = await flushStats(200);
    flushed += n;
  } while (n === 200);
  console.log("games flushed:", flushed);

  const dirty = redis ? await redis.scard("v1:gs:dirty") : 0;
  console.log("dirty set left:", dirty);

  // ground truth: recount from the reviews collection
  const agg = await Review.aggregate([
    { $group: { _id: "$gameId", avg: { $avg: "$rating" }, n: { $sum: 1 } } },
  ]);
  const truth = new Map(agg.map((a: any) => [String(a._id), a]));

  const games = await IGDBGame.find({}, { reviewCount: 1, averageRating: 1 }).lean();
  let drift = 0;
  const examples: string[] = [];
  for (const g of games as any[]) {
    const t: any = truth.get(String(g._id));
    const count = t?.n ?? 0;
    const avg = t?.avg ?? 0;
    if (g.reviewCount !== count || Math.abs((g.averageRating ?? 0) - avg) > 0.01) {
      drift++;
      if (examples.length < 5) {
        examples.push(`${g._id}: stored ${g.reviewCount}/${g.averageRating} vs actual ${count}/${avg.toFixed(2)}`);
      }
    }
  }
  console.log(`games checked: ${games.length}, drifted: ${drift}`);
  examples.forEach((e) => console.log("  ", e));

  await mongoose.disconnect();
  process.exit(drift === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});