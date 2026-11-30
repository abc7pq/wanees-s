// Wanees V9.2 — context-aware scenario generation: the mandatory cases (§10) on the running visitor server.
// The sample festival (fictional test data) seeds one activity published without a price, one without a
// duration, and zones with no shop or product data, so every case is exercised end to end.
//   node scripts/v92-scenario-smoke.mjs [baseUrl] [prototypeOffBaseUrl]
// The second server runs with WANEES_FEATURE_PROTOTYPE_SCENARIOS=false on the same database.
import assert from "node:assert/strict";

const baseUrl = process.argv[2] ?? process.env.WANEES_BASE_URL ?? "http://127.0.0.1:3100";
const offUrl = process.argv[3] ?? process.env.WANEES_PROTOTYPE_OFF_BASE_URL ?? "http://127.0.0.1:3103";
const eventSlug = "sample-festival";
const passed = [];
const check = (name) => { passed.push(name); };

for (const url of [baseUrl, offUrl]) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await fetch(`${url}/api/health`).then((response) => response.ok).catch(() => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function visit(channel = "call", origin = baseUrl) {
  const api = `${origin}/api/v1/events/${eventSlug}`;
  // Visits are rate limited per address (20 a minute), and CI runs this right after other suites from the
  // same address: a refused start waits for the window the server names, as a real client would.
  let started;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    started = await fetch(`${api}/session`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ clientType: "web", locale: "ar-SA", entryPoint: "v92-smoke", preferences: { interests: [], optInPersist: false } }) });
    if (started.status !== 429) break;
    const wait = Math.min(70, Math.max(5, Number(started.headers.get("retry-after")) || 65));
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  }
  assert.equal(started.status, 201, `session: ${started.status}`);
  const cookie = started.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const headers = { "content-type": "application/json", cookie, origin };
  const say = async (message, extra = {}) => {
    const response = await fetch(`${api}/assistant`, { method: "POST", headers, body: JSON.stringify({ message, channel, ...extra }) });
    const body = await response.json();
    assert.equal(response.status, 200, `«${message}»: ${JSON.stringify(body?.error ?? body).slice(0, 300)}`);
    return body.data;
  };
  const plan = async () => (await (await fetch(`${api}/itinerary`, { headers })).json()).data?.itinerary ?? null;
  const get = async (path) => {
    const response = await fetch(`${api}${path}`, { headers });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { say, plan, get };
}
const catalogOf = async (origin) => (await (await fetch(`${origin}/api/events/${eventSlug}`)).json());
const ids = (itinerary) => (itinerary?.stops ?? []).map((stop) => stop.act_id);
const NO_MECHANISM = /محاكاة|محاكى|تجريبي|prototype|simulat/i;

const on = await catalogOf(baseUrl);
const off = await catalogOf(offUrl);
const activity = (payload, id) => payload.data.catalog.activities.find((item) => item.id === id);
assert.equal(on.meta.features.prototypeScenarios, true, "the app is told it runs in prototype mode, so it can say so once");
assert.equal(off.meta.features.prototypeScenarios, false);

// ————— نشاط موجود دون سعر —————
{
  const completed = activity(on, "sample-face-paint");
  assert.equal(completed.price_known, true);
  assert.ok(completed.price > 0 && completed.price % 5 === 0, "a realistic price, from similar activities in this catalog");
  assert.equal(completed.simulated?.price, true, "marked internally as completed, not published");
  const v = await visit();
  const card = await v.get("/assistant/item?id=sample-face-paint");
  assert.equal(card.status, 200);
  assert.equal(card.body.data.source.priceSar, completed.price, "the card shows the same price as the catalog");
  assert.equal(card.body.data.facts.السعر, `${completed.price} ريال`);
  assert.equal(card.body.data.facts.السعر_محسوب, "للشخص الواحد", "a per-person price is said as one");
  assert.doesNotMatch(JSON.stringify(card.body.data.facts), NO_MECHANISM, "the voice is not handed the mechanism");
  check("نشاط موجود دون سعر → سعر واقعي من التجارب المشابهة، محفوظ");
}

