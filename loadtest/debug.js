import http from "k6/http";

const BASE = __ENV.BASE_URL;
const games = JSON.parse(open("./games.json"));
const tokens = JSON.parse(open("./tokens.json"));
const g = games[5];
const h = {
  headers: {
    "Content-Type": "application/json",
        Cookie: `next-auth.session-token=${tokens[0]}`,
  },
};

export const options = { vus: 1, iterations: 1 };

function show(name, r) {
  console.log(`${name}: ${r.status} in ${Math.round(r.timings.duration)} ms  ${String(r.body).slice(0, 150)}`);
}

export default function () {
  show("browse", http.get(`${BASE}/api/games/browse?page=1&limit=15`));
  show("discover", http.get(`${BASE}/api/games/discover?type=critics&page=1&limit=18`));
  show("search", http.get(`${BASE}/api/games/search?query=shadow`));
  const game = http.get(`${BASE}/api/games/${g.slug}`, h);
  show("game", game);
  show("review", http.post(`${BASE}/api/review`, JSON.stringify({ gameId: g.id, rating: 4, reviewText: "debug" }), h));
  let rid = null;
  try { rid = game.json("reviews.0._id"); } catch (e) {}
  if (rid) show("reaction", http.post(`${BASE}/api/reactions`, JSON.stringify({ reviewId: rid, type: "like" }), h));
  else console.log("reaction: no reviews on this game, skipped");
}