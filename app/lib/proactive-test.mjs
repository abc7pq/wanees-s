// V9.1 — الذكاء الاستباقي: الموارد المتبقية، الفرص، نافذة الزيارة، إعادة الترتيب، والمقصد قبل الكلمات.
// كلها حتمية على كتالوج «مهرجان ونيس التجريبي» (بيانات اختبار خيالية فيها منتجات وعلامة ترند من المنظّم).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Site, defaultProfile } from "../engine/site.ts";
import { buildRoute, moveStop } from "../engine/route.ts";
import { DEPARTURE_BUFFER_MIN, findOpportunities, opportunityFacts, opportunityLine, remainingResources, resourcesLine } from "./opportunities.ts";
import { parseSaidWindow, resolveSaidWindow, windowNote } from "./visit-window.ts";
import { impliedRequest, isMoveRequest, isOpportunityRequest, parseMoveRequest, shortAnswer } from "./assistant.ts";
import { mergeAssistantContext, readAssistantContext } from "./assistant-context.ts";
import { parseOfferings, readOfferings } from "../../packages/engine/src/offerings.ts";
import { catalogData } from "../data/catalog.ts";

const sample = JSON.parse(readFileSync(new URL("../data/sample_festival.json", import.meta.url), "utf8"));
const site = new Site(sample);
const family = { ...defaultProfile(), start_zone: "sample-zone", start_min: 960, duration_min: 240, budget: 500, companions_kids: true, companions_adults: 2, party_size: 4, youngest_child_age: 7, interests: ["عائلة"], cautious: false, prefer_mid_price: false };
const plan = buildRoute(site, family);
assert.ok(plan.stops.length >= 2, "the family gets a real route");

// ————— الموارد المتبقية: وقت وميزانية من حسابات المحرك، وتكلفة المجموعة كلها —————
{
  const left = remainingResources(site, family, plan, 960);
  const perPerson = plan.stops.reduce((sum, stop) => sum + stop.price, 0);
  assert.equal(left.plannedCostSar, perPerson * 4, "the plan is priced for the whole group");
  assert.equal(left.budgetLeftSar, Math.max(0, 500 - perPerson * 4));
  assert.equal(left.partyKnown, true);
  const busy = plan.stops.reduce((sum, stop) => sum + (stop.end - stop.start) + stop.walk_min, 0);
  assert.equal(left.freeMinutes, Math.max(0, 240 - busy - DEPARTURE_BUFFER_MIN), "free time leaves out stops, walking and the way out");
  assert.ok(left.freeMinutes <= left.minutesLeft);
  assert.equal(left.costIsEstimate, true, "catalog prices are planning estimates unless verified");
  const unknownParty = remainingResources(site, { ...family, party_size: undefined }, plan, 960);
  assert.equal(unknownParty.partyKnown, false, "an unknown group is priced per person, and says so");
  assert.match(resourcesLine(unknownParty), /محسوبة لشخص واحد/);
  // «مع عائلتي» with no number: two adults and no child counted is a planning assumption, said as a condition.
  const assumedFamily = remainingResources(site, { ...family, party_size: 2, youngest_child_age: null }, plan, 960);
  assert.equal(assumedFamily.partyKnown, false);
  assert.match(resourcesLine(assumedFamily), /محسوبة على شخصين/, "the remaining budget is a conditional estimate, not a confirmed total");
  assert.equal(remainingResources(site, { ...family, party_size: 2, companions_kids: false }, plan, 960).partyKnown, true, "two adults who said so are a known party");
  assert.equal(remainingResources(site, { ...family, budget: null }, plan, 960).budgetLeftSar, null, "no budget given: none invented");
  const noPlan = remainingResources(site, family, null, 960);
  assert.equal(noPlan.plannedCostSar, 0);
  assert.equal(noPlan.upcomingStops, 0);
}

