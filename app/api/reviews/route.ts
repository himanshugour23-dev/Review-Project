import igdbGames from "@/models/igdbGames";
import Review from "@/models/review";
import { connectToDatabase } from "@/lib/db";
import User from "@/models/User";
import { getToken } from "next-auth/jwt";
import mongoose from "mongoose";
import { cookies } from "next/headers";
import { NextResponse ,NextRequest } from "next/server";
import { ensureStats, bumpStats, getStats } from "@/lib/gameStats";
import { invalidateComments, invalidateGame } from "@/lib/gameCache";

export async function POST(req:NextRequest){

    try {
                 const token = await getToken({ req });

         if(!token?.providerId || !token?.provider) return NextResponse.json({error:"Unauthorized"}, {status: 401});
         
         await connectToDatabase () ;   

         const user = await User.findOne({
             provider: token.provider,
             providerId: token.providerId,
         })

         if(!user) return NextResponse.json("Unauthorized", {status: 401});

         const {gameId,rating,reviewText} = await req.json()  ; 

         if(!gameId || !rating) return NextResponse.json("ratings is required", {status: 400});

         const game = await igdbGames.findById(gameId);

         if(!game) return NextResponse.json("Game not found", {status: 404});
        
         const normalized = rating * 2;

        if (!Number.isInteger(normalized) || normalized < 1 || normalized > 10) {
        return NextResponse.json(
            { error: "Rating must be between 0.5 and 5 in steps of 0.5" },
            { status: 400 }
        );
        }


         const gameObjectId = new mongoose.Types.ObjectId(gameId);

         // Seed Redis counters from the game's current numbers (once, before the write).
         const reviewCountBefore = game.reviewCount ?? 0;
         const ready = await ensureStats(game.igdbId, async () => ({
            n: reviewCountBefore,
            s: Math.round((game.averageRating ?? 0) * reviewCountBefore * 2) / 2,
         }));

         // new:false returns the OLD review (null if this one was just created).
         const previous = await Review.findOneAndUpdate(
            {userId: user._id,
            gameId: gameObjectId
              },
            {
                rating,
                reviewText : reviewText ?.trim()??null 
            },
            {
                upsert : true , 
                new : false ,
                runValidators : true
            }
         )

         console.log("review taken or updated successfully") ;

         // Mongo write succeeded -> now update the counters.
         // create: +1 review, +rating | edit: only the difference
         let applied = false;
         if (ready) {
            applied = await bumpStats(
                game.igdbId,
                previous
                  ? { s: rating - (previous.rating ?? 0) }
                  : { n: 1, s: rating }
            );
         }

         // Fallback: Redis unavailable -> old behaviour (recompute and save to DB)
         if (!applied) {
            const stats = await Review.aggregate([
                { $match: { gameId: gameObjectId } },
                {
                    $group: {
                    _id: "$gameId",
                    averageRating: { $avg: "$rating" },
                    reviewCount: { $sum: 1 }
                    }
                }
                ]);

            await igdbGames.findOneAndUpdate({
                _id : gameObjectId,    
            },
            {
                averageRating :  stats[0]?.averageRating ?? 0,
                reviewCount :  stats[0]?.reviewCount ??  0
            })

            // the cached game copy holds the old numbers
            await invalidateGame(String(game.slug).toLowerCase());
         }

         // review list changed -> drop the cached list
         await invalidateComments(String(gameObjectId));

         const live = await getStats(game.igdbId);

    return NextResponse.json({
        success : true,
        ...(live ? { reviewCount: live.reviewCount, averageRating: live.averageRating } : {}),
    })
    }   catch (error) {
          console.error("Review API error:", error);
         return NextResponse.json(
          { error: "Something went wrong" },
          { status: 500 }
    );
  }
}