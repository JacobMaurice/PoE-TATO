// lib/mod-tiers.ts
// Labels an item's explicit mod lines with their tiers ("P7", "S5", "P7 + P12"),
// the way the in-game advanced item description does. The public stash API
// only sends each mod's text, so the tier is worked out by matching the text
// and its rolled values against GGG's mod table (lib/mod-data.json, built by
// scripts/build-mod-data.py from the RePoE export).
import data from "./mod-data.json";

type ModDef = {
  g: "P" | "S";          // prefix or suffix
  y: string;             // mod type; tiers are ranked within a type
  d: string;             // domain: item, jewel, abyss_jewel, affliction_jewel, flask, misc
  l: number;             // required item level
  e?: number;            // 1 if it only comes from essences
  w: [string, number][]; // spawn weights by tag; the first tag the item has decides
  x: string[];           // one text template per line, numbers replaced by #
  r: [number, number][][]; // per line, the [min, max] of each #
};

type Base = { c: string; t: string[]; d: string };

const BASES = data.bases as Record<string, Base>;
const INFLUENCE = data.influence as Record<string, Record<string, string>>;
const MODS = data.mods as unknown as ModDef[];

// GGG's influence names → the suffix the item class tags use.
const INFLUENCE_TAG: Record<string, string> = {
  shaper: "shaper", elder: "elder", crusader: "crusader",
  redeemer: "eyrie", hunter: "basilisk", warlord: "adjudicator",
};

type Candidate = { label: string; tier: number; type: string; g: "P" | "S"; x: string[]; r: [number, number][][] };

type Table = {
  /** single-line mods by template */
  singles: Map<string, Candidate[]>;
  /** multi-line (hybrid) mods */
  hybrids: Candidate[];
};

const tables = new Map<string, Table | null>();

/** The mods that can roll on this base with these influences, with their tiers. */
function tableFor(baseType: string, influences: string[]): Table | null {
  const key = `${baseType}|${influences.join(",")}`;
  if (tables.has(key)) return tables.get(key)!;

  const base = BASES[baseType];
  let table: Table | null = null;
  if (base) {
    const tags = new Set(base.t);
    for (const inf of influences) {
      const tag = INFLUENCE[base.c]?.[INFLUENCE_TAG[inf] ?? inf];
      if (tag) tags.add(tag);
    }
    const spawnable = MODS.filter((m) => {
      if (m.d !== base.d || m.e) return false;
      for (const [tag, weight] of m.w) if (tags.has(tag)) return weight > 0;
      return false;
    });

    // Tier 1 is the highest level mod of its type.
    const byType = new Map<string, ModDef[]>();
    for (const m of spawnable) {
      const k = `${m.g}:${m.y}`;
      if (!byType.has(k)) byType.set(k, []);
      byType.get(k)!.push(m);
    }
    table = { singles: new Map(), hybrids: [] };
    for (const [k, group] of byType) {
      group.sort((a, b) => b.l - a.l);
      group.forEach((m, i) => {
        const c: Candidate = { label: `${m.g}${i + 1}`, tier: i + 1, type: k, g: m.g, x: m.x, r: m.r };
        if (m.x.length === 1) {
          const list = table!.singles.get(m.x[0]) ?? [];
          list.push(c);
          table!.singles.set(m.x[0], list);
        } else {
          table!.hybrids.push(c);
        }
      });
    }
  }
  if (tables.size > 5_000) tables.clear();
  tables.set(key, table);
  return table;
}

const NUMBER = /-?\d+(?:\.\d+)?/g;
const EPS = 0.001;

function parse(text: string): { tpl: string; values: number[] } {
  const values: number[] = [];
  const tpl = text.replace(NUMBER, (n) => { values.push(parseFloat(n)); return "#"; });
  return { tpl, values };
}

function fits(values: number[], lo: number[], hi: number[]): boolean {
  return values.every((v, k) => v >= lo[k] - EPS && v <= hi[k] + EPS);
}

