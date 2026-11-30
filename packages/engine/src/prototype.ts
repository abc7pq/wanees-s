// Wanees V9.2 — context-aware scenario generation (prototype mode only).
//
// A missing fact must not stop the visitor's experience, and the voice must not make values up. So the
// engine completes what the catalog lacks, once, deterministically: a price or a duration an activity was
// published without, and one small signature experience for a zone that has no shop or product data.
// Every completed value has a stable id, a basis it was derived from, and is stored with the event's
// catalog (prototype-store.ts), so chat, call, plan, map and every visitor see the same thing.
//
// What is never generated: anything about the visitor, age limits, safety conditions, accessibility,
// emergency information, bookings or payments. Organizer data always wins and is never overwritten.
// With WANEES_FEATURE_PROTOTYPE_SCENARIOS off, none of this is read (db-catalog.ts).
import type { Catalog, Offering } from "./types.ts";

export const PROTOTYPE_FLAG = "WANEES_FEATURE_PROTOTYPE_SCENARIOS";
export const PROTOTYPE_GENERATOR = "scenario-v1";
export const PROTOTYPE_SOURCE_REF = `prototype:${PROTOTYPE_GENERATOR}`;

/** On by default in this prototype; set the flag to false for real operation. */
export function prototypeScenariosEnabled(env: Record<string, string | undefined> = process.env) {
  const value = env[PROTOTYPE_FLAG]?.trim().toLowerCase();
  return !(value === "0" || value === "false" || value === "off");
}

/** What the scenario engine completed for one activity row. Stored in `Activity.prototype`. */
export type PrototypeData = {
  generator: string;
  /** How the values were derived, for whoever reviews the catalog. Never shown or spoken. */
  basis: string;
  /** The whole activity was generated (its row has `simulated = true`). */
  generated?: true;
  /** Per person, in halalas: only when the organizer published no price. */
  priceCents?: number;
  /** Minutes: only when the organizer published no duration. */
  durationMin?: number;
  /** A short description, only when the organizer published none. */
  descriptionAr?: string;
  /** Signature items inside the activity, only when the organizer published none. */
  offerings?: Offering[];
};

const OFFERING_KINDS = new Set(["product", "dish", "drink", "dessert", "shop", "experience"]);

function readOffering(raw: unknown): Offering | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || typeof item.name !== "string" || !OFFERING_KINDS.has(item.kind as string)) return null;
  return {
    id: item.id,
    name: item.name,
    ...(typeof item.name_en === "string" ? { name_en: item.name_en } : {}),
    kind: item.kind as Offering["kind"],
    ...(typeof item.price === "number" && Number.isFinite(item.price) && item.price >= 0 ? { price: item.price } : {}),
    ...(typeof item.description === "string" ? { description: item.description } : {}),
    ...(item.trending === true && typeof item.trend_note === "string" ? { trending: true, trend_note: item.trend_note } : {}),
    featured: item.featured === true,
    simulated: true,
  };
}

/** Lenient read of the stored column: anything malformed is ignored, never guessed at. */
export function readPrototypeData(value: unknown): PrototypeData | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.generator !== "string" || typeof raw.basis !== "string") return null;
  const positive = (input: unknown, max: number) => typeof input === "number" && Number.isInteger(input) && input >= 0 && input <= max ? input : undefined;
  const offerings = Array.isArray(raw.offerings) ? raw.offerings.map(readOffering).filter((item): item is Offering => Boolean(item)).slice(0, 4) : [];
  const durationMin = positive(raw.durationMin, 600);
  return {
    generator: raw.generator,
    basis: raw.basis,
    ...(raw.generated === true ? { generated: true as const } : {}),
    ...(positive(raw.priceCents, 10_000_000) !== undefined ? { priceCents: positive(raw.priceCents, 10_000_000) } : {}),
    ...(durationMin ? { durationMin } : {}),
    ...(typeof raw.descriptionAr === "string" && raw.descriptionAr.trim() ? { descriptionAr: raw.descriptionAr.trim().slice(0, 300) } : {}),
    ...(offerings.length ? { offerings } : {}),
  };
}

