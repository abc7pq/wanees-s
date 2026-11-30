// الذكاء الاستباقي (V9.1): الوقت والميزانية المتبقيان بعد التخطيط، وفرصة واحدة ذات قيمة حقيقية على طريق الزائر.
// حتمي بالكامل: كل رقم واسم وسبب هنا من الكتالوج المنشور ومسار الزائر. لا ترند ولا منتج ولا متجر
// إلا إذا نشره المنظّم في بيانات الفعالية، والاقتراح المرفوض لا يتكرر.
import type { Site } from "../engine/site.ts";
import { partySize, slotStart } from "../engine/route.ts";
import type { Activity, Itinerary, Offering, Profile, Stop } from "../engine/types.ts";
import { endMin } from "../engine/types.ts";
import { activityTags, fitReasons, fitsVisitor, profileTags } from "../../packages/engine/src/matching.ts";
import { minutesCount } from "./ar-count.ts";
import { clock12 } from "./clock-format.ts";

/** Minutes kept free at the end of the visit to walk out; never offered to an opportunity. */
export const DEPARTURE_BUFFER_MIN = 10;
/** Slack left around an inserted opportunity, so the plan does not fill every minute. */
const SLACK_MIN = 5;

export type RemainingResources = {
  /** The minute the numbers were computed for (the event clock, or the visit start before it begins). */
  fromMinute: number;
  visitEndMinute: number;
  /** Minutes from now to the end of the visit. */
  minutesLeft: number;
  /** Minutes not taken by stops, walking or the way out. */
  freeMinutes: number;
  /** The longest single free stretch. */
  largestGapMinutes: number;
  stopMinutes: number;
  walkMinutes: number;
  waitMinutes: number;
  departureBufferMinutes: number;
  partySize: number;
  /** False while the visitor has not said how many they are: costs are then per person. */
  partyKnown: boolean;
  budgetSar: number | null;
  /** The whole plan for the group (or per person when the party is unknown). */
  plannedCostSar: number;
  budgetLeftSar: number | null;
  /** Catalog prices are planning estimates unless the organizer verified them. */
  costIsEstimate: boolean;
  upcomingStops: number;
};

type Gap = { from: number; until: number; zoneFrom: string; zoneTo: string | null; afterStop: Stop | null; beforeStop: Stop | null };

function freeGaps(profile: Profile, upcoming: Stop[], from: number, startZone: string): Gap[] {
  const gaps: Gap[] = [];
  let cursor = from;
  let zone = startZone;
  let previous: Stop | null = null;
  for (const stop of upcoming) {
    if (stop.start > cursor) gaps.push({ from: cursor, until: stop.start, zoneFrom: zone, zoneTo: stop.zone, afterStop: previous, beforeStop: stop });
    cursor = Math.max(cursor, stop.end);
    zone = stop.zone;
    previous = stop;
  }
  const end = endMin(profile) - DEPARTURE_BUFFER_MIN;
  if (end > cursor) gaps.push({ from: cursor, until: end, zoneFrom: zone, zoneTo: null, afterStop: previous, beforeStop: null });
  return gaps;
}

