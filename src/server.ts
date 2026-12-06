import { Hono } from "hono";
import { readFile } from "node:fs/promises";
import { api } from "./api/routes";
import { rateLimiter } from "./api/rateLimiter";
import { initSchema, getLastScrapeRun, getLatestPrices, logApiRequest } from "./db/schema";

const app = new Hono();

// Canonical public origin, used for robots/sitemap/canonical metadata.
const SITE_URL = (process.env.PUBLIC_URL ?? "https://fuel.kashifkhan.dev").replace(/\/$/, "");

// Rate limit: 30 requests burst, refilling at 1/sec (≈60/min sustained).
// Generous enough for normal use/dev poking, tight enough to blunt scraping-of-the-scraper.
app.use("/api/*", rateLimiter({ capacity: 30, refillPerSecond: 1 }));
app.route("/api", api);

// Log page views the same way /api/* logs requests, so admin stats cover both.
app.use("/", async (c, next) => {
  await next();
  logApiRequest(c.req.method, c.req.path, c.res.status).catch(() => {});
});

// Single page: current prices + last-updated + API docs, per the brief.
app.get("/", async (c) => {
  const [rows, lastRun] = await Promise.all([getLatestPrices(), getLastScrapeRun()]);
  let template = await readFile(new URL("./web/index.html", import.meta.url), "utf-8");

  const html = template
    .replace("__PRICES_JSON__", JSON.stringify(rows))
    .replace(
      "__LAST_UPDATED__",
      lastRun
        ? new Date(lastRun.ran_at as string).toLocaleString("en-PK", {
            timeZone: "Asia/Karachi",
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          }).replace(/(\d{2}:\d{2})\s*(am|pm)/i, (_, t, ap) => `${t} ${ap.toUpperCase()}`) + " PKT"
        : "not yet run",
    );
  return c.html(html);
});

// SEO discovery files. JSON API responses are not meant to be indexed, but the
// landing page is; admin endpoints are kept out of crawlers' reach.
app.get("/robots.txt", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  return c.text(`User-agent: *\nAllow: /\nDisallow: /api/admin/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
});

app.get("/sitemap.xml", (c) => {
  return c.body(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${SITE_URL}/</loc>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`,
    200,
    { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  );
});

// Social preview image (Open Graph / Twitter cards).
app.get("/og.png", async (c) => {
  const img = await readFile(new URL("./web/og.png", import.meta.url));
  return new Response(img, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
});

const port = Number.parseInt(process.env.PORT ?? "3000", 10);

initSchema()
  .then(() => {
    console.log(`fuel-api listening on :${port}`);
  })
  .catch((err) => {
    console.error("failed to init schema:", err);
    process.exit(1);
  });

export default {
  port,
  // Bind to loopback by default so the app is only reachable through nginx.
  // Set HOST=0.0.0.0 if you need direct access (e.g. a container platform).
  hostname: process.env.HOST ?? "127.0.0.1",
  fetch: app.fetch,
};