// ————— الفرص: واحدة، على الطريق، بسبب من البيانات، ضمن الوقت والميزانية والعمر —————
{
  // مسار قصير يترك وقتًا وميزانية: الحلويات عليها ترند من المنظّم وما هي في المسار.
  const short = buildRoute(site, { ...family, duration_min: 240, must_include: ["sample-playground"], avoid: ["sample-sweets", "sample-mandi", "sample-coffee", "sample-food-trucks"] });
  const trimmed = { ...short, stops: short.stops.filter((stop) => site.activities.get(stop.act_id).type !== "food").slice(0, 2) };
  const analysis = findOpportunities(site, family, trimmed, 960);
  assert.ok(analysis.best, "free time, budget and a trending product on the route: one opportunity");
  const ids = [analysis.best.id, ...analysis.others.map((item) => item.id)];
  assert.ok(ids.includes("sample-sweets"), "the organizer's trending dessert stand is among the opportunities");
  const sweets = [analysis.best, ...analysis.others].find((item) => item.id === "sample-sweets");
  assert.equal(sweets.trending, true);
  assert.equal(sweets.offering?.name, "آيسكريم الزعفران", "the product inside the stand is named, not just the stand");
  assert.match(sweets.reasons.join(" "), /ترند/);
  assert.equal(sweets.groupCostSar, 20 * 4, "priced for the whole group");
  assert.ok(sweets.groupCostSar <= analysis.resources.budgetLeftSar, "never above what is left");
  assert.ok(!trimmed.stops.some((stop) => stop.act_id === analysis.best.id), "never something already in the route");
  const line = opportunityLine(analysis);
  assert.match(line, /تبي أضيفه لمسارك؟$/, "a question, not a change");
  assert.ok(line.includes(`«${analysis.best.name}»`));
  const facts = opportunityFacts(analysis);
  assert.equal(facts.فرصة_مقترحة_تحتاج_موافقة_الزائر.المعرف, analysis.best.id, "the stable id travels with the facts");
  assert.ok(facts.الموارد_المتبقية.المتبقي_من_الميزانية);

  // رفض الزائر يُحترم: ما يرجع أبدًا. والمعروض مرة ما يُلحّ به إلا إذا سأل.
  const declined = findOpportunities(site, family, trimmed, 960, { declined: new Set([analysis.best.id]) });
  assert.notEqual(declined.best?.id, analysis.best.id, "a refused suggestion is never offered again");
  assert.ok(![declined.best, ...declined.others].some((item) => item?.id === analysis.best.id));
  const offered = findOpportunities(site, family, trimmed, 960, { offered: new Set([analysis.best.id]) });
  assert.notEqual(offered.best?.id, analysis.best.id, "offered once: not pushed again");
  const asked = findOpportunities(site, family, trimmed, 960, { offered: new Set([analysis.best.id]), asked: true });
  assert.equal(asked.best?.id, analysis.best.id, "the visitor asked: it may come back");

  // لا ميزانية كافية، أو لا وقت: لا اقتراح. الاحتفاظ بالوقت والمال قد يكون الأفضل.
  const broke = findOpportunities(site, { ...family, budget: trimmed.stops.reduce((sum, stop) => sum + stop.price, 0) * 4 }, trimmed, 960);
  assert.ok([broke.best, ...broke.others].every((item) => !item || item.groupCostSar === 0), "no money left: only free things can be suggested");
  const full = findOpportunities(site, { ...family, duration_min: (trimmed.stops.at(-1).end - 960) + DEPARTURE_BUFFER_MIN }, trimmed, 960);
  assert.equal(full.best, null, "no free time: nothing is squeezed in, and the walk out is kept");
  assert.equal(findOpportunities(site, family, null, 960).best, null, "no route: nothing to build on");

  // العمر: نشاط مقيّد بعمر لا يُقترح استباقيًا وعمر الطفل غير معروف أو أصغر.
  const young = findOpportunities(site, { ...family, youngest_child_age: 3 }, trimmed, 960);
  for (const item of [young.best, ...young.others]) if (item) assert.ok((item.minAge ?? 0) <= 3, "nothing above the youngest child's age");
  const unknownAge = findOpportunities(site, { ...family, youngest_child_age: null }, trimmed, 960);
  for (const item of [unknownAge.best, ...unknownAge.others]) if (item) assert.equal(item.minAge, undefined, "age unknown: no age-limited activity is pushed");

  // بدون سبب من البيانات لا يوجد اقتراح: كتالوج بوليفارد لا ينشر منتجات ولا ترندات، فلا يُختلق شيء.
  const boulevard = new Site(catalogData);
  assert.ok([...boulevard.activities.values()].every((activity) => !activity.trending && !(activity.offerings?.length)), "the Boulevard catalog publishes no offerings; none are invented");
  const anyone = { ...defaultProfile(), duration_min: 180, budget: 300, party_size: 2, interests: [] };
  const bPlan = buildRoute(boulevard, anyone);
  const bOpp = findOpportunities(boulevard, anyone, bPlan, anyone.start_min);
  for (const item of [bOpp.best, ...bOpp.others]) if (item) { assert.equal(item.trending, false); assert.equal(item.offering, undefined); }

  // الوقت الفاضي وحده أضعف سبب: نص ساعة فاضية أو أكثر، شي قريب من المسار وما ياخذ أكثر من نص الباقي،
  // ومرة وحدة في الزيارة. وإذا سأل الزائر «وش أسوي بالوقت الباقي؟» فسؤاله هو السبب.
  const freeEnd = (plan) => anyone.start_min + anyone.duration_min - DEPARTURE_BUFFER_MIN - plan.stops.at(-1).end;
  let roomy = bPlan;
  while (roomy.stops.length > 2 && freeEnd(roomy) < 45) roomy = { ...roomy, stops: roomy.stops.slice(0, -1) };
  assert.ok(freeEnd(roomy) >= 45, "the test route leaves a real stretch free at the end");
  const quiet = findOpportunities(boulevard, anyone, roomy, anyone.start_min);
  assert.ok(quiet.best, "a real free stretch and money left: one thing that fits is offered");
  const spare = [quiet.best, ...quiet.others].filter((item) => item.kind === "free_time");
  for (const item of spare) {
    assert.ok(item.reasons.includes("يدخل في وقتكم الفاضي"), "the reason is the free time, not an invented attraction");
    assert.ok(item.extraWalkMin <= 8, "close to the route");
    assert.ok(item.groupCostSar === 0 || item.groupCostSar <= quiet.resources.budgetLeftSar / 2, "the money left is not spent just because it is there");
    assert.ok(item.startsAtMinute + item.durationMin <= anyone.start_min + anyone.duration_min - DEPARTURE_BUFFER_MIN, "the walk out is kept");
    assert.equal(item.trending, false);
  }
  assert.ok(!roomy.stops.some((stop) => stop.act_id === quiet.best.id));
  // مرة وحدة: بعد أي عرض سابق في الزيارة، ما يرجع يملأ الوقت من نفسه.
  const afterOffer = findOpportunities(boulevard, anyone, roomy, anyone.start_min, { offered: new Set(["anything-offered-before"]) });
  assert.ok(![afterOffer.best, ...afterOffer.others].some((item) => item?.kind === "free_time"), "offered something already in this visit: free time alone is not pushed again");
  // سأل الزائر: يرجع أفضل ما يدخل في الوقت حتى بعد عرض سابق.
  const askedIdeas = findOpportunities(boulevard, anyone, roomy, anyone.start_min, { offered: new Set(["anything-offered-before"]), asked: true });
  assert.ok(askedIdeas.best, "«وش أسوي بالوقت الباقي؟» with an hour free gets an answer");
  // اللي شاله الزائر أو رفضه ما يرجع، ولا يرجع له شبيهه بحجة الوقت الفاضي.
  if (quiet.best.kind === "free_time") {
    const type = boulevard.activities.get(quiet.best.id).type;
    const notBack = findOpportunities(boulevard, anyone, roomy, anyone.start_min, { declined: new Set([quiet.best.id]) });
    assert.ok(![notBack.best, ...notBack.others].some((item) => item?.id === quiet.best.id), "what was turned down is never offered again");
    assert.ok(![notBack.best, ...notBack.others].some((item) => item?.kind === "free_time" && boulevard.activities.get(item.id).type === type), "nor is its like, on free time alone");
    const askedAfterNo = findOpportunities(boulevard, anyone, roomy, anyone.start_min, { declined: new Set([quiet.best.id]), asked: true });
    assert.ok(![askedAfterNo.best, ...askedAfterNo.others].some((item) => item?.id === quiet.best.id), "even when the visitor asks for ideas");
  }
  // أقل من نص ساعة فاضية: تبقى فسحة للزائر وما يُقترح شي من نفسه.
  const tightProfile = { ...anyone, duration_min: (bPlan.stops.at(-1).end - anyone.start_min) + DEPARTURE_BUFFER_MIN + 20 };
  const small = findOpportunities(boulevard, tightProfile, bPlan, anyone.start_min);
  assert.ok(![small.best, ...small.others].some((item) => item?.kind === "free_time" && item.beforeStopName === null), "twenty free minutes at the end are left as breathing room");
}

