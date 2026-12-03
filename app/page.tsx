// app/page.tsx — public landing page
import styles from "./page.module.css";
import { LEAGUE } from "@/lib/league";

const FEATURES = [
  {
    title: "Live market data",
    body: `Reads Path of Exile's public stash stream and keeps a fresh snapshot of what's listed in ${LEAGUE} league.`,
  },
  {
    title: "Fast item search",
    body: "Filter listings by name, base type, item level, sockets and links, then sort by price to spot underpriced bases.",
  },
  {
    title: "Your own stash",
    body: "Log in with your Path of Exile account to pull your stash tabs and compare what you own with what's selling.",
  },
];

const STEPS = [
  {
    title: "Log in with Path of Exile",
    body: "Secure OAuth sign-in through pathofexile.com. We never see your password.",
  },
  {
    title: "Search the market",
    body: "Look up bases and finished items listed in public stash tabs right now.",
  },
  {
    title: "Craft for profit",
    body: "Buy cheap bases, craft them up, and list them where the margin is.",
  },
];

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <div className={styles.page}>
      <div className={styles.inner}>
        <nav className={styles.nav}>
          <span className={styles.brand}>PoE-TATO</span>
          <a href="/api/login" className={styles.ghost}>
            Log in
          </a>
        </nav>

        <header className={styles.hero}>
          <h1>Find the profit in every craft</h1>
          <p className={styles.lede}>
            PoE-TATO watches the Path of Exile trade market so you can find cheap bases, search live listings and decide
            what&apos;s worth crafting.
          </p>
          {error && (
            <p className={styles.error} role="alert">
              Authentication error: {error}. Please try again.
            </p>
          )}
          <a href="/api/login" className={styles.button}>
            Log in with Path of Exile
          </a>
        </header>

        <section className={styles.section} aria-labelledby="features">
          <h2 id="features">What it does</h2>
          <div className={styles.cards}>
            {FEATURES.map((f) => (
              <div key={f.title} className={styles.card}>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={styles.section} aria-labelledby="how">
          <h2 id="how">How it works</h2>
          <ol className={styles.steps}>
            {STEPS.map((s) => (
              <li key={s.title}>
                <div>
                  <strong>{s.title}</strong>
                  <span>{s.body}</span>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className={`${styles.section} ${styles.cta}`}>
          <h2>Ready to start crafting?</h2>
          <p>Sign in with your Path of Exile account to open the dashboard.</p>
          <a href="/api/login" className={styles.button}>
            Log in with Path of Exile
          </a>
        </section>

        <footer className={styles.footer}>
          This product isn&apos;t affiliated with or endorsed by Grinding Gear Games in any way.
        </footer>
      </div>
    </div>
  );
}
