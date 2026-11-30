// Wanees V9.4 — Natural Voice & Intelligent Interactive Experience: the logic behind it, with no server.
// The map and the route are understood from the sentence and the plan; the visitor's own hours are kept
// when the published ones do not cover them (prototype mode only); the voice gets one short line; the way
// WANEES refers to itself follows the chosen voice; and the suggestion scene is a screen of its own.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Site, defaultProfile } from "../engine/site.ts";
import { buildRoute } from "../engine/route.ts";
import { currentAndNextStop, parseNavigation } from "./navigation-intent.ts";
import { norm, placeMentions } from "./compare.ts";
import { parseSaidWindow, resolveSaidWindow, windowNote } from "./visit-window.ts";
import { scheduleForVisit } from "./prototype-mode.ts";
import { findOpportunities, opportunitySay } from "./opportunities.ts";
import { voicePersona, personaInstructions } from "./agent-persona.ts";
import { describeScreen, resolveScreenItem, screenInTransit } from "./screen-state.ts";

const sample = JSON.parse(readFileSync(new URL("../data/sample_festival.json", import.meta.url), "utf8"));
// Two gates, as a published venue map has them (a label, the way people say it, and the zone it opens on).
const catalog = {
  ...sample,
  locations: [
    { id: "gate-ksa-1", label: "بوابة KSA 1 (الرئيسية)", type: "ENTRANCE", zone: "sample-zone", aliases: ["KSA1", "KSA 1", "البوابة الرئيسية"], x: 0, y: 0 },
    { id: "gate-ksa-2", label: "بوابة KSA 2", type: "ENTRANCE", zone: "sample-food", aliases: ["KSA2", "KSA 2"], x: 0, y: 0 },
    { id: "wc-1", label: "دورات المياه", type: "RESTROOM", zone: "sample-zone", x: 0, y: 0 },
  ],
};
const site = new Site(catalog);
const profile = { ...defaultProfile(), companions_kids: true, party_size: 3, budget: 400 };
const plan = buildRoute(site, profile);
assert.ok(plan.stops.length >= 3, "a plan to navigate");
const at = (index) => plan.stops[index];
const nav = (text, context = {}) => parseNavigation(text, site, { plan: null, nowMin: profile.start_min, ...context });

// ————— 4: الخرائط والتوجيه المستقل — بدون جدول، وبنقطتي انطلاق ووصول —————
{
  // Names, abbreviations and the way they are pronounced all mean the same gate.
  assert.equal(norm("KSA1").trim(), "ksa 1");
  assert.equal(norm("كي اس اي ون").trim(), "ksa 1");
  for (const said of ["أنا عند KSA1", "أنا عند KSA 1", "انا عند كي اس اي ون", "واقف عند البوابة الرئيسية"]) {
    assert.deepEqual(placeMentions(said, site).map((hit) => hit.id), ["gate-ksa-1"], `«${said}» is the main gate`);
  }
  assert.deepEqual(placeMentions("وين دورات المياه؟", site), [], "a service point is not a gate (the location search answers it)");

  const route = nav("أنا عند KSA1، دلني على ركن العائلة");
  assert.equal(route.kind, "route");
  assert.deepEqual([route.from.id, route.to.id], ["gate-ksa-1", "sample-family"], "origin and destination, as said");
  assert.equal(route.fromStop, undefined, "a named origin is not a stop of a plan");
  // Said the other way round, and with «من … إلى …».
  assert.deepEqual((({ from, to }) => [from.id, to.id])(nav("دلني على سوق الحرف من بوابة KSA 2")), ["gate-ksa-2", "sample-crafts"]);
  assert.deepEqual((({ from, to }) => [from.id, to.id])(nav("ابي الطريق من ساحة المطاعم إلى المسرح المفتوح")), ["sample-food", "sample-stage"]);
  assert.deepEqual((({ from, to }) => [from.id, to.id])(nav("ورني الطريق بين ركن العائلة وسوق الحرف")), ["sample-family", "sample-crafts"]);
  // One place: the visitor's own position is the origin (null here; the route uses what the app knows).
  const single = nav("دلني على العجلة الدوارة");
  assert.equal(single.kind, "route");
  assert.equal(single.from, null);
  assert.equal(single.to.id, "sample-ferris");
  // The map by itself, and on a place: no plan is asked for.
  assert.deepEqual(nav("ورني الخريطة"), { kind: "map", focus: null });
  assert.equal(nav("افتح الخريطة على ساحة المطاعم").focus.id, "sample-food");
  // Sentences about something else are left to the rest of the assistant.
  for (const other of ["وش فيه عروض الليلة؟", "أضف العجلة الدوارة لمساري", "كم سعر ورشة الفخار؟", "رتب لنا جدول من 6 إلى 10"]) {
    assert.equal(nav(other), null, `«${other}» is not a map request`);
  }
}