// ————— نافذة الزيارة: «من 12 إلى 4» —————
{
  const evening = { from: 1020, to: 1440 };
  const said = parseSaidWindow("بجي مع عائلتي من الساعة 12 إلى 4، وميزانيتي 500 ريال");
  assert.deepEqual([said.fromHour, said.toHour], [12, 4]);
  const outside = resolveSaidWindow(said, evening, 1020);
  assert.equal(outside.fit, "outside", "12 to 4 is closed at an evening event, whichever half of the day");
  assert.equal(outside.durationMin, 240, "the same four hours are kept");
  assert.equal(outside.startMinute, 1020, "planned from the first open minute");
  assert.match(windowNote(outside, evening), /تفتح 5:00 م/, "and WANEES says so instead of inventing a schedule");
  const inside = resolveSaidWindow(parseSaidWindow("بنجي من 6 إلى 10 بالليل"), evening, 1020);
  assert.deepEqual([inside.startMinute, inside.endMinute, inside.fit], [1080, 1320, "inside"]);
  assert.equal(windowNote(inside, evening), "");
  assert.equal(resolveSaidWindow(parseSaidWindow("من 6 إلى 10"), evening, 1020).startMinute, 1080, "no «م» said: the reading inside the opening hours wins");
  assert.equal(resolveSaidWindow(parseSaidWindow("من ٦ ونص لين ٩"), evening, 1020).startMinute, 1110, "Arabic digits and «ونص»");
  const clipped = resolveSaidWindow(parseSaidWindow("from 4 to 8"), evening, 1020);
  assert.deepEqual([clipped.startMinute, clipped.endMinute, clipped.fit], [1020, 1200, "clipped"]);
  assert.equal(resolveSaidWindow(parseSaidWindow("من 6 إلى 10"), evening, 1200).startMinute, 1200, "already there: from now");
  for (const notATime of ["عيالي من 3 إلى 7 سنين", "شي من 50 إلى 100 ريال", "وش فيه من عروض", "أبي مسار"]) assert.equal(parseSaidWindow(notATime), null, notATime);
}

