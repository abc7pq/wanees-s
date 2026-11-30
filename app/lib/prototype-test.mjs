// Wanees V9.2 — استكمال البيانات في وضع النموذج الأولي: المولّد الحتمي، والتخطيط بالاحتياطي، والقيود.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Site, defaultProfile } from "../engine/site.ts";
import { buildRoute, planningReserve, replan } from "../engine/route.ts";
import { findOpportunities, opportunityLine, opportunityFacts } from "./opportunities.ts";
import { PROTOTYPE_GENERATOR, generatedKey, planScenarioCompletion, prototypeScenariosEnabled, readPrototypeData } from "../../packages/engine/src/prototype.ts";

// ————— العلم: يعمل افتراضيًا ما دام ونيس نموذجًا أوليًا، ويُطفأ للتشغيل الحقيقي —————
assert.equal(prototypeScenariosEnabled({}), true);
for (const off of ["false", "0", "off", " FALSE "]) assert.equal(prototypeScenariosEnabled({ WANEES_FEATURE_PROTOTYPE_SCENARIOS: off }), false);
assert.equal(prototypeScenariosEnabled({ WANEES_FEATURE_PROTOTYPE_SCENARIOS: "true" }), true);

const zones = [
  { key: "italy", name: "منطقة إيطاليا", popularity: 0.9 },
  { key: "plaza", name: "الساحة", popularity: 0.4 },
  { key: "food-court", name: "ساحة المطاعم", popularity: 0.6 },
  { key: "empty", name: "منطقة فاضية", popularity: 0.1 },
];
const row = (key, zoneKey, type, priceCents, durationMin, extra = {}) => ({ key, zoneKey, name: key, type, durationMin, priceCents, description: "وصف منشور", hasOfferings: false, interests: ["طعام"], moods: ["هادئ"], simulated: false, prototype: null, ...extra });
const rows = [
  row("ride-a", "italy", "ride", 3000, 15),
  row("ride-b", "italy", "ride", 5000, 25),
  row("ride-c", "plaza", "ride", 4000, 10),
  row("ride-no-price", "italy", "ride", null, 15),
  row("ride-no-duration", "plaza", "ride", 3500, 0),
  row("unique-no-price", "plaza", "sport", null, 20),
  row("no-description", "plaza", "game", 2000, 20, { description: null }),
  row("cafe", "food-court", "food", 1800, 20, { hasOfferings: true }),
];
const plan = planScenarioCompletion(zones, rows);
const completed = Object.fromEntries(plan.completions.map((item) => [item.key, item.data]));

// نشاط موجود دون سعر: سعر منطقي من التجارب المشابهة في نفس الكتالوج (نفس النوع في نفس المنطقة أولًا).
assert.equal(completed["ride-no-price"].priceCents, 4000, "the median of the two rides in the same zone (30 and 50)");
assert.match(completed["ride-no-price"].basis, /price: median price of 2 «ride» activities in the same zone/);
assert.equal(completed["ride-no-price"].durationMin, undefined, "a published duration is left alone");
// لا شيء مشابه في الفعالية: قيمة تخطيط افتراضية للنوع، ويُقال ذلك في الأساس.
assert.equal(completed["unique-no-price"].priceCents, 3000);
assert.match(completed["unique-no-price"].basis, /planning default price for «sport»/);
// نشاط موجود دون مدة: مدة التجارب المشابهة.
assert.equal(completed["ride-no-duration"].durationMin, 15, "the median duration of the three other rides (10, 15, 25)");
assert.equal(completed["ride-no-duration"].priceCents, undefined, "a published price is never replaced");
assert.ok(completed["no-description"].descriptionAr.includes("الساحة"));
// السعر والمدة المعروفان لا يُمسّان أبدًا.
for (const key of ["ride-a", "ride-b", "ride-c", "cafe"]) assert.equal(completed[key], undefined, `${key}: organizer data is complete, nothing is generated for it`);
for (const data of Object.values(completed)) { assert.equal(data.generator, PROTOTYPE_GENERATOR); assert.ok(data.basis); assert.equal(data.generated, undefined); }

// منطقة بلا بيانات محلات ومنتجات: تجربة صغيرة واحدة تناسب هوية المنطقة، بمعرّف ثابت.
const byZone = Object.fromEntries(plan.generated.map((item) => [item.zoneKey, item]));
assert.deepEqual(Object.keys(byZone).sort(), ["italy", "plaza"], "one per zone that has activities and no product data; none for the food court (it has products) or the empty zone");
assert.equal(byZone.italy.key, generatedKey("italy"));
assert.equal(byZone.italy.key, "sim-italy-treat");
assert.equal(byZone.italy.name, "ركن الجيلاتو", "it fits the place");
assert.equal(byZone.italy.data.offerings[0].name, "جيلاتو فستق");
assert.equal(byZone.italy.data.offerings[0].price, 22);
assert.equal(byZone.italy.priceCents, 2200, "the stop costs what its product costs, per person");
assert.equal(byZone.italy.data.offerings[0].featured, true);
assert.equal(byZone.italy.data.offerings[0].simulated, true, "marked as simulated internally");
assert.equal(byZone.italy.data.generated, true);
for (const item of plan.generated) {
  assert.equal(item.type, "food", "only a drink or a sweet: never a ride, a show or anything with an age or safety condition");
  assert.ok(item.durationMin >= 5 && item.durationMin <= 15);
  assert.ok(item.priceCents >= 500 && item.priceCents <= 3000, "an everyday kiosk price");
  assert.ok(item.tags.length >= 3);
  assert.equal(item.data.offerings.length, 1, "no more than the experience needs");
  assert.match(item.data.basis, /no shop or product data/);
}
// الترند المحاكى لأزحم منطقتين فقط.
assert.equal(byZone.italy.data.offerings[0].trending, true);
assert.equal(plan.generated.filter((item) => item.data.offerings[0].trending).length <= 2, true);

// حتمي: نفس الكتالوج يعطي نفس النتيجة دائمًا (اتساق بين الزوار والقنوات).
assert.deepEqual(planScenarioCompletion(zones, rows), plan);
assert.deepEqual(planScenarioCompletion([...zones].reverse(), [...rows].reverse()).generated.map((item) => item.key).sort(), plan.generated.map((item) => item.key).sort());
// محفوظ ويُعاد استخدامه: بعد التخزين لا يُولَّد شيء مرة ثانية ولا تتكرر النسخ.
const stored = [
  ...rows.map((item) => completed[item.key] ? { ...item, prototype: readPrototypeData(JSON.parse(JSON.stringify(completed[item.key]))) } : item),
  ...plan.generated.map((item) => row(item.key, item.zoneKey, item.type, item.priceCents, item.durationMin, { simulated: true, prototype: readPrototypeData(item.data) })),
];
assert.deepEqual(planScenarioCompletion(zones, stored), { completions: [], generated: [] }, "nothing is generated twice");
// البيانات المحاكية لا تدخل في حساب «المشابه»: سعر مولّد لا يولّد سعرًا آخر.
const withFake = [...rows, row("fake-ride", "italy", "ride", 99900, 15, { simulated: true })];
assert.equal(planScenarioCompletion(zones, withFake).completions.find((item) => item.key === "ride-no-price").data.priceCents, 4000);

// القراءة المتساهلة: أي شيء مشوّه يُتجاهل ولا يُخمَّن.
assert.equal(readPrototypeData(null), null);
assert.equal(readPrototypeData({ priceCents: 100 }), null, "no generator and basis: not ours");
assert.deepEqual(readPrototypeData({ generator: "x", basis: "y", priceCents: -5, durationMin: "ten", offerings: [{ id: 1 }] }), { generator: "x", basis: "y" });

// ————— التخطيط: الاحتياطي، الميزانية والوقت المحدودان، والنشاط المولّد لا يدخل إلا بطلب —————
const sample = JSON.parse(readFileSync(new URL("../data/sample_festival.json", import.meta.url), "utf8"));
// وضع النموذج الأولي كما يراه المخطِّط: الناقص مستكمل، ومحطة مولّدة في الساحة الرئيسية.
const prototypeCatalog = {
  ...sample,
  activities: [
    ...sample.activities.map((activity) => activity.id === "sample-face-paint" ? { ...activity, price: 20, price_known: true, simulated: { price: true } }
      : activity.id === "sample-mini-train" ? { ...activity, duration_min: 15, simulated: { duration: true } } : activity),
    { id: "sim-sample-zone-treat", name: "ركن الليموناضة", zone: "sample-zone", type: "food", duration_min: 10, price: 14, price_known: true, eligibility_known: true, family: true, interests: ["طعام"], tags: ["أكل", "أطفال", "هدوء"], moods: ["هادئ"], popularity: 0.5, schedule: { type: "continuous", from: 960, to: 1380 }, simulated: { item: true, offerings: true }, offerings: [{ id: "sim-sample-zone-treat-item", name: "ليموناضة مثلجة", kind: "drink", price: 14, featured: true, simulated: true }] },
  ],
};
const strictSite = new Site(sample);
const site = new Site(prototypeCatalog);
const family = { ...defaultProfile(), start_zone: "sample-zone", start_min: 960, duration_min: 240, budget: 500, companions_kids: true, companions_adults: 2, party_size: 4, youngest_child_age: 7, interests: ["عائلة"] };

// تعطيل وضع النموذج الأولي: النشاط بلا سعر أو بلا مدة لا يدخل أي مسار، ولا وجود لمحطة مولّدة.
const strictPlan = buildRoute(strictSite, family);
assert.ok(!strictPlan.stops.some((stop) => ["sample-face-paint", "sample-mini-train"].includes(stop.act_id)), "published without a price or a duration: not planned outside prototype mode");
assert.equal(strictSite.activities.has("sim-sample-zone-treat"), false);
assert.equal(buildRoute(strictSite, { ...family, must_include: ["sample-mini-train"] }).stops.some((stop) => stop.act_id === "sample-mini-train"), false, "a duration of zero cannot be scheduled even when asked for");

// الاحتياطي: الميزانية سقف لا هدف، وآخر الزيارة يبقى فيه متنفس.
assert.deepEqual(planningReserve(family), { minutes: 30, budget: 75 });
assert.deepEqual(planningReserve({ ...family, duration_min: 60, budget: null }), { minutes: 0, budget: 0 }, "a short visit is not held back");
const built = buildRoute(site, family);
const end = family.start_min + family.duration_min;
assert.ok(built.stops.length >= 3);
assert.ok(built.total_cost * 4 <= 500, "inside the budget for the whole group");
assert.ok(built.total_cost * 4 <= 500 - 75 || built.stops.filter((stop) => stop.price > 0).length <= 3, "part of the budget is left unspent");
assert.ok(built.stops.at(-1).end <= end - 30 || built.stops.length <= 3, "the last stretch of the visit is left free");
assert.ok(!built.stops.some((stop) => stop.act_id === "sim-sample-zone-treat"), "a generated stop never joins a route the planner builds by itself: the event's own activities come first");
// الأسعار والمدد المعروفة لا تتغير لتناسب الميزانية.
for (const stop of built.stops) {
  const activity = site.activities.get(stop.act_id);
  assert.equal(stop.price, activity.price, "the plan carries the catalog price");
  assert.equal(stop.end - stop.start, activity.duration_min, "and the catalog duration");
}

// زائر بميزانية محدودة: لا تجاوز، ولا تخفيض أسعار.
const tight = buildRoute(site, { ...family, budget: 120 });
assert.ok(tight.stops.length >= 2, "a small budget still gets a real route");
assert.ok(tight.total_cost * 4 <= 120, `120 riyals for four is never exceeded (${tight.total_cost * 4})`);
assert.ok(tight.stops.every((stop) => stop.price === site.activities.get(stop.act_id).price));
// زائر بوقت محدود: كل شيء داخل وقته، مع المشي.
const quick = buildRoute(site, { ...family, duration_min: 60 });
assert.ok(quick.stops.length >= 1);
assert.ok(quick.stops.at(-1).end <= 960 + 60, "a one-hour visit ends inside the hour");

// نشاط مولّد يدخل بطلب الزائر فقط، ويُحسب وقته وسعره مثل أي نشاط.
const asked = buildRoute(site, { ...family, must_include: ["sim-sample-zone-treat"] });
assert.ok(asked.stops.some((stop) => stop.act_id === "sim-sample-zone-treat" && stop.price === 14 && stop.end - stop.start === 10), "asked for by name: it is planned at its stored price and duration");
const added = replan(site, family, built, 960, [{ type: "user_add", activity: "sim-sample-zone-treat" }]);
assert.ok(added.stops.some((stop) => stop.act_id === "sim-sample-zone-treat"), "«أضفه» adds the generated stop to the existing route");
assert.ok(added.total_cost * 4 <= 500 && added.stops.at(-1).end <= end, "and the time and budget are recalculated, still inside the limits");
for (const stop of built.stops) assert.ok(added.stops.some((item) => item.act_id === stop.act_id), "the rest of the route is kept");

// الفرصة: منتج مميز بطريق الزائر، ضمن الباقي من الوقت والميزانية، يُعرض كسؤال.
const offer = findOpportunities(site, family, built, 960);
if (offer.best) {
  assert.ok(offer.best.groupCostSar <= offer.resources.budgetLeftSar);
  assert.match(opportunityLine(offer), /تبي أضيفه لمسارك؟$/);
  assert.doesNotMatch(opportunityLine(offer), /محاك|تجريبي|prototype|simulat/i, "the mechanism is never explained in the conversation");
  assert.doesNotMatch(JSON.stringify(opportunityFacts(offer)), /prototype|simulat|محاكاة/i, "nor handed to the voice");
}
// عدم توفر فرصة مناسبة ضمن القيود: لا وقت = لا اقتراح؛ لا ميزانية = لا شيء مدفوع.
const noTime = findOpportunities(site, { ...family, duration_min: built.stops.at(-1).end - 960 + 10 }, built, 960);
assert.equal(noTime.best, null, "no free time: nothing is suggested");
const broke = findOpportunities(site, { ...family, budget: built.total_cost * 4 }, built, 960);
assert.ok([broke.best, ...broke.others].every((item) => !item || item.groupCostSar === 0), "no money left: nothing paid is suggested");

console.log("V9.2 scenario generation tests passed");
