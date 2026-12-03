"use client";

import { useState } from "react";
import styles from "./dashboard.module.css";

type StashTab = {
  id: string;
  name: string;
  type: string;
};

type StashWithItems = StashTab & {
  items: object[];
};

/** "My stash" panel: loads the signed-in account's tabs for the league. */
export default function StashButton({ league }: { league: string }) {
  const [stashes, setStashes] = useState<StashWithItems[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function fetchStashes() {
    setLoading(true);
    setError(null);

    try {
      // 1. Get the list of stash tabs
      const res = await fetch(`/api/poe/stashes?league=${encodeURIComponent(league)}`);
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error ?? "Request failed");
      }
      const { stashes: stashList }: { stashes: StashTab[] } = await res.json();

      // 2. Fetch items for each stash tab one at a time
      const stashesWithItems: StashWithItems[] = [];
      for (const stash of stashList) {
        const itemRes = await fetch(
          `/api/poe/stashes/${stash.id}?league=${encodeURIComponent(league)}`
        );
        if (!itemRes.ok) {
          stashesWithItems.push({ ...stash, items: [] });
          continue;
        }
        const { stash: stashData } = await itemRes.json();
        stashesWithItems.push({ ...stash, items: stashData.items ?? [] });
      }

      setStashes(stashesWithItems);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.panel}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2 className={`${styles.panelTitle} ${styles.display}`}>My stash</h2>
        <button
          type="button"
          className={`${styles.button} ${styles.primary}`}
          onClick={fetchStashes}
          disabled={loading}
        >
          {loading ? "Loading…" : stashes ? "Refresh" : "Load tabs"}
        </button>
      </div>

      {error && <p className={styles.error} role="alert">{error}</p>}

      {!stashes && !error && (
        <p className={styles.hint}>Load your {league} stash tabs to compare what you own with what&apos;s selling.</p>
      )}

      {stashes && stashes.length === 0 && <p className={styles.hint}>No stash tabs found in {league}.</p>}

      {stashes?.map((tab) => (
        <div key={tab.id} className={styles.tabRow}>
          <span>{tab.name}</span>
          <span>{tab.items.length} items</span>
        </div>
      ))}
    </div>
  );
}
