"use client";

import { useState, useMemo } from "react";
import styles from "./dashboard.module.css";

// ── Types ────────────────────────────────────────────────────────────────────

export type StashItem = {
  id?: string;
  name: string;
  typeLine: string;
  baseType?: string;
  note?: string;
  frameType?: number;
  rarity?: string;
  ilvl?: number;
  icon?: string;
  corrupted?: boolean;
  identified?: boolean;
  mirrored?: boolean;
  split?: boolean;
  synthesised?: boolean;
  fractured?: boolean;
  implicitMods?: ModLine[];
  explicitMods?: ModLine[];
  /** Number of prefixes and suffixes, from the river's `extended` field. */
  prefixes?: number;
  suffixes?: number;
  requirements?: { name: string; value: number }[];
  properties?: { name: string; values: [string, number][] }[];
  sockets?: { group: number; attr: string; sColour: string }[];
  quality?: number;
  gemLevel?: number;
  accountName?: string;
  stashName?: string;
  characterName?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
};

/** One modifier line. `tier` is e.g. "P7" or "P7 + P12" when known. */
export type ModLine = {
  text: string;
  tier?: string;
  crafted?: boolean;
  fractured?: boolean;
};

type ParsedPrice = { amount: number; currency: string } | null;
type SortKey = "name" | "price" | "ilvl";
type SortDir = "asc" | "desc";

// ── Socket filter types ───────────────────────────────────────────────────────

type SocketColor = "R" | "G" | "B" | "W";

/**
 * colorCounts: minimum required sockets of each colour ("" = no requirement)
 * min/max: total socket/link count range
 */
type SocketFilter = {
  colorCounts: Record<SocketColor, string>;
  min: string;
  max: string;
};

const emptySocketFilter = (): SocketFilter => ({
  colorCounts: { R: "", G: "", B: "", W: "" },
  min: "",
  max: "",
});

// ── Filter state ──────────────────────────────────────────────────────────────

type RangeFilter = { min: string; max: string };
const emptyRange = (): RangeFilter => ({ min: "", max: "" });

type Filters = {
  query: string;
  itemCategory: string;
  itemRarity: string;
  damage: RangeFilter; aps: RangeFilter; critChance: RangeFilter;
  dps: RangeFilter; physDps: RangeFilter; elemDps: RangeFilter;
  armour: RangeFilter; evasion: RangeFilter; energyShield: RangeFilter;
  ward: RangeFilter; block: RangeFilter; basePercentile: RangeFilter;
  sockets: SocketFilter;
  links: SocketFilter;
  reqLevel: RangeFilter; reqStr: RangeFilter; reqDex: RangeFilter; reqInt: RangeFilter;
  charClass: string;
  quality: RangeFilter; itemLevel: RangeFilter; gemLevel: RangeFilter;
  identified: string; corrupted: string; mirrored: string;
  split: string; fractured: string; synthesised: string;
  sellerAccount: string; saleType: string;
  minPrice: string; maxPrice: string; priceCurrency: string;
};

