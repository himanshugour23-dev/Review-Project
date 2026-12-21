import { NextResponse, NextRequest } from "next/server";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/db";
import IGDBGame from "@/models/igdbGames";
import Review from "@/models/review";
import User from "@/models/User";
import ReviewReaction from "@/models/reviewReaction";
import { getToken } from "next-auth/jwt";
import { cachedGame, cachedComments } from "@/lib/gameCache";
import { getStats } from "@/lib/gameStats";

import {
  getIGDBGameDetails,
  getIGDBGameDLC,
  searchIGDBGames,
} from "@/lib/igdb";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  try {
    await connectToDatabase();
    const { slug } = await params;
    const requestedSlug = slug.trim();

    // Everything about the game itself (Mongo -> IGDB fallback -> refresh).
    // Runs only on a cache miss. Returns null when the game doesn't exist.
    const loadGame = async (): Promise<any | null> => {
      // 1. Check MongoDB
      let game: any = await IGDBGame.findOne({ slug: requestedSlug }).lean();
      let fetchedFromIGDBThisRequest = false;

      // 2. If exact slug lookup fails, check case-insensitively
      if (!game) {
        const escapedSlug = requestedSlug.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&"
        );

        game = await IGDBGame.findOne({
          slug: {
            $regex: `^${escapedSlug}$`,
            $options: "i",
          },
        }).lean();
      }

      // 3. If game does not exist in MongoDB, fetch from IGDB
      if (!game) {
        // Convert slug into searchable text    // this Is done by GPT
        const searchQuery = requestedSlug.replace(/-/g, " ");
        const igdbResults = await searchIGDBGames(searchQuery);
        const matchedGame = igdbResults.find(
          (item) =>
            item.slug.toLowerCase() === requestedSlug.toLowerCase()
        );
        if (!matchedGame) {
          return null;
        }

        // 4. Fetch complete game details and DLC
        const [detailsResult, dlcResult] = await Promise.allSettled([
          getIGDBGameDetails(matchedGame.igdbId),
          getIGDBGameDLC(matchedGame.igdbId),
        ]);

        const details =
          detailsResult.status === "fulfilled"
            ? detailsResult.value
            : null;

        const dlc =
          dlcResult.status === "fulfilled"
            ? dlcResult.value
            : [];

        // 5. Construct complete game document
        const newGame = {
          ...matchedGame,
          ...(details ?? {}),
          igdbId: matchedGame.igdbId,
          slug: matchedGame.slug,
          detailsFetched: !!details,
          lastFetched: new Date(),
          igdbDetails: {
            ...details?.igdbDetails,
            dlc,
          },
        };

        game = await IGDBGame.findOneAndUpdate(
          { igdbId: matchedGame.igdbId },
          { $set: newGame },
          {
            new: true,
            upsert: true,
            setDefaultsOnInsert: true,
          }
        ).lean();
        if (!game) {
          throw new Error("Unable to save game");
        }

        fetchedFromIGDBThisRequest = true;

        if (detailsResult.status === "rejected") {
          console.error(
            "IGDB game details fetch failed:",
            detailsResult.reason
          );
        }

        if (dlcResult.status === "rejected") {
          console.error(
            "IGDB DLC fetch failed:",
            dlcResult.reason
          );
        }
      }

      // 7. Final game existence check
      if (!game) return null;

      // 11. Refresh details if not fetched successfully
      // Do not retry immediately if the initial IGDB fallback
      // already attempted the fetch in this request.
      const needsRefresh = !game.detailsFetched && !fetchedFromIGDBThisRequest;
      if (needsRefresh) {
        const [detailsResult, dlcResult] = await Promise.allSettled([
          getIGDBGameDetails(game.igdbId),
          getIGDBGameDLC(game.igdbId),
        ]);

        const update: Record<string, any> = {};

        if (
          detailsResult.status === "fulfilled" &&
          detailsResult.value
        ) {
          const details = detailsResult.value;

          update.summary = details.summary ?? game.summary;
          update.storyline = details.storyline ?? game.storyline;

          update.totalRating =
            details.totalRating ?? game.totalRating;

          update.totalRatingCount =
            details.totalRatingCount ?? game.totalRatingCount;

          update.igdbRating =
            details.igdbRating ?? game.igdbRating;

          update.igdbRatingCount =
            details.igdbRatingCount ?? game.igdbRatingCount;

          update.metacritic =
            details.metacritic ?? game.metacritic;

          update.aggregatedRatingCount =
            details.aggregatedRatingCount ??
            game.aggregatedRatingCount;

          update.hypes = details.hypes ?? game.hypes;
          update.category = details.category ?? game.category;

          update.parentGameId =
            details.parentGameId ?? game.parentGameId;

          update.genres = details.genres ?? game.genres;
          update.platforms = details.platforms ?? game.platforms;
          update.themes = details.themes ?? game.themes;
          update.gameModes = details.gameModes ?? game.gameModes;

          update.playerPerspectives =
            details.playerPerspectives ??
            game.playerPerspectives;

          update.keywords = details.keywords ?? game.keywords;
          update.franchises = details.franchises ?? game.franchises;

          update.screenshots = details.screenshots?.length
            ? details.screenshots
            : game.screenshots ?? [];

          update.videos = details.videos?.length
            ? details.videos
            : game.videos ?? [];

          update.similarGames = details.similarGames?.length
            ? details.similarGames
            : game.similarGames ?? [];

          update.artworks = details.artworks?.length
            ? details.artworks
            : game.artworks ?? [];

          // Developers and publishers are stored for premium users
          update.igdbDetails = {
            ...game.igdbDetails,

            developers:
              details.igdbDetails?.developers ??
              game.igdbDetails?.developers ??
              [],

            publishers:
              details.igdbDetails?.publishers ??
              game.igdbDetails?.publishers ??
              [],

            websites:
              details.igdbDetails?.websites ??
              game.igdbDetails?.websites ??
              [],

            dlc: game.igdbDetails?.dlc ?? [],
          };

          update.detailsFetched = true;
        }

        // Update DLC independently
        if (
          dlcResult.status === "fulfilled" &&
          dlcResult.value
        ) {
          update.igdbDetails = {
            ...game.igdbDetails,
            ...update.igdbDetails,
            dlc: dlcResult.value,
          };
        }

        // Save successful updates
        if (
          detailsResult.status === "fulfilled" ||
          dlcResult.status === "fulfilled"
        ) {
          update.lastFetched = new Date();

          await IGDBGame.findByIdAndUpdate(
            game._id,
            { $set: update }
          );

          game = {
            ...game,
            ...update,
          };
        }

        if (detailsResult.status === "rejected") {
          console.error(
            "IGDB game details fetch failed:",
            detailsResult.reason
          );
        }

        if (dlcResult.status === "rejected") {
          console.error(
            "IGDB DLC fetch failed:",
            dlcResult.reason
          );
        }
      }

      return game;
    };

    // Cached game (1 day, newest 300 games) + auth token in parallel.
    // A game whose IGDB details failed to load is not cached, so it retries next time.
    const [game, token] = await Promise.all([
      cachedGame<any>(
        requestedSlug.toLowerCase(),
        loadGame,
        (g) => g.detailsFetched === true
      ),
      getToken({ req }),
    ]);

    if (!game) {
      return NextResponse.json(
        { error: "Game not found" },
        { status: 404 }
      );
    }

    // 8. Fetch user information (never cached)
    const userPromise =
      token?.userId && token?.provider && token?.providerId
        ? User.findOne({
            provider: token.provider as "google" | "github",
            providerId: token.providerId,
          }).lean()
        : Promise.resolve(null);

    // 9. Reviews: cached 5 min, invalidated when a review is written.
    // Reaction counts are NOT in here; they are added live below.
    const loadReviews = () =>
      Review.find({
        gameId: game._id,
      })
        .populate({
          path: "userId",
          model: User,
          select: "name avatar",
        })
        .sort({ createdAt: -1 })
        .lean();

    const [user, reviews, stats] = await Promise.all([
      userPromise,
      cachedComments<any[]>(String(game._id), loadReviews as any),
      getStats(game.igdbId),
    ]);

    const expiresAt = (user as any)?.subscription?.expiresAt;
    const isPremium = (user as any)?.subscription?.isPremium === true && !!expiresAt && new Date(expiresAt) > new Date();

    // 12. Get review IDs (cached reviews come back as JSON, so ids are strings.
    // Aggregate does not auto-cast, so convert to ObjectId here.)
    const reviewIds = reviews.map(
      (review: any) => new mongoose.Types.ObjectId(String(review._id))
    );

    const userId = token?.userId || null;

    // 13. Aggregate reaction counts
    const reactionCountsPromise =
      reviewIds.length > 0
        ? ReviewReaction.aggregate([
            {
              $match: {
                reviewId: { $in: reviewIds },
              },
            },
            {
              $group: {
                _id: {
                  reviewId: "$reviewId",
                  type: "$type",
                },
                count: { $sum: 1 },
              },
            },
          ])
        : Promise.resolve([]);

    // 14. Fetch current user's reactions
    const myReactionsPromise =
      userId && reviewIds.length > 0
        ? ReviewReaction.find({
            userId,
            reviewId: { $in: reviewIds },
          }).select("reviewId type")
        : Promise.resolve([]);

    const [reactionCounts, mine] = await Promise.all([
      reactionCountsPromise,
      myReactionsPromise,
    ]);

    // 15. Build reaction count map
    const countMap: Record<
      string,
      { likes: number; dislikes: number }
    > = {};

    for (const reaction of reactionCounts) {
      const id = reaction._id.reviewId.toString();

      if (!countMap[id]) {
        countMap[id] = {
          likes: 0,
          dislikes: 0,
        };
      }

      if (reaction._id.type === "like") {
        countMap[id].likes = reaction.count;
      }

      if (reaction._id.type === "dislike") {
        countMap[id].dislikes = reaction.count;
      }
    }

    // 16. Build current user's reaction map
    const myReactions: Record<
      string,
      "like" | "dislike"
    > = {};

    for (const reaction of mine) {
      myReactions[reaction.reviewId.toString()] =
        reaction.type;
    }

    // 17. Enrich reviews
    const enrichedReviews = reviews.map((review: any) => {
      const id = String(review._id);

      return {
        ...review,
        likes: countMap[id]?.likes || 0,
        dislikes: countMap[id]?.dislikes || 0,
        reaction: myReactions[id] || null,
      };
    });

    // 18. Prepare game response (live rating numbers from Redis override the cached copy)
    const responseGame: any = {
      ...game,
      ...(stats
        ? {
            reviewCount: stats.reviewCount,
            averageRating: stats.averageRating,
          }
        : {}),
      igdbDetails: game.igdbDetails
        ? { ...game.igdbDetails }
        : game.igdbDetails,
    };

    // 19. Remove premium-only fields for free users
    if (!isPremium) {
      delete responseGame.artworks;

      if (responseGame.igdbDetails) {
        delete responseGame.igdbDetails.developers;
        delete responseGame.igdbDetails.publishers;
      }
    }

    // 20. Return response
    return NextResponse.json({
      game: responseGame,
      reviews: enrichedReviews,
    });

  } catch (error) {
    console.error("Game detail error:", error);

    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 }
    );
  }
}