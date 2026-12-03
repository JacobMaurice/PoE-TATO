// lib/stash-cache.ts
import { Redis } from "@upstash/redis";
import { LEAGUE } from "./league";

const redis = Redis.fromEnv(); // UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN

// ─── Keys ────────────────────────────────────────────────────────────────────
const STASH_INDEX_KEY = "poe:stash:index";  // Redis Set of all known tab IDs
const STASH_PREFIX    = "poe:stash:tab:";   // poe:stash:tab:<id> → JSON StashTab
const CHANGE_ID_KEY   = "poe:stash:next_change_id";
// v2: a new name so snapshots marked fresh by the old 1-hour rule are ignored.
const CRAWLED_AT_KEY  = "poe:stash:crawled_at:v2";
// v2: a new name so a lock left behind by an older deployment is ignored.
const LOCK_KEY        = "poe:stash:lock:v2";
// When the stored change ID was last known to be near the head of the river:
// set when it is seeded, or when a crawl catches up. Not when it merely
// advances, so an ID that keeps falling behind still gets re-seeded.
// v2: a new name so a timestamp written under the old rule is ignored.
const CHANGE_ID_AT_KEY = "poe:stash:next_change_id_at:v2";
const LAST_CRAWL_KEY  = "poe:stash:last_crawl"; // CrawlStatus of the latest crawl

// ─── Tuning ──────────────────────────────────────────────────────────────────
const PAGES_PER_CRAWL = 5;
const CACHE_TTL       = 3_600; // 1 hour — a tab not seen again in this time drops out
// How often a request may advance the river. Each crawl only reads a few
// seconds of new listings, so the snapshot is built up by crawling often and
// keeping tabs for CACHE_TTL, not by one big crawl an hour.
const CRAWL_INTERVAL  = 60;
const LOCK_TTL        = 30; // longer than a crawl can take; expires if one dies
// If the stored change ID hasn't been at the head of the river for this long,
// it has fallen behind (or is left over from an old database): re-seed it.
const CHANGE_ID_MAX_AGE_MS = 10 * 60 * 1000;

// ─── Types ───────────────────────────────────────────────────────────────────
export type StashTab = {
  id: string;
  public: boolean;
  accountName?: string;
  lastCharacterName?: string;
  stash?: string;
  stashType: string;
  league?: string;
  items: object[]; // omitted by the river for unlisted tabs
};

type StashData = {
  next_change_id: string;
  stashes: StashTab[];
};

/** What the latest crawl did, shown on the dashboard when it is empty. */
export type CrawlStatus = {
  at: number;
  league: string;
  start: "stored" | "seeded" | "none";
  startId?: string;
  seedError?: string;
  pages: number;
  tabsSeen: number;
  leagueTabs: number;
  caughtUp: boolean;
  error?: string;
};

export type StashCache = {
  next_change_id: string;
  stashes: StashTab[];
  fetchedAt: number;
  status?: CrawlStatus | null;
};

// ─── Main export ─────────────────────────────────────────────────────────────
/**
 * Returns all accumulated stash tabs. If the last crawl was more than
 * CRAWL_INTERVAL seconds ago, first walks up to PAGES_PER_CRAWL more river
 * pages from the stored change ID, writing each tab as its own Redis key to
 * stay well under Upstash's 10MB per-value limit.
 */
