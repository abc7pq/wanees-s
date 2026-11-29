// السياق الديناميكي للمكالمة (V9.1 §07): كل وسم من حالة المشروع الفعلية، ولا يُرسل وسم فارغ.
// لا اسم ولا جوال ولا هوية؛ كل الأرقام من المحرك والكتالوج المنشور.
import type { Site } from "../engine/site.ts";
import type { Itinerary, Profile } from "../engine/types.ts";
import { endMin } from "../engine/types.ts";
import { minutesCount } from "./ar-count.ts";
import { clock12 } from "./clock-format.ts";
import type { VisitProgress } from "./assistant.ts";
import type { OpportunityAnalysis, RemainingResources } from "./opportunities.ts";

const WALKING: Record<string, string> = { low: "يفضّل مشيًا قليلًا", medium: "مشي متوسط", high: "ما عنده مشكلة مع المشي" };
const WHO: Record<string, string> = { self: "هو", group: "الكل", son: "ولده", daughter: "بنته", child: "طفله", partner: "شريكه", friends: "ربعه" };

/** <visitor_brief>: the party, each person's likes, how they move, and whether they have been here before. */
export function visitorBlock(input: {
  site: Site;
  profile: Profile;
  walkingTolerance?: string | null;
  childAges?: readonly number[] | null;
  visitCount?: number;
  visitedKeys?: readonly string[];
  callCount?: number;
}) {
  const { site, profile } = input;
  const ages = [...(input.childAges ?? [])].sort((a, b) => a - b);
  const party = profile.companions_kids
    ? `عائلة مع أطفال${ages.length ? `، أعمارهم: ${ages.join("، ")}` : profile.youngest_child_age != null ? `، أصغر طفل عمره ${profile.youngest_child_age}` : "، وأعمار الأطفال غير معروفة: الأنشطة المقيّدة بعمر تُرشَّح مشروطة ولا تُعتمد لهم قبل التأكد"}`
    : profile.party_size && profile.party_size > 1 ? `مجموعة من ${profile.party_size} بدون أطفال`
    : profile.companions_adults >= 2 ? "شخصان بدون أطفال" : profile.cautious ? "ما قال مين معه بعد" : "زائر لحاله";
  const likes = (profile.likes ?? []).map((like) => `${WHO[like.who] ?? like.who} يحب ${like.tag}`);
  const visited = (input.visitedKeys ?? []).map((id) => site.activities.get(id)?.name).filter(Boolean).slice(-6);
  return [
    `الزائر: ${party}.`,
    likes.length ? `من يحب ماذا: ${likes.join("، ")}.` : profile.interests.length ? `اهتماماته: ${profile.interests.join("، ")}.` : "اهتماماته: ما ذكرها بعد.",
    profile.mood ? `مزاجه اليوم: ${profile.mood}.` : null,
    profile.avoid_tags?.length ? `ما يبي: ${profile.avoid_tags.join("، ")}.` : null,
    profile.mobility ? `التنقل: ${profile.mobility === "wheelchair" ? "كرسي متحرك (ممرات مهيأة فقط)" : "عربة أطفال (ممرات مهيأة فقط)"}.` : null,
    input.walkingTolerance && WALKING[input.walkingTolerance] ? `المشي: ${WALKING[input.walkingTolerance]}.` : null,
    input.visitCount && input.visitCount > 1 ? `زائر عائد: زيارته رقم ${input.visitCount}. يعرف المكان، فلا تشرح له الأساسيات.` : null,
    visited.length ? `جرّب في زيارات سابقة: ${visited.map((name) => `«${name}»`).join("، ")}.` : null,
    input.callCount && input.callCount > 1 ? `هذه مكالمته رقم ${input.callCount} في هذه الزيارة: كمّل من حيث توقفتما.` : null,
  ].filter(Boolean).join("\n");
}

