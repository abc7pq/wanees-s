// Smart Live Comparison — فهم الخيارين من الكلام والسياق، الموازنة لهذا الزائر، والترشيح بسببه.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Site, defaultProfile } from "../engine/site.ts";
import { buildRoute } from "../engine/route.ts";
import { compareOptions, comparisonFacts, findComparison, pickFromComparison } from "./compare.ts";

const sample = JSON.parse(readFileSync(new URL("../data/sample_festival.json", import.meta.url), "utf8"));
const site = new Site(sample);
const ids = (pair) => pair?.map((target) => `${target.kind}:${target.id}${target.offeringId ? `#${target.offeringId}` : ""}`) ?? null;

// ————— فهم العناصر المقصودة: بدون انتظار كلمة «قارن» —————
assert.deepEqual(ids(findComparison("قارن لي بين مطعم المندي وعربات الأكل", site)), ["activity:sample-mandi", "activity:sample-food-trucks"]);
assert.deepEqual(ids(findComparison("مطعم المندي ولا عربات الأكل؟", site)), ["activity:sample-mandi", "activity:sample-food-trucks"], "hesitating between two is a comparison");
assert.deepEqual(ids(findComparison("محتار بين العجلة الدوارة وملعب الأطفال", site)), ["activity:sample-ferris", "activity:sample-playground"]);
assert.deepEqual(ids(findComparison("أيهم أحسن لولدي، تجربة الواقع الافتراضي أو ورشة الفخار؟", site)), ["activity:sample-vr", "activity:sample-pottery"]);
assert.deepEqual(ids(findComparison("وش الفرق بين قهوة السوق وحلويات البلد", site)), ["activity:sample-coffee", "activity:sample-sweets"]);
assert.deepEqual(ids(findComparison("مدري نروح ركن العائلة ولا سوق الحرف", site)), ["zone:sample-family", "zone:sample-crafts"], "two zones");
assert.deepEqual(ids(findComparison("which is better, Ferris Wheel or Kids Playground?", site)), ["activity:sample-ferris", "activity:sample-playground"]);
// منتجان: يُفهمان بأسمائهما ويُقارَن مكاناهما.
const products = findComparison("آيسكريم الزعفران ولا القهوة السعودية؟", site);
if (products) assert.equal(products.every((target) => target.kind === "activity" && target.offeringId), true, "two products are compared through the places that sell them");
// من السياق: «بينهم» = آخر شيئين عُرضا؛ واحد مسمّى + اللي على الشاشة.
assert.deepEqual(ids(findComparison("محتار بينهم", site, { recentIds: ["sample-ferris", "sample-playground", "sample-vr"] })), ["activity:sample-ferris", "activity:sample-playground"]);
assert.deepEqual(ids(findComparison("أيهم أحسن؟", site, { recentIds: ["sample-mandi", "sample-food-trucks"] })), ["activity:sample-mandi", "activity:sample-food-trucks"]);
assert.deepEqual(ids(findComparison("هذي ولا ملعب الأطفال أحسن؟", site, { focusId: "sample-ferris" })), ["activity:sample-ferris", "activity:sample-playground"]);
// ما ليس مقارنة يبقى كما هو.
assert.equal(findComparison("وش أحسن شي للأطفال؟", site, { recentIds: ["sample-ferris", "sample-playground"] }), null, "a general question stays general");
assert.equal(findComparison("أضف العجلة الدوارة وملعب الأطفال", site), null, "two names joined by «و» with no doubt is not a comparison");
assert.equal(findComparison("قارن لي بين مطعم المندي", site), null, "one option is not a comparison");
assert.equal(findComparison("محتار بينهم", site, { recentIds: ["sample-ferris"] }), null, "nothing to compare it with");
assert.equal(findComparison("أبي مطعم المندي بعدين عربات الأكل", site), null);

// ————— الموازنة والترشيح: قيود الزائر أولًا —————
const family = { ...defaultProfile(), start_zone: "sample-zone", start_min: 960, duration_min: 240, budget: 500, companions_kids: true, companions_adults: 2, party_size: 4, youngest_child_age: 5, interests: ["عائلة"] };
const base = { fromZone: "sample-zone", nowMin: 960, budgetLeftSar: 500 };
const pair = (a, b) => [{ kind: "activity", id: a }, { kind: "activity", id: b }];

// العمر: تحدي الرماية من 10 سنوات وأصغر طفل 5؛ لا يُرشَّح مهما كان.
const age = compareOptions(site, family, null, pair("sample-archery", "sample-playground"), base);
assert.equal(age.recommendedId, "sample-playground");
assert.match(age.reason, /تحدي الرماية/, "the reason says what rules the other one out");
assert.ok(age.sides[0].blockers.length >= 1);
assert.match(age.line, /^أرشّح لكم «ملعب الأطفال»: .+\. أضيفه لمساركم؟$/, "one short sentence: the pick, why, and a question");
assert.equal(age.line.split(/[.؟]/).filter((part) => part.trim()).length <= 3, true);
// الميزانية المتبقية: 4 أشخاص ومتبقي 100 ريال؛ المندي (60×4) خارجها.
const money = compareOptions(site, family, null, pair("sample-mandi", "sample-food-trucks"), { ...base, budgetLeftSar: 150 });
assert.equal(money.recommendedId, "sample-food-trucks");
assert.match(money.reason, /ميزانيتكم|أرخص/);
assert.equal(money.sides[0].groupCostSar, 240, "the cost is the whole group's");
assert.ok(money.sides[0].limits.length === 1 && money.sides[0].blockers.length === 0, "the budget left weighs against it; it is not forbidden");
// الاثنين فوق المتبقي: يرشّح الأنسب ويقول بصراحة وش يحتاج عشان يدخل.
const bothOver = compareOptions(site, { ...family, youngest_child_age: 12 }, null, pair("sample-mandi", "sample-food-trucks"), { ...base, budgetLeftSar: 50 });
assert.equal(bothOver.recommendedId, "sample-food-trucks");
assert.match(bothOver.line, /بس فوق المتبقي من ميزانيتكم \(50 ريال\)، أبدّل فيه محطة من مساركم؟$/);
// بدون قيد يفصل: الأرخص والأقرب يرجّحان، والسبب مذكور بالأرقام.
const plain = compareOptions(site, { ...family, youngest_child_age: 12 }, null, pair("sample-mandi", "sample-food-trucks"), base);
assert.equal(plain.recommendedId, "sample-food-trucks");
assert.match(plain.reason, /أرخص بـ25 ريال للشخص/);
// ما رفضه الزائر أو جرّبه لا يُرشَّح.
const refused = compareOptions(site, { ...family, youngest_child_age: 12 }, null, pair("sample-mandi", "sample-food-trucks"), { ...base, declined: new Set(["sample-food-trucks"]) });
assert.equal(refused.recommendedId, "sample-mandi", "an earlier «no» still counts");
const tried = compareOptions(site, { ...family, youngest_child_age: 12 }, null, pair("sample-mandi", "sample-food-trucks"), { ...base, visited: new Set(["sample-food-trucks"]) });
assert.equal(tried.recommendedId, "sample-mandi");
// لا يناسب أي منهما: لا ترشيح لمجرد الترشيح.
const neither = compareOptions(site, { ...family, youngest_child_age: 2 }, null, pair("sample-archery", "sample-vr"), base);
assert.equal(neither.recommendedId, null);
assert.match(neither.line, /^ما أرشّح أي واحد منهم الحين/);
// الوقت الباقي: نشاط ما يدخل في وقت الزيارة لا يُرشَّح.
const late = compareOptions(site, { ...family, youngest_child_age: 12, duration_min: 25 }, null, pair("sample-mandi", "sample-coffee"), base);
assert.equal(late.recommendedId, "sample-coffee");
// أحدهما في المسار: اختيار الآخر تبديل، ويُقال ذلك.
const route = buildRoute(site, { ...family, youngest_child_age: 12, must_include: ["sample-mandi"] });
const swap = compareOptions(site, { ...family, youngest_child_age: 12 }, route, pair("sample-mandi", "sample-food-trucks"), base);
assert.equal(swap.sides[0].inPlan, true);
if (swap.recommendedId === "sample-food-trucks") assert.match(swap.line, /أبدّل «مطعم المندي» فيه؟$/);
// المعايير والحقائق: تكلفة، مدة، مسافة، أجواء، ملاءمة؛ ولا شيء عن آلية الحساب.
for (const side of plain.sides) {
  assert.ok(side.facts.some((fact) => fact.icon === "price") && side.facts.some((fact) => fact.icon === "time") && side.facts.some((fact) => fact.icon === "place"), "each card shows cost, duration and distance");
  assert.equal(typeof side.walkMin, "number");
}
for (const criterion of ["التكلفة", "المدة", "الأجواء", "المسافة", "الملاءمة لكم"]) assert.ok(plain.criteria.includes(criterion));
const facts = comparisonFacts(plain);
assert.equal(facts.مقارنة.length, 2);
assert.equal(facts.ترشيح_ونيس.المعرف, "sample-food-trucks");
assert.ok(facts.ترشيح_ونيس.السبب);
assert.doesNotMatch(JSON.stringify(facts), /score|simulat|محاكاة/i);
// منطقتان: كم تجربة تناسبهم، السعر الغالب، والمسافة.
const zones = compareOptions(site, family, null, [{ kind: "zone", id: "sample-family" }, { kind: "zone", id: "sample-stage" }], base);
assert.ok(zones.sides.every((side) => side.kind === "zone" && side.facts.length >= 3));
assert.match(zones.line, /أدلكم عليها؟$|ما أرشّح/);
// حتمي: نفس السؤال = نفس الترشيح.
assert.deepEqual(compareOptions(site, family, null, pair("sample-archery", "sample-playground"), base), age);

// ————— الاختيار بالصوت بعد المقارنة —————
const shown = ["sample-mandi", "sample-food-trucks"];
assert.equal(pickFromComparison("الأولى", site, shown), "sample-mandi");
assert.equal(pickFromComparison("خلنا على الثاني", site, shown), "sample-food-trucks");
assert.equal(pickFromComparison("خلنا على عربات الأكل", site, shown), "sample-food-trucks");
assert.equal(pickFromComparison("أبي مطعم المندي", site, shown), "sample-mandi");
assert.equal(pickFromComparison("وش الفرق بينهم؟", site, shown), null, "a question is not a pick");
assert.equal(pickFromComparison("أبي العجلة الدوارة", site, shown), null, "something else is not a pick of these two");
assert.equal(pickFromComparison("الأولى", site, []), null);

console.log("smart live comparison tests passed");
