// حالة الشاشة الحقيقية كما يراها الزائر (V9.1 — التكامل المرئي): ما المعروض الآن، بأي ترتيب، بأي معرّفات،
// وما المحدد. تُبنى في العميل من حالة الواجهة نفسها، وتُرسل للنموذج مع كل نتيجة أداة وعند كل تغيير
// يسويه الزائر بيده. المعرّفات ثابتة (معرّفات الكتالوج والاقتراحات)، والإشارات مثل «الثانية» و«اللي على
// اليمين» تُحل منها هنا بدون تخمين.

export type ScreenItem = { id: string; name: string; note?: string };

/**
 * generated → shown → saved → approved are different states (V9.1): a plan the engine built is `shown`
 * and stored as the visitor's route, and becomes `approved` only when the visitor says so.
 */
export type PlanState = "none" | "awaiting_approval" | "approved";

export type ScreenDescriptor = {
  view: "base" | "planning" | "cards" | "compare" | "plan" | "offer" | "saved" | "map" | "directions" | "proposal";
  /** V9.4: the draft at a glance (stops, hours, cost, what is left of the budget), as the plan view shows it. */
  summary?: string | null;
  /** The items on the screen, in the order the visitor sees them (the first is the rightmost in Arabic). */
  items?: ScreenItem[];
  selectedId?: string | null;
  plan: { state: PlanState; stops: number; nextId?: string | null; nextName?: string | null };
  /** A suggestion WANEES made that is on the screen with an add button. */
  opportunity?: ScreenItem | null;
  proposal?: { id: string; added: string[]; removed: string[]; moved: string[] } | null;
  directions?: { toId: string; toName: string; walkMin: number | null; from: string; live: boolean; arrived: boolean; loading: boolean } | null;
  /** The call sheet is minimised and the visitor is looking at another page of the app. */
  minimizedOn?: string | null;
};

const VIEW_TITLES: Record<ScreenDescriptor["view"], string> = {
  base: "شاشة المكالمة الأساسية: ونيس وموجة الصوت فقط",
  planning: "ونيس يجهز الطلب (مؤشر التحضير)",
  cards: "بطاقات ترشيح",
  compare: "بطاقتان جنب بعض للمقارنة",
  plan: "الجدول (مكوّن الجدول)",
  offer: "بطاقة اقتراح واحدة مستقلة بزرّي «أضفه» و«لا شكرًا»، والجدول مخفي مؤقتًا ويرجع بعد رد الزائر",
  saved: "تأكيد حفظ الخطة مع زر «عرض جدولي»",
  map: "خريطة الفعالية",
  directions: "الخريطة والتوجيه التفاعلي",
  proposal: "اقتراح تعديل المسار بزرّي الاعتماد والإبقاء",
};

const quote = (names: string[]) => names.map((name) => `«${name}»`).join("، ");

/** A passing state (the «preparing» indicator, a route still being computed), not what the visitor ends up looking at. */
export function screenInTransit(screen: ScreenDescriptor) {
  return screen.view === "planning" || Boolean(screen.directions?.loading);
}

