// Smart Live Comparison: two options side by side, weighed for this visitor, with one recommendation.
// Deterministic: the engine finds the two things meant, compares them on cost, duration, mood, distance
// and fit, respects every earlier constraint (budget left, time left, ages, what was refused or already
// tried), and names the better one with the reason. The voice only says it; the visitor decides.
import type { Site } from "../engine/site.ts";
import { partySize, slotStart } from "../engine/route.ts";
import type { Activity, Itinerary, Offering, Profile } from "../engine/types.ts";
import { endMin } from "../engine/types.ts";
import { activityTags, fitReasons, fitsVisitor, profileTags } from "../../packages/engine/src/matching.ts";
import { minutesCount } from "./ar-count.ts";

export type CompareTarget = { kind: "activity"; id: string; offeringId?: string } | { kind: "zone"; id: string };

/** One spelling for matching: no diacritics, unified letters, Latin digits, «KSA1» = «KSA 1», «كي اس اي ون» = «ksa 1». */
export const norm = (value: string) => ` ${value.toLowerCase().replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace(/([a-z\u0621-\u064A])(\d)/g, "$1 $2").replace(/(\d)([a-z\u0621-\u064A])/g, "$1 $2").replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[«»"'،؛,.!?؟:()\-—_/]+/g, " ").replace(/\s+/g, " ").trim()
  .replace(/كي ?اس ?(?:اي|ايه|ا)(?= |$)/g, "ksa").replace(/ksa (?:ون|واحد)(?= |$)/g, "ksa 1").replace(/ksa (?:تو|اثنين|ثنتين)(?= |$)/g, "ksa 2")} `;

// «قارن» is one way to ask. So is hesitating between two things, or asking which is better.
const ASKS = / (?:قارن|قارني|قارنلي|قارن لي|مقارنه|المقارنه|الفرق|فرق|ايهم|ايهما|ايهن|اي واحد|اي وحده|اي واحده|وش احسن|ايش احسن|وش افضل|ايش افضل|وش الاحسن|وش الافضل|احسن|افضل|انسب|احلي|محتار|محتاره|محتارين|متردد|متردده|مترددين|مدري|ما ادري|مو عارف|مش عارف|اختار|نختار|compare|versus|vs|better|which|torn|decide) /;
const BETWEEN = / (?:ولا|او|ام|or|و) /;
// With nothing named, only a clear «between these» counts; «وش أحسن شي للأطفال؟» stays a general question.
const THESE = / (?:بينهم|بينها|بينهن|بينهما|هذولي|هذول|الثنتين|الاثنين|الثنتين|ايهم|ايهما|ايهن|اي واحد|اي وحده|محتار|محتاره|محتارين|متردد|متردده|مترددين|the two|both|between them) /;

type Hit = { target: CompareTarget; phrase: string; at: number };

/** Where a name starts in the sentence, as a whole phrase; «وعربات الأكل» and «بالعجلة» carry a prefix. */
function locate(value: string, phrase: string) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(` (?:و|ف|ب|ل)?(${escaped}) `).exec(value);
  return match ? match.index + match[0].indexOf(match[1]) : -1;
}

function zoneAliases(name: string) {
  const full = norm(name).trim();
  const bare = full.replace(/^(?:منطقه|قريه|الحي|ساحه|حي|ركن|سوق) /, "");
  return [...new Set([full, bare, bare.split(" و")[0]])].filter((alias) => alias.length >= 3);
}

export type PlaceHit = { kind: "activity" | "zone" | "location"; id: string; name: string; zone: string | null; phrase: string; at: number };

/**
 * The places a sentence names, in the order said: activities, zones and gates (by label or alias, so
 * «KSA1», «KSA 1» and «البوابة الرئيسية» are the same gate). A longer name wins over one inside it.
 */
