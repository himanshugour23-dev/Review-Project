import mongoose from "mongoose";
import Review from "../models/review";
import ReviewReaction from "../models/reviewReaction";

async function main() {
  await mongoose.connect(process.env.MONGO_URI!);
  console.log("DB:", mongoose.connection.name);
  await Review.createIndexes();
  await ReviewReaction.createIndexes();
  console.log("reviews:", (await Review.collection.indexes()).map((i) => i.name));
  console.log("reactions:", (await ReviewReaction.collection.indexes()).map((i) => i.name));
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });