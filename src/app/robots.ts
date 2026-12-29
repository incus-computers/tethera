import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (process.env.APP_ORIGIN || process.env.APP_URL || "https://incuscomputers.id").replace(/\/$/, "");
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/api/", "/account", "/checkout", "/transactions"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
