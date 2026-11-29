// What is sold or offered inside an activity (V9.1): the one validator for organizer input, catalog
// imports and database reads. A «trending» mark is the organizer's claim and must say what it rests on.
import type { Offering } from "./types.ts";

export const OFFERING_KINDS = ["product", "dish", "drink", "dessert", "shop", "experience"] as const;
export const MAX_OFFERINGS = 12;

type Parsed = { ok: true; offerings: Offering[] } | { ok: false; error: string };

function text(value: unknown, max: number) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

function parseOne(raw: unknown): Offering | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "each offering must be an object";
  const item = raw as Record<string, unknown>;
  const id = text(item.id, 64);
  const name = text(item.name, 120);
  if (!id || !/^[a-z0-9][a-z0-9_-]*$/i.test(id)) return "offering id must be a short slug";
  if (!name) return "offering name is required";
  if (!OFFERING_KINDS.includes(item.kind as (typeof OFFERING_KINDS)[number])) return `offering kind must be one of ${OFFERING_KINDS.join(", ")}`;
  if (item.price !== undefined && item.price !== null && (typeof item.price !== "number" || !Number.isFinite(item.price) || item.price < 0 || item.price > 100_000)) return "offering price must be a number from 0 to 100000";
  const trending = item.trending === true;
  const trendNote = text(item.trend_note, 160);
  if (trending && !trendNote) return "a trending offering must say what the claim rests on (trend_note)";
  const tags = Array.isArray(item.tags) ? item.tags.filter((tag): tag is string => typeof tag === "string" && Boolean(tag.trim())).map((tag) => tag.trim().slice(0, 40)).slice(0, 8) : [];
  return {
    id,
    name,
    ...(text(item.name_en, 120) ? { name_en: text(item.name_en, 120) } : {}),
    kind: item.kind as Offering["kind"],
    ...(typeof item.price === "number" ? { price: item.price } : {}),
    ...(text(item.description, 300) ? { description: text(item.description, 300) } : {}),
    ...(tags.length ? { tags } : {}),
    ...(trending ? { trending: true, trend_note: trendNote } : {}),
  };
}

/** Strict: organizer input and catalog imports. The first problem is reported and nothing is stored. */
export function parseOfferings(value: unknown): Parsed {
  if (value === undefined || value === null) return { ok: true, offerings: [] };
  if (!Array.isArray(value)) return { ok: false, error: "offerings must be a list" };
  if (value.length > MAX_OFFERINGS) return { ok: false, error: `at most ${MAX_OFFERINGS} offerings per activity` };
  const offerings: Offering[] = [];
  for (const raw of value) {
    const parsed = parseOne(raw);
    if (typeof parsed === "string") return { ok: false, error: parsed };
    if (offerings.some((item) => item.id === parsed.id)) return { ok: false, error: `duplicate offering id ${parsed.id}` };
    offerings.push(parsed);
  }
  return { ok: true, offerings };
}

/** Lenient: a stored row. Anything that would not pass the strict check is left out, never guessed. */
export function readOfferings(value: unknown): Offering[] {
  if (!Array.isArray(value)) return [];
  const offerings: Offering[] = [];
  for (const raw of value.slice(0, MAX_OFFERINGS)) {
    const parsed = parseOne(raw);
    if (typeof parsed !== "string" && !offerings.some((item) => item.id === parsed.id)) offerings.push(parsed);
  }
  return offerings;
}
