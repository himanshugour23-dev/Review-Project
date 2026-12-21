import { NextResponse } from "next/server";
import { verifySignatureAppRouter } from "@upstash/qstash/nextjs";
import { flushStats } from "@/lib/gameStats";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
async function handler() {
  let total = 0;
  for (let i = 0; i < 5; i++) {
    const n = await flushStats(200);
    total += n;
    if (n < 200) break;
  }
  return NextResponse.json({ flushed: total });
}
export const POST = verifySignatureAppRouter(handler);