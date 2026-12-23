import mongoose from "mongoose";
import fs from "fs";
import { encode } from "next-auth/jwt";
import IGDBGame from "../models/igdbGames";
import User from "../models/User";
import Review from "../models/review";
import ReviewReaction from "../models/reviewReaction";

const GAMES = 10_000;
const USERS = 5_000;
const REVIEWS = 100_000;
const REACTIONS = 300_000;
const TOKEN_USERS = 2_000;

const ADJ = ["shadow", "iron", "neon", "ghost", "crimson", "silent", "wild", "frozen", "lost", "eternal"];
const NOUN = ["quest", "blade", "empire", "legacy", "odyssey", "siege", "realm", "horizon", "protocol", "saga"];

const oid = () => new mongoose.Types.ObjectId();
const skew = (n: number) => Math.floor(n * Math.pow(Math.random(), 2)); // popular items get more rows
const rating = () => (1 + Math.floor(Math.random() * 10)) / 2;

async function insert(model: { collection: mongoose.Collection }, docs: any[], label: string) {
  for (let i = 0; i < docs.length; i += 5000) {
    try {
      await model.collection.insertMany(docs.slice(i, i + 5000), { ordered: false });
    } catch (e: any) {
      const first = e.writeErrors?.[0];
      console.error(`FAILED inserting ${label}: ${e.writeErrors?.length ?? "?"} write errors`);
      console.error(first?.err?.errmsg ?? first?.errmsg ?? e.message);
      process.exit(1);
    }
  }
}

async function main() {
  await mongoose.connect(process.env.MONGO_URI!);
  if (!/loadtest/i.test(mongoose.connection.name)) {
    throw new Error(`Refusing to seed "${mongoose.connection.name}": DB name must contain "loadtest"`);
  }
  if (!process.env.NEXTAUTH_SECRET) throw new Error("NEXTAUTH_SECRET missing in .env.loadtest");

  // create the same unique indexes your app relies on
  await Promise.all([IGDBGame, User, Review, ReviewReaction].map((m) => m.syncIndexes()));

  const now = new Date();

  const games = Array.from({ length: GAMES }, (_, i) => ({
    _id: oid(),
    igdbId: 9_000_000 + i,
    slug: `lt-game-${i}`,
    name: `${ADJ[i % 10]} ${NOUN[(i >> 2) % 10]} ${i}`,
    coverImage: "https://example.invalid/cover.jpg",
    released: new Date(2011 + (i % 15), i % 12, 1),
    genres: ["Action"],
    platforms: ["PC"],
    metacritic: 60 + (i % 40),
    igdbRating: 60 + (i % 40),
    igdbRatingCount: 10 + (i % 500),
    aggregatedRatingCount: 3 + (i % 30),
    averageRating: 0,
    reviewCount: 0,
    detailsFetched: true,
    lastFetched: now,
    summary: "Synthetic game for load testing.",
    screenshots: [],
    videos: [],
    similarGames: [],
    igdbDetails: { dlc: [] },
  }));
 await insert(IGDBGame, games, "games");
  console.log("games done");

  
  const users = Array.from({ length: USERS }, (_, i) => ({
    _id: oid(),
    provider: "google" as const,
    providerId: `lt-${i}`,
    name: `LoadUser ${i}`,
    email: `lt-${i}@loadtest.invalid`,
    avatar: "",
  }));
  await insert(User, users, "users");
  console.log("users done");

  const seen = new Set<string>();
  const reviews: any[] = [];
  while (reviews.length < REVIEWS) {
    const u = Math.floor(Math.random() * USERS);
    const g = skew(GAMES);
    const k = `${u}:${g}`;
    if (seen.has(k)) continue;
    seen.add(k);
    reviews.push({
      _id: oid(),
      userId: users[u]._id,
      gameId: games[g]._id,
      rating: rating(),
      reviewText: "synthetic review",
      createdAt: now,
      updatedAt: now,
    });
  }
  await insert(Review, reviews, "reviews");
  console.log("reviews done");

  const rs = new Set<string>();
  const reactions: any[] = [];
  while (reactions.length < REACTIONS) {
    const r = reviews[skew(REVIEWS)];
    const u = users[Math.floor(Math.random() * USERS)];
    const k = `${u._id}:${r._id}`;
    if (rs.has(k)) continue;
    rs.add(k);
    reactions.push({
      _id: oid(),
      userId: u._id,
      reviewId: r._id,
      type: Math.random() < 0.8 ? "like" : "dislike",
      createdAt: now,
      updatedAt: now,
    });
  }
  await insert(ReviewReaction, reactions, "reactions");
  console.log("reactions done");

  // game averages from the seeded reviews
  const agg = await Review.aggregate([
    { $group: { _id: "$gameId", avg: { $avg: "$rating" }, n: { $sum: 1 } } },
  ]);
  await IGDBGame.collection.bulkWrite(
    agg.map((a: any) => ({
      updateOne: {
        filter: { _id: a._id },
        update: { $set: { averageRating: a.avg, reviewCount: a.n } },
      },
    }))
  );

  // inputs for k6 (tokens are signed with the STAGING secret)
  fs.mkdirSync("loadtest", { recursive: true });
  fs.writeFileSync(
    "loadtest/games.json",
    JSON.stringify(games.map((g) => ({ id: String(g._id), slug: g.slug })))
  );
  const tokens = await Promise.all(
    users.slice(0, TOKEN_USERS).map((u) =>
      encode({
        secret: process.env.NEXTAUTH_SECRET!,
        token: {
          userId: String(u._id),
          provider :u.provider,
          providerId: u.providerId,
          name: u.name,
          sub: String(u._id),
        },
      })
    )
  );
  fs.writeFileSync("loadtest/tokens.json", JSON.stringify(tokens));

  console.log("seed complete");
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});