// Turns the text of dropped files into typed rows. Pure: no files, no browser, no clock.
// Only the columns listed here are kept (the allow-list). No business rules.

import type {
  CapacityRow,
  ConstituentType,
  Contact,
  Donor,
  DonorData,
  DonorKind,
  FileKind,
  FileReport,
  Gift,
  GiftKind,
  IsoDate,
  MonthlyStatus,
} from "@/types";
import { cellReader, parseCsv } from "./csv";

export interface TextFile {
  name: string;
  text: string;
}

/** Optional contact columns, under the names a real export may use. Shown on screen only; never in the file for Claude. */
export const PHONE_COLUMNS = ["phone", "phone_number", "phone number", "home_phone", "mobile"];
export const EMAIL_COLUMNS = ["email", "email_address", "email address"];

/** The columns each file must have, and the ones we keep. Anything else is dropped on read. */
export const KEPT_COLUMNS: Record<FileKind, { required: string[]; kept: string[] }> = {
  donors: {
    required: ["constituent_id", "constituent_type", "do_not_solicit"],
    kept: [
      "constituent_id",
      "display_name",
      "constituent_type",
      "has_email",
      "has_phone",
      "do_not_solicit",
      "assigned_to",
      "monthly_status",
      "monthly_amount",
      "giving_society_fy26",
      "volunteer_hours_last_12_mo",
      "events_attended",
      ...PHONE_COLUMNS,
      ...EMAIL_COLUMNS,
    ],
  },
  gifts: {
    required: ["constituent_id", "gift_date", "amount"],
    kept: [
      "gift_id",
      "constituent_id",
      "gift_date",
      "amount",
      "payment_method",
      "appeal_code",
      "fund",
      "gift_type",
      "acknowledged",
      "acknowledged_on",
    ],
  },
  contacts: {
    required: ["constituent_id", "date", "contact_type"],
    kept: ["date", "constituent_id", "staff_role", "contact_type", "outcome"],
  },
  appeals: { required: ["appeal_code"], kept: [] },
  capacity: {
    required: ["constituent_id"],
    kept: [
      "constituent_id",
      "home_value_band",
      "years_in_home_band",
      "property_count",
      "large_land",
      "match_confidence",
      "foundation_assets_band",
      "foundation_grants_band",
      "capacity_file_date",
    ],
  },
};

/** Works out which file this is from its column names, not its file name. */
export function detectKind(header: string[]): FileKind | "unknown" {
  const has = (name: string) => header.some((h) => h.toLowerCase() === name);
  if (has("gift_id") || (has("gift_date") && has("amount"))) return "gifts";
  if (has("contact_type")) return "contacts";
  if (has("home_value_band") || has("match_confidence") || has("foundation_assets_band")) return "capacity";
  if (has("appeal_name")) return "appeals";
  if (has("constituent_type") || has("display_name") || has("do_not_solicit")) return "donors";
  return "unknown";
}

// ------------------------------------------------------------------ cell readers

function yesNo(text: string): boolean | null {
  const t = text.toLowerCase();
  if (t === "yes" || t === "y" || t === "true" || t === "1") return true;
  if (t === "no" || t === "n" || t === "false" || t === "0") return false;
  return null;
}

