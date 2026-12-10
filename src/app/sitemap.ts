import type { MetadataRoute } from "next";
import { site } from "@/content/site";
import { SPORTS_CONTENT } from "@/content/sports";
import { sportBookingPath } from "@/lib/booking/links";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${site.url}/`, changeFrequency: "daily", priority: 1 },
    // The sports' own booking pages (sports with written copy; their courts come from the database).
    ...SPORTS_CONTENT.map((s) => ({ url: `${site.url}${sportBookingPath(s.slug)}`, changeFrequency: "daily" as const, priority: 0.8 })),
    { url: `${site.url}/cancellation-policy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${site.url}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${site.url}/privacy`, changeFrequency: "yearly", priority: 0.3 },
  ];
}
