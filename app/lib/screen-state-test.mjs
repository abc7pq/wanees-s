// V9.1 — التكامل المرئي: حالة الشاشة الحقيقية بمعرّفات ثابتة، وحل الإشارات («الثانية»، «اللي على اليمين»، «هذي»).
import assert from "node:assert/strict";
import { describeScreen, resolveScreenItem, screenInTransit } from "./screen-state.ts";

const cards = {
  view: "cards",
  items: [
    { id: "lions", name: "تجربة الأسود", note: "40 ريال تقريبًا، من 6 سنوات" },
    { id: "giraffes", name: "إطعام الزرافات", note: "30 ريال تقريبًا" },
    { id: "sky-loop", name: "سكاي لوب — أفعوانية", note: "60 ريال تقريبًا، من 12 سنوات" },
  ],
  selectedId: "giraffes",
  plan: { state: "none", stops: 0 },
};
const text = describeScreen(cards);
assert.match(text, /المعروض الآن: بطاقات ترشيح \(3\)\./);
assert.match(text, /1\. \[lions\] «تجربة الأسود» — 40 ريال تقريبًا، من 6 سنوات/, "ordered, with stable ids and the facts on the card");
assert.match(text, /2\. \[giraffes\] «إطعام الزرافات» — 30 ريال تقريبًا \(المحدد الآن\)/, "the selected item is marked");
assert.match(text, /الجدول: لا يوجد مسار بعد\./);

// الإشارات تُحل من الترتيب والمعرّفات والسياق.
assert.equal(resolveScreenItem(cards, "الثانية").id, "giraffes", "«الثانية أحلى، أضفها» → the second card's id");
assert.equal(resolveScreenItem(cards, "2").id, "giraffes");
assert.equal(resolveScreenItem(cards, "الأول").id, "lions");
assert.equal(resolveScreenItem(cards, "الأخيرة").id, "sky-loop");
assert.equal(resolveScreenItem(cards, "اللي على اليمين").id, "lions", "the first card is the rightmost in Arabic");
assert.equal(resolveScreenItem(cards, "اللي على اليسار").id, "sky-loop");
assert.equal(resolveScreenItem(cards, "هذي").id, "giraffes", "«هذي» is the selected card");
assert.equal(resolveScreenItem(cards, "giraffes").id, "giraffes", "a stable id resolves to itself");
assert.equal(resolveScreenItem(cards, "تجربة الأسود").id, "lions", "the published name");
assert.equal(resolveScreenItem(cards, "سكاي لوب").id, "sky-loop", "the short form of a long name");
assert.equal(resolveScreenItem(cards, "الرابعة"), null, "a position that is not there is not guessed");
assert.equal(resolveScreenItem(cards, "القلعة"), null, "an item that is not on the screen is not guessed");
assert.equal(resolveScreenItem(cards, ""), null);
assert.equal(resolveScreenItem({ view: "base", plan: { state: "none", stops: 0 } }, "الثانية"), null, "nothing on the screen: nothing to point at");
assert.equal(resolveScreenItem({ ...cards, selectedId: null }, "هذي"), null, "«هذي» with several cards and none selected is ambiguous: one short question, no guess");
assert.equal(resolveScreenItem({ ...cards, items: [cards.items[0]], selectedId: null }, "هذي").id, "lions", "one card on the screen: «هذي» is it");

// مقارنة: يمين ويسار.
const compare = { view: "compare", items: cards.items.slice(0, 2), selectedId: "lions", plan: { state: "approved", stops: 4, nextId: "dolphinarium", nextName: "عرض الدولفيناريوم" } };
assert.match(describeScreen(compare), /الترتيب: 1 على اليمين، 2 على اليسار\./);
assert.equal(resolveScreenItem(compare, "يمين").id, "lions");
assert.equal(resolveScreenItem(compare, "يسار").id, "giraffes");
assert.match(describeScreen(compare), /الجدول: معتمد ومحفوظ \(4 محطات\)، الجاية \[dolphinarium\] «عرض الدولفيناريوم»، غير ظاهر على الشاشة الآن\./, "a plan that is not on the screen is said to be off it");

// التمييز بين: مبني ومعروض ومحفوظ، وبين المعتمد.
const draft = describeScreen({ view: "plan", items: [{ id: "a", name: "أ", note: "5:00 – 5:20 م، الجاية" }], plan: { state: "awaiting_approval", stops: 1 } });
assert.match(draft, /بانتظار اعتماد الزائر\. لا يُقال «اعتمدته» قبل confirm_plan\./);
assert.doesNotMatch(draft, /معتمد ومحفوظ/);
assert.match(describeScreen({ view: "saved", plan: { state: "approved", stops: 3, nextId: "a", nextName: "أ" } }), /الجدول: معتمد ومحفوظ \(3 محطات\)، الجاية \[a\] «أ»\./);

// الفرصة المقترحة ببطاقتها ومعرّفها، والاقتراح المفتوح، والتوجيه.
const withOpportunity = { view: "plan", items: [{ id: "a", name: "أ" }], plan: { state: "awaiting_approval", stops: 1 }, opportunity: { id: "sample-sweets", name: "حلويات البلد", note: "عليه ترند" } };
assert.match(describeScreen(withOpportunity), /فرصة مقترحة ظاهرة ببطاقتها وزر الإضافة: \[sample-sweets\] «حلويات البلد» — عليه ترند\./);
assert.equal(resolveScreenItem(withOpportunity, "sample-sweets").name, "حلويات البلد", "«أضفها» after a suggestion resolves to the suggestion's id");
const proposal = describeScreen({ view: "proposal", items: [{ id: "b", name: "ب", note: "جديدة" }], plan: { state: "approved", stops: 3 }, proposal: { id: "p-1", added: ["ب"], removed: ["ج"], moved: [] } });
assert.match(proposal, /اقتراح مفتوح \[p-1\] ينتظر قرار الزائر؛ يضيف «ب»؛ يشيل «ج»\./);
const nav = { view: "directions", plan: { state: "approved", stops: 3 }, directions: { toId: "mandi", toName: "مطعم المندي", walkMin: 6, from: "ملعب الأطفال", live: false, arrived: false, loading: false } };
assert.match(describeScreen(nav), /التوجيه مفتوح إلى \[mandi\] «مطعم المندي»: 6 دقيقة مشي، من ملعب الأطفال\./);
assert.equal(resolveScreenItem(nav, "mandi").name, "مطعم المندي");
assert.match(describeScreen({ ...nav, directions: { ...nav.directions, loading: true } }), /قيد الحساب/, "a route still being computed is not described as open");
// حالة عابرة (مؤشر التحضير، مسار قيد الحساب) لا تُبلَّغ للنموذج كأنها ما استقرت عليه الشاشة.
assert.equal(screenInTransit({ ...nav, directions: { ...nav.directions, loading: true } }), true);
assert.equal(screenInTransit(nav), false);
assert.equal(screenInTransit({ view: "planning", plan: { state: "none", stops: 0 } }), true);
assert.equal(screenInTransit({ view: "cards", items: [], plan: { state: "none", stops: 0 } }), false);
assert.match(describeScreen({ view: "base", plan: { state: "approved", stops: 2 }, minimizedOn: "مساري" }), /المكالمة مصغّرة والزائر على صفحة «مساري»/);
assert.match(describeScreen({ view: "map", plan: { state: "none", stops: 0 } }), /المعروض الآن: خريطة الفعالية\./);

console.log("screen state: description and reference resolution tests passed");
