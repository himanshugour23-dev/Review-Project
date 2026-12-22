import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  output : "standalone",
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "media.rawg.io",
        pathname: "/media/**",
        
      },
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
        pathname: "**", // allow all paths
      },
      {
        protocol: "https",
        hostname: "images.igdb.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
        pathname: "/**",
      }
    ],
    formats : ["image/webp"],
    minimumCacheTTL : 60*60*24*30 ,
    dangerouslyAllowSVG: true,
  },
};

export default nextConfig;