export function placeMentions(text: string, site: Site): PlaceHit[] {
  const value = norm(text);
  const hits: PlaceHit[] = [];
  const best = (phrases: string[]) => phrases.map((phrase) => norm(phrase).trim()).filter((phrase) => phrase.length >= 3)
    .map((phrase) => ({ phrase, at: locate(value, phrase) })).filter((hit) => hit.at >= 0).sort((a, b) => b.phrase.length - a.phrase.length)[0];
  for (const activity of site.activities.values()) {
    const found = best([activity.name, activity.name.split("—")[0], activity.name_en ?? ""]);
    if (found) hits.push({ kind: "activity", id: activity.id, name: activity.name, zone: activity.zone, ...found });
  }
  for (const zone of site.zones.values()) {
    const found = zoneAliases(zone.name).map((phrase) => ({ phrase, at: locate(value, phrase) })).filter((hit) => hit.at >= 0).sort((a, b) => b.phrase.length - a.phrase.length)[0];
    if (found) hits.push({ kind: "zone", id: zone.id, name: zone.name, zone: zone.id, ...found });
  }
  for (const location of site.locations.values()) {
    if (location.type !== "ENTRANCE") continue;
    const found = best([location.label, ...(location.aliases ?? [])]);
    if (found) hits.push({ kind: "location", id: location.id, name: location.label, zone: location.zone ?? null, ...found });
  }
  const outer = hits.filter((hit) => !hits.some((other) => other !== hit && (other.phrase.length > hit.phrase.length || (other.phrase.length === hit.phrase.length && other.kind === "activity" && hit.kind !== "activity"))
    && hit.at >= other.at && hit.at + hit.phrase.length <= other.at + other.phrase.length));
  return outer.sort((a, b) => a.at - b.at);
}

/** Everything the catalog names that appears in the sentence: activities, what is sold inside them, zones. */
function mentions(text: string, site: Site): Hit[] {
  const value = norm(text);
  const hits: Hit[] = [];
  const push = (target: CompareTarget, phrases: string[]) => {
    const found = phrases.map((phrase) => norm(phrase).trim()).filter((phrase) => phrase.length >= 3)
      .map((phrase) => ({ phrase, at: locate(value, phrase) })).filter((hit) => hit.at >= 0).sort((a, b) => b.phrase.length - a.phrase.length)[0];
    if (found) hits.push({ target, ...found });
  };
  for (const activity of site.activities.values()) {
    push({ kind: "activity", id: activity.id }, [activity.name, activity.name.split("—")[0], activity.name_en ?? ""]);
    for (const offering of activity.offerings ?? []) push({ kind: "activity", id: activity.id, offeringId: offering.id }, [offering.name, offering.name_en ?? ""]);
  }
  for (const zone of site.zones.values()) {
    const found = zoneAliases(zone.name).map((phrase) => ({ phrase, at: locate(value, phrase) })).filter((hit) => hit.at >= 0).sort((a, b) => b.phrase.length - a.phrase.length)[0];
    if (found) hits.push({ target: { kind: "zone", id: zone.id }, ...found });
  }
  // «مطاعم إيطاليا» also contains «إيطاليا»: the longer name wins where one match sits inside another;
  // the same activity named twice (itself and its product) counts once, as the longer mention.
  const outer = hits.filter((hit) => !hits.some((other) => other !== hit && other.phrase.length > hit.phrase.length && hit.at >= other.at && hit.at + hit.phrase.length <= other.at + other.phrase.length));
  const byKey = new Map<string, Hit>();
  for (const hit of outer.sort((a, b) => b.phrase.length - a.phrase.length)) {
    const key = `${hit.target.kind}:${hit.target.id}`;
    if (!byKey.has(key)) byKey.set(key, hit);
  }
  return [...byKey.values()].sort((a, b) => a.at - b.at);
}

/**
 * The two things the visitor is weighing, or null. Two named things with a comparing word or an
 * «or» between them; one named thing against the one on the screen; or «بينهم» against the last two
 * things WANEES showed. One option, or a general question, is never turned into a comparison.
 */