/** Accepts 2026-12-08, 12/8/2026 and 12/08/26. Returns null for anything else. */
export function toIsoDate(text: string): IsoDate | null {
  const t = text.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
  if (iso) {
    [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (us) {
    [m, d, y] = [Number(us[1]), Number(us[2]), Number(us[3])];
    if (y < 100) y += 2000;
  } else {
    return null;
  }
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Accepts 1234.5, "1,234.50" and "$1,234.50". Returns null for anything else. */
export function toNumber(text: string): number | null {
  const t = text.replace(/[$,\s]/g, "");
  if (t === "" || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

const blankToNull = (text: string) => (text === "" ? null : text);

const TYPES: ConstituentType[] = ["Individual", "Household", "Business", "Faith or civic group", "Foundation"];
function toType(text: string): ConstituentType {
  return TYPES.find((t) => t.toLowerCase() === text.toLowerCase()) ?? "Other";
}
function toKind(type: ConstituentType): DonorKind {
  return type === "Individual" || type === "Household" ? "person" : "organization";
}

function toMonthlyStatus(text: string): MonthlyStatus | null {
  const t = text.toLowerCase();
  if (t === "active") return "Active";
  if (t.startsWith("ended")) return "Ended by donor";
  if (t.includes("fail")) return "Card failed";
  return null;
}

function toGiftKind(giftType: string, paymentMethod: string): GiftKind {
  const t = giftType.toLowerCase();
  if (t.startsWith("in-kind") || t.startsWith("in kind") || paymentMethod.toLowerCase() === "in-kind") return "in_kind";
  if (t === "one-time" || t === "one time") return "one_time";
  if (t === "recurring") return "recurring";
  if (t.startsWith("event")) return "event";
  if (t === "sponsorship") return "sponsorship";
  if (t === "grant") return "grant";
  return "other";
}

function toPounds(giftType: string): number | null {
  const m = /([\d,]+)\s*lb/i.exec(giftType);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

function oneOf<T extends string>(text: string, allowed: readonly T[]): T | null {
  return allowed.find((a) => a === text.toLowerCase()) ?? null;
}

// ----------------------------------------------------------------- file readers

/**
 * Reads the dropped files. Order and file names do not matter: each file is
 * recognised by its columns. Rows that cannot be used are counted, not guessed at.
 */
export function readFiles(files: TextFile[]): DonorData {
  const donors: Donor[] = [];
  const gifts: Gift[] = [];
  const contacts: Contact[] = [];
  const capacity: CapacityRow[] = [];
  const reports: FileReport[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    const table = parseCsv(file.text);
    const kind = detectKind(table.header);
    const report: FileReport = { kind, fileName: file.name, rows: table.rows.length, skipped: 0, droppedColumns: [] };
    reports.push(report);

    if (kind === "unknown") {
      warnings.push(`"${file.name}" was not recognised, so it was not used. Its columns do not match a donor, gift, contact or capacity file.`);
      continue;
    }
    const spec = KEPT_COLUMNS[kind];
    const cells = cellReader(table.header);
    const missing = spec.required.filter((c) => !cells.has(c));
    if (missing.length > 0) {
      warnings.push(`"${file.name}" is missing the column${missing.length > 1 ? "s" : ""} ${missing.join(", ")}, so it was not used.`);
      report.skipped = table.rows.length;
      continue;
    }
    const kept = new Set(spec.kept);
    report.droppedColumns = table.header.filter((h) => !kept.has(h.toLowerCase()));

    for (const row of table.rows) {
      const get = (name: string) => cells.get(row, name);
      const id = get("constituent_id");

      if (kind === "appeals") continue; // recognised so it raises no warning; nothing in it is used

      if (id === "") {
        report.skipped++;
        continue;
      }

      if (kind === "donors") {
        const type = toType(get("constituent_type"));
        donors.push({
          constituent_id: id,
          display_name: get("display_name"),
          constituent_type: type,
          kind: toKind(type),
          has_email: yesNo(get("has_email")),
          has_phone: yesNo(get("has_phone")),
          do_not_solicit: yesNo(get("do_not_solicit")) !== false, // blank or unreadable = do not solicit
          assigned_to: blankToNull(get("assigned_to")),
          monthly_status: toMonthlyStatus(get("monthly_status")),
          monthly_amount: toNumber(get("monthly_amount")),
          giving_society_fy26: blankToNull(get("giving_society_fy26")),
          volunteer_hours_last_12_mo: toNumber(get("volunteer_hours_last_12_mo")),
          events_attended: get("events_attended")
            .split(/[;|]/)
            .map((e) => e.trim())
            .filter(Boolean),
          phone: PHONE_COLUMNS.map(get).find(Boolean) ?? null,
          email: EMAIL_COLUMNS.map(get).find(Boolean) ?? null,
        });
      } else if (kind === "gifts") {
        const date = toIsoDate(get("gift_date"));
        const amount = toNumber(get("amount"));
        if (date === null || amount === null || amount < 0) {
          report.skipped++;
          continue;
        }
        const giftType = get("gift_type");
        const method = get("payment_method");
        gifts.push({
          gift_id: get("gift_id") || `row-${gifts.length + 1}`,
          constituent_id: id,
          gift_date: date,
          amount,
          payment_method: method,
          appeal_code: blankToNull(get("appeal_code")),
          fund: blankToNull(get("fund")),
          gift_type: giftType,
          kind: toGiftKind(giftType, method),
          in_kind_pounds: toPounds(giftType),
          // Only a clear "no" means a thank-you is due. A blank is unknown, never "not thanked".
          acknowledged: yesNo(get("acknowledged")) !== false,
          acknowledged_on: toIsoDate(get("acknowledged_on")),
        });
      } else if (kind === "contacts") {
        const date = toIsoDate(get("date"));
        if (date === null) {
          report.skipped++;
          continue;
        }
        contacts.push({
          date,
          constituent_id: id,
          staff_role: get("staff_role"),
          contact_type: get("contact_type"),
          outcome: get("outcome"),
        });
      } else {
        const count = toNumber(get("property_count"));
        capacity.push({
          constituent_id: id,
          home_value_band: oneOf(get("home_value_band"), ["under_200k", "200k_400k", "400k_700k", "700k_1m", "1m_2m", "2m_plus"] as const),
          years_in_home_band: oneOf(get("years_in_home_band"), ["under_3", "3_9", "10_19", "20_plus"] as const),
          property_count: count !== null && Number.isInteger(count) && count >= 1 ? count : null,
          large_land: yesNo(get("large_land")),
          match_confidence: oneOf(get("match_confidence"), ["high", "medium", "low"] as const),
          foundation_assets_band: oneOf(get("foundation_assets_band"), ["under_1m", "1m_10m", "10m_100m", "100m_plus"] as const),
          foundation_grants_band: oneOf(get("foundation_grants_band"), ["under_50k", "50k_250k", "250k_1m", "1m_plus"] as const),
          capacity_file_date: toIsoDate(get("capacity_file_date")),
        });
      }
    }
    if (report.skipped > 0) {
      warnings.push(`${report.skipped} row${report.skipped > 1 ? "s" : ""} in "${file.name}" could not be read and ${report.skipped > 1 ? "were" : "was"} left out.`);
    }
  }

  // A donor listed twice keeps one row. If the rows disagree on do-not-solicit, the stricter one wins.
  const byId = new Map<string, Donor>();
  let duplicates = 0;
  for (const d of donors) {
    const first = byId.get(d.constituent_id);
    if (first) {
      duplicates++;
      first.do_not_solicit = first.do_not_solicit || d.do_not_solicit;
    } else {
      byId.set(d.constituent_id, d);
    }
  }
  if (duplicates > 0) warnings.push(`${duplicates} donor${duplicates > 1 ? "s were" : " was"} listed more than once. One row was kept for each.`);
  const uniqueDonors = [...byId.values()];

  // The same gift loaded twice (the same file dropped again, or two overlapping exports) counts once.
  const seenGifts = new Set<string>();
  const uniqueGifts = gifts.filter((g) => {
    const key = g.gift_id.startsWith("row-") ? `${g.constituent_id}|${g.gift_date}|${g.amount}|${g.gift_type}|${g.gift_id}` : g.gift_id;
    if (seenGifts.has(key)) return false;
    seenGifts.add(key);
    return true;
  });
  if (uniqueGifts.length < gifts.length) warnings.push(`${(gifts.length - uniqueGifts.length).toLocaleString("en-US")} gift row(s) appeared more than once and were counted once.`);
  gifts.length = 0;
  gifts.push(...uniqueGifts);

  // Gifts and contacts for a donor who is not in the donor file cannot be shown, so they are left out.
  const haveDonors = uniqueDonors.length > 0;
  const known = (id: string) => !haveDonors || byId.has(id);
  const keptGifts = gifts.filter((g) => known(g.constituent_id));
  const keptContacts = contacts.filter((c) => known(c.constituent_id));
  const orphans = gifts.length - keptGifts.length + (contacts.length - keptContacts.length);
  if (orphans > 0) warnings.push(`${orphans} gift or contact row${orphans > 1 ? "s" : ""} named a donor who is not in the donor file and ${orphans > 1 ? "were" : "was"} left out.`);

  const kinds = new Set(reports.map((r) => r.kind));
  if (!kinds.has("donors")) warnings.push("No donor file was found. Drop the donor (constituent) export.");
  if (!kinds.has("gifts")) warnings.push("No gift file was found. Drop the gift export.");
  if (!kinds.has("contacts")) warnings.push("No contact log was found, so nobody can be left out for a recent contact.");

  let latestGiftDate: IsoDate | null = null;
  for (const g of keptGifts) if (latestGiftDate === null || g.gift_date > latestGiftDate) latestGiftDate = g.gift_date;

  return { donors: uniqueDonors, gifts: keptGifts, contacts: keptContacts, capacity, latestGiftDate, files: reports, warnings };
}
