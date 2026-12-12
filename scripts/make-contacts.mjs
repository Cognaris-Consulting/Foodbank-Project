// Adds INVENTED phone and email columns to the tool's own sample copy, public/sample/p2_constituents.csv,
// so the card pop-up has something to show in the demo. The event's original files in data/ are not touched.
//   phone: only when has_phone is yes. Always in the reserved fictional range 555-0100 to 555-0199.
//   email: only when has_email is yes. Built from the donor ID, never from the name: donor.c104201@example.org
// Seeded, so it comes out the same every time. Safe to run again: existing phone/email columns are replaced.
// Run from the repo root: node scripts/make-contacts.mjs
import { readFileSync, writeFileSync } from "node:fs";

const FILE = "public/sample/p2_constituents.csv";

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
const AREA_CODES = ["936", "281", "832", "713"]; // the county's area codes, with 555-01xx numbers that never ring anyone

// The sample file has no quoted cells; stop rather than split one wrongly.
const text = readFileSync(FILE, "utf8");
if (text.includes('"')) throw new Error(`${FILE} has quoted cells; this script only handles plain CSV.`);
const lines = text.trim().split(/\r?\n/).map((line) => line.split(","));
const header = lines[0];
const drop = new Set(["phone", "email"].map((name) => header.indexOf(name)).filter((i) => i !== -1));
const keep = (row) => row.filter((_, i) => !drop.has(i));
const col = (name) => header.indexOf(name);
const [idAt, phoneFlagAt, emailFlagAt] = [col("constituent_id"), col("has_phone"), col("has_email")];

const out = [[...keep(header), "phone", "email"].join(",")];
for (const row of lines.slice(1)) {
  const id = row[idAt];
  const area = AREA_CODES[Math.floor(rand() * AREA_CODES.length)];
  const last = String(Math.floor(rand() * 100)).padStart(2, "0"); // always drawn, so one donor's flag never shifts another's number
  const phone = row[phoneFlagAt]?.toLowerCase() === "yes" ? `(${area}) 555-01${last}` : "";
  const email = row[emailFlagAt]?.toLowerCase() === "yes" ? `donor.${id.toLowerCase()}@example.org` : "";
  out.push([...keep(row), phone, email].join(","));
}
writeFileSync(FILE, out.join("\n") + "\n");
console.log(`Wrote ${out.length - 1} donors to ${FILE} with invented phone and email columns.`);
