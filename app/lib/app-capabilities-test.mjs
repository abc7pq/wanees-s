// V9.1 — Application Capability Awareness: السجل الذي يُعطى للنموذج يطابق الكود الفعلي.
// «لا تعطِ النموذج وصفًا لوظيفة غير متصلة فعليًا بالكود»: كل إمكانية هنا تُفحص مقابل معالجها الحقيقي.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP_CAPABILITIES, APP_VIEWS, CAPABILITY_LABELS, capabilitiesBlock } from "./app-capabilities.ts";
import { REALTIME_TOOLS } from "./realtime-session.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const route = read("../app/api/v1/events/[eventSlug]/assistant/route.ts");
const controller = read("./realtime-call.ts");
const page = read("../app/demo/page.tsx");
const assistant = read("./assistant.ts");

// كل إمكانية معرّفة بالكامل: ماذا، متى، ما تحتاجه، ماذا يظهر، الموافقة، وكيف يُعرف النجاح.
const ids = new Set();
for (const capability of APP_CAPABILITIES) {
  assert.ok(!ids.has(capability.id), `duplicate capability ${capability.id}`);
  ids.add(capability.id);
  for (const field of ["what", "when", "needs", "shows", "approval", "success"]) {
    assert.ok(typeof capability[field] === "string" && capability[field].trim().length >= 2, `${capability.id}: «${field}» is defined`);
  }
  assert.ok(capability.channels.length > 0, `${capability.id}: at least one channel`);
  assert.ok(CAPABILITY_LABELS[capability.id], `${capability.id}: has a short label for the written channels`);
}

// الربط الفعلي: نية في المحرك، أداة في جلسة المكالمة ومتحكمها وجسر الصفحة، أو عرض تفتحه شاشة المكالمة.
const toolNames = REALTIME_TOOLS.map((tool) => tool.name);
const BRIDGE = { ask_wanees_engine: "ask:", show_in_app: "show:", respond_to_proposal: "decide:", confirm_plan: "confirm:", decline_suggestion: "decline:", note_stop_feedback: "feedback:", end_call: "end_call:" };
for (const capability of APP_CAPABILITIES) {
  const { binding } = capability;
  if (binding.via === "engine") {
    assert.ok(route.includes(`decision.intent === "${binding.intent}"`), `${capability.id}: the engine route handles the «${binding.intent}» intent`);
    assert.ok(new RegExp(`\\| "${binding.intent}"|"${binding.intent}" \\|`).test(assistant), `${capability.id}: «${binding.intent}» is a declared intent`);
    if (capability.channels.includes("call")) assert.ok(toolNames.includes("ask_wanees_engine"));
  } else if (binding.via === "tool") {
    assert.ok(toolNames.includes(binding.tool), `${capability.id}: ${binding.tool} is in the realtime session`);
    assert.ok(controller.includes(`call.name === "${binding.tool}"`), `${capability.id}: the call controller runs ${binding.tool}`);
    assert.ok(page.includes(BRIDGE[binding.tool]), `${capability.id}: the page wires ${binding.tool} to the app`);
  } else {
    assert.ok(APP_VIEWS.includes(binding.view), `${capability.id}: ${binding.view} is a known view`);
    assert.ok(REALTIME_TOOLS.find((tool) => tool.name === "show_in_app").parameters.properties.view.enum.includes(binding.view), `${capability.id}: show_in_app accepts «${binding.view}»`);
    assert.ok(binding.view === "back" ? page.includes("callStageHistoryRef.current.pop()") : page.includes(`view === "${binding.view}"`), `${capability.id}: the call screen opens «${binding.view}»`);
  }
}
// والعكس: لا أداة ولا عرض في الجلسة بدون تعريف في السجل (ما عدا المحرك نفسه، وهو طريق إمكانيات «engine»).
for (const name of toolNames) {
  if (name === "ask_wanees_engine" || name === "show_in_app") continue;
  assert.ok(APP_CAPABILITIES.some((capability) => capability.binding.via === "tool" && capability.binding.tool === name), `the tool ${name} is described to the model`);
}
for (const view of APP_VIEWS) assert.ok(APP_CAPABILITIES.some((capability) => capability.binding.via === "view" && capability.binding.view === view), `the view ${view} is described to the model`);
// الخريطة والتوجيه في المكالمة هما مكوّنا التطبيق الموجودان، لا تكامل بديل.
assert.ok(page.includes("<VenueGeoMap") && page.includes("startCallNav("), "the call uses the app's own map and point-to-point directions");
assert.ok(page.includes("/directions?"), "directions come from the existing directions endpoint");

// ما يصل للنموذج: المكالمة تأخذ التعريف الكامل، والقنوات المكتوبة سطرًا مختصرًا، وكل قناة بإمكانياتها فقط.
const call = capabilitiesBlock("call");
for (const capability of APP_CAPABILITIES.filter((item) => item.channels.includes("call"))) {
  assert.ok(call.includes(`[${capability.id}]`) && call.includes(capability.success) && call.includes(capability.approval), `${capability.id}: fully defined for the call`);
}
for (const line of ["متى:", "كيف:", "يحتاج:", "يظهر:", "الموافقة:", "النجاح:"]) assert.ok(call.includes(line), `the call definition answers «${line}»`);
assert.ok(call.includes('show_in_app(view="directions")') && call.includes("ask_wanees_engine") && call.includes("confirm_plan"));
const chat = capabilitiesBlock("text");
assert.ok(chat.length < call.length / 4, "the written channels get a compact block (less repeated context per turn)");
assert.ok(chat.includes("ترتيب المحطات") && chat.includes("«دلّني»"));
assert.ok(!chat.includes("إنهاء المكالمة") && !chat.includes("عرض الخريطة"), "call-only capabilities are not described to the chat");
const kiosk = capabilitiesBlock("kiosk");
assert.ok(!kiosk.includes("بناء جدول الزيارة") && !kiosk.includes("إضافة نشاط"), "a public screen is not told it can change a visitor's route");
assert.ok(kiosk.includes("حالة الزحام") && kiosk.includes("تعديل المسار من جوال الزائر"));
assert.equal(capabilitiesBlock("voice"), capabilitiesBlock("text"), "the fallback voice has the chat's capabilities");

console.log(`app capability registry: ${APP_CAPABILITIES.length} capabilities, all wired to real handlers`);
