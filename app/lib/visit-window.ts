// «بجي من الساعة 12 إلى 4»: the arrival and departure time a visitor said (V9.1). Parsing is
// deterministic, and the window is checked against the event's published opening hours: WANEES plans
// inside them and says so when the said hours fall outside, instead of inventing a schedule.
import { clock12 } from "./clock-format.ts";

export type SaidWindow = {
  fromHour: number;
  fromMinute: number;
  toHour: number;
  toMinute: number;
  fromPeriod: "am" | "pm" | null;
  toPeriod: "am" | "pm" | null;
};

const ARABIC_DIGITS = /[٠-٩]/g;
const AM = "(?:الصبح|صباحا|الصباح|الفجر|ص|am|a\\.m\\.)";
const PM = "(?:الظهر|ظهرا|العصر|المغرب|العشاء|العشا|بالليل|الليل|مساء|المساء|م|pm|p\\.m\\.)";
const HOUR = `(\\d{1,2})(?::(\\d{2}))?(\\s*ونص)?(?:\\s*(${AM}|${PM}))?`;
const WINDOW_AR = new RegExp(`(?:^|\\s)من\\s+(?:الساعه\\s+)?${HOUR}\\s*(?:الي|لين|حتي|لل?ساعه|ل|-|–)\\s*(?:الساعه\\s+)?${HOUR}(?=$|[\\s،,.!؟?])(?!\\s*(?:سن|ريال|ر\\.?س|دقي|شخص|نفر|افراد))`);
const WINDOW_EN = new RegExp(`(?:^|\\s)from\\s+${HOUR}\\s*(?:to|till|until|-|–)\\s*${HOUR}(?=$|[\\s,.!?])(?!\\s*(?:years|yo|riyal|sar|min|people))`, "i");

function normalize(message: string) {
  return ` ${message
    .replace(ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()} `;
}

function period(word: string | undefined): "am" | "pm" | null {
  if (!word) return null;
  return new RegExp(`^${AM}$`).test(word) ? "am" : "pm";
}

/** The said window, or null. Ages («من 3 إلى 7 سنين») and prices («من 50 إلى 100 ريال») are not times. */
export function parseSaidWindow(message: string): SaidWindow | null {
  const text = normalize(message);
  const match = text.match(WINDOW_AR) ?? text.match(WINDOW_EN);
  if (!match) return null;
  const [, fromHour, fromMinute, fromHalf, fromWord, toHour, toMinute, toHalf, toWord] = match;
  const from = Number(fromHour);
  const to = Number(toHour);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > 24 || to > 24 || from < 0 || to < 0) return null;
  const minutes = (value: string | undefined, half: string | undefined) => (value ? Math.min(59, Number(value)) : half ? 30 : 0);
  return {
    fromHour: from,
    fromMinute: minutes(fromMinute, fromHalf),
    toHour: to,
    toMinute: minutes(toMinute, toHalf),
    fromPeriod: period(fromWord),
    // «من 6 إلى 10 بالليل»: one period said after the second hour covers both.
    toPeriod: period(toWord),
  };
}

const WINDOW_RAW = /من\s+(?:الساع[ةه]\s+)?[\d٠-٩]{1,2}(?::[\d٠-٩]{2})?(?:\s*ونص)?(?:\s*(?:الصبح|صباح[اً]?|الفجر|الظهر|العصر|المغرب|العشاء?|بالليل|مساء[ً]?|ص|م))?\s*(?:[إا]لى|الي|لين|حتى|لل?ساع[ةه]|ل|-|–)\s*(?:الساع[ةه]\s+)?[\d٠-٩]{1,2}(?::[\d٠-٩]{2})?(?:\s*ونص)?|from\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:to|till|until|-|–)\s*\d{1,2}(?::\d{2})?/i;

/**
 * The message without its «من 5 إلى 10» part, so the hours are not read again as an age, a head count
 * or a price by the rest of the understanding. Unchanged when the message holds no window.
 */
export function withoutSaidWindow(message: string) {
  return parseSaidWindow(message) ? message.replace(WINDOW_RAW, " ") : message;
}

function candidates(hour: number, minute: number, said: "am" | "pm" | null): number[] {
  if (hour > 12) return [hour * 60 + minute];
  const am = (hour % 12) * 60 + minute;
  const pm = am + 720;
  return said === "am" ? [am] : said === "pm" ? [pm] : [pm, am];
}

