// Smart Live Comparison on the running visitor server (engine decisions; no model key needed).
//   node scripts/compare-smoke.mjs [baseUrl]
import assert from "node:assert/strict";

const baseUrl = process.argv[2] ?? process.env.WANEES_BASE_URL ?? "http://127.0.0.1:3100";
const api = `${baseUrl}/api/v1/events/sample-festival`;
const passed = [];
const check = (name) => passed.push(name);

async function visit(channel = "call") {
  let started;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    started = await fetch(`${api}/session`, { method: "POST", headers: { "content-type": "application/json", origin: baseUrl }, body: JSON.stringify({ clientType: "web", locale: "ar-SA", entryPoint: "compare-smoke", preferences: { interests: [], optInPersist: false } }) });
    if (started.status !== 429) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(70, Math.max(5, Number(started.headers.get("retry-after")) || 65)) * 1000));
  }
  assert.equal(started.status, 201, `session: ${started.status}`);
  const cookie = started.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const headers = { "content-type": "application/json", cookie, origin: baseUrl };
  const say = async (message, extra = {}) => {
    const response = await fetch(`${api}/assistant`, { method: "POST", headers, body: JSON.stringify({ message, channel, ...extra }) });
    const body = await response.json();
    assert.equal(response.status, 200, `«${message}»: ${JSON.stringify(body?.error ?? body).slice(0, 300)}`);
    return body.data;
  };
  const plan = async () => (await (await fetch(`${api}/itinerary`, { headers })).json()).data?.itinerary ?? null;
  return { say, plan };
}
const ids = (itinerary) => (itinerary?.stops ?? []).map((stop) => stop.act_id);
const sides = (reply) => reply.comparison.sides.map((side) => side.id);

// ————— No «قارن»: hesitation is enough; two cards, one recommendation, nothing changed —————
{
  const v = await visit();
  await v.say("معي زوجتي وولدي عمره 5، عندنا أربع ساعات وميزانيتنا 600 ريال، رتب لنا");
  const before = ids(await v.plan());
  const reply = await v.say("تحدي الرماية ولا مزرعة الحيوانات الأليفة؟");
  assert.equal(reply.intent, "compare");
  assert.deepEqual(sides(reply), ["sample-archery", "sample-petting-farm"], "the two things meant, in the order said");
  assert.equal(reply.sources.length, 2, "two cards, side by side");
  assert.equal(reply.comparison.recommendedId, "sample-petting-farm", "the child's age decides");
  assert.match(reply.comparison.reason, /تحدي الرماية/);
  assert.match(reply.message, /^أرشّح لكم «مزرعة الحيوانات الأليفة»: /, "the pick and its reason, in one short sentence");
  assert.ok(reply.message.length <= 160);
  for (const side of reply.comparison.sides) assert.ok(side.facts.length >= 3, "cost, duration and distance on each card");
  assert.deepEqual(reply.facts.المعايير.slice(0, 2), ["التكلفة", "المدة"]);
  assert.equal(reply.facts.ترشيح_ونيس.المعرف, "sample-petting-farm");
  assert.deepEqual(ids(await v.plan()), before, "a comparison changes nothing");
  assert.equal(reply.proposal, null);
  check("تردد بين خيارين بدون كلمة «قارن» → بطاقتان وترشيح بسببه، والمسار كما هو");

  // «خلنا على الثاني»: the pick joins the route (a direct spoken choice in the call).
  const picked = await v.say("خلنا على الثاني");
  assert.ok(["add", "swap"].includes(picked.intent), picked.intent);
  if (!before.includes("sample-petting-farm")) assert.ok(ids(await v.plan()).includes("sample-petting-farm"), "the chosen one is in the route");
  check("الاختيار بالصوت → المسار يتحدث");

  // One of the two is already a stop: picking the other takes its place.
  const route = await v.plan();
  const meal = route.stops.find((stop) => ["sample-mandi", "sample-food-trucks"].includes(stop.act_id) && stop.start > 18 * 60);
  if (meal) {
    const other = meal.act_id === "sample-mandi" ? "عربات الأكل" : "مطعم المندي";
    const otherId = meal.act_id === "sample-mandi" ? "sample-food-trucks" : "sample-mandi";
    const again = await v.say(`${meal.name} ولا ${other}؟`);
    assert.equal(again.intent, "compare");
    assert.equal(again.comparison.sides.find((side) => side.id === meal.act_id).inPlan, true);
    const swapped = await v.say(`خلنا على ${other}`);
    assert.equal(swapped.intent, "swap", "choosing the other one replaces the stop it was weighed against");
    const after = ids(await v.plan());
    if (swapped.plan?.changedBy === "visitor_command") assert.ok(after.includes(otherId) && !after.includes(meal.act_id));
    else assert.ok(swapped.proposal, "or it waits as a proposal when the engine had to change more than that");
    check("أحد الخيارين في المسار → اختيار الآخر يبدّله");
  }
}

