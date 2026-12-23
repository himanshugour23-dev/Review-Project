import {Redis} from "@upstash/redis";

const url  = process.env.UPSTASH_REDIS_REST_URL!

const token = process.env.UPSTASH_REDIS_REST_TOKEN!

export const redis: Redis | null =
  url && token && process.env.CACHE_DISABLED !== "1"
    ? new Redis({
        url,
        token,
        automaticDeserialization: false,
        retry: { retries: 1, backoff: () => 100 },
        signal: () => AbortSignal.timeout(1500), 
      })
    : null;
