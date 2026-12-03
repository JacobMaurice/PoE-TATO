// Quick check of lib/mod-tiers.ts against known items.
// Run: npx tsc -p scripts/tsconfig.test.json && node .test-out/scripts/test-mod-tiers.js
import { modTiers } from "../lib/mod-tiers";

type Case = { name: string; base: string; lines: string[]; influences?: string[]; counts?: { prefixes?: number; suffixes?: number }; want: (string | undefined)[] };

const cases: Case[] = [
  {
    // The in-game example Jacob shared: ilvl 7 Driftwood Wand.
    name: "wand from the reference screenshot",
    base: "Driftwood Wand",
    lines: [
      "8% increased Spell Damage",
      "+14% to Fire Damage over Time Multiplier",
      "Adds 2 to 3 Fire Damage to Spells",
      "13% increased Critical Strike Chance",
      "+52 to maximum Mana",
    ],
    counts: { prefixes: 3, suffixes: 2 },
    want: ["P7", "S5", "P9", "S6", "P7 + P12"],
  },
];

let failed = 0;
for (const c of cases) {
  const got = modTiers(c.lines, c.base, c.influences, c.counts);
  const ok = JSON.stringify(got) === JSON.stringify(c.want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${c.name}: ${JSON.stringify(got)}`);
}
process.exit(failed ? 1 : 0);