/** Where the visit stands: time and money left after everything already planned. */
export function remainingResources(site: Site, profile: Profile, plan: Itinerary | null, nowMin: number): RemainingResources {
  const visitEndMinute = endMin(profile);
  const fromMinute = Math.min(visitEndMinute, Math.max(nowMin, profile.start_min));
  const stops = plan?.stops ?? [];
  const upcoming = stops.filter((stop) => stop.end > fromMinute);
  const party = partySize(profile);
  const minutesLeft = Math.max(0, visitEndMinute - fromMinute);
  const stopMinutes = upcoming.reduce((sum, stop) => sum + (stop.end - Math.max(stop.start, fromMinute)), 0);
  const ahead = upcoming.filter((stop) => stop.start >= fromMinute);
  const walkMinutes = ahead.reduce((sum, stop) => sum + stop.walk_min, 0);
  const waitMinutes = ahead.reduce((sum, stop) => sum + stop.wait_min, 0);
  const previousZone = stops.filter((stop) => stop.end <= fromMinute).at(-1)?.zone ?? profile.start_zone;
  const gaps = freeGaps(profile, upcoming, fromMinute, previousZone);
  // Walking to the next stop is not free time: a gap counts only for what is left after the walk.
  const usable = gaps.map((gap) => Math.max(0, gap.until - gap.from - (gap.beforeStop?.walk_min ?? 0)));
  const plannedPerPerson = stops.reduce((sum, stop) => sum + stop.price, 0);
  const plannedCostSar = plannedPerPerson * party;
  return {
    fromMinute,
    visitEndMinute,
    minutesLeft,
    freeMinutes: Math.max(0, minutesLeft - stopMinutes - walkMinutes - (minutesLeft > 0 ? DEPARTURE_BUFFER_MIN : 0)),
    largestGapMinutes: usable.length ? Math.max(...usable) : 0,
    stopMinutes,
    walkMinutes,
    waitMinutes,
    departureBufferMinutes: DEPARTURE_BUFFER_MIN,
    partySize: party,
    // «مع عائلتي» with no number said is not a known party: two adults and no child counted is the planner's
    // working assumption, and costs are then said per person, never as a confirmed total.
    partyKnown: profile.party_size != null && profile.party_size >= 1 && !(profile.companions_kids && profile.party_size <= 2 && profile.youngest_child_age == null),
    budgetSar: profile.budget ?? null,
    plannedCostSar,
    budgetLeftSar: profile.budget == null ? null : Math.max(0, profile.budget - plannedCostSar),
    costIsEstimate: stops.some((stop) => site.activities.get(stop.act_id)?.eligibility_known !== true),
    upcomingStops: upcoming.length,
  };
}

export type OpportunityKind = "meal" | "trending" | "signature" | "interest" | "show" | "fill_wait" | "free_time";

export type Opportunity = {
  /** The activity that would be added to the route (a stable catalog id). */
  id: string;
  kind: OpportunityKind;
  name: string;
  nameEn?: string;
  /** The product or dish inside it that makes it worth the stop, when the catalog has one. */
  offering?: { id: string; name: string; kind: Offering["kind"]; priceSar?: number; trendNote?: string };
  zone: string;
  zoneName: string;
  /** One short reason, in the planner's words, built from catalog and route data only. */
  reason: string;
  reasons: string[];
  durationMin: number;
  pricePerPersonSar: number;
  /** Price for everyone when the party is known; else the same as the per-person price. */
  groupCostSar: number;
  extraWalkMin: number;
  startsAtMinute: number;
  /** The upcoming stop it would come before; null when it fits after the last stop. */
  beforeStopName: string | null;
  minAge?: number;
  trending: boolean;
  /** Internal (V9.2): part of this suggestion is simulated prototype data. Never said to the visitor. */
  simulated?: boolean;
  score: number;
};

export type OpportunityAnalysis = { resources: RemainingResources; best: Opportunity | null; others: Opportunity[] };

export type OpportunityOptions = {
  /** Activities the visitor said no to in this visit (a refused suggestion, or a stop they took out of
   *  the route themselves): never offered again, and their like is not offered on free time alone. */
  declined?: ReadonlySet<string>;
  /** Already offered once in this visit: not pushed again unless the visitor asks. */
  offered?: ReadonlySet<string>;
  /** Tried on this or an earlier visit. */
  visited?: ReadonlySet<string>;
  /** Activity types of stops the visitor rated 1 or 2 in this visit. */
  dislikedTypes?: ReadonlySet<string>;
  /** The visitor asked for ideas («وش أسوي بالوقت الباقي؟»): offered-before items may come back, and
   *  the question itself is the reason, so anything that truly fits the free time may be the answer. */
  asked?: boolean;
};

function groupFits(act: Activity, profile: Profile) {
  if (act.price_known === false || act.eligibility_known === false || !(act.duration_min > 0)) return false;
  if (profile.avoid.includes(act.id)) return false;
  if (profile.companions_kids && !act.family) return false;
  if (!fitsVisitor(act, profile)) return false;
  // A proactive add must be safe as it stands: an age-limited activity is never pushed while the age is unknown.
  if (act.min_age !== undefined && profile.companions_kids && (profile.youngest_child_age == null || act.min_age > profile.youngest_child_age)) return false;
  return true;
}

function trendingOffering(act: Activity) {
  return (act.offerings ?? []).find((offering) => offering.trending);
}

/** The item a zone is known for («مميز»), when the catalog has one inside this activity. */
function signatureOffering(act: Activity) {
  return (act.offerings ?? []).find((offering) => offering.featured);
}

