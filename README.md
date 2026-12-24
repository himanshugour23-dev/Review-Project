# Baclogged: Game Review & Collection Platform

Baclogged is a full-stack game review and collection platform where users can discover games, maintain personal collections, rate and review titles, and interact with community content.

The platform focuses on game discovery, user-generated content, data integrity, secure payment processing, and content moderation.

**Live Demo:** https://baclogged.in  
**GitHub Repository:** https://github.com/himanshugour23-dev/Review-Project

---

## ✨ Features

### 🎮 Game Discovery & Collection

- Browse and discover games.
- Search for games and explore detailed game information.
- View game summaries, storylines, genres, platforms, themes, game modes, player perspectives, keywords, franchises, release information, ratings, screenshots, videos, and similar games.
- Explore developer and publisher information and game artworks through the Premium tier.
- Maintain personal game collections and track games based on their status.
- Persist game records in MongoDB.

### 🔄 RAWG-to-IGDB Migration

- Migrated the platform's game data source from RAWG to IGDB.
- Introduced a dedicated IGDB game model and collection (`igdb_games`).
- Updated game data handling to use IGDB identifiers, slugs, cover image references, ratings, platforms, genres, and additional metadata.
- Migrated existing review references from legacy RAWG game records to their corresponding IGDB game records.
- Used slug-based mapping between legacy and replacement game records.
- Preserved existing review documents and user-generated content while updating their associated game IDs.
- Created a backup of original review-to-game references before migration.

### ⚡ API Integration & Three-Tier Caching

Game data is read through three tiers: **Redis → MongoDB → IGDB**.

- **IGDB:** primary game data provider, authenticated with Twitch OAuth 2.0 (replaced RAWG).
- **MongoDB:** persists IGDB records with 30-day freshness checks, so the external API is not called on every request.
- **Redis (Upstash):** caches hot reads in front of MongoDB.
  - Game data: the 300 most recently opened games, for 1 day.
  - Review lists: 5 minutes, invalidated when a review changes.
  - Browse and Discover: first 2 pages, stale-while-revalidate.
  - Search: recent terms for 1 day (empty results for 5 minutes).
- **Stampede protection:** concurrent misses for the same data share one load.
- **Fallback:** if Redis fails, requests skip it for 30 seconds and go to MongoDB.

### 📊 Write-Behind Rating Counters

- Ratings update atomic Redis counters instead of recalculating on every write.
- Changed games are flushed to MongoDB in batches, triggered by new ratings at most once every 60 seconds.
- A QStash-scheduled job (`/api/cron/flush-stats`, every 5 minutes) catches anything left over.
- Review documents themselves are written directly to MongoDB.


### 🔐 Authentication & Role-Based Access Control

- Implemented authentication using NextAuth.js.
- Supports Google and GitHub OAuth.
- Implemented role-based access control for standard users and administrators.
- Added administrative capabilities for managing community content.

### 💳 Secure Payment Integration

- Integrated the Razorpay payment gateway.
- Implemented HMAC-SHA256 signature verification.
- Added server-side price validation to prevent client-side price manipulation.
- Implemented idempotent payment callback handling to prevent duplicate access grants.

### ⭐ Premium Features

Premium access unlocks additional game information, including:

- Developer information.
- Publisher information.
- Game artworks.

Core game discovery and information remain available without Premium, including screenshots, videos, websites and store links, DLC, similar games, ratings, genres, platforms, themes, game modes, keywords, franchises, summaries, and storylines.

### 🛡️ Review & Moderation System

- Users can create ratings and reviews for games.
- Enforced a one-review-per-user-per-game constraint at the database level.
- Implemented atomic database operations for review-related workflows.
- Prevented duplicate review submissions and rating inflation.
- Added review reporting functionality.
- Implemented per-user daily rate limits for reporting actions.
- Prevented duplicate reports using a unique compound database index.
- Built an administrative review queue for reviewing reported content.

### 🤖 AI-Powered Avatar Moderation

Implemented a two-stage avatar moderation pipeline.

**Stage 1 – Pre-upload screening**
- Uses the Gemini API to screen images before upload.

