/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    remotePatterns: [{ protocol: "https", hostname: "i.scdn.co", port: "", pathname: "/image/**", search: "" }],
  },
  async rewrites() {
    const upstream = process.env.GRAPHQL_INTERNAL_URL;
    if (!upstream || process.env.NEXT_PUBLIC_GRAPHQL_API_URL !== "/api/graphql") return [];
    return [
      { source: "/api/graphql", destination: upstream },
      { source: "/api/spotify/:path*", destination: new globalThis.URL("spotify/:path*", upstream).href },
    ];
  },
  async headers() {
    const revision = process.env.VERCEL_GIT_COMMIT_SHA;
    const deployment = process.env.VERCEL_URL;
    const releaseHeaders = revision && /^[a-f0-9]{40}$/.test(revision) &&
      deployment && /^[a-z0-9-]+\.vercel\.app$/.test(deployment)
      ? [{
          source: "/login",
          headers: [
            { key: "X-App-Revision", value: revision },
            { key: "X-App-Deployment", value: deployment },
          ],
        }]
      : [];
    return [...releaseHeaders, {
      source: "/api/auth/google/:path*",
      headers: [{ key: "Cache-Control", value: "no-store" }],
    }, {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    }];
  },
};