export async function getCachedPublicStashTabs(
  fetcher: (nextChangeId?: string) => Promise<StashData>,
  league = LEAGUE,
  seedChangeId?: () => Promise<string>
): Promise<StashCache> {
  // ── 1. Return store if still fresh ─────────────────────────────────────
  const crawledAt = await redis.get<number>(CRAWLED_AT_KEY);
  if (crawledAt) {
    const [stashes, changeId, status] = await Promise.all([
      readAllTabs(),
      redis.get<string>(CHANGE_ID_KEY),
      redis.get<CrawlStatus>(LAST_CRAWL_KEY),
    ]);
    return { next_change_id: changeId ?? "", stashes, fetchedAt: crawledAt, status };
  }

  // ── 2. Acquire lock — only one request crawls at a time ────────────────
  const locked = await redis.set(LOCK_KEY, "1", { ex: LOCK_TTL, nx: true });
  if (!locked) {
    return waitForStore();
  }

  // ── 3. Crawl ────────────────────────────────────────────────────────────
  // Whatever happens, release the lock and mark the crawl done, so a failed
  // crawl can't leave every later request waiting on a lock nobody holds.
  const status: CrawlStatus = {
    at: Date.now(), league, start: "none", pages: 0, tabsSeen: 0, leagueTabs: 0, caughtUp: false,
  };
  try {
    await crawl(fetcher, league, status, seedChangeId);
  } catch (err) {
    console.error("[stash-cache] Crawl failed:", err);
    status.error = errorText(err);
  } finally {
    await redis.set(LAST_CRAWL_KEY, status);
    await redis.del(LOCK_KEY);
    await redis.set(CRAWLED_AT_KEY, Date.now(), { ex: CRAWL_INTERVAL });
  }

  const [stashes, changeId] = await Promise.all([readAllTabs(), redis.get<string>(CHANGE_ID_KEY)]);
  return { next_change_id: changeId ?? "", stashes, fetchedAt: Date.now(), status };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Walks up to PAGES_PER_CRAWL river pages, recording what it did in status. */
async function crawl(
  fetcher: (nextChangeId?: string) => Promise<StashData>,
  league: string,
  status: CrawlStatus,
  seedChangeId?: () => Promise<string>
): Promise<void> {
  // Never start the river without an id: that begins at the very start of
  // the stream (years-old data from dead leagues), not at the newest listings.
  let changeId = await getStartingChangeId(status, seedChangeId);
  if (!changeId) {
    console.error("[stash-cache] No current change ID to start from; skipping crawl");
    return;
  }
  status.startId = changeId;
  console.log(`[stash-cache] Crawling ${league} from ${changeId} (${status.start})`);

  for (let i = 0; i < PAGES_PER_CRAWL; i++) {
    let data: StashData;
    try {
      data = await fetcher(changeId);
    } catch (err) {
      console.error(`[stash-cache] Fetch error on page ${i + 1}:`, err);
      status.error = `Page ${i + 1}: ${errorText(err)}`;
      break;
    }

    changeId = data.next_change_id;
    status.pages = i + 1;

    // An empty page means we've caught up with the head of the river.
    if (data.stashes.length === 0) {
      console.log(`[stash-cache] Caught up with the river after ${i} page(s)`);
      status.caughtUp = true;
      break;
    }

    const isListed = (s: StashTab) =>
      s.league === league && s.public && (s.items?.length ?? 0) > 0;
    const relevant = data.stashes.filter(isListed);
    status.tabsSeen += data.stashes.length;
    status.leagueTabs += relevant.length;

    // Tabs that were unlisted, emptied or moved to another league: drop the
    // copy we hold, if any, so their old listings stop showing. One
    // SMISMEMBER call finds which ones we hold, to keep Redis commands low.
    const others = data.stashes.filter((s) => !isListed(s));
    if (others.length > 0) {
      const held = await redis.smismember(STASH_INDEX_KEY, others.map((s) => s.id));
      const gone = others.filter((_, j) => held[j] === 1);
      if (gone.length > 0) {
        const pipeline = redis.pipeline();
        for (const tab of gone) {
          pipeline.del(`${STASH_PREFIX}${tab.id}`);
          pipeline.srem(STASH_INDEX_KEY, tab.id);
        }
        await pipeline.exec();
      }
    }

    if (relevant.length > 0) {
      const pipeline = redis.pipeline();
      for (const tab of relevant) {
        // The river always sends a tab's full current contents, so the
        // newest copy simply replaces the old one.
        pipeline.set(`${STASH_PREFIX}${tab.id}`, JSON.stringify(tab), {
          ex: CACHE_TTL,
        });
      }
      pipeline.sadd(STASH_INDEX_KEY, relevant[0].id, ...relevant.slice(1).map((t) => t.id));
      await pipeline.exec();
    }

    console.log(
      `[stash-cache] Page ${i + 1}/${PAGES_PER_CRAWL}: ${data.stashes.length} tabs, ${relevant.length} in ${league}, changeId: ${changeId}`
    );
  }

  await redis.set(CHANGE_ID_KEY, changeId);
  // Only reaching the head proves the ID is current; see CHANGE_ID_AT_KEY.
  if (status.caughtUp) await redis.set(CHANGE_ID_AT_KEY, Date.now());
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Picks where the crawl starts. Uses the stored change ID while it is known
 * to be current; otherwise asks seedChangeId for the head of the river. A
 * stale stored ID is never used: it would crawl old listings from past leagues.
 */
async function getStartingChangeId(
  status: CrawlStatus,
  seedChangeId?: () => Promise<string>
): Promise<string | undefined> {
  const [stored, storedAt] = await Promise.all([
    redis.get<string>(CHANGE_ID_KEY),
    redis.get<number>(CHANGE_ID_AT_KEY),
  ]);

  const fresh = !!stored && !!storedAt && Date.now() - storedAt < CHANGE_ID_MAX_AGE_MS;
  if (fresh) {
    status.start = "stored";
    return stored;
  }
  if (!seedChangeId) return undefined;

  try {
    const seeded = await seedChangeId();
    status.start = "seeded";
    console.log(`[stash-cache] Seeded change ID from head of river: ${seeded}`);
    await Promise.all([
      redis.set(CHANGE_ID_KEY, seeded),
      redis.set(CHANGE_ID_AT_KEY, Date.now()),
    ]);
    return seeded;
  } catch (err) {
    console.error("[stash-cache] Failed to seed change ID:", err);
    status.seedError = errorText(err);
    return undefined;
  }
}

/** Read every tab from Redis in a single pipelined round-trip. */
async function readAllTabs(): Promise<StashTab[]> {
  const ids = await redis.smembers(STASH_INDEX_KEY);
  if (!ids.length) return [];

  const pipeline = redis.pipeline();
  for (const id of ids) pipeline.get(`${STASH_PREFIX}${id}`);
  const results = await pipeline.exec() as (StashTab | string | null)[];

  // Evict IDs whose tab keys have expired from the Set
  const expiredIds = ids.filter((_, i) => results[i] === null);
  if (expiredIds.length > 0) {
    const sremPipeline = redis.pipeline();
    for (const id of expiredIds) sremPipeline.srem(STASH_INDEX_KEY, id);
    await sremPipeline.exec();
  }

  return results
    .filter((r): r is StashTab | string => r !== null)
    .map((r) => (typeof r === "string" ? JSON.parse(r) : r) as StashTab);
}

/**
 * Spin-waits up to 10s for an in-flight crawl to complete, then reads the
 * store. Falls back to the stored snapshot if the timeout is exceeded.
 */
async function waitForStore(
  timeoutMs = 10_000,
  intervalMs = 1_000
): Promise<StashCache> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await sleep(intervalMs);
    const crawledAt = await redis.get<number>(CRAWLED_AT_KEY);
    if (crawledAt) {
      const [stashes, changeId, status] = await Promise.all([
        readAllTabs(),
        redis.get<string>(CHANGE_ID_KEY),
        redis.get<CrawlStatus>(LAST_CRAWL_KEY),
      ]);
      return { next_change_id: changeId ?? "", stashes, fetchedAt: crawledAt, status };
    }
  }

  // Show what we have rather than crawl a second time alongside the first.
  console.warn("[stash-cache] Timed out waiting for crawl; showing the stored snapshot");
  const [stashes, changeId, status] = await Promise.all([
    readAllTabs(),
    redis.get<string>(CHANGE_ID_KEY),
    redis.get<CrawlStatus>(LAST_CRAWL_KEY),
  ]);
  return { next_change_id: changeId ?? "", stashes, fetchedAt: status?.at ?? Date.now(), status };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}