function defaultFilters(): Filters {
  return {
    query: "", itemCategory: "Any", itemRarity: "Any",
    damage: emptyRange(), aps: emptyRange(), critChance: emptyRange(),
    dps: emptyRange(), physDps: emptyRange(), elemDps: emptyRange(),
    armour: emptyRange(), evasion: emptyRange(), energyShield: emptyRange(),
    ward: emptyRange(), block: emptyRange(), basePercentile: emptyRange(),
    sockets: emptySocketFilter(),
    links: emptySocketFilter(),
    reqLevel: emptyRange(), reqStr: emptyRange(), reqDex: emptyRange(), reqInt: emptyRange(),
    charClass: "Any",
    quality: emptyRange(), itemLevel: emptyRange(), gemLevel: emptyRange(),
    identified: "Any", corrupted: "Any", mirrored: "Any",
    split: "Any", fractured: "Any", synthesised: "Any",
    sellerAccount: "", saleType: "Buyout or Fixed Price",
    minPrice: "", maxPrice: "", priceCurrency: "chaos",
  };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function parsePrice(note?: string): ParsedPrice {
  if (!note) return null;
  const m = note.match(/~(?:b\/o|price|fixed)\s+([\d.]+)\s+(\S+)/i);
  if (!m) return null;
  return { amount: parseFloat(m[1]), currency: m[2].toLowerCase() };
}

const FRAME_LABELS: Record<number, string> = {
  0: "Normal", 1: "Magic", 2: "Rare", 3: "Unique",
  4: "Gem", 5: "Currency", 6: "Divination Card",
};
function frameLabel(item: StashItem): string {
  if (item.frameType !== undefined && FRAME_LABELS[item.frameType]) return FRAME_LABELS[item.frameType];
  return item.rarity ?? "Normal";
}

const RARITY_COLORS: Record<string, { name: string; base: string; border: string }> = {
  Normal:            { name: "#d4d4d4", base: "#c8c8c8", border: "#505050" },
  Magic:             { name: "#9a9aff", base: "#8888ff", border: "#393984" },
  Rare:              { name: "#f2e36b", base: "#c8c800", border: "#5a5a00" },
  Unique:            { name: "#e08a44", base: "#af6025", border: "#5a3010" },
  Gem:               { name: "#3cc4bb", base: "#1ba29b", border: "#0d6b67" },
  Currency:          { name: "#c9b98f", base: "#aa9e82", border: "#4a4432" },
  "Divination Card": { name: "#e8e8e8", base: "#e8e8e8", border: "#555" },
};
function rarityStyle(item: StashItem) {
  return RARITY_COLORS[frameLabel(item)] ?? RARITY_COLORS["Normal"];
}

// Per-colour styles for the socket input cells
const SOCKET_CELL: Record<SocketColor, { label: string; activeColor: string; borderActive: string; bg: string }> = {
  R: { label: "R", activeColor: "#e04040", borderActive: "#c84040", bg: "#3a0a0a" },
  G: { label: "G", activeColor: "#40b840", borderActive: "#30a030", bg: "#0a2a0a" },
  B: { label: "B", activeColor: "#6090e0", borderActive: "#4070c8", bg: "#0a1a3a" },
  W: { label: "W", activeColor: "#cccccc", borderActive: "#aaaaaa", bg: "#2a2a2a" },
};

const SOCKET_ICON_COLORS: Record<string, { fill: string; rim: string }> = {
  R: { fill: "#8b0000", rim: "#e04040" },
  G: { fill: "#005000", rim: "#40b840" },
  B: { fill: "#00008b", rim: "#4080e0" },
  W: { fill: "#666",    rim: "#ddd"    },
  A: { fill: "#333",    rim: "#888"    },
  D: { fill: "#222",    rim: "#999"    },
};
function socketIconColor(sColour: string) {
  return SOCKET_ICON_COLORS[sColour?.toUpperCase()] ?? SOCKET_ICON_COLORS["W"];
}

const CURRENCY_PRIORITY: Record<string, number> = {
  divine: 200, exalted: 1, chaos: 1, vaal: 1, regal: 3,
  fusing: 0.5, alch: 0.2, alt: 0.05, chrome: 0.1, scour: 0.5, jewellers: 0.15,
};
function chaosValue(price: ParsedPrice): number {
  if (!price) return -1;
  return price.amount * (CURRENCY_PRIORITY[price.currency] ?? 1);
}

function getPropValue(item: StashItem, propName: string): number | null {
  const p = item.properties?.find((p) => p.name === propName);
  if (!p || !p.values[0]) return null;
  return parseFloat(p.values[0][0].replace(/[^0-9.]/g, "")) || null;
}
function inRange(val: number | null, range: RangeFilter): boolean {
  if (val === null) return range.min === "" && range.max === "";
  if (range.min !== "" && val < parseFloat(range.min)) return false;
  if (range.max !== "" && val > parseFloat(range.max)) return false;
  return true;
}
function anyRangeActive(r: RangeFilter) { return r.min !== "" || r.max !== ""; }

function socketFilterActive(sf: SocketFilter) {
  return sf.min !== "" || sf.max !== "" ||
    Object.values(sf.colorCounts).some((v) => v !== "");
}

function triState(val: boolean | undefined, f: string): boolean {
  if (f === "Any") return true;
  if (f === "Yes") return !!val;
  return !val;
}

/** Count sockets of each colour */
function countByColor(sockets: StashItem["sockets"]): Record<string, number> {
  const counts: Record<string, number> = {};
  sockets?.forEach((s) => {
    const c = s.sColour?.toUpperCase() ?? "W";
    counts[c] = (counts[c] ?? 0) + 1;
  });
  return counts;
}

/** Largest linked group + its colour counts */
function largestGroup(sockets: StashItem["sockets"]): { size: number; colors: Record<string, number> } {
  if (!sockets || sockets.length === 0) return { size: 0, colors: {} };
  const groups: Record<number, typeof sockets> = {};
  sockets.forEach((s) => { (groups[s.group] ??= []).push(s); });
  let best = { size: 0, colors: {} as Record<string, number> };
  Object.values(groups).forEach((g) => {
    if (g.length > best.size) {
      const colors: Record<string, number> = {};
      g.forEach((s) => { const c = s.sColour?.toUpperCase() ?? "W"; colors[c] = (colors[c] ?? 0) + 1; });
      best = { size: g.length, colors };
    }
  });
  return best;
}

function applySocketFilter(item: StashItem, sf: SocketFilter, mode: "total" | "links"): boolean {
  if (!socketFilterActive(sf)) return true;

  let count: number;
  let colorCounts: Record<string, number>;

  if (mode === "total") {
    count = item.sockets?.length ?? 0;
    colorCounts = countByColor(item.sockets);
  } else {
    const lg = largestGroup(item.sockets);
    count = lg.size;
    colorCounts = lg.colors;
  }

  if (sf.min !== "" && count < parseInt(sf.min)) return false;
  if (sf.max !== "" && count > parseInt(sf.max)) return false;

  // Each colour with a non-empty count must have ≥ that many sockets
  for (const [c, v] of Object.entries(sf.colorCounts)) {
    if (v === "") continue;
    const required = parseInt(v);
    if ((colorCounts[c] ?? 0) < required) return false;
  }

  return true;
}

function applyFilters(items: StashItem[], f: Filters): StashItem[] {
  return items.filter((item) => {
    const q = f.query.trim().toLowerCase();
    if (q && !`${item.name} ${item.typeLine} ${item.baseType ?? ""}`.toLowerCase().includes(q)) return false;
    if (f.itemRarity !== "Any" && frameLabel(item) !== f.itemRarity) return false;
    if (!triState(item.identified, f.identified)) return false;
    if (!triState(item.corrupted, f.corrupted)) return false;
    if (!triState(item.mirrored, f.mirrored)) return false;
    if (!triState(item.split, f.split)) return false;
    if (!triState(item.fractured, f.fractured)) return false;
    if (!triState(item.synthesised, f.synthesised)) return false;
    if (anyRangeActive(f.itemLevel) && !inRange(item.ilvl ?? null, f.itemLevel)) return false;
    if (anyRangeActive(f.quality) && !inRange(item.quality ?? null, f.quality)) return false;
    if (anyRangeActive(f.gemLevel) && !inRange(item.gemLevel ?? null, f.gemLevel)) return false;
    if (anyRangeActive(f.armour) && !inRange(getPropValue(item, "Armour"), f.armour)) return false;
    if (anyRangeActive(f.evasion) && !inRange(getPropValue(item, "Evasion Rating"), f.evasion)) return false;
    if (anyRangeActive(f.energyShield) && !inRange(getPropValue(item, "Energy Shield"), f.energyShield)) return false;
    if (anyRangeActive(f.ward) && !inRange(getPropValue(item, "Ward"), f.ward)) return false;
    if (anyRangeActive(f.block) && !inRange(getPropValue(item, "Chance to Block"), f.block)) return false;
    if (anyRangeActive(f.aps) && !inRange(getPropValue(item, "Attacks per Second"), f.aps)) return false;
    if (anyRangeActive(f.critChance) && !inRange(getPropValue(item, "Critical Strike Chance"), f.critChance)) return false;
    const reqMap: Record<string, number> = {};
    item.requirements?.forEach((r) => { reqMap[r.name] = r.value; });
    if (anyRangeActive(f.reqLevel) && !inRange(reqMap["Level"] ?? null, f.reqLevel)) return false;
    if (anyRangeActive(f.reqStr) && !inRange(reqMap["Str"] ?? null, f.reqStr)) return false;
    if (anyRangeActive(f.reqDex) && !inRange(reqMap["Dex"] ?? null, f.reqDex)) return false;
    if (anyRangeActive(f.reqInt) && !inRange(reqMap["Int"] ?? null, f.reqInt)) return false;
    if (!applySocketFilter(item, f.sockets, "total")) return false;
    if (!applySocketFilter(item, f.links, "links")) return false;
    if (f.sellerAccount.trim() && !item.accountName?.toLowerCase().includes(f.sellerAccount.trim().toLowerCase())) return false;
    if (f.minPrice !== "" || f.maxPrice !== "") {
      const price = parsePrice(item.note);
      if (!price || price.currency !== f.priceCurrency) return false;
      if (f.minPrice !== "" && price.amount < parseFloat(f.minPrice)) return false;
      if (f.maxPrice !== "" && price.amount > parseFloat(f.maxPrice)) return false;
    }
    return true;
  });
}

// ── Constants ─────────────────────────────────────────────────────────────────

const ITEM_CATEGORIES = ["Any","Weapon","Armour","Accessory","Flask","Gem","Jewel","Map","Currency","Card","Heist","Sanctum"];
const RARITY_OPTIONS  = ["Any","Normal","Magic","Rare","Unique","Gem","Currency","Divination Card"];
const CHAR_CLASSES    = ["Any","Marauder","Ranger","Witch","Duelist","Templar","Shadow","Scion"];
const SALE_TYPES      = ["Any","Buyout or Fixed Price","Negotiable"];
const CURRENCIES      = ["chaos","divine","exalted","regal","vaal","alch","fusing","alt","chrome","scour","jewellers"];
const TRI_OPTIONS     = ["Any","Yes","No"];
const SOCKET_COLORS: SocketColor[] = ["R", "G", "B", "W"];

const QUICK_RARITIES = ["Any", "Normal", "Magic", "Rare", "Unique", "Gem"];
const QUICK_LINKS = ["", "4", "5", "6"];

type SortOption = `${SortKey}:${SortDir}`;
const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: "price:asc", label: "Price: low to high" },
  { value: "price:desc", label: "Price: high to low" },
  { value: "ilvl:desc", label: "Item level: high to low" },
  { value: "name:asc", label: "Name: A to Z" },
];

