
import mongoose from "mongoose";
const MONGO_URI = process.env.MONGO_URI!;

if (!MONGO_URI) {
  throw new Error("MONGO_URI is not defined");
}

type MongooseCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

let cached = (global as any).mongoose as MongooseCache;

if (!cached) {
  cached = (global as any).mongoose = {
    conn: null,
    promise: null,
  };
}

export async function connectToDatabase() {
  if (cached.conn) {
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose.connect(MONGO_URI, {
      maxPoolSize: 4,                  // was 10: this is per serverless instance
      minPoolSize: 0,                  // keep nothing open while idle
      maxIdleTimeMS: 10_000,           // close idle connections after 10 s
      serverSelectionTimeoutMS: 5_000, // fail fast instead of hanging for 30 s
      socketTimeoutMS: 20_000,
      bufferCommands: false,
      family: 4,
    });
  }

  try {
    cached.conn = await cached.promise;
  } catch (error) {
    cached.promise = null;
    throw error;
  }

  return cached.conn;
}
