/**
 * Entry point for the periodic scrape job (VPS cron / systemd timer / any
 * scheduler). Run this every 3-6 hours: `bun run scripts/scrape-once.ts`
 *
 * We run it out-of-process instead of an in-process setInterval so the web
 * server stays stateless and a scrape crash can't take the API down.
 */
import { initSchema, saveScrapeResults, recordScrapeRun } from "../src/db/schema";
import { runAllScrapers } from "../src/scrapers";

async function main() {
  await initSchema();

  console.log(`[scrape] starting run at ${new Date().toISOString()}`);
  const summary = await runAllScrapers();

  console.log(`[scrape] ok: ${summary.ok.join(", ") || "none"}`);
  if (summary.failed.length > 0) {
    for (const f of summary.failed) {
      console.error(`[scrape] FAILED ${f.source}: ${f.error}`);
    }
  }

  await saveScrapeResults(summary.prices);
  await recordScrapeRun(summary.ok, summary.failed.map((f) => f.source));

  console.log(`[scrape] saved ${summary.prices.length} price rows`);

  // Non-zero exit if EVERY source failed, so the scheduler logs show
  // a clear failure signal (rather than a silently "successful" no-op run).
  if (summary.ok.length === 0) {
    console.error("[scrape] all sources failed this run");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[scrape] fatal error:", err);
  process.exit(1);
});