function cx(...names: (string | false | undefined)[]) {
  return names.filter(Boolean).join(" ");
}

function formatAmount(n: number) {
  return n % 1 === 0 ? String(n) : n.toFixed(1);
}

/** The in-game whisper a buyer pastes into chat. */
function whisperFor(item: StashItem, league: string): string | null {
  if (!item.characterName) return null;
  const price = parsePrice(item.note);
  const name = [item.name, item.typeLine].filter(Boolean).join(" ").trim();
  const priceText = price ? ` listed for ${formatAmount(price.amount)} ${price.currency}` : "";
  const where = item.x !== undefined && item.y !== undefined
    ? `; position: left ${item.x + 1}, top ${item.y + 1}` : "";
  return `@${item.characterName} Hi, I would like to buy your ${name}${priceText} in ${league} (stash tab "${item.stashName ?? ""}"${where})`;
}

// ── Socket Filter Row ─────────────────────────────────────────────────────────

function SocketFilterRow({
  label, value, onChange,
}: {
  label: string;
  value: SocketFilter;
  onChange: (v: SocketFilter) => void;
}) {
  function setColorCount(c: SocketColor, val: string) {
    const clamped = val === "" ? "" : String(Math.min(6, Math.max(0, parseInt(val) || 0)));
    onChange({ ...value, colorCounts: { ...value.colorCounts, [c]: clamped } });
  }

  return (
    <div className={styles.field}>
      <span>{label}</span>
      <div className={styles.socketRow}>
        {SOCKET_COLORS.map((c) => {
          const cell = SOCKET_CELL[c];
          const active = value.colorCounts[c] !== "";
          return (
            <input
              key={c}
              className={styles.socketCell}
              type="number" min={0} max={6}
              aria-label={`${label}: minimum ${c} sockets`}
              placeholder={cell.label}
              value={value.colorCounts[c]}
              onChange={(e) => setColorCount(c, e.target.value)}
              style={{
                background: active ? cell.bg : undefined,
                borderColor: active ? cell.borderActive : undefined,
                color: cell.activeColor,
              }}
            />
          );
        })}
        <input className={cx(styles.input, styles.compact, styles.socketMinMax)}
          type="number" min={0} max={6} placeholder="min" aria-label={`${label}: minimum`}
          value={value.min} onChange={(e) => onChange({ ...value, min: e.target.value })} />
        <input className={cx(styles.input, styles.compact, styles.socketMinMax)}
          type="number" min={0} max={6} placeholder="max" aria-label={`${label}: maximum`}
          value={value.max} onChange={(e) => onChange({ ...value, max: e.target.value })} />
      </div>
    </div>
  );
}

