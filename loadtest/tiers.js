import http from "k6/http";
import { sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE = __ENV.BASE_URL;
const cold = new Trend("igdb_cold_ms", true);
const warm = new Trend("warm_ms", true);

const SLUGS = [
  "elden-ring", "hades", "celeste", "portal-2", "hollow-knight", "stardew-valley",
  "cyberpunk-2077", "red-dead-redemption-2", "persona-5", "disco-elysium", "undertale",
  "cuphead", "control", "death-stranding", "sekiro-shadows-die-twice", "fallout-4",
  "minecraft", "terraria", "outer-wilds", "subnautica", "the-witcher-3-wild-hunt",
  "the-elder-scrolls-v-skyrim", "doom-eternal", "dark-souls-iii", "bioshock-infinite",
];

export const options = { vus: 1, iterations: SLUGS.length };

export default function () {
  const url = `${BASE}/api/games/${SLUGS[__ITER]}`;
  const first = http.get(url);
  if (first.status !== 200) return; // slug not found on IGDB: skip it
  cold.add(first.timings.duration);
  for (let i = 0; i < 5; i++) {
    const r = http.get(url);
    if (r.status === 200) warm.add(r.timings.duration);
  }
  sleep(1);
}