/** The rows the generator reads: organizer content only, plus what was generated before. */
export type ScenarioZone = { key: string; name: string; popularity: number };
export type ScenarioActivity = {
  key: string;
  zoneKey: string;
  name: string;
  type: string;
  /** 0 or less: published without a duration. */
  durationMin: number;
  /** null: published without a price. */
  priceCents: number | null;
  description: string | null;
  hasOfferings: boolean;
  interests: string[];
  moods: string[];
  simulated: boolean;
  prototype: PrototypeData | null;
};

export type GeneratedActivity = {
  key: string;
  zoneKey: string;
  name: string;
  nameEn: string;
  description: string;
  type: "food";
  durationMin: number;
  priceCents: number;
  interests: string[];
  moods: string[];
  tags: string[];
  popularity: number;
  data: PrototypeData;
};

export type ScenarioPlan = {
  /** Completions for organizer rows that lack a price, a duration or a description. */
  completions: Array<{ key: string; data: PrototypeData }>;
  /** New small experiences, at most one per zone, only where the zone has no shop or product data. */
  generated: GeneratedActivity[];
};

/** Planning figures used only when the catalog has nothing similar to learn from. */
const TYPE_DEFAULTS: Record<string, { priceSar: number; durationMin: number }> = {
  food: { priceSar: 45, durationMin: 35 },
  show: { priceSar: 0, durationMin: 25 },
  shopping: { priceSar: 0, durationMin: 25 },
  game: { priceSar: 25, durationMin: 20 },
  ride: { priceSar: 35, durationMin: 15 },
  experience: { priceSar: 40, durationMin: 25 },
  wildlife: { priceSar: 45, durationMin: 20 },
  water: { priceSar: 40, durationMin: 15 },
  horror: { priceSar: 45, durationMin: 20 },
  sport: { priceSar: 30, durationMin: 20 },
};
const FALLBACK = { priceSar: 30, durationMin: 20 };

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

const roundTo5 = (value: number) => Math.round(value / 5) * 5;

/**
 * The value similar activities in this very catalog have: the same type in the same zone when two or
 * more are known, then the same type anywhere in the event, then a planning default for the type.
 */
function fromSimilar(target: ScenarioActivity, pool: ScenarioActivity[], read: (item: ScenarioActivity) => number | null, fallback: number, unit: string) {
  const known = pool.filter((item) => item.key !== target.key && !item.simulated && item.type === target.type && read(item) !== null);
  const nearby = known.filter((item) => item.zoneKey === target.zoneKey);
  if (nearby.length >= 2) return { value: roundTo5(median(nearby.map((item) => read(item)!))), basis: `median ${unit} of ${nearby.length} «${target.type}» activities in the same zone` };
  if (known.length) return { value: roundTo5(median(known.map((item) => read(item)!))), basis: `median ${unit} of ${known.length} «${target.type}» activities in this event` };
  return { value: fallback, basis: `planning default ${unit} for «${target.type}» (nothing similar in this event)` };
}

type Treat = { match: RegExp; place: string; placeEn: string; item: string; itemEn: string; kind: Offering["kind"]; priceSar: number; line: string };

/**
 * One small, benign stop per kind of zone: a drink or a sweet that fits the place. Never a ride, a show,
 * anything age-limited or anything with a safety condition. Prices are everyday kiosk prices in riyals.
 */