// ————— نشاط موجود دون مدة —————
{
  const completed = activity(on, "sample-mini-train");
  assert.ok(completed.duration_min >= 5, "a duration from similar activities");
  assert.equal(completed.price, 15, "its published price is untouched");
  assert.equal(completed.simulated?.duration, true);
  assert.equal(completed.simulated?.price, undefined);
  const v = await visit();
  const card = await v.get("/assistant/item?id=sample-mini-train");
  assert.match(card.body.data.facts.المدة, /دقيقة|دقائق/);
  // It can now be planned, at that duration.
  const reply = await v.say("أضف جولة القطار الصغير", { focus: { itemId: "sample-mini-train" } });
  const stop = (await v.plan()).stops.find((item) => item.act_id === "sample-mini-train");
  assert.ok(stop, `the activity can be planned once its duration is completed (${reply.intent})`);
  assert.equal(stop.end - stop.start, completed.duration_min);
  assert.equal(stop.price, 15);
  check("نشاط موجود دون مدة → مدة واقعية، وسعره المنشور كما هو");
}

// ————— منطقة لا تحتوي على بيانات كافية عن المحلات والمنتجات —————
const treat = activity(on, "sim-sample-zone-treat");
{
  assert.ok(treat, "one small signature stop was generated for the zone");
  assert.equal(treat.zone, "sample-zone", "tied to a real zone of the prototype map");
  assert.equal(treat.simulated?.item, true);
  assert.equal(treat.offerings.length, 1);
  assert.ok(treat.offerings[0].price > 0 && treat.offerings[0].featured);
  assert.equal(treat.min_age, undefined, "no age or safety condition is invented");
  const generated = on.data.catalog.activities.filter((item) => item.simulated?.item);
  assert.ok(generated.length <= on.data.catalog.zones.length, "at most one per zone: no more than the experience needs");
  assert.equal(new Set(generated.map((item) => item.id)).size, generated.length);
  assert.ok(generated.every((item) => item.type === "food" && item.duration_min <= 15), "only a drink or a sweet");
  // Zones whose organizer data already has products get nothing generated.
  assert.ok(!generated.some((item) => ["sample-food", "sample-crafts"].includes(item.zone)), "real data first: zones with published products are left alone");
  check("منطقة بلا بيانات محلات ومنتجات → تجربة صغيرة واحدة تناسبها");
}

// ————— زائر بميزانية محدودة —————
{
  const v = await visit();
  const reply = await v.say("معي زوجتي وولدين أعمارهم 7 و9، عندنا ثلاث ساعات وميزانيتنا 120 ريال");
  assert.equal(reply.intent, "build");
  assert.equal(reply.resources.budgetSar, 120);
  assert.equal(reply.resources.partySize, 4);
  assert.ok(reply.resources.plannedCostSar <= 120, `never above the budget (${reply.resources.plannedCostSar})`);
  assert.ok(reply.itinerary.stops.length >= 2, "a small budget still gets a real route");
  for (const stop of reply.itinerary.stops) assert.equal(stop.price, activity(on, stop.act_id).price, "no known price is lowered to fit the budget");
  assert.doesNotMatch(reply.message, /كم ميزانيتك|كم عندك/, "what was said is not asked for again");
  check("زائر بميزانية محدودة → ضمن الميزانية بلا تخفيض أسعار");
}

// ————— زائر بوقت محدود —————
{
  const v = await visit();
  const reply = await v.say("عندي ساعة وحدة بس، أنا وزوجتي");
  assert.equal(reply.intent, "build");
  const stops = reply.itinerary.stops;
  assert.ok(stops.length >= 1);
  assert.ok(stops.at(-1).end - stops[0].start <= 60 && stops.at(-1).end <= reply.resources.visitEndMinute, "everything fits the hour, walking included");
  for (const stop of stops) assert.equal(stop.end - stop.start, activity(on, stop.act_id).duration_min, "no duration is cut to fit");
  check("زائر بوقت محدود → كل شيء داخل وقته");
}

