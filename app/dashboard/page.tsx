// app/dashboard/page.tsx
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getProfile, getPublicStashTabs } from "@/lib/poe-api";
import type { CrawlStatus } from "@/lib/stash-cache";
import StashButton from "./StashButton";
import ItemSearch, { type StashItem } from "./ItemSearch";
import styles from "./dashboard.module.css";
import { LEAGUE } from "@/lib/league";

// A crawl of the stash river can take longer than the default function
// timeout; 60s is the most the Vercel Hobby plan allows.
export const maxDuration = 60;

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

  const leagueItems: StashItem[] = stashData.stashes
    .filter((s) => s.league === LEAGUE && s.public)
    .flatMap((s) =>
      (s.items as StashItem[]).map((item) => ({
        ...item,
        accountName: s.accountName,
        characterName: s.lastCharacterName,
        stashName: s.stash,
      }))
    );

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
            <span className={styles.account}>Signed in as <strong>{profile.name}</strong></span>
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
        />

        <footer className={styles.footer}>
          This product isn&apos;t affiliated with or endorsed by Grinding Gear Games in any way.
        </footer>
      </main>
    </div>
  );
}