type Choice = { labels: string[][]; score: number };

/**
 * Returns a tier label for each line, or undefined where no tier could be
 * found. `counts` (the item's prefix and suffix totals) rules out readings
 * that use more prefixes or suffixes than the item has.
 */
export function modTiers(
  lines: string[],
  baseType: string | undefined,
  influences: string[] = [],
  counts?: { prefixes?: number; suffixes?: number }
): (string | undefined)[] {
  const none = lines.map(() => undefined);
  if (!baseType || lines.length === 0) return none;
  const table = tableFor(baseType, influences);
  if (!table) return none;

  const parsed = lines.map(parse);

  // Hybrids whose every line appears on the item, with the item line each covers.
  const hybrids: { c: Candidate; at: number[] }[] = [];
  for (const c of table.hybrids) {
    const at: number[] = [];
    for (const tpl of c.x) {
      const i = parsed.findIndex((p, j) => p.tpl === tpl && !at.includes(j));
      if (i < 0) break;
      at.push(i);
    }
    if (at.length === c.x.length) hybrids.push({ c, at });
  }

  // Try no hybrid, each hybrid, and each pair of hybrids of different types;
  // for each, fill every line with at most one single-line mod. Keep the
  // reading that explains the most lines with the fewest mods.
  const sets: { c: Candidate; at: number[] }[][] = [[]];
  for (let a = 0; a < hybrids.length; a++) {
    sets.push([hybrids[a]]);
    for (let b = a + 1; b < hybrids.length; b++) {
      if (hybrids[a].c.type !== hybrids[b].c.type) sets.push([hybrids[a], hybrids[b]]);
    }
    if (sets.length > 2_000) break;
  }

  let best: Choice | null = null;
  for (const set of sets) {
    const labels: string[][] = parsed.map(() => []);
    const used = new Set<string>(set.map((h) => h.c.type));
    let unexplained = 0;
    let mods = set.length;
    let hybridBroken = false;
    const affixes = { P: 0, S: 0 };
    for (const h of set) affixes[h.c.g]++;

    parsed.forEach((p, i) => {
      // What the hybrids in this set add to line i.
      const lo = p.values.map(() => 0);
      const hi = p.values.map(() => 0);
      for (const h of set) {
        const k = h.at.indexOf(i);
        if (k < 0) continue;
        const r = h.c.r[k];
        if (r.length !== p.values.length) { hybridBroken = true; return; }
        r.forEach(([a, b], n) => { lo[n] += a; hi[n] += b; });
        labels[i].push(h.c.label);
      }
      const touched = labels[i].length > 0;
      // Residual the line still needs from a single-line mod.
      const needLo = p.values.map((v, n) => v - hi[n]);
      const needHi = p.values.map((v, n) => v - lo[n]);
      if (touched && fits(p.values.map(() => 0), needLo, needHi)) return;

      const single = (table.singles.get(p.tpl) ?? []).find((c) =>
        !used.has(c.type) &&
        c.r[0].length === p.values.length &&
        c.r[0].every(([a, b], n) => b >= needLo[n] - EPS && a <= needHi[n] + EPS)
      );
      if (single) {
        used.add(single.type);
        labels[i].push(single.label);
        affixes[single.g]++;
        mods++;
      } else {
        if (touched) hybridBroken = true; // the hybrid can't account for this roll
        unexplained++;
        labels[i] = [];
      }
    });
    if (hybridBroken) continue;
    if (counts?.prefixes !== undefined && affixes.P > counts.prefixes) continue;
    if (counts?.suffixes !== undefined && affixes.S > counts.suffixes) continue;

    const score = unexplained * 100 + mods;
    if (!best || score < best.score) best = { labels, score };
  }

  if (!best) return none;
  return best.labels.map((l) => (l.length ? l.join(" + ") : undefined));
}