// ————— 5: فهم الجدول والمسار والسياق — بدون «أي محطتين تقصد؟» —————
{
  const during = at(1).start + 1;
  assert.deepEqual((({ current, next }) => [current.act_id, next.act_id])(currentAndNextStop(plan, during)), [at(1).act_id, at(2).act_id]);
  // Before the visit starts the first stop is the next one, not one «under way».
  assert.deepEqual((({ current, next }) => [current, next.act_id])(currentAndNextStop(plan, at(0).start)), [null, at(0).act_id]);
  const leg = nav("اعرض لي الطريق من محطة لمحطة", { plan, nowMin: during });
  assert.equal(leg.kind, "route");
  assert.deepEqual([leg.from.id, leg.to.id, leg.fromStop], [at(1).act_id, at(2).act_id, true], "the stop under way and the next one");
  assert.equal(nav("دلني على المحطة الجاية", { plan, nowMin: during }).to.id, at(2).act_id);
  // Before the visit begins there is no stop under way: «من محطة لمحطة» is the plan's first leg, and
  // «المحطة الجاية» is the first stop, from wherever the visitor is.
  const firstLeg = nav("اعرض لي الطريق من محطة لمحطة", { plan, nowMin: at(0).start });
  assert.deepEqual([firstLeg.from.id, firstLeg.to.id, firstLeg.fromStop], [at(0).act_id, at(1).act_id, true]);
  const toFirst = nav("دلني على المحطة الجاية", { plan, nowMin: at(0).start });
  assert.deepEqual([toFirst.from, toFirst.to.id], [null, at(0).act_id]);
  assert.deepEqual(nav("ورني المسار كامل على الخريطة", { plan, nowMin: during }), { kind: "tour" });
  // Two named stops of the plan: the route between them.
  const between = nav(`الطريق من ${at(0).name} إلى ${at(2).name}`, { plan, nowMin: during });
  assert.deepEqual([between.from.id, between.to.id], [at(0).act_id, at(2).act_id]);
  // The same words with no plan yet: said plainly, never a guess.
  assert.deepEqual(nav("اعرض لي الطريق من محطة لمحطة"), { kind: "no_plan" });
  assert.deepEqual(nav("ورني المسار كامل"), { kind: "no_plan" });
}

