// Wanees V9.4 — Natural Voice & Intelligent Interactive Experience, on the running visitor server.
// Engine decisions only (no model key needed): the map and directions work with no plan and add nothing
// to one; a route is understood from the plan; the visitor's hours and budget are kept; the voice gets
// one short first-person line; and a suggestion is a scene of its own that leaves the draft untouched
// when refused and updates the same draft when accepted.
//   node scripts/v94-experience-smoke.mjs [baseUrl] [prototypeOffBaseUrl]
import assert from "node:assert/strict";

const baseUrl = process.argv[2] ?? process.env.WANEES_BASE_URL ?? "http://127.0.0.1:3100";
const offBaseUrl = process.argv[3] ?? process.env.WANEES_PROTOTYPE_OFF_BASE_URL ?? "";
const passed = [];
const check = (name) => passed.push(name);

async function visit(slug = "sample-festival", base = baseUrl, channel = "call") {
  const api = `${base}/api/v1/events/${slug}`;
  let started;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    started = await fetch(`${api}/session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ clientType: "web", locale: "ar-SA", entryPoint: "v94-smoke", preferences: { interests: [], optInPersist: false } }) });
    if (started.status !== 429) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(70, Math.max(5, Number(started.headers.get("retry-after")) || 65)) * 1000));
  }
  assert.equal(started.status, 201, `session: ${started.status}`);
  const cookie = started.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const headers = { "content-type": "application/json", cookie, origin: base };
  const said = [];
  const say = async (message, extra = {}) => {
    const response = await fetch(`${api}/assistant`, { method: "POST", headers, body: JSON.stringify({ message, channel, ...extra }) });
    const body = await response.json();
    assert.equal(response.status, 200, `«${message}»: ${JSON.stringify(body?.error ?? body).slice(0, 300)}`);
    said.push(body.data);
    return body.data;
  };
  const plan = async () => (await (await fetch(`${api}/itinerary`, { headers })).json()).data?.itinerary ?? null;
  const decline = async (itemId) => (await fetch(`${api}/assistant/opportunity`, { method: "POST", headers, body: JSON.stringify({ itemId, decision: "declined" }) })).status;
  return { say, plan, decline, said };
}
const ids = (itinerary) => (itinerary?.stops ?? []).map((stop) => stop.act_id);
const shape = (itinerary) => (itinerary?.stops ?? []).map((stop) => `${stop.act_id}@${stop.start}-${stop.end}`).join(",");
const words = (line) => line.replace(/[«»،.!؟?]/g, " ").trim().split(/\s+/).length;
// §2: WANEES speaks as itself. No reply describes «ونيس» doing something.
const THIRD_PERSON = /ونيس (?:ي|قام|عدّل|عدل|أضاف|اضاف|جهّز|جهز|حفظ|رتّب|رتب)/;
const allReplies = [];

// ————— §4: the map and directions stand on their own (no plan, and nothing added to one) —————
{
  const v = await visit("boulevard-world-demo");
  const map = await v.say("ورني الخريطة");
  assert.equal(map.intent, "location");
  assert.deepEqual(map.map, { view: "map", focusId: null }, "the app's own map is what opens");
  assert.equal(map.needsClarification, false, "no «build a plan first»");
  assert.equal(map.say, "هذي الخريطة.");
  assert.equal(await v.plan(), null, "opening the map builds nothing");
  check("الخريطة بدون جدول");

  const route = await v.say("أنا عند KSA1، دلني على أفريقيا");
  assert.equal(route.intent, "location");
  assert.equal(route.tool, "get_route");
  assert.ok(route.directions, "a real walking route");
  assert.match(route.directions.originName, /KSA 1/, "the origin is the gate the visitor named");
  assert.ok(route.directions.originId, "the map is told where to start drawing");
  assert.match(route.directions.targetName, /أفريقيا/);
  assert.ok(route.directions.totalWalkMin > 0, "real walking minutes from the route graph");
  assert.equal(route.say, "أبشر، هذا طريقك.");
  assert.equal(await v.plan(), null, "asking for directions adds nothing to a plan");
  assert.equal(route.itinerary, null);
  assert.equal(route.proposal, null);
  check("«أنا عند KSA1، دلني على أفريقيا» → بداية ونهاية وطريق، بدون جدول");

  // Said as people pronounce it, and the other way round.
  const spoken = await v.say("انا عند كي اس اي ون ودني لمنطقة أفريقيا");
  assert.equal(spoken.directions?.originId, route.directions.originId, "«كي اس اي ون» is the same gate");
  const zone = await v.say("ورني منطقة أفريقيا على الخريطة");
  assert.equal(zone.map?.view, "map");
  assert.equal(zone.map?.focusId, route.directions.targetId, "the map opens on the place named");
  // With no plan, «the next stop» has nothing to point at: said plainly, and nothing is invented.
  const none = await v.say("اعرض لي الطريق من محطة لمحطة");
  assert.equal(none.directions, null);
  assert.match(none.say, /ما عندك جدول/);
  assert.equal(await v.plan(), null);
  check("النطق والاختصارات، وتحديد منطقة على الخريطة، وبدون تخمين حين لا يوجد جدول");
  allReplies.push(...v.said);
}

// ————— §6 + §5: the visitor's hours and budget are kept; the route is understood from the plan —————
let builtForWindow = null;
{
  const v = await visit();
  const built = await v.say("بجي مع عائلتي من الساعة 12 إلى 4، وميزانيتي 500 ريال");
  assert.equal(built.intent, "build");
  const stops = built.itinerary.stops;
  assert.ok(stops.length >= 3, "a real plan, despite the published shows starting later");
  assert.ok(stops[0].start >= 12 * 60 && stops.at(-1).end <= 16 * 60, `inside 12–4: ${stops[0].start}–${stops.at(-1).end}`);
  assert.ok(built.resources.plannedCostSar <= 500, `inside the budget: ${built.resources.plannedCostSar}`);
  assert.equal(built.resources.budgetSar, 500);
  assert.doesNotMatch(built.message, /الفعالية تفتح|تفتح .* وتقفل/, "the visit time is never moved to suit the data");
  // §3 + §8 scene 1: one short line; the plan is on the screen, not in the voice.
  assert.equal(built.say, "جهزت لك الجدول، تقدر تطلع عليه.");
  for (const stop of stops) assert.ok(!built.say.includes(stop.name), "the spoken line does not read the plan out");
  assert.equal(built.plan.changedBy, "engine", "a draft the engine built: it waits for the visitor's approval");
  builtForWindow = built;
  check("«من 12 إلى 4 وميزانيتي 500» → جدول داخل الوقت والميزانية، والرد الصوتي جملة واحدة");

  // Earlier constraints stay binding across edits (V9.2), and the confirmation is a few words.
  const removed = await v.say("شيل آخر محطة");
  assert.equal(removed.intent, "remove", "«شيل آخر محطة» removes; «محطة» is not «حطها»");
  assert.equal(removed.say, "تم، شلتها.");
  const after = await v.plan();
  assert.equal(after.stops.length, stops.length - 1);
  assert.ok(!ids(after).includes(stops.at(-1).act_id));
  assert.ok(after.stops[0].start >= 12 * 60 && after.stops.at(-1).end <= 16 * 60, "still inside 12–4 after the edit");
  check("القيود السابقة باقية بعد التعديل، والتأكيد كلمات قليلة");

  // §5: «من محطة لمحطة» needs no «which two?».
  const leg = await v.say("اعرض لي الطريق من محطة لمحطة");
  assert.equal(leg.intent, "location");
  assert.equal(leg.needsClarification, false, "no question back");
  assert.ok(leg.directions?.originId, "a stop-to-stop leg has an origin");
  assert.ok(ids(after).includes(leg.directions.targetId), "the destination is a stop of the plan");
  assert.equal(leg.say, "أبشر، هذا طريقك.");
  const next = await v.say("دلني على المحطة الجاية");
  assert.ok(ids(after).includes(next.directions?.targetId));
  const tour = await v.say("ورني المسار كامل على الخريطة");
  assert.deepEqual(tour.map, { view: "tour", focusId: null }, "every stop on the map, in order");
  assert.deepEqual(tour.sources.map((source) => source.id), ids(after), "in visiting order");
  const between = await v.say(`ورني الطريق من ${after.stops[0].name} إلى ${after.stops[2].name}`);
  assert.equal(between.directions?.targetId, after.stops[2].act_id, "two named stops: the route between them");
  assert.equal(shape(await v.plan()), shape(after), "looking at routes changed nothing in the plan");
  check("الطريق بين محطات الجدول بدون سؤال إضافي، والمسار كامل على الخريطة");
  allReplies.push(...v.said);
}

// ————— §8: the scenes — draft, suggestion alone, refusal keeps the very same draft —————
{
  const v = await visit();
  const built = await v.say("أنا وخويي نبي جولة ثلاث ساعات، نحب الأكل والعروض");
  assert.equal(built.say, "جهزت لك الجدول، تقدر تطلع عليه.");
  const offer = built.opportunity;
  assert.ok(offer?.id, "this plan leaves real room for one suggestion");
  // The suggestion has its own line, for its own scene; the draft's line does not mention it.
  assert.ok(built.offerSay && built.offerSay.length <= 110, `one line: ${built.offerSay}`);
  assert.match(built.offerSay, /^ترا يمدي نضيف لكم .*(?:الوقت يسمح|الميزانية باقي منها).* أضيفه؟$/, "the suggestion itself, with why it is possible");
  assert.ok(!built.say.includes(offer.name) && !built.say.includes(offer.opportunity?.offering?.name ?? "\u0000"));
  assert.ok(!ids(built.itinerary).includes(offer.id), "offered, never added by itself");
  const draft = shape(await v.plan());

  const refused = await v.say("لا");
  assert.equal(refused.say, "أبشر، نخليه مثل ما هو.");
  assert.equal(refused.itinerary, null, "nothing is rebuilt");
  assert.equal(shape(await v.plan()), draft, "the very same draft: same stops, same times");
  const again = await v.say("وش أسوي بالوقت الباقي؟");
  assert.notEqual(again.opportunity?.id, offer.id, "a refused suggestion is not repeated");
  assert.equal(shape(await v.plan()), draft);
  check("الرفض: نفس الجدول بدون إعادة توليد، والاقتراح لا يتكرر");
  allReplies.push(...v.said);
}
{
  // Refused from the card's button (the call's decline_suggestion tool uses the same endpoint).
  const v = await visit();
  const built = await v.say("أنا وخويي نبي جولة ثلاث ساعات، نحب الأكل والعروض");
  const draft = shape(await v.plan());
  assert.equal(await v.decline(built.opportunity.id), 200);
  assert.equal(shape(await v.plan()), draft, "the button changes nothing in the draft either");
  const again = await v.say("وش أسوي بالوقت الباقي؟");
  assert.notEqual(again.opportunity?.id, built.opportunity.id);
  check("الرفض باللمس: نفس النتيجة");
}

// ————— §8 scene 3: accepted — the same draft, with that one stop added and recalculated —————
{
  const v = await visit();
  const built = await v.say("أنا وخويي نبي جولة ثلاث ساعات، نحب الأكل والعروض");
  const offer = built.opportunity;
  const before = ids(built.itinerary);
  const accepted = await v.say("إيه أضفها");
  assert.equal(accepted.intent, "add");
  assert.equal(accepted.say, "تم، أضفتها.");
  assert.equal(accepted.plan.changedBy, "visitor_command", "the visitor's own decision: the draft keeps its approval state");
  const now = ids(accepted.itinerary);
  assert.ok(now.includes(offer.id), "the suggestion is in the plan");
  assert.deepEqual(now.filter((id) => id !== offer.id), before, "the same draft: every earlier stop is still there, in order");
  assert.ok(accepted.resources.plannedCostSar >= built.resources.plannedCostSar, "time and budget are recalculated");
  assert.equal(accepted.opportunity, null, "no second suggestion on top of the answer");
  check("الموافقة: نفس الجدول محدّثًا بالمحطة المضافة");

  // §7 + §3: short answers for everything else too.
  const shows = await v.say("وش فيه عروض؟");
  assert.ok(shows.sources.length > 1);
  assert.ok(["حطيت لك أفضل الخيارات.", "هذي العروض الجاية."].includes(shows.say), shows.say);
  const one = await v.say("دلني على العجلة الدوارة");
  assert.equal(one.say, "أبشر، هذا طريقك.");
  assert.ok(!ids(await v.plan()).includes("sample-ferris"), "directions never add the place to the plan");
  check("ردود قصيرة للترشيحات والتوجيه، والتوجيه لا يضيف للجدول");
  allReplies.push(...v.said);
}

// ————— §2 + §3 across everything said above —————
{
  for (const reply of allReplies) {
    assert.doesNotMatch(`${reply.say} ${reply.message}`, THIRD_PERSON, `first person: ${reply.say}`);
    assert.ok(typeof reply.say === "string" && reply.say.length > 0, "every reply has a spoken line");
  }
  const confirmations = allReplies.filter((reply) => ["build", "add", "remove"].includes(reply.intent) && reply.itinerary);
  assert.ok(confirmations.length >= 4);
  for (const reply of confirmations) assert.ok(words(reply.say) <= 7, `a confirmation is a few words: «${reply.say}»`);
  check("صيغة المتكلم في كل الردود، والتأكيدات كلمات قليلة");
}

// ————— Prototype mode off: the published hours stay the truth; the map and routes still work —————
if (offBaseUrl) {
  const v = await visit("sample-festival", offBaseUrl);
  const built = await v.say("بجي مع عائلتي من الساعة 12 إلى 4، وميزانيتي 500 ريال");
  const stops = built.itinerary.stops;
  assert.ok(stops[0].start >= 16 * 60, "outside prototype mode nothing is simulated: the plan is inside the published hours");
  assert.match(built.message, /الفعالية تفتح/, "and the visitor is told so, honestly");
  assert.deepEqual(builtForWindow.itinerary.stops.length > 0, true);
  const map = await v.say("ورني المسار كامل على الخريطة");
  assert.equal(map.map?.view, "tour", "the independent map is not a prototype feature");
  check("وضع النموذج الأولي مطفأ: الوقت المنشور هو المرجع، والخريطة تشتغل");
}

console.log(`v94 experience smoke: ${passed.length} checks passed`);
for (const name of passed) console.log(`  ✓ ${name}`);
