
import { searchIGDBGames } from "@/lib/igdb";
import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import Game from "@/models/igdbGames";
import { cachedSearch } from "@/lib/cache";
import { overlayStats } from "@/lib/gameStats";
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const query = searchParams.get("query")?.trim();

    if (!query) {
      return NextResponse.json(
        { error: "No query provided" },
        { status: 400 }
      );
    }

    const load = async () => {
      await connectToDatabase();

      const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

      const escapedQuery = query.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );

      const existingGames = await Game.find({
        name: { $regex: escapedQuery, $options: "i" },
      })
        .sort({ igdbRating: -1 })
        .limit(10)
        .lean();

      const isFresh =
        existingGames.length > 0 &&
        existingGames.every(
          (game) =>
            game.lastFetched &&
            Date.now() -
              new Date(game.lastFetched).getTime() <
              THIRTY_DAYS
        );

      if (isFresh) {
        return existingGames;
      }

      const igdbGames = await searchIGDBGames(query);

      const cleanedGames = igdbGames
        .filter((game: any) => game.coverImage)
        .sort(
          (a: any, b: any) =>
            (b.igdbRating ?? 0) - (a.igdbRating ?? 0)
        )
        .slice(0, 10);

      if (cleanedGames.length > 0) {
        await Game.bulkWrite(
          cleanedGames.map((game: any) => ({
            updateOne: {
              filter: { igdbId: game.igdbId },
              update: {
                $set: {
                  ...game,
                  lastFetched: new Date(),
                },
              },
              upsert: true,
            },
          }))
        );
      }

      const savedGames = await Game.find({
        igdbId: {
          $in: cleanedGames.map((game: any) => game.igdbId),
        },
      })
        .sort({ igdbRating: -1 })
        .lean();

      return savedGames;
    };

    const games = await cachedSearch(query, load);
    return NextResponse.json(await overlayStats(games));
  } catch (error) {
    console.error("Error in GET /api/games/search:", error);

    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 }
    );
  }
}