// ————— 6: الالتزام الصارم بوقت الزائر — من 12 إلى 4 حتى لو البيانات تبدأ بعدها —————
{
  const opening = { from: 16 * 60, to: 23 * 60 };
  const said = parseSaidWindow("بجي من الساعة 12 إلى 4، وميزانيتي 500 ريال");
  assert.ok(said, "the window is understood");
  // Prototype mode: the visitor's hours are kept, and the missing schedule is completed around them.
  const kept = resolveSaidWindow(said, opening, 18 * 60, true);
  assert.deepEqual([kept.startMinute, kept.endMinute, kept.fit], [12 * 60, 16 * 60, "simulated"]);
  assert.equal(windowNote(kept, opening), "", "nothing is said about changing the visit time");
  // Outside prototype mode the published hours stay the truth (V9.1 behaviour).
  const strict = resolveSaidWindow(said, opening, 18 * 60, false);
  assert.notEqual(strict.fit, "simulated");
  // Hours inside the opening are never touched, in either mode.
  const evening = resolveSaidWindow(parseSaidWindow("من الساعة 6 إلى 10 بالليل"), opening, 18 * 60, true);
  assert.deepEqual([evening.startMinute, evening.endMinute, evening.fit], [18 * 60, 22 * 60, "inside"]);

  const shifted = new Site(scheduleForVisit(catalog, 12 * 60, true));
  assert.deepEqual(shifted.cfg.opening, { from: 12 * 60, to: 19 * 60 }, "the day is moved to where the visit starts, not shortened");
  const first = shifted.activities.get(sample.activities[0].id);
  assert.equal(first.schedule.from, sample.activities[0].schedule.from - 4 * 60);
  assert.equal(first.simulated?.schedule, true, "the completed schedule is marked as simulated");
  assert.equal(first.price, sample.activities[0].price, "a known price is never changed");
  assert.equal(first.duration_min, sample.activities[0].duration_min, "nor a known duration");
  // The plan is inside 12–4 and inside the budget.
  const visitor = { ...defaultProfile(), companions_kids: true, party_size: 4, budget: 500, start_min: 12 * 60, duration_min: 4 * 60 };
  const built = buildRoute(shifted, visitor);
  assert.ok(built.stops.length >= 2, "a real plan for those hours");
  assert.ok(built.stops[0].start >= 12 * 60 && built.stops.at(-1).end <= 16 * 60, `inside 12–4: ${built.stops[0].start}–${built.stops.at(-1).end}`);
  assert.ok(built.total_cost * 4 <= 500, "inside the budget for the whole party");
  // Not in prototype mode, a visit inside the opening, or no start said: the catalog is returned untouched.
  assert.equal(scheduleForVisit(catalog, 12 * 60, false), catalog);
  assert.equal(scheduleForVisit(catalog, 18 * 60, true), catalog);
  assert.equal(scheduleForVisit(catalog, null, true), catalog);
}

// ————— 7 و 8: جملة الاقتراح قصيرة وتسويقية، ومبنية على فرصة حقيقية فقط —————
{
  const analysis = findOpportunities(site, profile, plan, { nowMin: profile.start_min, fromZone: profile.start_zone, budgetLeftSar: 300, declined: [], visited: [], asked: true });
  const line = opportunitySay(analysis);
  if (analysis.best) {
    assert.ok(line.length <= 110, `one line: ${line}`);
    assert.match(line, /إذا حابين أضيف لكم /, "the suggestion itself, never an announcement about the screen");
    assert.match(line, /^ترا باقي (?:وقت كافي|من ميزانيتكم)/, "with why it is possible now");
    assert.match(line, /؟$/, "it ends by asking, never by adding");
    assert.doesNotMatch(line, /ونيس/, "first person: WANEES does not talk about WANEES");
    assert.ok(line.includes(analysis.best.offering?.name ?? analysis.best.name), "it names the thing itself");
  }
  assert.equal(opportunitySay({ ...analysis, best: null }), "", "no real opportunity, no suggestion scene");
}

// ————— 1: الشخصية تتبع الصوت المختار —————
{
  assert.equal(voicePersona("marin"), "female");
  for (const voice of ["cedar", "ash", "verse", "echo"]) assert.equal(voicePersona(voice), "male", voice);
  const she = personaInstructions("call", true, "female");
  const he = personaInstructions("call", true, "male");
  assert.ok(she.includes("صوتك أنثوي") && !she.includes("صوتك رجولي"));
  assert.ok(he.includes("صوتك رجولي") && !he.includes("صوتك أنثوي"));
  // Everything else in the prompt is the same for both: only the self-reference line differs.
  assert.equal(she.replace(/- أنت رفيق سعودي ذكي[^\n]*/, ""), he.replace(/- أنت رفيق سعودي ذكي[^\n]*/, ""));
  assert.equal(she.includes("{{"), false);
}