/** <visit_constraints>: what limits the plan, and which of it the visitor said versus what is assumed. */
export function constraintsBlock(input: { site: Site; profile: Profile; nowMin: number; timeSaid: boolean; opening: { from: number; to: number } }) {
  const { profile } = input;
  const end = endMin(profile);
  return [
    `الفعالية: ${input.site.venueName}. تفتح ${clock12(input.opening.from)} وتقفل ${clock12(input.opening.to)}. الوقت الآن ${clock12(input.nowMin)}.`,
    `وقت الزيارة: من ${clock12(profile.start_min)} إلى ${clock12(end)} (${minutesCount(profile.duration_min)})${input.timeSaid ? "، كما قال الزائر" : "، افتراض تخطيطي قابل للتعديل (ما حدد وقته)"}.`,
    profile.budget != null ? `الميزانية: ${profile.budget} ريال للمجموعة كلها (مؤكدة من الزائر).` : "الميزانية: ما حددها؛ المحرك يفضّل الأسعار المتوسطة.",
    profile.party_size ? `عدد الأفراد: ${profile.party_size} (مؤكد)؛ الأسعار تُحسب على الكل.` : "عدد الأفراد: غير معروف؛ الأسعار تُقال للشخص ولا يُدّعى إجمالي مؤكد.",
  ].join("\n");
}

/** <current_plan>: the stops in order with their stable ids, the cost, and the approval state. */
export function planBlock(input: { site: Site; plan: Itinerary | null; nowMin: number; progress: VisitProgress; partySize: number; partyKnown: boolean }) {
  const { plan, site, nowMin, progress } = input;
  if (!plan?.stops.length) return null;
  const rows = plan.stops.map((stop, index) => {
    const zone = site.zones.get(stop.zone)?.name ?? stop.zone;
    const state = stop.end <= nowMin ? "انتهت" : stop.start <= nowMin ? "جارية الآن" : progress.next?.act_id === stop.act_id ? "الجاية" : "قادمة";
    const extras = [stop.price ? `${stop.price} ريال للشخص` : "مجاني", stop.walk_min ? `مشي ${stop.walk_min} د` : null, stop.wait_min ? `انتظار ${stop.wait_min} د` : null].filter(Boolean).join("، ");
    return `${index + 1}. [${stop.act_id}] ${clock12(stop.start)} «${stop.name}» في ${zone} (${extras}) — ${state}`;
  });
  const perPerson = plan.stops.reduce((sum, stop) => sum + stop.price, 0);
  return [
    "الحالة: محفوظ في جدول الزائر (مساره المعتمد). أي تعديل يُطبّق على نفس المسار.",
    ...rows,
    `التكلفة: ${input.partyKnown ? `${perPerson * input.partySize} ريال لـ${input.partySize} (تقديرية)` : `${perPerson} ريال للشخص (عدد المجموعة غير معروف)`}. المدة: من ${clock12(plan.stops[0].start)} إلى ${clock12(plan.stops.at(-1)!.end)}.`,
    progress.justFinished ? `خلّص قبل ${minutesCount(Math.max(1, progress.finishedMinutesAgo ?? 0))}: «${progress.justFinished.name}».` : null,
  ].filter(Boolean).join("\n");
}

/** <remaining_resources>: time and budget left, by the engine's own numbers. */
export function resourcesBlock(resources: RemainingResources | null) {
  if (!resources) return null;
  return [
    `الوقت: باقي ${minutesCount(resources.minutesLeft)} لنهاية الزيارة (${clock12(resources.visitEndMinute)})، منها ${minutesCount(resources.freeMinutes)} فاضية بعد المحطات والمشي ووقت الخروج (${minutesCount(resources.departureBufferMinutes)})، وأطول فترة فاضية ${minutesCount(resources.largestGapMinutes)}.`,
    resources.budgetSar != null
      ? `الميزانية: ${resources.budgetSar} ريال، المسار ياخذ ${resources.plannedCostSar} ريال${resources.partyKnown ? ` لـ${resources.partySize}` : " للشخص"}، والباقي ${resources.budgetLeftSar} ريال${resources.costIsEstimate ? " (تقديري)" : ""}.`
      : `الميزانية: بدون حد محدد. المسار ياخذ ${resources.plannedCostSar} ريال${resources.partyKnown ? ` لـ${resources.partySize}` : " للشخص"}${resources.costIsEstimate ? " (تقديري)" : ""}.`,
    `المشي ${minutesCount(resources.walkMinutes)} والانتظار ${minutesCount(resources.waitMinutes)} في المحطات القادمة.`,
  ].join("\n");
}