// ── Socket Overlay (on item art) ──────────────────────────────────────────────

function getSocketPositions(count: number, cols: number): { x: number; y: number }[] {
  const positions: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols);
    const col = row % 2 === 0 ? i % cols : (cols - 1) - (i % cols);
    positions.push({ x: col, y: row });
  }
  return positions;
}

function SocketOverlay({ sockets, itemW, floating }: {
  sockets: NonNullable<StashItem["sockets"]>;
  itemW: number;
  floating: boolean;
}) {
  const cols = Math.min(itemW, 2);
  const CELL = 18;
  const SOCKET_R = 7;
  const PAD = 2;

  const positions = getSocketPositions(sockets.length, cols);
  const svgW = cols * CELL + PAD * 2;
  const svgH = Math.max(1, Math.ceil(sockets.length / cols)) * CELL + PAD * 2;

  const links: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (let i = 0; i < sockets.length - 1; i++) {
    if (sockets[i].group === sockets[i + 1].group) {
      const a = positions[i], b = positions[i + 1];
      links.push({
        x1: PAD + a.x * CELL + CELL / 2, y1: PAD + a.y * CELL + CELL / 2,
        x2: PAD + b.x * CELL + CELL / 2, y2: PAD + b.y * CELL + CELL / 2,
      });
    }
  }

  return (
    <svg width={svgW} height={svgH} aria-hidden="true"
      style={floating ? { position: "absolute", bottom: 28, left: "50%", transform: "translateX(-50%)" } : undefined}>
      {links.map((l, i) => (
        <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2}
          stroke="#c8a84b" strokeWidth={3} strokeLinecap="round" />
      ))}
      {sockets.map((s, i) => {
        const pos = positions[i];
        const cxp = PAD + pos.x * CELL + CELL / 2;
        const cyp = PAD + pos.y * CELL + CELL / 2;
        const sc = socketIconColor(s.sColour);
        return (
          <g key={i}>
            <circle cx={cxp} cy={cyp} r={SOCKET_R} fill={sc.rim} />
            <circle cx={cxp} cy={cyp} r={SOCKET_R - 2.5} fill={sc.fill} />
          </g>
        );
      })}
    </svg>
  );
}