export type ResolvedWindow = {
  startMinute: number;
  endMinute: number;
  durationMin: number;
  /** inside: as said. clipped: cut to the opening hours. outside: the said hours are closed, so the same length is planned from opening. */
  /** simulated (V9.4, prototype mode): the said hours are kept exactly, and the schedule is completed around them. */
  fit: "inside" | "clipped" | "outside" | "simulated";
  saidMinutes: number;
};

/**
 * Places the said window on the event day. With no «ص/م» said, the reading that overlaps the opening
 * hours most wins (an evening event reads «من 6 إلى 10» as 6 pm to 10 pm).
 */
export function resolveSaidWindow(window: SaidWindow, opening: { from: number; to: number }, nowMinute: number, honorSaid = false): ResolvedWindow {
  const open = opening.from;
  const close = opening.to > opening.from ? opening.to : opening.to + 1440;
  const toPeriod = window.toPeriod;
  const fromPeriod = window.fromPeriod ?? (toPeriod === "pm" && window.fromHour < window.toHour && window.fromHour !== 12 ? "pm" : null);
  let best: { from: number; to: number; overlap: number } | null = null;
  for (const from of candidates(window.fromHour, window.fromMinute, fromPeriod)) {
    for (const rawTo of candidates(window.toHour, window.toMinute, toPeriod)) {
      const to = rawTo > from ? rawTo : rawTo + 1440;
      if (to - from > 14 * 60) continue;
      const overlap = Math.max(0, Math.min(to, close) - Math.max(from, open));
      if (!best || overlap > best.overlap || (overlap === best.overlap && to - from < best.to - best.from)) best = { from, to, overlap };
    }
  }
  const said = best ?? { from: open, to: Math.min(close, open + 180), overlap: 0 };
  const saidMinutes = Math.max(30, Math.min(720, said.to - said.from));
  // V9.4: the visitor's hours are a constraint, not a suggestion. In prototype mode a visit said for
  // before the opening is planned in exactly those hours (the scenario's schedule is completed to fit,
  // packages/engine/src/prototype.ts); the visitor's time is never moved to suit the data.
  if (honorSaid && (said.overlap < 30 || said.from < open)) {
    return { startMinute: said.from, endMinute: said.from + saidMinutes, durationMin: saidMinutes, fit: "simulated", saidMinutes };
  }
  if (said.overlap >= 30) {
    const startMinute = Math.max(said.from, open, Math.min(nowMinute, close));
    const endMinute = Math.min(said.to, close);
    if (endMinute - startMinute >= 30) {
      return { startMinute, endMinute, durationMin: endMinute - startMinute, fit: startMinute === said.from && endMinute === said.to ? "inside" : "clipped", saidMinutes };
    }
  }
  // Closed during the said hours (or they have passed): the same length, from the first open minute.
  const startMinute = Math.max(open, Math.min(nowMinute, close - 30));
  const endMinute = Math.min(close, startMinute + saidMinutes);
  return { startMinute, endMinute, durationMin: Math.max(30, endMinute - startMinute), fit: "outside", saidMinutes };
}

/** One honest sentence when the plan is not at the hours the visitor said. Empty when it is. */
export function windowNote(resolved: ResolvedWindow, opening: { from: number; to: number }, language: "ar" | "en" = "ar") {
  if (resolved.fit === "inside" || resolved.fit === "simulated") return "";
  const open = clock12(opening.from, language);
  const close = clock12(opening.to % 1440, language);
  const start = clock12(resolved.startMinute, language);
  const end = clock12(resolved.endMinute % 1440, language);
  if (language === "en") {
    return resolved.fit === "outside"
      ? `The venue is open ${open} to ${close}, so I planned the same length from ${start} to ${end}.`
      : `The venue is open ${open} to ${close}, so your plan runs ${start} to ${end}.`;
  }
  return resolved.fit === "outside"
    ? `الفعالية تفتح ${open} وتقفل ${close}، فرتبت لكم نفس المدة من ${start} إلى ${end}.`
    : `الفعالية تفتح ${open} وتقفل ${close}، فجدولكم من ${start} إلى ${end}.`;
}