const TREATS: Treat[] = [
  { match: /london|britain|\buk\b|لندن|بريطانيا/i, place: "ركن الهوت شوكليت", placeEn: "Hot Chocolate Corner", item: "هوت شوكليت", itemEn: "Hot chocolate", kind: "drink", priceSar: 20, line: "هوت شوكليت ساخن بالكريمة" },
  { match: /ital|venice|إيطاليا|البندقية/i, place: "ركن الجيلاتو", placeEn: "Gelato Corner", item: "جيلاتو فستق", itemEn: "Pistachio gelato", kind: "dessert", priceSar: 22, line: "جيلاتو إيطالي بنكهات متعددة" },
  { match: /japan|اليابان/i, place: "ركن الماتشا", placeEn: "Matcha Corner", item: "ماتشا لاتيه مثلج", itemEn: "Iced matcha latte", kind: "drink", priceSar: 24, line: "ماتشا لاتيه وموتشي" },
  { match: /turk|تركيا/i, place: "عربة البوظة التركية", placeEn: "Turkish Ice Cream Cart", item: "بوظة تركية", itemEn: "Turkish ice cream", kind: "dessert", priceSar: 20, line: "بوظة تركية مطاطية مع استعراض البائع" },
  { match: /france|paris|فرنسا/i, place: "كشك الكريب", placeEn: "Crêpe Kiosk", item: "كريب بالشوكولاتة", itemEn: "Chocolate crêpe", kind: "dessert", priceSar: 25, line: "كريب طازج بالشوكولاتة والفراولة" },
  { match: /mexic|المكسيك/i, place: "عربة الناتشوز", placeEn: "Nachos Cart", item: "ناتشوز بالجبن", itemEn: "Cheese nachos", kind: "dish", priceSar: 22, line: "ناتشوز بالجبن والصلصة" },
  { match: /spain|إسبانيا/i, place: "عربة التشوروز", placeEn: "Churros Cart", item: "تشوروز بالشوكولاتة", itemEn: "Churros with chocolate", kind: "dessert", priceSar: 20, line: "تشوروز ساخن مع صوص الشوكولاتة" },
  { match: /egypt|مصر/i, place: "ركن العصائر", placeEn: "Fresh Juice Corner", item: "عصير قصب", itemEn: "Sugarcane juice", kind: "drink", priceSar: 12, line: "عصير قصب ومانجو طازج" },
  { match: /iran|persia|إيران/i, place: "ركن شاي الزعفران", placeEn: "Saffron Tea Corner", item: "شاي بالزعفران", itemEn: "Saffron tea", kind: "drink", priceSar: 15, line: "شاي بالزعفران مع حلوى صغيرة" },
  { match: /china|الصين/i, place: "عربة الفواكه المكرملة", placeEn: "Candied Fruit Cart", item: "فواكه مكرملة", itemEn: "Candied fruit skewer", kind: "dessert", priceSar: 18, line: "أسياخ فواكه مكرملة" },
  { match: /morocc|المغرب/i, place: "جلسة الشاي المغربي", placeEn: "Moroccan Tea Corner", item: "شاي مغربي بالنعناع", itemEn: "Moroccan mint tea", kind: "drink", priceSar: 15, line: "شاي بالنعناع مع حلوى مغربية" },
  { match: /greece|اليونان/i, place: "ركن الزبادي اليوناني", placeEn: "Greek Yogurt Corner", item: "زبادي يوناني بالعسل", itemEn: "Greek yogurt with honey", kind: "dessert", priceSar: 22, line: "زبادي يوناني بالعسل والمكسرات" },
  { match: /usa|america|hollywood|أمريكا|هوليوود/i, place: "ركن الميلك شيك", placeEn: "Milkshake Corner", item: "ميلك شيك", itemEn: "Milkshake", kind: "drink", priceSar: 25, line: "ميلك شيك بنكهات كلاسيكية" },
  { match: /india|الهند/i, place: "عربة الكرك", placeEn: "Karak Cart", item: "شاي كرك", itemEn: "Karak tea", kind: "drink", priceSar: 10, line: "شاي كرك ساخن" },
  { match: /levant|sham|الشام/i, place: "ركن الكنافة", placeEn: "Kunafa Corner", item: "كنافة بالجبن", itemEn: "Cheese kunafa", kind: "dessert", priceSar: 22, line: "كنافة ساخنة بالجبن" },
  { match: /saudi|السعودية/i, place: "ركن القهوة السعودية", placeEn: "Saudi Coffee Corner", item: "قهوة سعودية وتمر", itemEn: "Saudi coffee with dates", kind: "drink", priceSar: 15, line: "قهوة سعودية مع تمر" },
  { match: /africa|أفريقيا/i, place: "ركن القهوة الإثيوبية", placeEn: "Ethiopian Coffee Corner", item: "قهوة إثيوبية", itemEn: "Ethiopian coffee", kind: "drink", priceSar: 18, line: "قهوة إثيوبية محمّصة طازجة" },
  { match: /asia|آسيا/i, place: "ركن البوبا", placeEn: "Bubble Tea Corner", item: "بوبا تي", itemEn: "Bubble tea", kind: "drink", priceSar: 24, line: "شاي بالحليب مع حبيبات التابيوكا" },
  { match: /lagoon|lake|البحيرة/i, place: "عربة الآيسكريم", placeEn: "Ice Cream Cart", item: "آيسكريم", itemEn: "Ice cream", kind: "dessert", priceSar: 15, line: "آيسكريم على ضفة البحيرة" },
  { match: /pier|بير|الرصيف/i, place: "عربة الذرة", placeEn: "Corn Cart", item: "ذرة مشوية", itemEn: "Grilled corn", kind: "dish", priceSar: 12, line: "ذرة مشوية بالزبدة" },
  { match: /planet|الكوكب/i, place: "ركن السلاش", placeEn: "Slush Corner", item: "سلاش ملوّن", itemEn: "Colour slush", kind: "drink", priceSar: 14, line: "سلاش مثلج بألوان ونكهات" },
  { match: /stage|theat|مسرح/i, place: "عربة الفشار", placeEn: "Popcorn Cart", item: "فشار بالكراميل", itemEn: "Caramel popcorn", kind: "product", priceSar: 15, line: "فشار طازج بالكراميل" },
  { match: /skill|مهارة/i, place: "عربة الفشار", placeEn: "Popcorn Cart", item: "فشار بالكراميل", itemEn: "Caramel popcorn", kind: "product", priceSar: 15, line: "فشار طازج بالكراميل" },
  { match: /family|kids|fun|عائل|أطفال|المرح/i, place: "عربة غزل البنات", placeEn: "Cotton Candy Cart", item: "غزل البنات", itemEn: "Cotton candy", kind: "dessert", priceSar: 10, line: "غزل بنات ملوّن" },
  { match: /zone|war|ساحة|زون/i, place: "ركن الليموناضة", placeEn: "Lemonade Corner", item: "ليموناضة مثلجة", itemEn: "Iced lemonade", kind: "drink", priceSar: 14, line: "ليموناضة مثلجة بالنعناع" },
];
const DEFAULT_TREAT: Treat = { match: /./, place: "ركن القهوة", placeEn: "Coffee Corner", item: "قهوة مختصة", itemEn: "Specialty coffee", kind: "drink", priceSar: 18, line: "قهوة مختصة ساخنة أو مثلجة" };