// ————— ساعات الزيارة لا تُقرأ كعمر أو عدد، وطلب «شي ممتع» ترشيح لا جدول —————
{
  const { understandMessage, applyUnderstanding, asksForRecommendation } = await import("./visitor-understanding.ts");
  const said = understandMessage("رتب لنا يومنا، معي زوجتي وولدي عمره 8 سنين، من 5 إلى 10 وميزانيتنا 600 ريال");
  assert.deepEqual(said.childAges, [8], "«من 5 إلى 10» is not two more children");
  assert.equal(said.budgetSar, 600);
  const prefs = applyUnderstanding(null, said).preferences;
  assert.equal(prefs.youngestChildAge, 8);
  assert.equal(prefs.partySize, 3, "a couple and one child");
  const hours = understandMessage("بجي من 12 إلى 4 وميزانيتي 500");
  assert.deepEqual([hours.childAges, hours.partySize, hours.budgetSar], [[], null, 500]);
  assert.equal(hours.wantsPlan, true, "arrival and departure hours are a planning request");
  for (const [text, expected] of [
    ["معي ولدي وأبي شي ممتع", true], ["وش تنصحني؟", true], ["أبي شي ممتع للعيال", true], ["عطني نشاط حلو", true],
    ["رتب لي يومي", false], ["أبي مسار للعائلة", false], ["أبي شي ممتع، عندنا ساعتين", false], ["أبي شي وميزانيتي 200 ريال", false], ["وين المطعم؟", false],
  ]) assert.equal(asksForRecommendation(text, understandMessage(text)), expected, text);
  assert.equal(asksForRecommendation("أبي شي ممتع", understandMessage("أبي شي ممتع"), true), false, "with visit hours it is a plan");
}