/** Unprompted suggestions stop after this many went unanswered or refused in one visit. */
const UNANSWERED_LIMIT = 2;

/**
 * The best real opportunity on the visitor's own route, or none. An activity qualifies only when it
 * fits a free stretch (with slack, and without touching the walk out), the group's remaining budget,
 * the children's ages, and carries a reason from the data: a meal the route lacks, something the
 * organizer marked as trending, a named interest, a show about to start nearby, or a wait worth filling.
 * V9.2: time or money left over is never a reason by itself. Free time counts only when the visitor
 * asks what to do with it; then the question is the reason and the best thing that fits is the answer.
 * After two suggestions went unanswered or refused in a visit, nothing more is offered unprompted.
 */
export function findOpportunities(site: Site, profile: Profile, plan: Itinerary | null, nowMin: number, options: OpportunityOptions = {}): OpportunityAnalysis {
  const resources = remainingResources(site, profile, plan, nowMin);
  const stops = plan?.stops ?? [];
  const upcoming = stops.filter((stop) => stop.end > resources.fromMinute);
  if (!stops.length || resources.minutesLeft <= DEPARTURE_BUFFER_MIN) return { resources, best: null, others: [] };
  const inPlan = new Set(stops.map((stop) => stop.act_id));
  const previousZone = stops.filter((stop) => stop.end <= resources.fromMinute).at(-1)?.zone ?? profile.start_zone;
  const gaps = freeGaps(profile, upcoming, resources.fromMinute, previousZone);
  const wanted = profileTags(profile);
  const hasMeal = stops.some((stop) => site.activities.get(stop.act_id)?.type === "food");
  const visitMinutes = profile.duration_min;
  const party = resources.partySize;
  const found: Opportunity[] = [];
  const typeCount = new Map<string, number>();
  for (const stop of stops) {
    const type = site.activities.get(stop.act_id)?.type;
    if (type) typeCount.set(type, (typeCount.get(type) ?? 0) + 1);
  }
  // «لا تجبر نفسك على اقتراح شيء في كل رد»: two suggestions the visitor did not take up are enough.
  const unanswered = [...(options.offered ?? [])].filter((id) => !inPlan.has(id)).length;
  if (!options.asked && unanswered >= UNANSWERED_LIMIT) return { resources, best: null, others: [] };

  for (const act of site.activities.values()) {
    if (inPlan.has(act.id) || options.declined?.has(act.id)) continue;
    if (!options.asked && options.offered?.has(act.id)) continue;
    if (options.visited?.has(act.id)) continue;
    if (options.dislikedTypes?.has(act.type)) continue;
    if (!groupFits(act, profile)) continue;
    const groupCost = act.price * party;
    if (resources.budgetLeftSar != null && groupCost > resources.budgetLeftSar) continue;

    let placed: { start: number; extraWalk: number; gap: Gap; idleBefore: number } | null = null;
    for (const gap of gaps) {
      const walkIn = site.travelMin(gap.zoneFrom, act.zone);
      const walkOut = gap.zoneTo ? site.travelMin(act.zone, gap.zoneTo) : 0;
      const direct = gap.zoneTo ? site.travelMin(gap.zoneFrom, gap.zoneTo) : 0;
      const start = slotStart(act, gap.from + walkIn);
      if (start === null || start + act.duration_min + walkOut + SLACK_MIN > gap.until) continue;
      const extraWalk = Math.max(0, walkIn + walkOut - direct);
      const idleBefore = gap.until - gap.from - direct;
      if (!placed || extraWalk < placed.extraWalk) placed = { start, extraWalk, gap, idleBefore };
    }
    if (!placed) continue;

    const signature = signatureOffering(act);
    const offering = trendingOffering(act) ?? signature;
    const trending = Boolean(act.trending || trendingOffering(act));
    const tags = activityTags(act);
    const matched = wanted.filter((tag) => tags.includes(tag));
    const personal = fitReasons(act, profile);
    const reasons: string[] = [];
    let kind: OpportunityKind | null = null;
    let score = 10 * (act.popularity ?? 0.5);
    if (act.type === "food" && !hasMeal && visitMinutes >= 150) {
      kind = "meal";
      score += 35;
      reasons.push("جولتكم ما فيها وقفة أكل");
    }
    if (trending) {
      kind ??= "trending";
      score += 30;
      // What the claim rests on is said only when the organizer wrote it; a simulated mark has no story to tell.
      reasons.push(offering?.trend_note && !offering.simulated ? `عليه ترند (${offering.trend_note})` : offering?.simulated ? "عليه ترند" : "عليه ترند حسب بيانات المنظّم");
    }
    if (signature && placed.extraWalk <= 6) {
      kind ??= "signature";
      score += 22;
      if (!trending) reasons.push(`مميز في ${site.zones.get(act.zone)?.name ?? "منطقته"}`);
    }
    if (matched.length || personal.length) {
      kind ??= "interest";
      score += 25 + (personal.length ? 10 : 0);
      reasons.push(personal[0] ?? `يناسب اهتمامكم بـ${matched[0]}`);
    }
    if (act.schedule.type === "slots" && placed.start - (placed.gap.from + site.travelMin(placed.gap.zoneFrom, act.zone)) <= 15 && placed.extraWalk <= 5) {
      kind ??= "show";
      score += 20;
      reasons.push(`يبدأ ${clock12(placed.start)} قريب من طريقكم`);
    }
    if (placed.gap.beforeStop && placed.idleBefore >= 20 && placed.extraWalk <= 3 && act.duration_min <= 25) {
      kind ??= "fill_wait";
      score += 15;
      reasons.push(`عندكم ${minutesCount(placed.idleBefore)} فاضية قبل «${placed.gap.beforeStop.name}»`);
    }
    if (!kind && options.asked) {
      kind = "free_time";
      // More of what the route already has plenty of is the last thing to add.
      score += 8 - 5 * (typeCount.get(act.type) ?? 0);
      reasons.push("يدخل في وقتكم الفاضي");
    }
    // No reason from the data, no suggestion: keeping the time or the money may be the better visit.
    if (!kind) continue;
    if (placed.extraWalk <= 2) reasons.push("بطريقكم");
    score -= placed.extraWalk * 2;
    // Spending most of what is left needs a stronger reason than «it is there».
    if (resources.budgetLeftSar != null && resources.budgetLeftSar > 0) score -= 20 * (groupCost / resources.budgetLeftSar);
    found.push({
      id: act.id,
      kind,
      name: act.name,
      nameEn: act.name_en,
      ...(offering ? { offering: { id: offering.id, name: offering.name, kind: offering.kind, priceSar: offering.price, trendNote: offering.simulated ? undefined : offering.trend_note } } : {}),
      // Internal only (V9.2): completed by the scenario engine in prototype mode, not published by the organizer.
      simulated: Boolean(act.simulated?.item || offering?.simulated),
      zone: act.zone,
      zoneName: site.zones.get(act.zone)?.name ?? act.zone,
      reason: reasons[0],
      reasons,
      durationMin: act.duration_min,
      pricePerPersonSar: act.price,
      groupCostSar: resources.partyKnown ? groupCost : act.price,
      extraWalkMin: placed.extraWalk,
      startsAtMinute: placed.start,
      beforeStopName: placed.gap.beforeStop?.name ?? null,
      ...(act.min_age !== undefined ? { minAge: act.min_age } : {}),
      trending,
      score,
    });
  }
  found.sort((first, second) => second.score - first.score || first.id.localeCompare(second.id));
  return { resources, best: found[0] ?? null, others: found.slice(1, 3) };
}