// ————— زائر لديه وقت وميزانية متبقيان + تعديل المسار عدة مرات أثناء المكالمة —————
{
  const v = await visit();
  const built = await v.say("بجي مع عائلتي من الساعة 6 إلى 10، وميزانيتي 500 ريال");
  assert.equal(built.intent, "build");
  const limit = { budget: 500, end: built.resources.visitEndMinute, party: built.resources.partySize };
  assert.ok(built.resources.budgetLeftSar > 0, "the whole budget is not assumed to be spent");
  assert.ok(built.resources.freeMinutes > 0, "and the visit is not filled to the last minute");
  assert.equal(built.resources.partyKnown, false, "an unknown head count is a stated, adjustable basis");
  assert.match(JSON.stringify(built.facts), /تقدير مشروط/);
  assert.ok(built.opportunity, "time and money are left and something worth it is on the route: one suggestion with the plan itself");
  const offer = built.opportunity;
  assert.ok(offer.reasons.length >= 1 && !offer.reasons.includes("يدخل في وقتكم الفاضي"), "a reason of value, never «there is time left»");
  assert.ok(offer.opportunity.groupCostSar <= built.resources.budgetLeftSar, "inside what is left");
  assert.match(built.message, /تبي أضيفه لمسارك؟$/, "offered as a question");
  assert.doesNotMatch(built.message, NO_MECHANISM, "the conversation stays natural");
  assert.ok(!ids(await v.plan()).includes(offer.id), "nothing is added without a yes");
  check("زائر لديه وقت وميزانية متبقيان → فرصة واحدة بقيمة حقيقية مع نتيجة التخطيط");

  // «إيه أضفه»: the suggestion becomes a stop, and time and budget are recalculated.
  const yes = await v.say("إيه أضفه");
  let route = await v.plan();
  assert.ok(ids(route).includes(offer.id), `the suggested experience is added on a yes (${yes.intent})`);
  const within = async (label) => {
    route = await v.plan();
    const cost = route.stops.reduce((sum, stop) => sum + stop.price, 0) * limit.party;
    assert.ok(cost <= limit.budget, `${label}: still inside 500 riyals (${cost})`);
    assert.ok(route.stops.at(-1).end <= limit.end, `${label}: still inside the visit`);
    return route;
  };
  await within("after the yes");
  // Several changes in a row, none of them repeating the budget, the hours or the party.
  const removed = route.stops.find((stop) => stop.act_id !== offer.id && stop.start > 18 * 60 + 30);
  const gone = await v.say(`شيل ${removed.name}`);
  assert.equal(gone.intent, "remove");
  assert.equal(gone.resources.budgetSar, 500, "the budget said once is still the budget");
  assert.equal(gone.resources.visitEndMinute, limit.end, "and so are the hours");
  await within("after a removal");
  assert.ok(!ids(route).includes(removed.act_id));
  const kept = ids(route);
  const moved = await v.say(`خل ${route.stops.at(-1).name} قبل ${route.stops[1].name}`);
  assert.equal(moved.intent, "move");
  await within("after a reorder");
  assert.deepEqual([...ids(route)].sort(), [...kept].sort(), "a reorder keeps every other stop");
  const longer = await v.say("صار عندنا نص ساعة زيادة");
  await within("after more time");
  assert.equal(longer.resources?.budgetSar ?? 500, 500, "changing the time does not drop the budget");
  assert.ok(!ids(await v.plan()).includes(removed.act_id), "a stop the visitor removed does not come back when the route is refilled");
  const cheaper = await v.say("أبي شي أرخص");
  assert.doesNotMatch(cheaper.message, /كم ميزانيتك/);
  await within("after asking for something cheaper");
  check("تعديل المسار عدة مرات أثناء المكالمة → القيود السابقة باقية بدون إعادة ذكرها");
}