/** <available_opportunities>: what the engine found on this route, or an explicit «nothing real right now». */
export function opportunitiesBlock(analysis: OpportunityAnalysis | null) {
  if (!analysis) return null;
  const items = [analysis.best, ...analysis.others].filter((item): item is NonNullable<typeof item> => Boolean(item));
  if (!items.length) return "لا توجد فرصة حقيقية الآن ضمن وقته وميزانيته ومساره. لا تقترح شيئًا من عندك.";
  return [
    "فرص من بيانات الفعالية على مسار الزائر (اقترح الأولى فقط، مرة واحدة، وبموافقته تُضاف):",
    ...items.map((item, index) => `${index + 1}. [${item.id}] «${item.name}»${item.offering ? `، فيه «${item.offering.name}»${item.offering.priceSar != null ? ` (${item.offering.priceSar} ريال)` : ""}` : ""} في ${item.zoneName}: ${item.reasons.join("، ")}. ${item.pricePerPersonSar === 0 ? "مجاني" : `${item.pricePerPersonSar} ريال للشخص`}، ${minutesCount(item.durationMin)}، يبدأ ${clock12(item.startsAtMinute)}${item.beforeStopName ? ` قبل «${item.beforeStopName}»` : " بعد آخر محطة"}${item.minAge != null ? `، من ${item.minAge} سنوات` : ""}.`),
  ].join("\n");
}

/** <visitor_feedback>: what the visitor thought of stops in this visit, and their last decision on a proposal. */
export function feedbackBlock(input: { stopFeedback: ReadonlyArray<{ name: string; rating: number }>; lastDecision?: string | null; declined?: readonly string[] }) {
  const lines = [
    input.stopFeedback.length ? `تقييماته في هذه الزيارة: ${input.stopFeedback.map((item) => `«${item.name}» ${item.rating}/5`).join("، ")}.` : null,
    input.declined?.length ? `فرص رفضها ولا تُقترح مرة ثانية: ${input.declined.map((name) => `«${name}»`).join("، ")}.` : null,
    input.lastDecision ?? null,
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : null;
}

/** <active_proposal>: the open change to the route, by what it adds and removes. */
export function proposalBlock(proposal: { id: string; added: string[]; removed: string[]; expiresInMin: number | null } | null) {
  if (!proposal) return null;
  const quote = (names: string[]) => names.map((name) => `«${name}»`).join("، ");
  return [
    `اقتراح تعديل مفتوح [${proposal.id}] ينتظر قرار الزائر${proposal.expiresInMin != null ? ` (ينتهي بعد ${minutesCount(Math.max(1, proposal.expiresInMin))})` : ""}.`,
    proposal.added.length ? `يضيف: ${quote(proposal.added)}.` : null,
    proposal.removed.length ? `يشيل: ${quote(proposal.removed)}.` : null,
    !proposal.added.length && !proposal.removed.length ? "يعيد ترتيب المواعيد فقط." : null,
    "يُعتمد أو يُرفض بأداة respond_to_proposal فقط إذا كانت حالة الشاشة تعرضه؛ وإلا اطلب من المحرك اقتراحًا جديدًا.",
  ].filter(Boolean).join("\n");
}
