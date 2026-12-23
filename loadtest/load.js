import http from "k6/http";
import { check } from "k6";
import { SharedArray } from "k6/data";

const BASE = __ENV.BASE_URL;
const RATE = Number(__ENV.RATE || 100); // total requests per second at peak
const PATH_REVIEW = "/api/reviews"; // adjust to your review route
const PATH_REACTION = "/api/reactions"; // adjust to your reaction route

const games = new SharedArray("games", () => JSON.parse(open("./games.json")));
const tokens = new SharedArray("tokens", () => JSON.parse(open("./tokens.json")));
const WORDS = ["shadow", "iron", "neon", "ghost", "crimson", "silent", "wild", "frozen", "lost", "eternal", "quest", "blade", "empire"];

// a few games get most of the traffic, like a real site
const pickGame = () => games[Math.floor(games.length * Math.pow(Math.random(), 3))];
const pickToken = () => tokens[Math.floor(Math.random() * tokens.length)];

const params = (name, token) => ({
  headers: Object.assign(
    { "Content-Type": "application/json" },
    __ENV.BYPASS ? { "x-vercel-protection-bypass": __ENV.BYPASS } : {},
       token ? { Cookie: `next-auth.session-token=${token}` } : {}
  ),
  tags: { name },
});
const ok = (res) => {
  const good = check(res, { "status 200": (r) => r.status === 200 });
  if (!good) {
    console.error(
      `FAIL ${res.status} ${res.error_code || ""} ${res.error || ""} ${res.request.method} ${res.url.replace(BASE, "").slice(0, 70)}`
    );
  }
  return good;
};

const ramp = (exec, share) => ({
  executor: "ramping-arrival-rate",
  exec,
  timeUnit: "1s",
  startRate: 1,
  preAllocatedVUs: 20,
  maxVUs: 100,
  stages: [
    { target: Math.max(1, Math.round(RATE * share)), duration: "2m" },
    { target: Math.max(1, Math.round(RATE * share)), duration: __ENV.HOLD || "10m" },
    { target: 0, duration: "30s" },
  ],
});

export const options = {
  scenarios: {
    browse: ramp("browse", 0.2),
    discover: ramp("discover", 0.1),
    search: ramp("search", 0.1),
    game: ramp("game", 0.4),
    review: ramp("review", 0.05),
    reaction: ramp("reaction", 0.15),
  },
    thresholds: __ENV.STRICT
    ? {
        http_req_failed: ["rate<0.01"],
        "http_req_duration{name:browse}": ["p(95)<300"],
        "http_req_duration{name:game}": ["p(95)<400"],
        "http_req_duration{name:search}": ["p(95)<400"],
      }
    : {},
};

export function browse() {
  const page = Math.random() < 0.9 ? 1 + Math.floor(Math.random() * 2) : 3 + Math.floor(Math.random() * 18);
  ok(http.get(`${BASE}/api/games/browse?page=${page}&limit=15`, params("browse")));
}

export function discover() {
  const type = Math.random() < 0.5 ? "critics" : "most-loved";
  const page = 1 + Math.floor(Math.random() * 2);
  ok(http.get(`${BASE}/api/games/discover?type=${type}&page=${page}&limit=18`, params("discover")));
}


export function search() {
  const q = WORDS[Math.floor(Math.random() * WORDS.length)];
  ok(http.get(`${BASE}/api/games/search?query=${q}`, params("search")));
}

export function game() {
  const token = Math.random() < 0.5 ? pickToken() : null; // half the visitors are logged in
  ok(http.get(`${BASE}/api/games/${pickGame().slug}`, params("game", token)));
}

export function review() {
  const g = pickGame();
  const body = JSON.stringify({
    gameId: g.id,
    rating: (1 + Math.floor(Math.random() * 10)) / 2,
    reviewText: "load test review",
  });
  ok(http.post(`${BASE}${PATH_REVIEW}`, body, params("review", pickToken())));
}

export function reaction() {
  const token = pickToken();
  const res = http.get(`${BASE}/api/games/${pickGame().slug}`, params("game", token));
  let list = [];
  try {
    list = res.json("reviews") || [];
  } catch (e) {}
  if (!list.length) return;
  const rv = list[Math.floor(Math.random() * list.length)];
  const body = JSON.stringify({ reviewId: rv._id, type: Math.random() < 0.8 ? "like" : "dislike" });
  ok(http.post(`${BASE}${PATH_REACTION}`, body, params("reaction", token)));
}