const DESCRIPTION_BY_TYPE: Record<string, string> = {
  food: "أكل ومشروبات",
  show: "عرض حي",
  shopping: "محلات ومعروضات",
  game: "ألعاب وتحديات",
  ride: "لعبة ترفيهية",
  experience: "تجربة تفاعلية",
  wildlife: "تجربة مع الحيوانات",
  water: "تجربة مائية",
  sport: "نشاط رياضي",
};

const mostCommon = (lists: string[][], fallback: string[]) => {
  const count = new Map<string, number>();
  for (const list of lists) for (const item of list) count.set(item, (count.get(item) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([item]) => item);
  return top.length ? top : fallback;
};

/** The stable key of a zone's generated stop: the same on every load, for every visitor. */
export const generatedKey = (zoneKey: string) => `sim-${zoneKey}-treat`.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60);

/**
 * What this catalog still lacks. Pure and deterministic: the same catalog always yields the same plan,
 * and what an earlier run already stored (`prototype` on a row, a `simulated` row) is kept, never redone.
 */
export function planScenarioCompletion(zones: ScenarioZone[], activities: ScenarioActivity[]): ScenarioPlan {
  const real = activities.filter((item) => !item.simulated);
  const completions: ScenarioPlan["completions"] = [];

  for (const activity of real) {
    const before = activity.prototype;
    const needsPrice = activity.priceCents === null && before?.priceCents === undefined;
    const needsDuration = activity.durationMin <= 0 && before?.durationMin === undefined;
    const needsDescription = !activity.description?.trim() && !before?.descriptionAr;
    if (!needsPrice && !needsDuration && !needsDescription) continue;
    const defaults = TYPE_DEFAULTS[activity.type] ?? FALLBACK;
    const notes: string[] = before?.basis ? [before.basis] : [];
    const data: PrototypeData = { ...(before ?? {}), generator: PROTOTYPE_GENERATOR, basis: "" };
    if (needsPrice) {
      const price = fromSimilar(activity, real, (item) => item.priceCents === null ? null : item.priceCents / 100, defaults.priceSar, "price");
      data.priceCents = Math.round(price.value * 100);
      notes.push(`price: ${price.basis}`);
    }
    if (needsDuration) {
      const duration = fromSimilar(activity, real, (item) => item.durationMin > 0 ? item.durationMin : null, defaults.durationMin, "duration");
      data.durationMin = Math.max(5, duration.value);
      notes.push(`duration: ${duration.basis}`);
    }
    if (needsDescription) {
      const zone = zones.find((item) => item.key === activity.zoneKey);
      data.descriptionAr = `${DESCRIPTION_BY_TYPE[activity.type] ?? "تجربة"}${zone ? ` في ${zone.name}` : ""}.`;
      notes.push("description: type and zone");
    }
    data.basis = notes.join("; ");
    completions.push({ key: activity.key, data });
  }

  // One small signature stop for a zone whose organizer data has no shop or product inside it.
  const taken = new Set(activities.map((item) => item.key));
  const food = real.filter((item) => item.type === "food");
  const interests = mostCommon(food.map((item) => item.interests), ["طعام"]);
  const moods = mostCommon(food.map((item) => item.moods), ["هادئ"]);
  // The two busiest zones get the season's «trend» mark of the simulation; the rest are «مميز» only.
  const busiest = new Set([...zones].sort((a, b) => b.popularity - a.popularity || a.key.localeCompare(b.key)).slice(0, 2).map((zone) => zone.key));
  const generated: GeneratedActivity[] = [];
  for (const zone of [...zones].sort((a, b) => a.key.localeCompare(b.key))) {
    const key = generatedKey(zone.key);
    if (taken.has(key)) continue;
    const inZone = real.filter((item) => item.zoneKey === zone.key);
    if (!inZone.length || inZone.some((item) => item.hasOfferings)) continue;
    const treat = TREATS.find((item) => item.match.test(`${zone.key} ${zone.name}`)) ?? DEFAULT_TREAT;
    const trending = busiest.has(zone.key);
    generated.push({
      key,
      zoneKey: zone.key,
      name: treat.place,
      nameEn: treat.placeEn,
      description: `${treat.line} في ${zone.name}. وقفة سريعة.`,
      type: "food",
      durationMin: 10,
      priceCents: treat.priceSar * 100,
      interests,
      moods,
      tags: ["أكل", "أطفال", "هدوء"],
      popularity: 0.5,
      data: {
        generator: PROTOTYPE_GENERATOR,
        basis: `signature stop for a zone with no shop or product data («${zone.name}»); everyday kiosk price`,
        generated: true,
        offerings: [{
          id: `${key}-item`,
          name: treat.item,
          name_en: treat.itemEn,
          kind: treat.kind,
          price: treat.priceSar,
          description: treat.line,
          featured: true,
          simulated: true,
          ...(trending ? { trending: true, trend_note: "prototype simulation" } : {}),
        }],
      },
    });
  }
  return { completions, generated };
}