**Stage 2 – Asynchronous moderation**
- Uses Cloudinary Rekognition to moderate uploaded images asynchronously.
- Uses webhook-triggered automatic deletion of flagged images.

### 📱 Progressive Web App

- Installable as a Progressive Web App (PWA).
- Background sync and deeper offline support are planned improvements.

---

## 🛠️ Tech Stack

### Frontend
- React.js
- Next.js
- Next.js App Router
- Tailwind CSS
- Progressive Web App (PWA)

### Backend
- Node.js
- Next.js API Routes
- Next.js Server Actions
- REST APIs

### Authentication
- NextAuth.js
- Google OAuth
- GitHub OAuth
- Twitch OAuth 2.0 for IGDB API authentication
- Role-Based Access Control (RBAC)

### Database & Caching
- MongoDB
- Mongoose
- Redis (Upstash)

### External Services
- IGDB API
- Upstash QStash
- Twitch OAuth 2.0
- Razorpay Payment Gateway
- Gemini API
- Cloudinary Rekognition

### Developer Tools
- Git
- GitHub
- Postman
- Vercel
- Grafana k6

---

## 🏗️ Architecture & Database Design

Baclogged uses MongoDB to persist user information, game records, reviews, reports, payments, and user-specific game data.

### Main Application Components

- **Game Discovery:** Browse, Discover, Search, Home, and Game Details.
- **Community:** Reviews, ratings, reactions, reporting, and moderation.
- **Identity:** Authentication, user profiles, and personal collections.
- **Payments:** Checkout, Razorpay order creation, payment verification, and Premium access.
- **Game Data:** IGDB API integration and persistent game records.
- **Caching:** Redis cache, rating counters, and scheduled flush.

### Application Architecture Diagram

The diagram below maps the main user-facing experiences to their API routes, external services, and MongoDB models. The nodes include links to the corresponding source files in the repository.

```mermaid
flowchart TD

subgraph ui["Frontend"]
  home["Home page"]
  lists["Browse and Discover pages"]
  nav["Navbar search"]
  game["Game and Creators pages"]
  profile["Profile pages"]
  checkout["Checkout"]
  admin["Admin reports page"]
end

subgraph api["API routes"]
  homeApi["Home API"]
  listApi["Browse and Discover APIs"]
  searchApi["Search API"]
  gameApi["Game and Creators APIs"]
  reviewApi["Reviews API"]
  reactionApi["Reactions API"]
  reportApi["Reports API"]
  adminApi["Admin reports API"]
  userApi["User, favourites and avatar APIs"]
  authApi["NextAuth"]
  payApi["Checkout, order and callback APIs"]
  webhookApi["Cloudinary webhook"]
  flushApi["Flush stats cron API"]
end

subgraph cacheLayer["Caching logic"]
  pageCache["List and search cache<br/>cache.ts"]
  gameCache["Game and review cache<br/>gameCache.ts"]
  stats["Rating counters<br/>gameStats.ts"]
end

redis[("Upstash Redis")]
mongo[("MongoDB<br/>users, games, reviews, reactions, reports, payments")]

igdb{{"IGDB and Twitch OAuth"}}
qstash{{"Upstash QStash"}}
razorpay{{"Razorpay"}}
gemini{{"Gemini API"}}
cloudinary{{"Cloudinary and Rekognition"}}
oauth{{"Google and GitHub OAuth"}}

home --> homeApi
lists --> listApi
nav --> searchApi
game -->|"game details and reviews"| gameApi
game -->|"write review"| reviewApi
game -->|"like or dislike"| reactionApi
game -->|"report review"| reportApi
game -->|"add favourite"| userApi
profile --> userApi
checkout --> payApi
checkout -->|"payment window"| razorpay
admin --> adminApi

homeApi --> mongo
listApi --> pageCache
listApi --> stats
searchApi --> pageCache
searchApi --> stats
searchApi --> mongo
searchApi -->|"fallback"| igdb
listApi --> mongo
gameApi --> gameCache
gameApi --> stats
gameApi --> mongo
gameApi -->|"missing or stale data"| igdb
reviewApi --> mongo
reviewApi -->|"invalidate"| gameCache
reviewApi -->|"update counters"| stats
reactionApi --> mongo
reportApi --> mongo
adminApi --> mongo
userApi --> mongo
authApi --> mongo
authApi --> oauth
payApi --> mongo
payApi --> razorpay

userApi -->|"screen avatar"| gemini
userApi -->|"upload avatar"| cloudinary
cloudinary -->|"moderation result"| webhookApi
webhookApi -->|"delete flagged image"| cloudinary
webhookApi --> mongo

pageCache --> redis
gameCache --> redis
stats --> redis
stats -->|"batched writes"| mongo
qstash -->|"every 5 minutes"| flushApi
flushApi --> stats
```

