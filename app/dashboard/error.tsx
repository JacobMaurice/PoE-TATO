"use client";

import styles from "./dashboard.module.css";

/** Shown instead of Next's blank "Application error" page if the dashboard fails. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <div className={styles.panel} role="alert">
          <h1 className={styles.display}>The dashboard couldn&apos;t load</h1>
          <p className={styles.hint}>{error.message || "Unknown error"}{error.digest ? ` (ref ${error.digest})` : ""}</p>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => reset()}>Try again</button>
            <a href="/api/logout" className={styles.button}>Log out</a>
          </div>
        </div>
      </main>
    </div>
  );
}