// ————— الاقتراح بطاقة صغيرة مع الجدول نفسه (الجدول يبقى ظاهرًا)، والنموذج يعرف معرّفها —————
{
  const planState = { state: "awaiting_approval", stops: 4, nextId: "a", nextName: "أ" };
  const screen = { view: "plan", plan: planState, items: [{ id: "a", name: "أ", note: "12:00 م" }], summary: "4 محطات، 12:00 م – 3:20 م، 180 ريال، باقي 320 ريال", opportunity: { id: "sample-sweets", name: "حلويات البلد", note: "عليه ترند: آيسكريم الزعفران" } };
  const text = describeScreen(screen);
  assert.match(text, /المعروض الآن: الجدول/);
  assert.match(text, /1\. \[a\] «أ»/, "the plan is still on the screen");
  assert.match(text, /فرصة مقترحة ظاهرة ببطاقتها وزر الإضافة: \[sample-sweets\] «حلويات البلد»/);
  assert.match(text, /ملخص الجدول الظاهر: 4 محطات/);
  assert.match(text, /بانتظار اعتماد الزائر/);
  assert.equal(screenInTransit(screen), false);
  assert.equal(resolveScreenItem(screen, "sample-sweets")?.id, "sample-sweets");
}
// ————— لا استئذان: الرغبة طلب، ولا وصف للشاشة بالصوت —————
{
  const call = personaInstructions("call", true);
  const top = call.indexOf("# أهم القواعد");
  assert.ok(top > 0 && top < 1200, "the priority rules come first, right after the identity");
  for (const line of ["«زوجتي ودها مسرحية» = ابحث عن المسرحيات واعرضها الآن.", "لا تقل «إذا تبي أبحث لك»", "ولا تصف ما يحدث على الشاشة", "إذا حابين أضيف لكم"]) assert.ok(call.includes(line), line);
  assert.ok(!call.includes("ببطاقة مستقلة") && !call.includes("يختفي مؤقتًا"), "the separate-scene wording is gone");
  assert.ok(call.length < 26500, `the call prompt is shorter than V9.4's 30k: ${call.length}`);
  const { REALTIME_TOOLS } = await import("./realtime-session.ts");
  assert.match(REALTIME_TOOLS[0].description, /بدون استئذان لأي رغبة/);
  const { speakEvents } = await import("./realtime-call.ts");
  const said = speakEvents("ترا باقي وقت كافي، إذا حابين أضيف لكم عصير قصب؟");
  assert.equal(said.length, 1, "no description of the screen is sent with it");
  assert.ok(said[0].response.instructions.includes("«ترا باقي وقت كافي، إذا حابين أضيف لكم عصير قصب؟»"));
  assert.equal(said[0].response.tool_choice, "none");
}

// ————— 5: «شيل أول محطة» حذف للمحطة الأولى، وليست «حطها» (كلمة «محطة» كانت تُقرأ إضافة بدون نموذج التصنيف) —————
{
  const { decide } = await import("./assistant.ts");
  const savedKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const context = { lastSuggestedActivityId: "sample-sweets", lastSearchIds: ["sample-sweets"], lastIntent: "build" };
  const before = at(0).start - 1;
  for (const said of ["شيل أول محطة", "احذف المحطة الأولى"]) {
    const decision = await decide(said, site, plan, profile, before, context);
    assert.deepEqual([decision.intent, decision.targetId], ["remove", at(0).act_id], `«${said}» removes the first stop`);
  }
  assert.equal((await decide("شيل آخر محطة", site, plan, profile, before, context)).targetId, plan.stops.at(-1).act_id);
  for (const said of ["حطها بمساري", "ضيفها", "وأضف العجلة الدوارة"]) assert.equal((await decide(said, site, plan, profile, before, context)).intent, "add", `«${said}» still adds`);
  if (savedKey !== undefined) process.env.OPENAI_API_KEY = savedKey;
}

console.log("v94: ok");
