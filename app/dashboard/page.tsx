// app/dashboard/page.tsx
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getProfile, getPublicStashTabs } from "@/lib/poe-api";
import type { CrawlStatus, StashTab } from "@/lib/stash-cache";
import StashButton from "./StashButton";
import ItemSearch, { type ModLine, type StashItem } from "./ItemSearch";
import styles from "./dashboard.module.css";
import { LEAGUE } from "@/lib/league";
import { modTiers } from "@/lib/mod-tiers";

// A crawl of the stash river can take longer than the default function
// timeout; 60s is the most the Vercel Hobby plan allows.
export const maxDuration = 60;

// The whole snapshot is sent to the browser for client-side filtering. A full
// hour of crawled tabs with every field the river returns can run to tens of
// megabytes, which crashes the page, so send only the fields the search uses
// and at most this many items.
const MAX_CLIENT_ITEMS = 3000;

type RawItem = Omit<Partial<StashItem>, "implicitMods" | "explicitMods"> & Record<string, unknown>;

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function bool(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}
/**
 * Mod lines arrive either as plain strings or as ItemMod objects
 * ({ description, flags: { crafted, fractured, ... } }), depending on the API
 * version. Rendering an object as text is what crashed the dashboard before.
 */
function modLines(v: unknown): ModLine[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const lines: ModLine[] = [];
  for (const m of v) {
    if (typeof m === "string") {
      lines.push({ text: m });
    } else if (m && typeof m === "object" && typeof (m as { description?: unknown }).description === "string") {
      const mod = m as { description: string; flags?: Record<string, unknown> };
      lines.push({
        text: mod.description,
        crafted: mod.flags?.crafted === true || undefined,
        fractured: mod.flags?.fractured === true || undefined,
      });
    }
  }
  return lines;
}
/** Crafted and fractured mods in the older format come as separate arrays. */
function flagged(v: unknown, flag: "crafted" | "fractured"): ModLine[] {
  return (modLines(v) ?? []).map((m) => ({ ...m, [flag]: true }));
}

/**
 * Labels the rolled mods of magic and rare items with their tiers (P7, S5,
 * P7 + P12). Crafted mods have no tier; uniques have fixed mods.
 */
function addTiers(mods: ModLine[], item: RawItem, prefixes?: number, suffixes?: number) {
  const frame = num(item.frameType);
  if (frame !== 1 && frame !== 2) return;
  const rolled = mods.filter((m) => !m.crafted);
  if (rolled.length === 0) return;
  const influences = item.influences && typeof item.influences === "object"
    ? Object.entries(item.influences as Record<string, unknown>).filter(([, v]) => v === true).map(([k]) => k)
    : [];
  try {
    const tiers = modTiers(rolled.map((m) => m.text), str(item.baseType), influences, { prefixes, suffixes });
    rolled.forEach((m, i) => { if (tiers[i]) m.tier = tiers[i]; });
  } catch (err) {
    console.error("[dashboard] Mod tier lookup failed:", err);
  }
}