export function findComparison(text: string, site: Site, context: { recentIds?: readonly string[]; focusId?: string | null } = {}): [CompareTarget, CompareTarget] | null {
  const value = norm(text);
  const asks = ASKS.test(value);
  const named = mentions(text, site);
  if (named.length === 2) {
    const [first, second] = named;
    const gap = value.slice(first.at + first.phrase.length, second.at + 1);
    if (asks || (BETWEEN.test(` ${gap.trim()} `) && / (?:ولا|او|ام|or) /.test(` ${gap.trim()} `))) return [first.target, second.target];
    return null;
  }
  const known = (id: string): CompareTarget | null => site.activities.has(id) ? { kind: "activity", id } : site.zones.has(id) ? { kind: "zone", id } : null;
  if (named.length === 1 && asks) {
    const other = [context.focusId, ...(context.recentIds ?? [])].filter((id): id is string => Boolean(id) && id !== named[0].target.id).map(known).find(Boolean);
    return other && / (?:ولا|او|ام|or|هذا|هذي|هاذي|ذي|this) /.test(value) ? [other, named[0].target] : null;
  }
  if (named.length === 0 && THESE.test(value)) {
    const recent = [...new Set(context.recentIds ?? [])].map(known).filter((item): item is CompareTarget => Boolean(item));
    return recent.length >= 2 ? [recent[0], recent[1]] : null;
  }
  return null;
}

export type CompareFact = { icon: "price" | "age" | "time" | "place"; text: string };
export type CompareSide = {
  id: string;
  kind: "activity" | "zone";
  name: string;
  nameEn?: string;
  zone: string;
  zoneName: string;
  offering?: { id: string; name: string; priceSar?: number };
  /** Per person; null when the catalog has no price. */
  priceSar: number | null;
  /** For the whole group. */
  groupCostSar: number | null;
  durationMin: number | null;
  walkMin: number;
  moods: string[];
  minAge?: number;
  inPlan: boolean;
  /** Why it suits this visitor. */
  fits: string[];
  /** Why it must not be recommended (age, not for the family, already refused or tried). */
  blockers: string[];
  /** What stands in its way as the route is now (the budget or the time left); it weighs against it. */
  limits: string[];
  facts: CompareFact[];
  /** A zone: how many of its experiences suit this visitor. */
  suitableCount?: number;
  score: number;
};
export type Comparison = {
  sides: [CompareSide, CompareSide];
  /** Null when neither suits the visitor's constraints: nothing is recommended for the sake of it. */
  recommendedId: string | null;
  reason: string;
  /** What was weighed, for the facts handed to the voice. */
  criteria: string[];
  /** One short sentence for the voice; the cards carry the rest. */
  line: string;
};

export type CompareOptions = {
  /** Where the visitor is now (their position, their stop or the gate). */
  fromZone: string;
  nowMin: number;
  budgetLeftSar: number | null;
  declined?: ReadonlySet<string>;
  visited?: ReadonlySet<string>;
};

const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0; };
const priceText = (sar: number | null) => sar == null ? "السعر غير معروف" : sar === 0 ? "مجاني" : `${sar} ريال للشخص`;