// ————— «خلها قبل المطعم»: نفس المسار بترتيب جديد —————
{
  const p = { ...family, duration_min: 300 };
  const route = buildRoute(site, { ...p, must_include: ["sample-mandi", "sample-playground", "sample-crafts-market"] });
  const ids = route.stops.map((stop) => stop.act_id);
  assert.ok(ids.includes("sample-mandi") && ids.includes("sample-playground"));
  for (const text of ["خلها قبل المطعم", "خل ملعب الأطفال قبل المطعم", "حط السوق بعد العشاء", "قدّم المطعم", "خل المطعم آخر شي", "move the playground before the restaurant"]) assert.equal(isMoveRequest(text), true, text);
  for (const text of ["وش فيه بعد العشاء؟", "آخر شي عندي وش؟", "أبي مطعم", "أضف الزرافات"]) assert.equal(isMoveRequest(text), false, text);
  const foodIndex = ids.indexOf("sample-mandi");
  const other = ids.find((id, index) => id !== "sample-mandi" && index > foodIndex) ?? ids.find((id) => id !== "sample-mandi");
  const byPronoun = parseMoveRequest("خلها قبل المطعم", site, route, 960, other);
  assert.deepEqual([byPronoun.moveId, byPronoun.anchorId, byPronoun.position], [other, "sample-mandi", "before"], "«ها» is the item on the screen; «المطعم» is the food stop");
  const byName = parseMoveRequest("خل ملعب الأطفال قبل المطعم", site, route, 960);
  assert.deepEqual([byName.moveId, byName.anchorId], ["sample-playground", "sample-mandi"]);
  assert.equal(parseMoveRequest("خلها قبل المطعم", site, route, 960).moveId, undefined, "nothing on the screen: the moved stop is asked for, not guessed");
  const moved = moveStop(site, p, route, 960, byPronoun.moveId, "sample-mandi", "before");
  if (moved.plan) {
    const after = moved.plan.stops.map((stop) => stop.act_id);
    assert.ok(after.indexOf(other) < after.indexOf("sample-mandi"), "the stop now comes before the restaurant");
    assert.deepEqual([...after].sort(), [...ids].sort(), "the same stops: nothing added, nothing dropped");
    assert.equal(moved.plan.total_cost, route.total_cost, "the cost is unchanged");
    for (let index = 1; index < moved.plan.stops.length; index += 1) assert.ok(moved.plan.stops[index].start >= moved.plan.stops[index - 1].end, "times are recomputed in order");
    assert.ok(moved.plan.stops.at(-1).end <= 960 + 300, "still inside the visit");
  } else assert.ok(["does_not_fit", "already_there"].includes(moved.reason));
  assert.equal(moveStop(site, p, route, 960, "sample-mandi", "sample-mandi", "before").reason, "same_stop");
  assert.equal(moveStop(site, p, route, 960, "nope", "sample-mandi", "before").reason, "not_upcoming");
  const first = ids[0];
  assert.equal(moveStop(site, p, route, 960, first, ids[1], "before").reason, "already_there");
  // محطة بدأت أو خلصت لا تتحرك.
  assert.equal(moveStop(site, p, route, route.stops[0].start + 1, first, ids.at(-1), "after").reason, "not_upcoming");
  // عرض بموعد ثابت لا يُفرض عليه ترتيب مستحيل: المسار يبقى كما هو.
  const withShow = buildRoute(site, { ...p, must_include: ["sample-light-show", "sample-crafts-market"] });
  if (withShow.stops.some((stop) => stop.act_id === "sample-light-show")) {
    const lastId = withShow.stops.at(-1).act_id;
    const firstId = withShow.stops[0].act_id;
    const result = moveStop(site, p, withShow, 960, "sample-light-show", firstId, "before");
    if (!result.plan) assert.ok(result.reason === "does_not_fit" || result.reason === "already_there");
    else assert.ok(result.plan.stops.every((stop) => stop.end <= 960 + 300));
    assert.ok(lastId);
  }
}