/** The planner's working number while the visitor has not said how many they are: said as a condition. */
function assumedParty(size: number) {
  return size <= 1 ? "محسوبة لشخص واحد" : size === 2 ? "محسوبة على شخصين" : `محسوبة على ${size} أشخاص`;
}

function costText(resources: RemainingResources, sar: number) {
  return sar === 0 ? "مجاني" : `${sar} ريال${resources.partyKnown && resources.partySize > 1 ? " للكل" : " للشخص"}`;
}

/** «باقي معكم 80 ريال و30 دقيقة فاضية»: the engine's own numbers, said as estimates where they are. */
export function resourcesLine(resources: RemainingResources) {
  const parts = [
    resources.freeMinutes > 0 ? `${minutesCount(resources.freeMinutes)} فاضية` : null,
    resources.budgetLeftSar != null ? `${resources.budgetLeftSar} ريال من الميزانية${resources.costIsEstimate ? " تقريبًا" : ""}${resources.partyKnown ? "" : ` (${assumedParty(resources.partySize)})`}` : null,
  ].filter(Boolean);
  return parts.length ? `باقي معكم ${parts.join(" و")}` : "";
}

/** One suggestion with its reason and an open question; the visitor decides. */
export function opportunityLine(analysis: OpportunityAnalysis) {
  const best = analysis.best;
  if (!best) return "";
  const what = best.offering ? `«${best.offering.name}» في «${best.name}»` : `«${best.name}»`;
  const left = resourcesLine(analysis.resources);
  const reasons = best.reasons.slice(0, 2).join("، ");
  return `${left ? `${left}، و` : ""}فيه ${what} ${reasons} (${costText(analysis.resources, best.groupCostSar)}، ${minutesCount(best.durationMin)}). تبي أضيفه لمسارك؟`;
}