/** Copies only the fields ItemSearch reads, with the types it expects. */
function toStashItem(item: RawItem, tab: StashTab): StashItem {
  const properties = Array.isArray(item.properties)
    ? item.properties
        .filter((p) => p && typeof p.name === "string" && Array.isArray(p.values))
        .map((p) => ({
          name: p.name,
          values: p.values.filter(
            (v): v is [string, number] => Array.isArray(v) && typeof v[0] === "string"
          ),
        }))
    : undefined;
  const requirements = Array.isArray(item.requirements)
    ? item.requirements
        .filter((r) => r && typeof r.name === "string" && Array.isArray((r as { values?: unknown }).values))
        .map((r) => {
          const v = (r as unknown as { values: [string, number][] }).values[0]?.[0];
          return { name: r.name, value: parseInt(String(v ?? ""), 10) || 0 };
        })
    : undefined;
  const sockets = Array.isArray(item.sockets)
    ? item.sockets
        .filter((s) => s && typeof s.group === "number")
        .map((s) => ({ group: s.group, attr: str(s.attr) ?? "", sColour: str(s.sColour) ?? "W" }))
    : undefined;
  const name = str(item.name) ?? "";
  const typeLine = str(item.typeLine) ?? str(item.baseType) ?? name;
  const extended = item.extended as { prefixes?: unknown; suffixes?: unknown } | undefined;
  const prefixes = num(extended?.prefixes);
  const suffixes = num(extended?.suffixes);
  const explicitMods = [
    ...flagged(item.fracturedMods, "fractured"),
    ...(modLines(item.explicitMods) ?? []),
    ...flagged(item.craftedMods, "crafted"),
  ];
  addTiers(explicitMods, item, prefixes, suffixes);

  return {
    id: str(item.id),
    name,
    typeLine,
    baseType: str(item.baseType),
    // A tab named "~price 1 chaos" prices every item in it that has no note.
    note: str(item.note) ?? (str(tab.stash)?.startsWith("~") ? str(tab.stash) : undefined),
    frameType: num(item.frameType),
    ilvl: num(item.ilvl),
    icon: str(item.icon),
    corrupted: bool(item.corrupted),
    identified: bool(item.identified),
    mirrored: bool(item.mirrored),
    split: bool(item.split),
    synthesised: bool(item.synthesised),
    fractured: bool(item.fractured),
    implicitMods: modLines(item.implicitMods),
    explicitMods,
    prefixes,
    suffixes,
    requirements,
    properties,
    sockets,
    quality: num(item.quality),
    gemLevel: num(item.gemLevel),
    w: num(item.w),
    h: num(item.h),
    x: num(item.x),
    y: num(item.y),
    accountName: str(tab.accountName),
    characterName: str(tab.lastCharacterName),
    stashName: str(tab.stash),
  };
}

function timeAgo(ms: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} hr ago`;
}

/** One line on what the last crawl did, for the empty-snapshot state. */
function describeCrawl(status: CrawlStatus | null | undefined): string | undefined {
  if (!status) return undefined;
  const when = `Last crawl ${timeAgo(status.at)}`;
  if (status.start === "none") {
    return `${when}: couldn't get a current change ID${status.seedError ? ` (${status.seedError})` : ""}, so nothing was fetched.`;
  }
  const from = status.start === "seeded" ? "the newest change ID" : "the stored change ID";
  const parts = [
    `${when} started from ${from}`,
    `read ${status.pages} page${status.pages === 1 ? "" : "s"} with ${status.tabsSeen} stash tabs`,
    `${status.leagueTabs} listed in ${status.league}`,
  ];
  if (status.caughtUp) parts.push("caught up with the newest listings");
  let line = parts.join(", ") + ".";
  if (status.error) line += ` Error: ${status.error}`;
  return line;
}

export default async function Dashboard() {
  const cookieStore = await cookies();
  const token = cookieStore.get("poe_access_token");
  if (!token) redirect("/");

  const [profile, stashData] = await Promise.all([
    getProfile(),
    getPublicStashTabs(),
  ]);

  const allItems: StashItem[] = stashData.stashes
    .filter((s) => s.league === LEAGUE && s.public && Array.isArray(s.items))
    .flatMap((s) =>
      (s.items as RawItem[])
        .filter((item) => item && typeof item === "object")
        .map((item) => toStashItem(item, s))
    );
  // Priced listings first, then cap what is sent to the browser.
  const priced = allItems.filter((item) => item.note);
  const unpriced = allItems.filter((item) => !item.note);
  const leagueItems = [...priced, ...unpriced].slice(0, MAX_CLIENT_ITEMS);

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <div className={styles.row}>
            <a href="/" className={`${styles.brand} ${styles.display}`}>PoE-TATO</a>
            <span className={styles.chip}>{LEAGUE} league</span>
            <span className={styles.small}>Market snapshot · refreshed {timeAgo(stashData.fetchedAt)}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.account}>Signed in as <strong>{str(profile.name) ?? "your account"}</strong></span>
            <a href="/api/logout" className={styles.button}>Log out</a>
          </div>
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.heading}>
          <div>
            <h1 className={styles.display}>Market search</h1>
            <p>Public stash listings in {LEAGUE}. Find underpriced bases and finished items.</p>
          </div>
        </section>

        <ItemSearch
          items={leagueItems}
          league={LEAGUE}
          sidebarExtra={<StashButton league={LEAGUE} />}
          emptyNote={describeCrawl(stashData.status)}
          totalCount={allItems.length}
        />

        <footer className={styles.footer}>
          This product isn&apos;t affiliated with or endorsed by Grinding Gear Games in any way.
        </footer>
      </main>
    </div>
  );
}
