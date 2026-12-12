// Date helpers. Dates are 'YYYY-MM-DD' strings. Nothing here reads the computer's clock.

import type { IsoDate } from "@/types";

const DAY = 86_400_000;

export function toDayNumber(iso: IsoDate): number {
  return Math.floor(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY);
}

function fromDayNumber(day: number): IsoDate {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to`. Negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return toDayNumber(to) - toDayNumber(from);
}

export function addDays(iso: IsoDate, days: number): IsoDate {
  return fromDayNumber(toDayNumber(iso) + days);
}

/** Same day in another year. Feb 29 becomes Feb 28. */
export function addYears(iso: IsoDate, years: number): IsoDate {
  const y = Number(iso.slice(0, 4)) + years;
  const md = iso.slice(5);
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return `${y}-${md === "02-29" && !leap ? "02-28" : md}`;
}

export function monthOf(iso: IsoDate): number {
  return Number(iso.slice(5, 7));
}

/** The fiscal year runs July to June and is named for the year it ends in: December 2026 is FY27 = 2027. */
export function fiscalYearOf(iso: IsoDate): number {
  const year = Number(iso.slice(0, 4));
  return monthOf(iso) >= 7 ? year + 1 : year;
}

export function fiscalYearStart(fy: number): IsoDate {
  return `${fy - 1}-07-01`;
}

export function fiscalYearEnd(fy: number): IsoDate {
  return `${fy}-06-30`;
}

/** Position of a month in the fiscal year: July = 1 ... June = 12. */
export function fiscalMonthPosition(month: number): number {
  return month >= 7 ? month - 6 : month + 6;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function monthName(month: number): string {
  return MONTHS[month - 1] ?? "";
}

/** "Dec 8, 2026" */
export function shortDate(iso: IsoDate): string {
  return `${monthName(monthOf(iso)).slice(0, 3)} ${Number(iso.slice(8, 10))}, ${iso.slice(0, 4)}`;
}

/** "$1,525" or "$12.50" */
export function dollars(amount: number): string {
  const whole = Math.abs(amount - Math.round(amount)) < 0.005;
  return "$" + amount.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
}