/**
 * V9.4 — the suggestion as it is spoken: short, inviting, the strongest reason only. The card shows the
 * price, the time and the place; the voice does not read them.
 * «باقي معكم وقت، فيه آيسكريم عليه ترند بطريقكم، أضيفه؟»
 */
export function opportunitySay(analysis: OpportunityAnalysis) {
  const best = analysis.best;
  if (!best) return "";
  const lead = analysis.resources.freeMinutes > 0 ? "باقي معكم وقت، " : "";
  const near = best.extraWalkMin <= 4 ? " بطريقكم" : "";
  if (best.offering) return `${lead}فيه ${best.offering.name} ${best.trending ? "عليه ترند" : "مميز"}${near}، أضيفه؟`;
  if (best.kind === "meal") return `${lead}وش رايكم بوقفة أكل في «${best.name}»؟`;
  if (best.kind === "show") return `${lead}فيه «${best.name}» يبدأ قريب${near}، أضيفه؟`;
  if (best.kind === "interest") return `${lead}«${best.name}» على ذوقكم${near}، أضيفه؟`;
  return `${lead}جربوا «${best.name}»${near}! أضيفه؟`;
}

/** The compact facts the voice or the composer may say; nothing outside them. */
export function opportunityFacts(analysis: OpportunityAnalysis) {
  const { resources, best } = analysis;
  return {
    الموارد_المتبقية: {
      دقائق_فاضية: resources.freeMinutes,
      أطول_فترة_فاضية_بالدقائق: resources.largestGapMinutes,
      نهاية_الزيارة: clock12(resources.visitEndMinute),
      ...(resources.budgetSar != null ? { الميزانية: `${resources.budgetSar} ريال`, المتبقي_من_الميزانية: `${resources.budgetLeftSar} ريال` } : { الميزانية: "بدون حد محدد" }),
      تكلفة_المسار: resources.partyKnown ? `${resources.plannedCostSar} ريال لـ${resources.partySize}` : `${resources.plannedCostSar} ريال ${assumedParty(resources.partySize)} (عدد المجموعة غير معروف؛ تقدير مشروط لا إجمالي مؤكد)`,
      ...(resources.costIsEstimate ? { ملاحظة: "الأسعار تقديرية للتخطيط" } : {}),
      دقائق_المشي: resources.walkMinutes,
      دقائق_الانتظار: resources.waitMinutes,
    },
    ...(best ? {
      فرصة_مقترحة_تحتاج_موافقة_الزائر: {
        المعرف: best.id,
        الاسم: best.name,
        ...(best.offering ? { المنتج: best.offering.name, ...(best.offering.priceSar != null ? { سعر_المنتج: `${best.offering.priceSar} ريال` } : {}) } : {}),
        المنطقة: best.zoneName,
        السبب: best.reasons,
        السعر: costText(resources, best.groupCostSar),
        المدة: minutesCount(best.durationMin),
        مشي_إضافي_بالدقائق: best.extraWalkMin,
        تبدأ: clock12(best.startsAtMinute),
        ...(best.beforeStopName ? { قبل_محطة: best.beforeStopName } : { بعد_آخر_محطة: true }),
        ...(best.minAge != null ? { الحد_الأدنى_للعمر: `${best.minAge} سنوات` } : {}),
        عليه_ترند: best.trending,
      },
    } : { فرصة_مقترحة: "لا توجد فرصة حقيقية الآن؛ لا تقترح شيئًا من عندك" }),
  };
}
