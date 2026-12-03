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
const LOCK_KEY        = "poe:stash:lock";
const CHANGE_ID_AT_KEY = "poe:stash:next_change_id_at"; // when CHANGE_ID_KEY was last advanced

// ─── Tuning ──────────────────────────────────────────────────────────────────
const PAGES_PER_CRAWL = 5;
const CACHE_TTL       = 3_600; // 1 hour — a tab not seen again in this time drops out
// How often a request may advance the river. Each crawl only reads a few
// seconds of new listings, so the snapshot is built up by crawling often and
// keeping tabs for CACHE_TTL, not by one big crawl an hour.
const CRAWL_INTERVAL  = 60;
const LOCK_TTL        = 60;
// A stored change ID older than this is further behind the head of the river
// than PAGES_PER_CRAWL pages can catch up on, so re-seed it instead.
const CHANGE_ID_MAX_AGE_MS = 60 * 60 * 1000;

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

export type StashCache = {
  next_change_id: string;
  stashes: StashTab[];
  fetchedAt: number;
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
    const stashes = await readAllTabs();
    const changeId = (await redis.get<string>(CHANGE_ID_KEY)) ?? "";
    return { next_change_id: changeId, stashes, fetchedAt: crawledAt };
  }

  // ── 2. Acquire lock — only one request crawls at a time ────────────────
  const locked = await redis.set(LOCK_KEY, "1", { ex: LOCK_TTL, nx: true });
  if (!locked) {
    return waitForStore(fetcher, league);
  }

  // ── 3. Cold crawl ───────────────────────────────────────────────────────
  // Never start the river without an id: that begins at the very start of
  // the stream (years-old data from dead leagues), not at the newest listings.
  let changeId = await getStartingChangeId(seedChangeId);

  for (let i = 0; i < PAGES_PER_CRAWL; i++) {
    let data: StashData;
    try {
      data = await fetcher(changeId);
    } catch (err) {
      console.error(`[stash-cache] Fetch error on page ${i}:`, err);
      break;
    }

    changeId = data.next_change_id;

    // An empty page means we've caught up with the head of the river.
    if (data.stashes.length === 0) {
      console.log(`[stash-cache] Caught up with the river after ${i} page(s)`);
      break;
    }

    const relevant = data.stashes.filter(
      (s) => s.league === league && s.public && (s.items?.length ?? 0) > 0
    );

    // Tabs that were unlisted, emptied or moved to another league: drop any
    // copy we hold so their old listings stop showing.
    const gone = data.stashes.filter(
      (s) => !(s.league === league && s.public) || (s.items?.length ?? 0) === 0
    );
    if (gone.length > 0) {
      const pipeline = redis.pipeline();
      for (const tab of gone) {
        pipeline.del(`${STASH_PREFIX}${tab.id}`);
        pipeline.srem(STASH_INDEX_KEY, tab.id);
      }
      await pipeline.exec();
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
      for (const tab of relevant) {
        pipeline.sadd(STASH_INDEX_KEY, tab.id);
      }
      await pipeline.exec();
    }

    console.log(
      `[stash-cache] Page ${i + 1}/${PAGES_PER_CRAWL}: ${data.stashes.length} tabs, ${relevant.length} in ${league}, changeId: ${changeId}`
    );
  }

  if (changeId) {
    await Promise.all([
      redis.set(CHANGE_ID_KEY, changeId),
      redis.set(CHANGE_ID_AT_KEY, Date.now()),
    ]);
  }

  // Release the lock so a later crawl isn't blocked for a full LOCK_TTL.
  await redis.del(LOCK_KEY);

  // Mark the store as fresh — this key expiring is what triggers the next crawl
  const now = Date.now();
  await redis.set(CRAWLED_AT_KEY, now, { ex: CRAWL_INTERVAL });

  const stashes = await readAllTabs();
  return { next_change_id: changeId ?? "", stashes, fetchedAt: now };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Picks where the crawl starts. Uses the stored change ID while it is recent;
 * if it is missing or stale, asks seedChangeId for the current head of the
 * river. Falls back to the stored ID (or undefined) if seeding fails.
 */
async function getStartingChangeId(
  seedChangeId?: () => Promise<string>
): Promise<string | undefined> {
  const [stored, storedAt] = await Promise.all([
    redis.get<string>(CHANGE_ID_KEY),
    redis.get<number>(CHANGE_ID_AT_KEY),
  ]);

  const fresh = !!stored && !!storedAt && Date.now() - storedAt < CHANGE_ID_MAX_AGE_MS;
  if (fresh || !seedChangeId) return stored ?? undefined;

  try {
    const seeded = await seedChangeId();
    console.log(`[stash-cache] Seeded change ID from head of river: ${seeded}`);
    await Promise.all([
      redis.set(CHANGE_ID_KEY, seeded),
      redis.set(CHANGE_ID_AT_KEY, Date.now()),
    ]);
    return seeded;
  } catch (err) {
    console.error("[stash-cache] Failed to seed change ID:", err);
    console.warn(`[stash-cache] Falling back to stored change ID: ${stored ?? "none"}`);
    return stored ?? undefined;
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
 * store. Falls back to a single live fetch if the timeout is exceeded.
 */
async function waitForStore(
  fetcher: (nextChangeId?: string) => Promise<StashData>,
  league: string,
  timeoutMs = 10_000,
  intervalMs = 1_000
): Promise<StashCache> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await sleep(intervalMs);
    const crawledAt = await redis.get<number>(CRAWLED_AT_KEY);
    if (crawledAt) {
      const stashes = await readAllTabs();
      const changeId = (await redis.get<string>(CHANGE_ID_KEY)) ?? "";
      return { next_change_id: changeId, stashes, fetchedAt: crawledAt };
    }
  }

  console.warn("[stash-cache] Timed out waiting for crawl, falling back to single fetch");
  const changeId = await redis.get<string>(CHANGE_ID_KEY);
  if (!changeId) {
    // No id means the start of the stream, which holds nothing useful.
    return { next_change_id: "", stashes: [], fetchedAt: Date.now() };
  }
  const data = await fetcher(changeId);
  return {
    next_change_id: data.next_change_id,
    stashes: data.stashes.filter((s) => s.league === league && s.public),
    fetchedAt: Date.now(),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}