function activitySide(site: Site, profile: Profile, plan: Itinerary | null, target: Extract<CompareTarget, { kind: "activity" }>, options: CompareOptions): CompareSide {
  const act = site.activities.get(target.id) as Activity;
  const offering: Offering | undefined = target.offeringId ? act.offerings?.find((item) => item.id === target.offeringId) : undefined;
  const party = partySize(profile);
  const priced = act.price_known !== false;
  const groupCost = priced ? act.price * party : null;
  const walk = site.travelMin(options.fromZone, act.zone);
  const inPlan = Boolean(plan?.stops.some((stop) => stop.act_id === act.id));
  const blockers: string[] = [];
  const youngest = profile.youngest_child_age;
  if (act.min_age != null && profile.companions_kids && youngest != null && act.min_age > youngest) blockers.push(`من عمر ${act.min_age} وأصغر طفل معكم ${youngest}`);
  else if (act.min_age != null && profile.companions_kids && youngest == null) blockers.push(`مقيّد بعمر ${act.min_age} وما ذكرتوا أعمار الأطفال`);
  else if (!fitsVisitor(act, profile)) blockers.push("ما يناسب من معكم");
  if (profile.companions_kids && !act.family) blockers.push("مو للعائلة");
  const limits: string[] = [];
  if (!inPlan && groupCost != null && options.budgetLeftSar != null && groupCost > options.budgetLeftSar) limits.push(`فوق المتبقي من ميزانيتكم (${options.budgetLeftSar} ريال)`);
  const start = act.duration_min > 0 ? slotStart(act, options.nowMin + walk) : null;
  if (!inPlan && (start === null || start + act.duration_min > endMin(profile))) limits.push("ما يدخل في وقتكم الباقي");
  if (options.declined?.has(act.id)) blockers.push("سبق وقلتوا لا له");
  if (options.visited?.has(act.id)) blockers.push("جربتوه قبل");
  const wanted = profileTags(profile);
  const tags = activityTags(act);
  const matched = wanted.filter((tag) => tags.includes(tag));
  const fits = [...fitReasons(act, profile), ...(matched.length ? [`يناسب اهتمامكم بـ${matched[0]}`] : []), ...(profile.mood && act.moods.includes(profile.mood) ? [`أجواؤه ${profile.mood}`] : []), ...(profile.companions_kids && act.family && act.min_age == null ? ["يناسب العائلة كلها"] : [])];
  return {
    id: act.id, kind: "activity", name: act.name, ...(act.name_en ? { nameEn: act.name_en } : {}), zone: act.zone, zoneName: site.zones.get(act.zone)?.name ?? act.zone,
    ...(offering ? { offering: { id: offering.id, name: offering.name, ...(offering.price != null ? { priceSar: offering.price } : {}) } } : {}),
    priceSar: priced ? act.price : null, groupCostSar: groupCost, durationMin: act.duration_min > 0 ? act.duration_min : null, walkMin: walk, moods: act.moods,
    ...(act.min_age != null ? { minAge: act.min_age } : {}), inPlan, fits: [...new Set(fits)], blockers, limits,
    facts: [
      { icon: "price", text: offering?.price != null ? `${offering.name}: ${offering.price} ريال` : priceText(priced ? act.price : null) },
      ...(act.duration_min > 0 ? [{ icon: "time" as const, text: minutesCount(act.duration_min) }] : []),
      { icon: "place", text: walk <= site.travelMin(options.fromZone, options.fromZone) ? "قريب منكم" : `${minutesCount(walk)} مشي` },
      ...(act.min_age != null ? [{ icon: "age" as const, text: `من ${act.min_age} سنوات` }] : act.moods[0] ? [{ icon: "age" as const, text: `أجواء ${act.moods[0]}` }] : []),
    ],
    score: 0,
  };
}

function zoneSide(site: Site, profile: Profile, target: Extract<CompareTarget, { kind: "zone" }>, options: CompareOptions): CompareSide {
  const zone = site.zones.get(target.id)!;
  const inside = [...site.activities.values()].filter((act) => act.zone === zone.id && !act.simulated?.item);
  const suitable = inside.filter((act) => fitsVisitor(act, profile) && (!profile.companions_kids || act.family) && act.price_known !== false
    && !(act.min_age != null && profile.companions_kids && (profile.youngest_child_age == null || act.min_age > profile.youngest_child_age)));
  const paid = suitable.filter((act) => act.price > 0).map((act) => act.price);
  const typical = paid.length ? median(paid) : suitable.length ? 0 : null;
  const walk = site.travelMin(options.fromZone, zone.id);
  const moodCount = new Map<string, number>();
  for (const act of inside) for (const mood of act.moods) moodCount.set(mood, (moodCount.get(mood) ?? 0) + 1);
  const moods = [...moodCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([mood]) => mood);
  const wanted = profileTags(profile);
  const matched = wanted.filter((tag) => suitable.some((act) => activityTags(act).includes(tag)));
  return {
    id: zone.id, kind: "zone", name: zone.name, zone: zone.id, zoneName: zone.name, priceSar: typical, groupCostSar: typical == null ? null : typical * partySize(profile),
    durationMin: null, walkMin: walk, moods, inPlan: false,
    fits: [...(matched.length ? [`فيها ما يناسب اهتمامكم بـ${matched[0]}`] : []), ...(profile.mood && moods.includes(profile.mood) ? [`أجواؤها ${profile.mood}`] : [])],
    blockers: suitable.length ? [] : ["ما فيها شي يناسب من معكم الحين"],
    limits: [],
    suitableCount: suitable.length,
    facts: [
      { icon: "age", text: suitable.length === 1 ? "تجربة واحدة تناسبكم" : suitable.length === 2 ? "تجربتان تناسبكم" : `${suitable.length} تجارب تناسبكم` },
      { icon: "price", text: typical == null ? "بدون أسعار" : typical === 0 ? "تجاربها مجانية" : `غالبًا ${typical} ريال للشخص` },
      { icon: "place", text: walk <= site.travelMin(options.fromZone, options.fromZone) ? "قريبة منكم" : `${minutesCount(walk)} مشي` },
      ...(moods[0] ? [{ icon: "time" as const, text: `أجواء ${moods[0]}` }] : []),
    ],
    score: suitable.length * 3,
  };
}