### Database Collections

The application uses dedicated models for its main entities:

- Users
- IGDB Games (`igdb_games`)
- Reviews
- Review Reactions
- Reports
- Payments

### Game Data Model

The IGDB game model supports:

- IGDB game ID
- Game name and slug
- Cover image
- Summary and storyline
- Genres and platforms
- Themes and game modes
- Player perspectives
- Keywords and franchises
- Release date and category
- IGDB ratings and rating counts
- Aggregated ratings and rating counts
- Screenshots, artworks, and videos
- Similar games and related game information
- Last-fetched timestamp

### Review Data Migration

The migration from RAWG to IGDB involved:

1. Reading existing game and review references.
2. Mapping legacy RAWG game slugs to corresponding IGDB game records.
3. Resolving the destination IGDB game document for each review.
4. Updating review `gameId` references to the new IGDB document IDs.
5. Preserving existing review documents and user-generated content.
6. Creating a backup of original review-to-game references.

### Database Integrity

- One review per user per game.
- Unique compound index for duplicate report prevention.
- Atomic database operations for critical review workflows.
- Database-level constraints to protect rating consistency.

---

## 🔒 Security & Reliability

- OAuth-based authentication.
- Role-based authorization.
- Server-side payment validation.
- HMAC-SHA256 payment signature verification.
- Idempotent payment callback handling.
- Database-level uniqueness constraints.
- Rate-limited review reporting.
- Automated avatar moderation and flagged-image deletion.

---

## 📈 Performance & Load Testing

Tested with Grafana k6 from a single client against an isolated Vercel staging deployment on free-tier services, seeded with synthetic data (10K games, 5K users, 100K reviews, 300K reactions).

**Game page, one user, 25 games (median / p95)**

| Source | Median | p95 |
|---|---|---|
| IGDB (first load) | 1.64 s | 3.87 s |
| MongoDB | 56 ms | 104 ms |
| Redis | 59 ms | 90 ms |

**Mixed read/write traffic at 30 req/s**

| Setup | Median | p95 | Failed requests |
|---|---|---|---|
| With Redis (3 min hold) | 69 ms | 155 ms | 0% |
| Without Redis (2 min hold) | 918 ms | 20.9 s | 0% (1,333 iterations dropped) |

- Cache hit ratios: Browse 99.9%, Discover 99.4%, Search 98.4% (cached pages and a small set of search terms), game page 19% with widely spread synthetic traffic.
- Rating consistency: a full recount across 10K games showed 0 drift.
- Test scripts are on the [`loadtest`](https://github.com/himanshugour23-dev/Review-Project/tree/loadtest) branch.

---

## 🚀 Project Highlights

- Built a full-stack game review and collection platform used by 50+ users.
- Implemented MongoDB-backed caching for the RAWG API, reporting 50% fewer redundant API calls and approximately 200 ms lower repeat-search latency.
- Added Redis caching and write-behind rating counters, load-tested with k6.
- Migrated the game data infrastructure from RAWG to IGDB while preserving existing user reviews.
- Integrated secure Razorpay payment processing.
- Developed database-level integrity mechanisms for reviews and ratings.
- Built a two-stage AI-powered avatar moderation pipeline.
- Developed an administrative reporting and moderation workflow.

---

## 👨‍💻 Author

**Himanshu Gour**

GitHub: https://github.com/himanshugour23-dev

**Live Project:** https://baclogged.in