// ── Mod row ──────────────────────────────────────────────────────────────────

/** A modifier with a label column on the left: its tier, or Crafted/Fractured. */
function ModRow({ mod, implicit = false }: { mod: ModLine; implicit?: boolean }) {
  const label = mod.tier ?? (mod.crafted ? "Crafted" : mod.fractured ? "Fractured" : "");
  const labelClass = mod.tier
    ? (mod.tier.startsWith("S") ? styles.tierSuffix : styles.tierPrefix)
    : mod.crafted ? styles.tierCrafted : styles.tierFractured;
  return (
    <div className={styles.modRow}>
      <span className={cx(styles.tier, label && labelClass)}>{label}</span>
      <span className={cx(implicit ? styles.implicit : styles.mod, mod.crafted && styles.crafted, mod.fractured && styles.fractured)}>
        {mod.text}
      </span>
    </div>
  );
}

// ── Item Card ─────────────────────────────────────────────────────────────────

function ItemCard({ item, league }: { item: StashItem; league: string }) {
  const [copied, setCopied] = useState(false);
  const price = parsePrice(item.note);
  const rarity = rarityStyle(item);
  const label = frameLabel(item);
  const displayName = item.name && item.name !== item.typeLine ? item.name : null;
  const displayType = item.typeLine || item.name;
  const itemW = item.w ?? 2;
  const itemH = item.h ?? 4;
  const CELL_PX = 40;
  const artW = 96;
  const sockets = item.sockets ?? [];
  const linkSize = largestGroup(sockets).size;
  const chaos = chaosValue(price);
  const whisper = whisperFor(item, league);

  const tags: { text: string; color?: string }[] = [];
  if (item.ilvl) tags.push({ text: `ilvl ${item.ilvl}` });
  if (item.prefixes !== undefined || item.suffixes !== undefined) {
    tags.push({ text: `${item.prefixes ?? 0} prefix${item.prefixes === 1 ? "" : "es"} · ${item.suffixes ?? 0} suffix${item.suffixes === 1 ? "" : "es"}` });
  }
  tags.push({ text: label });
  if (item.quality) tags.push({ text: `${item.quality}% quality` });
  if (item.gemLevel) tags.push({ text: `Level ${item.gemLevel}` });
  if (item.corrupted) tags.push({ text: "Corrupted", color: "#ff8a80" });
  if (item.mirrored) tags.push({ text: "Mirrored", color: "#7cc7c7" });
  if (item.fractured) tags.push({ text: "Fractured", color: "#d8c47f" });
  if (item.synthesised) tags.push({ text: "Synthesised", color: "#d2a8ff" });
  if (item.identified === false) tags.push({ text: "Unidentified", color: "#ff8a80" });

  async function copyWhisper() {
    if (!whisper) return;
    try {
      await navigator.clipboard.writeText(whisper);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <li className={styles.card} style={{ boxShadow: `inset 0 2px 0 ${rarity.name}55` }}>
      <div className={styles.cardArt} style={{ width: artW }}>
        {item.icon ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.icon} alt="" width={itemW * CELL_PX} height={itemH * CELL_PX}
            style={{ objectFit: "contain", display: "block", maxWidth: "100%" }} />
        ) : null}
        {sockets.length > 0 && <SocketOverlay sockets={sockets} itemW={itemW} floating={!!item.icon} />}
        <span className={styles.linkLabel}>
          {sockets.length > 0 ? `${sockets.length}S${linkSize > 1 ? ` ${linkSize}L` : ""}` : "—"}
        </span>
      </div>

      <div className={styles.cardBody}>
        <div className={styles.cardHead}>
          <div style={{ minWidth: 0 }}>
            <div className={cx(styles.itemName, styles.display)} style={{ color: rarity.name }}>
              {displayName ?? displayType}
            </div>
            {displayName && <div className={styles.itemBase}>{displayType}</div>}
          </div>
          <div className={styles.price}>
            {price ? (
              <>
                <div className={styles.priceMain}>{formatAmount(price.amount)} {price.currency}</div>
                {price.currency !== "chaos" && chaos >= 0 && (
                  <div className={styles.small}>≈ {Math.round(chaos)} chaos</div>
                )}
              </>
            ) : (
              <div className={styles.small}>No price</div>
            )}
          </div>
        </div>

        <div className={styles.tags}>
          {tags.map((t) => (
            <span key={t.text} className={styles.tag} style={t.color ? { color: t.color } : undefined}>{t.text}</span>
          ))}
        </div>

        {(item.implicitMods?.length || item.explicitMods?.length) ? (
          <div className={styles.mods}>
            {item.implicitMods?.map((mod, i) => <ModRow key={`imp-${i}`} mod={mod} implicit />)}
            {item.implicitMods?.length && item.explicitMods?.length ? <div className={styles.divider} /> : null}
            {item.explicitMods?.map((mod, i) => <ModRow key={`exp-${i}`} mod={mod} />)}
          </div>
        ) : null}

        <div className={styles.cardFoot}>
          <span>
            {item.accountName ? <>Seller {item.accountName}</> : "Unknown seller"}
            {item.stashName ? <> · tab “{item.stashName}”</> : null}
          </span>
          {whisper && (
            <button type="button" className={cx(styles.button, styles.ghostGold)} onClick={copyWhisper}>
              {copied ? "Copied" : "Copy whisper"}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

// ── Sidebar helpers ───────────────────────────────────────────────────────────

function RangeRow({ label, value, onChange }: { label: string; value: RangeFilter; onChange: (v: RangeFilter) => void }) {
  return (
    <div className={styles.field}>
      <span>{label}</span>
      <div className={styles.pair}>
        <input className={cx(styles.input, styles.compact)} type="number" placeholder="min" aria-label={`${label} minimum`}
          value={value.min} onChange={(e) => onChange({ ...value, min: e.target.value })} />
        <input className={cx(styles.input, styles.compact)} type="number" placeholder="max" aria-label={`${label} maximum`}
          value={value.max} onChange={(e) => onChange({ ...value, max: e.target.value })} />
      </div>
    </div>
  );
}

function SelectRow({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <label className={styles.field}>
      {label}
      <select className={cx(styles.select, styles.compact)} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

function FilterGroup({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={styles.group}>
      <button type="button" className={styles.groupToggle} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{title}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
          style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 0.15s" }}>
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && <div className={styles.groupBody}>{children}</div>}
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function ItemSearch({
  items, league, sidebarExtra, emptyNote, totalCount,
}: {
  items: StashItem[];
  league: string;
  sidebarExtra?: React.ReactNode;
  /** Shown under the empty-snapshot message: what the last crawl did. */
  emptyNote?: string;
  /** Listings in the snapshot, when more than were sent to the browser. */
  totalCount?: number;
}) {
  const [filters, setFilters] = useState<Filters>(defaultFilters());
  const [sort, setSort] = useState<SortOption>("price:asc");
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 25;

  function set<K extends keyof Filters>(key: K, val: Filters[K]) {
    setFilters((prev) => ({ ...prev, [key]: val }));
    setPage(0);
  }

  function reset() { setFilters(defaultFilters()); setPage(0); }

  const [sortKey, sortDir] = sort.split(":") as [SortKey, SortDir];

  const filtered = useMemo(() => {
    return applyFilters(items, filters).sort((a, b) => {
      let cmp = 0;
      if (sortKey === "name") cmp = (a.name || a.typeLine || "").toLowerCase().localeCompare((b.name || b.typeLine || "").toLowerCase());
      else if (sortKey === "price") {
        // Unpriced items always sink to the bottom.
        const pa = chaosValue(parsePrice(a.note)), pb = chaosValue(parsePrice(b.note));
        if (pa < 0 || pb < 0) return (pa < 0 ? 1 : 0) - (pb < 0 ? 1 : 0);
        cmp = pa - pb;
      }
      else if (sortKey === "ilvl") cmp = (a.ilvl ?? 0) - (b.ilvl ?? 0);
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [items, filters, sortKey, sortDir]);

  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  const pageItems = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <div className={styles.columns}>
      {/* ── Sidebar ── */}
      <aside className={styles.sidebar}>
        <div className={styles.panel}>
          <h2 className={cx(styles.panelTitle, styles.display)}>Filters</h2>

          <label className={styles.field}>
            Item name or base
            <input className={styles.input} type="search" placeholder="e.g. Astral Plate"
              value={filters.query} onChange={(e) => set("query", e.target.value)} />
          </label>

          <div className={styles.field}>
            <span>Rarity</span>
            <div className={styles.pills}>
              {QUICK_RARITIES.map((r) => (
                <button key={r} type="button" aria-pressed={filters.itemRarity === r}
                  className={cx(styles.pill, filters.itemRarity === r && styles.pillOn)}
                  onClick={() => set("itemRarity", r)}>{r}</button>
              ))}
            </div>
          </div>

          <div className={styles.field}>
            <span>Minimum links</span>
            <div className={styles.pills}>
              {QUICK_LINKS.map((n) => (
                <button key={n || "any"} type="button" aria-pressed={filters.links.min === n}
                  className={cx(styles.pill, filters.links.min === n && styles.pillOn)}
                  onClick={() => set("links", { ...filters.links, min: n })}>{n ? `${n}L+` : "Any"}</button>
              ))}
            </div>
          </div>

          <div className={styles.field}>
            <span>Buyout price</span>
            <div className={styles.pair}>
              <input className={cx(styles.input, styles.compact)} type="number" placeholder="min" aria-label="Minimum price"
                value={filters.minPrice} onChange={(e) => set("minPrice", e.target.value)} />
              <input className={cx(styles.input, styles.compact)} type="number" placeholder="max" aria-label="Maximum price"
                value={filters.maxPrice} onChange={(e) => set("maxPrice", e.target.value)} />
            </div>
            <select className={cx(styles.select, styles.compact)} aria-label="Price currency"
              value={filters.priceCurrency} onChange={(e) => set("priceCurrency", e.target.value)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>

          <FilterGroup title="Type">
            <SelectRow label="Item category" value={filters.itemCategory} options={ITEM_CATEGORIES} onChange={(v) => set("itemCategory", v)} />
            <SelectRow label="Item rarity" value={filters.itemRarity} options={RARITY_OPTIONS} onChange={(v) => set("itemRarity", v)} />
          </FilterGroup>

          <FilterGroup title="Weapon">
            <div className={styles.grid2}>
              <RangeRow label="Damage" value={filters.damage} onChange={(v) => set("damage", v)} />
              <RangeRow label="Attacks per second" value={filters.aps} onChange={(v) => set("aps", v)} />
              <RangeRow label="Critical chance" value={filters.critChance} onChange={(v) => set("critChance", v)} />
              <RangeRow label="Damage per second" value={filters.dps} onChange={(v) => set("dps", v)} />
              <RangeRow label="Physical DPS" value={filters.physDps} onChange={(v) => set("physDps", v)} />
              <RangeRow label="Elemental DPS" value={filters.elemDps} onChange={(v) => set("elemDps", v)} />
            </div>
          </FilterGroup>

          <FilterGroup title="Armour">
            <div className={styles.grid2}>
              <RangeRow label="Armour" value={filters.armour} onChange={(v) => set("armour", v)} />
              <RangeRow label="Evasion" value={filters.evasion} onChange={(v) => set("evasion", v)} />
              <RangeRow label="Energy shield" value={filters.energyShield} onChange={(v) => set("energyShield", v)} />
              <RangeRow label="Ward" value={filters.ward} onChange={(v) => set("ward", v)} />
              <RangeRow label="Block" value={filters.block} onChange={(v) => set("block", v)} />
              <RangeRow label="Base percentile" value={filters.basePercentile} onChange={(v) => set("basePercentile", v)} />
            </div>
          </FilterGroup>

          <FilterGroup title="Sockets">
            <SocketFilterRow label="Sockets" value={filters.sockets} onChange={(v) => set("sockets", v)} />
            <SocketFilterRow label="Link groups" value={filters.links} onChange={(v) => set("links", v)} />
          </FilterGroup>

          <FilterGroup title="Requirements">
            <div className={styles.grid2}>
              <RangeRow label="Level" value={filters.reqLevel} onChange={(v) => set("reqLevel", v)} />
              <RangeRow label="Strength" value={filters.reqStr} onChange={(v) => set("reqStr", v)} />
              <RangeRow label="Dexterity" value={filters.reqDex} onChange={(v) => set("reqDex", v)} />
              <RangeRow label="Intelligence" value={filters.reqInt} onChange={(v) => set("reqInt", v)} />
            </div>
            <SelectRow label="Character class" value={filters.charClass} options={CHAR_CLASSES} onChange={(v) => set("charClass", v)} />
          </FilterGroup>

          <FilterGroup title="Miscellaneous">
            <div className={styles.grid2}>
              <RangeRow label="Quality" value={filters.quality} onChange={(v) => set("quality", v)} />
              <RangeRow label="Item level" value={filters.itemLevel} onChange={(v) => set("itemLevel", v)} />
              <RangeRow label="Gem level" value={filters.gemLevel} onChange={(v) => set("gemLevel", v)} />
            </div>
            <div className={styles.grid2}>
              <SelectRow label="Identified" value={filters.identified} options={TRI_OPTIONS} onChange={(v) => set("identified", v)} />
              <SelectRow label="Corrupted" value={filters.corrupted} options={TRI_OPTIONS} onChange={(v) => set("corrupted", v)} />
              <SelectRow label="Mirrored" value={filters.mirrored} options={TRI_OPTIONS} onChange={(v) => set("mirrored", v)} />
              <SelectRow label="Split" value={filters.split} options={TRI_OPTIONS} onChange={(v) => set("split", v)} />
              <SelectRow label="Fractured" value={filters.fractured} options={TRI_OPTIONS} onChange={(v) => set("fractured", v)} />
              <SelectRow label="Synthesised" value={filters.synthesised} options={TRI_OPTIONS} onChange={(v) => set("synthesised", v)} />
            </div>
          </FilterGroup>

          <FilterGroup title="Trade">
            <label className={styles.field}>
              Seller account
              <input className={cx(styles.input, styles.compact)} type="text" placeholder="Account name"
                value={filters.sellerAccount} onChange={(e) => set("sellerAccount", e.target.value)} />
            </label>
            <SelectRow label="Sale type" value={filters.saleType} options={SALE_TYPES} onChange={(v) => set("saleType", v)} />
          </FilterGroup>

          <button type="button" className={styles.button} onClick={reset}>Reset filters</button>
        </div>

        {sidebarExtra}
      </aside>

      {/* ── Results ── */}
      <section className={styles.results} aria-label="Listings">
        <div className={styles.toolbar}>
          <span>
            <strong style={{ color: "var(--gold)" }}>{filtered.length}</strong> of {items.length.toLocaleString()} listings
            {totalCount && totalCount > items.length ? ` (searching ${items.length.toLocaleString()} of ${totalCount.toLocaleString()}, priced first)` : ""}
          </span>
          <label className={styles.sortField}>
            Sort
            <select className={styles.select} value={sort} onChange={(e) => { setSort(e.target.value as SortOption); setPage(0); }}>
              {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        </div>

        {pageItems.length === 0 ? (
          <div className={styles.empty}>
            {items.length === 0 ? "No listings in the market snapshot yet. Check back in a few minutes." : "No listings match these filters."}
            {items.length === 0 && emptyNote && (
              <p className={styles.hint} style={{ marginTop: 8 }}>{emptyNote}</p>
            )}
          </div>
        ) : (
          <ul className={styles.list}>
            {pageItems.map((item, i) => (
              <ItemCard key={item.id ?? `${item.accountName}-${page}-${i}`} item={item} league={league} />
            ))}
          </ul>
        )}

        {totalPages > 1 && (
          <nav className={styles.pager} aria-label="Pages">
            <button type="button" className={styles.button} disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
            <span>Page {page + 1} of {totalPages}</span>
            <button type="button" className={styles.button} disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>Next</button>
          </nav>
        )}
      </section>
    </div>
  );
}