const asMinutes = (value: number) => (value < 100 ? value * 60 : value);

/**
 * V9.4 — the visitor's hours are binding. When a visit is said for before the event opens («من 12 إلى 4»
 * at an evening event), prototype mode does not move the visitor: it completes the schedule instead, by
 * placing the event's own day (opening hours, continuous activities, show times, the crowd curve) at
 * the hour the visitor arrives. Deterministic: the same arrival minute always gives the same schedule,
 * so chat, call, plan and map agree. Prices, durations and ages are untouched. Off outside prototype mode.
 */
export function scheduleForVisit(catalog: Catalog, startMinute: number | null | undefined, enabled = prototypeScenariosEnabled()): Catalog {
  const open = asMinutes(catalog.site.opening.from);
  if (!enabled || startMinute == null || !Number.isFinite(startMinute) || startMinute >= open) return catalog;
  const delta = Math.round(startMinute) - open;
  const close = asMinutes(catalog.site.opening.to);
  const hours = Math.round(delta / 60);
  return {
    ...catalog,
    site: {
      ...catalog.site,
      opening: { from: open + delta, to: close + delta },
      base_crowd_curve: Object.fromEntries(Object.entries(catalog.site.base_crowd_curve).map(([hour, level]) => [String(Number(hour) + hours), level])),
    },
    activities: catalog.activities.map((activity) => ({
      ...activity,
      schedule: activity.schedule.type === "slots"
        ? { type: "slots" as const, slots: activity.schedule.slots.map((slot) => slot + delta) }
        : { type: "continuous" as const, from: activity.schedule.from + delta, to: activity.schedule.to + delta },
      simulated: { ...(activity.simulated ?? {}), schedule: true },
    })),
  };
}