// ————— From the context: the screen, and what was just shown —————
{
  const v = await visit();
  const shown = await v.say("وش فيه أكل؟");
  const recent = shown.sources.filter((source) => source.kind === "activity").slice(0, 2).map((source) => source.id);
  const torn = await v.say("محتار بينهم");
  assert.equal(torn.intent, "compare");
  assert.deepEqual(sides(torn), recent, "«بينهم» is the last two things shown");
  const pointed = await v.say("هذي ولا ملعب الأطفال أحسن؟", { focus: { itemId: "sample-ferris" } });
  assert.equal(pointed.intent, "compare");
  assert.deepEqual(sides(pointed), ["sample-ferris", "sample-playground"], "«هذي» is the item on the screen");
  const general = await v.say("وش أحسن شي للأطفال؟");
  assert.notEqual(general.intent, "compare", "a general question is not turned into a comparison");
  check("الخياران من السياق: الشاشة وما عُرض للتو");
}

// ————— Zones, products, the budget left, and neither —————
{
  const v = await visit();
  const zones = await v.say("مدري نروح ركن العائلة ولا سوق الحرف");
  assert.equal(zones.intent, "compare");
  assert.ok(zones.comparison.sides.every((side) => side.kind === "zone"));
  assert.ok(zones.sources.every((source) => source.kind === "zone"));
  check("منطقتان");
  // Two products: compared through the places that sell them (one of them generated in prototype mode).
  const products = await v.say("آيسكريم الزعفران ولا ليموناضة مثلجة؟");
  assert.equal(products.intent, "compare");
  assert.ok(products.comparison.sides.every((side) => side.offering?.name), "each side names its product");
  assert.match(products.message, /«(آيسكريم الزعفران|ليموناضة مثلجة)» في «/);
  assert.doesNotMatch(products.message + JSON.stringify(products.facts), /محاكاة|prototype|simulat/i);
  check("منتجان (وأحدهما مستكمل في وضع النموذج الأولي)");
  // Earlier constraints: a family of four with 150 riyals. The cheaper one is recommended, and why is said.
  const w = await visit();
  await w.say("معي زوجتي وولدين أعمارهم 9 و11، عندنا ثلاث ساعات وميزانيتنا 150 ريال");
  const meal = await w.say("مطعم المندي ولا عربات الأكل؟");
  assert.equal(meal.intent, "compare");
  const mandi = meal.comparison.sides.find((side) => side.id === "sample-mandi");
  assert.equal(mandi.groupCostSar, 240, "the cost weighed is the whole family's");
  if (!mandi.inPlan) assert.notEqual(meal.comparison.recommendedId, "sample-mandi", "what does not fit the budget left is not the pick");
  assert.doesNotMatch(meal.message, /كم ميزانيتك|كم عددكم/, "nothing said before is asked for again");
  check("القيود السابقة (الميزانية وعدد المجموعة) تدخل في الترشيح");
  // Neither suits a two-year-old: no recommendation for the sake of one.
  const x = await visit();
  await x.say("معي ولدي عمره سنتين");
  const none = await x.say("تحدي الرماية ولا تجربة الواقع الافتراضي؟");
  assert.equal(none.intent, "compare");
  assert.equal(none.comparison.recommendedId, null);
  assert.match(none.message, /^ما أرشّح أي واحد منهم الحين/);
  check("لا يناسب أي منهما → لا ترشيح");
}

// ————— The same comparison in the chat —————
{
  const call = await visit("call");
  const chat = await visit("text");
  const a = await call.say("العجلة الدوارة ولا ملعب الأطفال؟");
  const b = await chat.say("العجلة الدوارة ولا ملعب الأطفال؟");
  assert.equal(b.intent, "compare");
  assert.equal(a.comparison.recommendedId, b.comparison.recommendedId, "the same recommendation in the call and in the chat");
  assert.deepEqual(a.comparison.sides.map((side) => side.facts), b.comparison.sides.map((side) => side.facts));
  check("نفس المقارنة في الشات والمكالمة");
}

console.log(`Smart Live Comparison smoke: ${passed.length} cases passed`);
for (const name of passed) console.log(`  ✓ ${name}`);