/** The <screen_state> text: short, ordered, with every stable id the model may send back. */
export function describeScreen(screen: ScreenDescriptor) {
  const lines: string[] = [];
  const items = screen.items ?? [];
  lines.push(`المعروض الآن: ${VIEW_TITLES[screen.view]}${items.length && (screen.view === "cards" || screen.view === "compare") ? ` (${items.length})` : ""}.`);
  if (screen.minimizedOn) lines.push(`المكالمة مصغّرة والزائر على صفحة «${screen.minimizedOn}» في التطبيق.`);
  if (items.length && (screen.view === "cards" || screen.view === "compare" || screen.view === "plan" || screen.view === "proposal")) {
    if (screen.view === "compare") lines.push("الترتيب: 1 على اليمين، 2 على اليسار.");
    else if (screen.view === "cards") lines.push("الترتيب من اليمين لليسار: 1 الأول (على اليمين).");
    else lines.push("المحطات بترتيب الزيارة من فوق لتحت:");
    items.forEach((item, index) => lines.push(`${index + 1}. [${item.id}] «${item.name}»${item.note ? ` — ${item.note}` : ""}${screen.selectedId === item.id ? " (المحدد الآن)" : ""}`));
  }
  if (screen.directions) {
    const d = screen.directions;
    lines.push(d.loading
      ? `التوجيه إلى [${d.toId}] «${d.toName}» قيد الحساب.`
      : `التوجيه مفتوح إلى [${d.toId}] «${d.toName}»: ${d.arrived ? "وصل" : d.walkMin != null ? `${d.walkMin} دقيقة مشي` : "الطريق على الخريطة"}، من ${d.from}${d.live ? " (موقع الجهاز الحي)" : ""}.`);
  }
  if (screen.proposal) {
    const p = screen.proposal;
    lines.push(`اقتراح مفتوح [${p.id}] ينتظر قرار الزائر${p.added.length ? `؛ يضيف ${quote(p.added)}` : ""}${p.removed.length ? `؛ يشيل ${quote(p.removed)}` : ""}${p.moved.length ? `؛ يغيّر وقت ${quote(p.moved)}` : ""}.`);
  }
  if (screen.summary && screen.view === "plan") lines.push(`ملخص الجدول الظاهر: ${screen.summary}.`);
  if (screen.opportunity) lines.push(`فرصة مقترحة ظاهرة ببطاقتها وزر الإضافة: [${screen.opportunity.id}] «${screen.opportunity.name}»${screen.opportunity.note ? ` — ${screen.opportunity.note}` : ""}.`);
  const plan = screen.plan;
  lines.push(plan.state === "none"
    ? "الجدول: لا يوجد مسار بعد."
    : plan.state === "awaiting_approval"
      ? `الجدول: مبني ومعروض (${plan.stops} محطات) ومحفوظ كمسار الزائر، بانتظار اعتماد الزائر. لا يُقال «اعتمدته» قبل confirm_plan.`
      : `الجدول: معتمد ومحفوظ (${plan.stops} محطات)${plan.nextName ? `، الجاية [${plan.nextId}] «${plan.nextName}»` : ""}${screen.view === "plan" || screen.view === "saved" ? "" : "، غير ظاهر على الشاشة الآن"}.`);
  return lines.join("\n");
}

const ORDINALS: Array<{ words: RegExp; index: number }> = [
  { words: /^(?:1|١|الاول|الاولي|اول|اول وحده|اول واحد|first)$/, index: 0 },
  { words: /^(?:2|٢|الثاني|الثانيه|ثاني|ثاني وحده|second)$/, index: 1 },
  { words: /^(?:3|٣|الثالث|الثالثه|ثالث|third)$/, index: 2 },
  { words: /^(?:الاخير|الاخيره|اخر وحده|اخر واحد|last)$/, index: -1 },
];

function plain(value: string) {
  return value.toLowerCase().replace(/[ً-ْٰـ«»"'\[\]]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
}

/**
 * The item a reference points at: a stable id, an exact or partial published name, a position («2»,
 * «الثانية», «اللي على اليمين»), or «هذي» for the selected one. Null when it cannot be told apart;
 * the model then asks one short question instead of the app guessing.
 */
export function resolveScreenItem(screen: ScreenDescriptor, reference: string | undefined | null): ScreenItem | null {
  const pool = [...(screen.items ?? []), ...(screen.opportunity ? [screen.opportunity] : []), ...(screen.directions ? [{ id: screen.directions.toId, name: screen.directions.toName }] : [])];
  const value = plain(reference ?? "");
  if (!value) return null;
  const byId = pool.find((item) => item.id === (reference ?? "").trim() || plain(item.id) === value);
  if (byId) return byId;
  const exact = pool.filter((item) => plain(item.name) === value);
  if (exact.length === 1) return exact[0];
  const listed = screen.items ?? [];
  for (const ordinal of ORDINALS) if (ordinal.words.test(value)) return listed.at(ordinal.index) ?? null;
  if (/^(?:اللي )?(?:علي |ع)?(?:اليمين|يمين)$|^right$/.test(value)) return listed.length >= 2 ? listed[0] : null;
  if (/^(?:اللي )?(?:علي |ع)?(?:اليسار|يسار)$|^left$/.test(value)) return listed.length >= 2 ? listed.at(-1) ?? null : null;
  if (/^(?:هذي|هذا|هاذي|هذه|المحدد|المحدده|this|selected)$/.test(value)) {
    const selected = pool.find((item) => item.id === screen.selectedId);
    return selected ?? (pool.length === 1 ? pool[0] : null);
  }
  const partial = pool.filter((item) => plain(item.name).includes(value) || value.includes(plain(item.name.split(/\s*[—–]\s*/)[0])));
  return partial.length === 1 ? partial[0] : null;
}