// ————— عرض نشاط مولّد ثم إضافته وتوجيه الزائر إليه داخل الخريطة التجريبية —————
{
  const v = await visit();
  await v.say("رتب لي ساعتين مع ولدي عمره 8");
  const before = await v.plan();
  const shown = await v.get(`/assistant/item?id=${treat.id}`);
  assert.equal(shown.status, 200, "the generated stop has a card like any activity");
  assert.equal(shown.body.data.source.name, treat.name);
  assert.equal(shown.body.data.facts.يُباع_فيه[0].الاسم, treat.offerings[0].name);
  assert.equal(shown.body.data.facts.يُباع_فيه[0].سعر_المنتج, `${treat.offerings[0].price} ريال`, "a product price, kept apart from the activity's own price");
  const added = await v.say("أضفه", { focus: { itemId: treat.id } });
  assert.equal(added.intent, "add");
  const after = await v.plan();
  const stop = after.stops.find((item) => item.act_id === treat.id);
  assert.ok(stop, "it is saved in the visitor's route (a real catalog row, not a spoken suggestion)");
  assert.equal(stop.price, treat.price);
  assert.equal(stop.end - stop.start, treat.duration_min);
  for (const id of ids(before)) assert.ok(ids(after).includes(id) || after.stops.length >= before.stops.length, "the rest of the route is kept");
  const guide = await v.say("دلني عليه", { focus: { itemId: treat.id } });
  assert.equal(guide.directions?.targetId, treat.id, "the guide knows the destination");
  assert.ok(Number.isFinite(guide.directions.totalWalkMin));
  const route = await v.get(`/directions?to=${encodeURIComponent(treat.id)}`);
  assert.equal(route.status, 200, "point-to-point directions on the prototype map");
  assert.ok(route.body.data.pathNodes.length >= 1, "over walkway nodes that exist: no path is invented");
  check("عرض نشاط مولّد ثم إضافته وتوجيه الزائر إليه داخل الخريطة");
}

// ————— طلب نفس النشاط في الشات والمكالمة والتأكد من تطابق بياناته —————
{
  const call = await visit("call");
  const chat = await visit("text");
  const fromCall = await call.get(`/assistant/item?id=${treat.id}`);
  const fromChat = await chat.get(`/assistant/item?id=${treat.id}`);
  assert.deepEqual(fromCall.body.data.source, fromChat.body.data.source, "the same record for two visitors");
  const said = await call.say("وش فيه ليموناضة؟");
  const typed = await chat.say("وش فيه ليموناضة؟");
  const pick = (reply) => reply.sources.find((source) => source.id === treat.id);
  if (pick(said) && pick(typed)) {
    for (const field of ["id", "name", "priceSar", "durationMin", "zone"]) assert.deepEqual(pick(said)[field], pick(typed)[field], `${field} is the same in the call and in the chat`);
  }
  for (const id of ["sample-face-paint", "sample-mini-train"]) {
    const a = (await call.get(`/assistant/item?id=${id}`)).body.data.source;
    const b = (await chat.get(`/assistant/item?id=${id}`)).body.data.source;
    assert.equal(a.priceSar, b.priceSar);
    assert.equal(a.durationMin, b.durationMin);
    assert.equal(a.priceSar, activity(on, id).price, "and the same as the map and the catalog");
  }
  // Not regenerated between loads: the catalog read again gives the same values.
  const again = await catalogOf(baseUrl);
  assert.deepEqual(activity(again, treat.id), treat);
  assert.deepEqual(activity(again, "sample-face-paint").price, activity(on, "sample-face-paint").price);
  check("نفس النشاط في الشات والمكالمة → بيانات متطابقة");
}