// ————— المقصد قبل الكلمات —————
{
  const route = buildRoute(site, { ...family, duration_min: 300, must_include: ["sample-mandi", "sample-playground"] });
  const expensive = impliedRequest("المطعم غالي", site, route, 960);
  assert.equal(expensive.need, "cheaper");
  assert.equal(expensive.message, "بدّل «مطعم المندي» بشي أرخص", "the complaint names the food stop in the route");
  assert.equal(impliedRequest("المطعم غالي", site, null, 960).message, "أبي مطعم أرخص", "no route: a search for a cheaper one");
  assert.equal(impliedRequest("عيالي طفشوا", site, route, 960).need, "livelier");
  assert.match(impliedRequest("عيالي طفشوا", site, route, 960).message, /حماسي وتفاعلي يناسب العيال/);
  assert.equal(impliedRequest("وين أقرب شي للعيال؟", site, route, 960).need, "nearby", "the nearest thing that suits them, not a named place");
  assert.equal(impliedRequest("وين أقرب دورة مياه؟", site, route, 960), null, "a named service keeps its own answer");
  assert.equal(impliedRequest("بعيد", site, null, 960).message, "أبي شي أقرب");
  assert.equal(impliedRequest("مره بعيد علينا", site, route, 960, "sample-playground").message, "بدّل «ملعب الأطفال» بشي أقرب", "«it» is the stop on the screen");
  for (const plain of ["بدّل المطعم بشي أرخص", "وين المطعم؟", "كم سعر المطعم؟", "أبي شي أرخص", "المطعم مو غالي", "أبي مسار للعائلة"]) assert.equal(impliedRequest(plain, site, route, 960), null, plain);
  assert.equal(isOpportunityRequest("وش أسوي بالوقت الباقي؟"), true);
  assert.equal(isOpportunityRequest("كم باقي من ميزانيتي؟"), true);
  assert.equal(isOpportunityRequest("فيه شي حلو بطريقنا؟"), true);
  assert.equal(isOpportunityRequest("وين المطعم؟"), false);
  assert.equal(shortAnswer("إيه أضفه"), "yes");
  assert.equal(shortAnswer("تمام"), "yes");
  assert.equal(shortAnswer("لا شكرًا"), "no");
  assert.equal(shortAnswer("مو لازم"), "no");
  assert.equal(shortAnswer("لا لا، أبي شي أرخص من كذا لو سمحت"), null, "a longer sentence is a new request, not an answer");
  assert.equal(shortAnswer("وش فيه عروض؟"), null);
  assert.equal(shortAnswer("تمام اعتمدها"), null, "approving the plan is not a yes to the suggestion");
}

// ————— ذاكرة الاقتراحات في سياق الزيارة —————
{
  const future = new Date(Date.now() + 60_000);
  const context = mergeAssistantContext(null, { declinedOpportunityIds: ["a", "a", "b"], offeredOpportunityIds: ["c"], lastOpportunityId: "c" });
  assert.deepEqual(context.declinedOpportunityIds, ["a", "b"]);
  assert.equal(context.lastOpportunityId, "c");
  const cleared = mergeAssistantContext(context, { lastOpportunityId: null });
  assert.equal(cleared.lastOpportunityId, undefined, "the question is closed");
  assert.deepEqual(cleared.declinedOpportunityIds, ["a", "b"], "the refusal stays");
  const read = readAssistantContext(JSON.parse(JSON.stringify(context)), future);
  assert.deepEqual(read.declinedOpportunityIds, ["a", "b"]);
  assert.deepEqual(readAssistantContext({ version: 1, lastSearchIds: [], lastLocationIds: [] }, future).declinedOpportunityIds, [], "contexts stored before V9.1 still read");
}

// ————— منتجات النشاط: مدقق واحد، وعلامة الترند لازم لها سند —————
{
  assert.deepEqual(parseOfferings(undefined), { ok: true, offerings: [] });
  const ok = parseOfferings([{ id: "ice", name: "آيسكريم", kind: "dessert", price: 15, trending: true, trend_note: "الأكثر طلبًا حسب المنظّم" }]);
  assert.equal(ok.ok, true);
  assert.equal(ok.offerings[0].trending, true);
  assert.equal(parseOfferings([{ id: "ice", name: "آيسكريم", kind: "dessert", trending: true }]).ok, false, "a trend claim must say what it rests on");
  assert.equal(parseOfferings([{ id: "x", name: "y", kind: "weapon" }]).ok, false);
  assert.equal(parseOfferings([{ id: "x", name: "y", kind: "dish", price: -1 }]).ok, false);
  assert.equal(parseOfferings("not a list").ok, false);
  assert.equal(parseOfferings(Array.from({ length: 13 }, (_, index) => ({ id: `o${index}`, name: "x", kind: "dish" }))).ok, false);
  assert.equal(parseOfferings([{ id: "a", name: "x", kind: "dish" }, { id: "a", name: "z", kind: "dish" }]).ok, false, "duplicate ids");
  assert.deepEqual(readOfferings([{ id: "a", name: "x", kind: "dish" }, { bad: true }, null]).map((item) => item.id), ["a"], "a stored row drops what would not pass");
  assert.deepEqual(readOfferings(null), []);
  for (const activity of sample.activities) assert.equal(parseOfferings(activity.offerings).ok, true, `${activity.id}: sample offerings are valid`);
}

console.log("V9.1 proactive intelligence tests passed");