/** Weighs the two for this visitor. Constraints first (a blocked option is never recommended), then fit, cost, distance, time. */
export function compareOptions(site: Site, profile: Profile, plan: Itinerary | null, pair: readonly [CompareTarget, CompareTarget], options: CompareOptions): Comparison {
  const side = (target: CompareTarget) => target.kind === "zone" ? zoneSide(site, profile, target, options) : activitySide(site, profile, plan, target, options);
  const a = side(pair[0]);
  const b = side(pair[1]);
  const tight = options.budgetLeftSar != null;
  const timeLeft = endMin(profile) - options.nowMin;
  const points = (one: CompareSide, other: CompareSide) => {
    let score = one.score + one.fits.length * 14 - one.blockers.length * 1000 - one.limits.length * 40;
    if (one.groupCostSar != null && other.groupCostSar != null && one.groupCostSar < other.groupCostSar) score += tight ? 16 : 9;
    if (one.walkMin < other.walkMin) score += Math.min(12, (other.walkMin - one.walkMin) * 2);
    if (one.durationMin != null && other.durationMin != null && one.durationMin < other.durationMin && timeLeft < 90) score += 8;
    return score;
  };
  a.score = points(a, b);
  b.score = points(b, a);
  const criteria = ["التكلفة", ...(a.durationMin != null || b.durationMin != null ? ["المدة"] : []), "الأجواء", "المسافة", "الملاءمة لكم", ...(tight ? ["المتبقي من الميزانية"] : []), "الوقت الباقي"];
  const both = a.blockers.length && b.blockers.length;
  if (both) {
    const why = a.blockers[0] === b.blockers[0] ? a.blockers[0] : `«${a.name}» ${a.blockers[0]}، و«${b.name}» ${b.blockers[0]}`;
    return { sides: [a, b], recommendedId: null, reason: why, criteria, line: `ما أرشّح أي واحد منهم الحين: ${why}. تبيني أدور لكم شي يناسب؟` };
  }
  // A dead heat goes to the first one named: the visitor said it first.
  const [best, other] = b.score > a.score ? [b, a] : [a, b];
  const reasons: string[] = [];
  if (other.blockers.length) reasons.push(`«${other.name}» ${other.blockers[0]}`);
  else if (other.limits.length && !best.limits.length) reasons.push(`«${other.name}» ${other.limits[0]}`);
  if (best.fits.length && !other.fits.includes(best.fits[0])) reasons.push(best.fits[0]);
  if (best.suitableCount != null && other.suitableCount != null && best.suitableCount > other.suitableCount) reasons.push("فيها تجارب أكثر تناسبكم");
  if (best.groupCostSar != null && other.groupCostSar != null && best.groupCostSar < other.groupCostSar) {
    const per = (other.priceSar ?? 0) - (best.priceSar ?? 0);
    reasons.push(best.priceSar === 0 ? "مجاني" : `أرخص بـ${per} ريال للشخص`);
  }
  if (best.walkMin < other.walkMin && other.walkMin - best.walkMin >= 2) reasons.push(`أقرب لكم بـ${minutesCount(other.walkMin - best.walkMin)}`);
  if (best.durationMin != null && other.durationMin != null && best.durationMin < other.durationMin && timeLeft < 90) reasons.push("أقصر ووقتكم ضيق");
  if (!reasons.length && best.fits.length) reasons.push(best.fits[0]);
  if (!reasons.length) reasons.push(best.inPlan ? "وهو أصلًا في مساركم" : "الاثنين متقاربين وهذا اللي ذكرته أول");
  const reason = reasons.slice(0, 2).join("، ");
  // The better of the two may still not fit the route as it stands: said plainly, with the way to make room.
  const ask = best.kind === "zone" ? "أدلكم عليها؟" : best.inPlan ? "وهو في مساركم." : other.inPlan ? `أبدّل «${other.name}» فيه؟`
    : best.limits.length ? `بس ${best.limits[0]}، أبدّل فيه محطة من مساركم؟` : "أضيفه لمساركم؟";
  const what = best.offering ? `«${best.offering.name}» في «${best.name}»` : `«${best.name}»`;
  return { sides: [a, b], recommendedId: best.id, reason, criteria, line: `أرشّح لكم ${what}: ${reason}. ${ask}` };
}