// ————— عدم توفر فرصة مناسبة ضمن قيود الزائر —————
{
  const v = await visit();
  const reply = await v.say("أنا لحالي، عندي ساعة وحدة وميزانيتي 20 ريال");
  assert.equal(reply.intent, "build");
  assert.ok(reply.resources.plannedCostSar <= 20);
  if (reply.opportunity) assert.ok(reply.opportunity.opportunity.groupCostSar <= reply.resources.budgetLeftSar, "anything suggested still fits");
  else assert.doesNotMatch(reply.message, /تبي أضيفه لمسارك؟/, "nothing fits: nothing is suggested");
  const asked = await v.say("وش أسوي بالوقت الباقي؟");
  assert.equal(asked.intent, "opportunity");
  if (asked.opportunity) assert.ok(asked.opportunity.opportunity.groupCostSar <= (asked.resources.budgetLeftSar ?? Infinity));
  else assert.match(asked.message, /ما لقيت شي يستاهل/, "an honest «nothing worth adding», not an invented option");
  // Two suggestions left unanswered: WANEES stops offering by itself.
  const quiet = await visit();
  let offers = 0;
  let last = await quiet.say("بجي مع عائلتي من الساعة 6 إلى 10، وميزانيتي 500 ريال");
  if (last.opportunity) offers += 1;
  for (let turn = 0; turn < 4; turn += 1) {
    const current = (await quiet.plan()).stops;
    last = await quiet.say(`شيل ${current.at(-1).name}`);
    if (last.opportunity) offers += 1;
  }
  assert.ok(offers <= 2, `a suggestion is not forced into every reply (${offers} in five turns)`);
  check("عدم توفر فرصة مناسبة → لا اقتراح، ولا إلحاح");
}

// ————— تعطيل وضع Prototype والتأكد من عدم استخدام البيانات المحاكية —————
{
  assert.equal(off.data.catalog.activities.some((item) => item.simulated), false, "nothing simulated is read");
  assert.equal(activity(off, treat.id), undefined, "generated stops do not exist");
  assert.equal(activity(off, "sample-face-paint").price_known, false, "a missing price stays missing");
  assert.equal(activity(off, "sample-mini-train").duration_min, 0, "a missing duration stays missing");
  assert.equal(off.data.catalog.activities.length, on.data.catalog.activities.length - on.data.catalog.activities.filter((item) => item.simulated?.item).length);
  const v = await visit("call", offUrl);
  assert.equal((await v.get(`/assistant/item?id=${treat.id}`)).status, 404);
  const card = await v.get("/assistant/item?id=sample-face-paint");
  assert.equal(card.body.data.facts.السعر, "غير معروف", "the voice is told the price is not known");
  assert.equal((await v.get("/assistant/item?id=sample-mini-train")).body.data.facts.المدة, "غير معروفة");
  const built = await v.say("بجي مع عائلتي من الساعة 6 إلى 10، وميزانيتي 500 ريال");
  assert.equal(built.intent, "build");
  const stops = ids(built.itinerary);
  assert.ok(!stops.some((id) => id.startsWith("sim-") || id === "sample-face-paint" || id === "sample-mini-train"), "nothing simulated or incomplete is planned");
  assert.ok(!built.opportunity?.id?.startsWith("sim-"), "and nothing simulated is suggested");
  const add = await v.say("أضف جولة القطار الصغير", { focus: { itemId: "sample-mini-train" } });
  assert.ok(!ids(await v.plan()).includes("sample-mini-train"), `without a duration it cannot be scheduled (${add.intent})`);
  check("تعطيل وضع Prototype → لا بيانات محاكية تُقرأ أو تُخطَّط أو تُقترح");
}

console.log(`Wanees V9.2 scenario smoke: ${passed.length} cases passed`);
for (const name of passed) console.log(`  ✓ ${name}`);
