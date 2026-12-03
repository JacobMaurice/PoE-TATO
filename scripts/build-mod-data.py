#!/usr/bin/env python3
"""
Builds lib/mod-data.json, the table lib/mod-tiers.ts uses to label each mod
line on a listing with its tier (P1 = best prefix, S1 = best suffix).

Input is the RePoE export of GGG's game data (https://repoe-fork.github.io/):
download data/mods.json, data/base_items.json and data/item_classes.json from
https://github.com/repoe-fork/repoe-fork.github.io into one folder, then run

    python3 scripts/build-mod-data.py <that folder>

Re-run it when a new league changes mods.
"""
import json
import os
import re
import sys

DOMAINS = {"item", "misc", "jewel", "abyss_jewel", "affliction_jewel", "flask"}
RANGE = re.compile(r"\((-?[\d.]+)-(-?[\d.]+)\)|(-?\d+(?:\.\d+)?)")

src = sys.argv[1]
load = lambda name: json.load(open(os.path.join(src, name), encoding="utf-8"))
mods, bases, classes = load("mods.json"), load("base_items.json"), load("item_classes.json")


def parse_line(line):
    """'+(15-19) to maximum Mana' -> ('+# to maximum Mana', [[15, 19]])"""
    ranges, out, pos = [], [], 0
    for m in RANGE.finditer(line):
        out.append(line[pos:m.start()])
        if m.group(1) is not None:
            a, b = float(m.group(1)), float(m.group(2))
        else:
            a = b = float(m.group(3))
        ranges.append([min(a, b), max(a, b)])
        out.append("#")
        pos = m.end()
    out.append(line[pos:])
    return "".join(out), ranges


out_bases = {}
for b in bases.values():
    if b.get("domain") not in DOMAINS or b.get("release_state") != "released":
        continue
    out_bases.setdefault(b["name"], {"c": b["item_class"], "t": b["tags"], "d": b["domain"]})

# Influence tag order in item_classes.json: crusader, elder, hunter (basilisk),
# redeemer (eyrie), shaper, warlord (adjudicator).
infl = {}
for cid, c in classes.items():
    tags = c.get("influence_tags") or []
    if tags:
        infl[cid] = {t.split("_")[-1]: t for t in tags}

out_mods = []
for mid, m in mods.items():
    if m.get("domain") not in DOMAINS or m.get("generation_type") not in ("prefix", "suffix"):
        continue
    if not m.get("text"):
        continue
    weights = [[w["tag"], w["weight"]] for w in m.get("spawn_weights", [])]
    essence = bool(m.get("is_essence_only"))
    if not essence and not any(w > 0 for _, w in weights):
        continue
    lines = [parse_line(l) for l in m["text"].split("\n")]
    out_mods.append({
        "g": "P" if m["generation_type"] == "prefix" else "S",
        "y": m["type"],
        "d": m["domain"],
        "l": m.get("required_level", 0),
        **({"e": 1} if essence else {}),
        "w": weights,
        "x": [t for t, _ in lines],
        "r": [r for _, r in lines],
    })

dest = os.path.join(os.path.dirname(__file__), "..", "lib", "mod-data.json")
with open(dest, "w", encoding="utf-8") as f:
    json.dump({"bases": out_bases, "influence": infl, "mods": out_mods}, f, separators=(",", ":"))
print(f"{len(out_bases)} bases, {len(out_mods)} mods -> {os.path.getsize(dest):,} bytes")