/** The compact facts the voice may say about a comparison; nothing outside them. */
export function comparisonFacts(comparison: Comparison) {
  const row = (side: CompareSide) => ({
    المعرف: side.id,
    الاسم: side.name,
    النوع: side.kind === "zone" ? "منطقة" : "نشاط",
    ...(side.kind === "activity" ? { المنطقة: side.zoneName } : {}),
    ...(side.offering ? { المنتج: side.offering.name, ...(side.offering.priceSar != null ? { سعر_المنتج: `${side.offering.priceSar} ريال` } : {}) } : {}),
    السعر: side.kind === "zone" ? (side.priceSar == null ? "غير معروف" : side.priceSar === 0 ? "تجاربها مجانية" : `غالبًا ${side.priceSar} ريال للشخص`) : priceText(side.priceSar),
    ...(side.durationMin != null ? { المدة: minutesCount(side.durationMin) } : {}),
    المشي_من_موقعه: minutesCount(side.walkMin),
    ...(side.moods.length ? { الأجواء: side.moods.slice(0, 2) } : {}),
    ...(side.minAge != null ? { الحد_الأدنى_للعمر: `${side.minAge} سنوات` } : {}),
    ...(side.fits.length ? { يناسبه_لأن: side.fits.slice(0, 2) } : {}),
    ...(side.blockers.length ? { لا_يناسبه_لأن: side.blockers } : {}),
    ...(side.limits.length ? { يعيقه_الآن: side.limits } : {}),
    ...(side.inPlan ? { في_مساره: true } : {}),
  });
  return {
    مقارنة: comparison.sides.map(row),
    المعايير: comparison.criteria,
    ...(comparison.recommendedId
      ? { ترشيح_ونيس: { المعرف: comparison.recommendedId, الاسم: comparison.sides.find((side) => side.id === comparison.recommendedId)!.name, السبب: comparison.reason }, ملاحظة: "البطاقتان معروضتان جنب بعض والمرشّح مميّز. قل الترشيح وسببه بجملة قصيرة، والقرار للزائر." }
      : { ترشيح_ونيس: "لا ترشيح: لا يناسب أي منهما قيود الزائر", السبب: comparison.reason }),
  };
}

/** «الأولى»، «الثاني»، «خلنا على X»: the visitor picks one of the two just compared. Null when it is not a pick. */
export function pickFromComparison(text: string, site: Site, pair: readonly string[]): string | null {
  if (pair.length !== 2) return null;
  const value = norm(text);
  const named = mentions(text, site).map((hit) => hit.target.id).filter((id) => pair.includes(id));
  const choosing = / (?:خلنا|خلينا|خلها|خله|نبي|ابي|ابغي|اختار|اخترت|نختار|ناخذ|اخذ|خذ|تمام|اوكي|ok|ايه|ايوه|نعم|يلا|pick|choose|take|go with) /.test(value);
  if (named.length === 1 && choosing && !ASKS.test(value.replace(/ (?:اختار|نختار) /g, " "))) return named[0];
  if (/ (?:الاول|الاولي|الاولى|اول واحد|اول وحده|first) /.test(value) && !named.length) return pair[0];
  if (/ (?:الثاني|الثانيه|ثاني واحد|ثاني وحده|second) /.test(value) && !named.length) return pair[1];
  return null;
}
