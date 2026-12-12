// Builds public/sample/capacity_invented.csv: an INVENTED capacity file for the demo.
// Seeded, so it comes out the same every time. Nothing here is looked up about anyone.
// Run from the repo root: node scripts/make-capacity.mjs
import { readFileSync, writeFileSync } from "node:fs";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261212);
const pick = (pairs) => {
  let r = rand();
  for (const [value, share] of pairs) {
    if ((r -= share) < 0) return value;
  }
  return pairs[pairs.length - 1][0];
};

const lines = readFileSync("data/p2_constituents.csv", "utf8").trim().split(/\r?\n/);
const header = lines[0].split(",");
const idAt = header.indexOf("constituent_id");
const typeAt = header.indexOf("constituent_type");

const out = [
  "constituent_id,home_value_band,years_in_home_band,property_count,large_land,match_confidence,foundation_assets_band,foundation_grants_band,capacity_file_date",
];
for (const line of lines.slice(1)) {
  // constituent_id is the first column and never quoted; the type has no commas.
  const id = line.split(",")[idAt];
  const type = /,(Individual|Household|Business|Faith or civic group|Foundation),/.exec(line)?.[1] ?? "";
  void typeAt;
  let row = ["", "", "", "", "", "", ""];
  if (type === "Foundation") {
    row[5] = pick([["under_1m", 0.3], ["1m_10m", 0.4], ["10m_100m", 0.2], ["100m_plus", 0.05], ["", 0.05]]);
    row[6] = pick([["under_50k", 0.3], ["50k_250k", 0.4], ["250k_1m", 0.2], ["1m_plus", 0.05], ["", 0.05]]);
  } else if (type === "Individual" || type === "Household") {
    if (rand() < 0.6) {
      // 4 in 10 donors have no match at all: that is the real situation for an address match.
      row[0] = pick([["under_200k", 0.2], ["200k_400k", 0.35], ["400k_700k", 0.25], ["700k_1m", 0.1], ["1m_2m", 0.07], ["2m_plus", 0.03]]);
      row[1] = pick([["under_3", 0.15], ["3_9", 0.3], ["10_19", 0.3], ["20_plus", 0.2], ["", 0.05]]);
      row[2] = pick([["1", 0.75], ["2", 0.15], ["3", 0.06], ["5", 0.02], ["", 0.02]]);
      row[3] = pick([["no", 0.85], ["yes", 0.07], ["", 0.08]]);
      row[4] = pick([["high", 0.55], ["medium", 0.25], ["low", 0.2]]);
    }
  }
  out.push([id, ...row, "2026-12-01"].join(","));
}
writeFileSync("public/sample/capacity_invented.csv", out.join("\r\n") + "\r\n");
console.log(`Wrote ${out.length - 1} rows.`);
