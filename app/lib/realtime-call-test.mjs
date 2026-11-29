import assert from "node:assert/strict";
import { createRealtimeController, heardPortion } from "./realtime-call.ts";

function harness(overrides = {}) {
  const sent = [];
  const states = [];
  const turns = [];
  const calls = [];
  const bargeIns = [];
  const replies = [];
  const clock = { value: 0 };
  let ended = 0;
  const controller = createRealtimeController({
    send: (event) => sent.push(event),
    onState: (state) => states.push(state),
    onHeard: () => {},
    onReply: (text) => replies.push(text),
    onTurn: (turn) => turns.push(turn),
    onEnd: () => { ended += 1; },
    onBargeIn: () => { bargeIns.push(sent.length); },
    endGraceMs: 5,
    followUpGraceMs: 15,
    now: () => clock.value,
    tools: {
      ask_wanees_engine: async (args) => { calls.push(["ask", args]); return { draft: "ok", facts: { البيانات: [] } }; },
      show_in_app: async (args) => { calls.push(["show", args]); return { shown: true, view: args.view }; },
      respond_to_proposal: async (args) => { calls.push(["proposal", args]); return { outcome: "applied" }; },
      confirm_plan: async () => { calls.push(["confirm"]); return { saved: true }; },
      decline_suggestion: async (args) => { calls.push(["decline", args]); return { recorded: true }; },
      end_call: () => { calls.push(["end"]); },
      ...overrides,
    },
  });
  return { controller, sent, states, turns, calls, bargeIns, replies, clock, get ended() { return ended; } };
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

{
  const h = harness();
  h.controller.start();
  assert.deepEqual(h.sent[0], { type: "response.create" }, "the call opens with the personal greeting");
  // The greeting is spoken and ends; then the visitor speaks and WANEES answers.
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { status: "completed", output: [] } });
  h.states.length = 0;
  h.controller.handle({ type: "input_audio_buffer.speech_started" });
  h.controller.handle({ type: "input_audio_buffer.speech_stopped" });
  h.controller.handle({ type: "conversation.item.input_audio_transcription.completed", transcript: "  وش يناسب العيال؟ " });
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.output_audio_transcript.done", transcript: "عندي لكم تجربتين حلوين" });
  h.controller.handle({ type: "output_audio_buffer.started" });
  h.controller.handle({ type: "output_audio_buffer.stopped" });
  assert.deepEqual(h.turns, [{ role: "visitor", text: "وش يناسب العيال؟" }, { role: "assistant", text: "عندي لكم تجربتين حلوين" }]);
  assert.deepEqual(h.states, ["listening", "thinking", "speaking", "listening"]);
  assert.equal(h.bargeIns.length, 0, "speaking after WANEES finished is not an interruption");
  assert.ok(!h.sent.some((event) => event.type === "response.cancel"), "nothing is cancelled in a normal turn");

  h.controller.handle({ type: "response.done", response: { output: [{ type: "function_call", name: "ask_wanees_engine", call_id: "c1", arguments: JSON.stringify({ request: "أبي شي للأطفال" }) }] } });
  await tick();
  assert.deepEqual(h.calls[0], ["ask", { request: "أبي شي للأطفال" }]);
  const output = h.sent.find((event) => event.type === "conversation.item.create");
  assert.equal(output.item.type, "function_call_output");
  assert.equal(output.item.call_id, "c1");
  assert.deepEqual(JSON.parse(output.item.output), { draft: "ok", facts: { البيانات: [] } });
  assert.deepEqual(h.sent.at(-1), { type: "response.create" }, "the voice answers after the engine result");
}

{
  const h = harness();
  h.controller.handle({ type: "response.done", response: { output: [{ type: "function_call", name: "respond_to_proposal", call_id: "c2", arguments: "{\"decision\":\"delete_everything\"}" }] } });
  await tick();
  assert.equal(h.calls.length, 0, "an invalid proposal decision never reaches the app");
  assert.equal(JSON.parse(h.sent[0].item.output).error, "invalid_decision");
}

{
  const h = harness();
  h.controller.handle({ type: "response.done", response: { output: [{ type: "function_call", name: "drop_tables", call_id: "c3", arguments: "{}" }] } });
  await tick();
  assert.equal(JSON.parse(h.sent[0].item.output).error, "unknown_tool");
}

{
  const h = harness({ ask_wanees_engine: async () => { throw new Error("offline"); } });
  h.controller.handle({ type: "response.done", response: { output: [{ type: "function_call", name: "ask_wanees_engine", call_id: "c4", arguments: "{\"request\":\"x\"}" }] } });
  await tick();
  assert.equal(JSON.parse(h.sent[0].item.output).error, "tool_failed", "a failed engine call is reported, not invented");
}

{
  const h = harness();
  h.controller.handle({ type: "response.done", response: { output: [{ type: "function_call", name: "end_call", call_id: "c5", arguments: "{}" }] } });
  await tick(20);
  assert.equal(h.ended, 1, "end_call hangs up after the farewell");
  assert.ok(!h.sent.some((event) => event.type === "response.create"), "no new turn after hanging up");
  h.controller.handle({ type: "output_audio_buffer.started" });
  assert.equal(h.ended, 1);
}

{
  // Nudges wait for a pause: queued before start and during a response, spoken after it.
  const h = harness();
  h.controller.notify("«عرض» يبدأ 18:30");
  assert.equal(h.sent.length, 0, "nothing is sent before the call starts");
  h.controller.start();
  assert.deepEqual(h.sent.map((event) => event.type), ["response.create"], "greeting first, nudge waits");
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { output: [] } });
  assert.equal(h.sent[1].item.role, "system", "nudge spoken right after the greeting");
  assert.match(h.sent[1].item.content[0].text, /<system_nudge>«عرض» يبدأ 18:30/);
  assert.deepEqual(h.sent[2], { type: "response.create" });
  h.controller.notify("ثاني");
  assert.equal(h.sent.length, 3, "a second nudge waits while the first is being spoken");
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { output: [] } });
  assert.match(h.sent[3].item.content[0].text, /ثاني/);
}

{
  // Voice identity guard: the voice starts saying it is ChatGPT → cut, clear, drop the item, correct.
  const replies = [];
  const guards = [];
  const h = harness();
  const controller = createRealtimeController({
    send: (event) => h.sent.push(event),
    onState: () => {},
    onHeard: () => {},
    onReply: (text) => replies.push(text),
    onTurn: (turn) => h.turns.push(turn),
    onGuardrail: (kind) => guards.push(kind),
    onEnd: () => {},
    tools: { ask_wanees_engine: async () => ({}), respond_to_proposal: async () => ({}), end_call: () => {} },
  });
  controller.start();
  h.sent.length = 0;
  controller.handle({ type: "response.created" });
  controller.handle({ type: "response.output_audio_transcript.delta", item_id: "item_leak", delta: "أنا شات " });
  assert.equal(h.sent.length, 0, "a partial word is not cut yet");
  controller.handle({ type: "response.output_audio_transcript.delta", item_id: "item_leak", delta: "جي بي تي من" });
  assert.deepEqual(h.sent.map((event) => event.type), ["response.cancel", "output_audio_buffer.clear"], "the leaking audio is stopped at once");
  assert.deepEqual(guards, ["identity-leak"]);
  assert.equal(replies.at(-1), "", "the leaked caption is wiped from the screen");
  controller.handle({ type: "response.output_audio_transcript.delta", item_id: "item_leak", delta: " اوبن اي اي" });
  controller.handle({ type: "response.output_audio_transcript.done", item_id: "item_leak", transcript: "أنا شات جي بي تي من اوبن اي اي" });
  assert.equal(h.turns.length, 0, "the leaked reply never enters the call transcript");
  controller.handle({ type: "response.done", response: { status: "cancelled", output: [{ type: "function_call", name: "end_call", call_id: "c1" }] } });
  assert.deepEqual(h.sent.slice(2).map((event) => event.type), ["conversation.item.delete", "conversation.item.create", "response.create"]);
  assert.equal(h.sent[2].item_id, "item_leak", "the leaked item is removed from the model's context");
  assert.match(h.sent[3].item.content[0].text, /<system_correction>أنا ونيس/);
  assert.equal(h.sent[4].response.tool_choice, "none", "the correction cannot call tools");
  // The correction itself is spoken normally.
  controller.handle({ type: "response.created" });
  controller.handle({ type: "response.output_audio_transcript.delta", item_id: "item_ok", delta: "أنا ونيس، المساعد الذكي لمنصة ونيس." });
  controller.handle({ type: "response.output_audio_transcript.done", item_id: "item_ok", transcript: "أنا ونيس، المساعد الذكي لمنصة ونيس." });
  assert.equal(guards.length, 1, "the correction does not re-trip the guard");
  assert.equal(h.turns.at(-1).text, "أنا ونيس، المساعد الذكي لمنصة ونيس.");
}

// Call timings for the voice evaluation: start time, and visitor-stopped → first reply audio.
{
  const { createCallTimer } = await import("./realtime-call.ts");
  let clock = 1000;
  const timer = createCallTimer(() => clock);
  clock = 1800; timer.opened();
  timer.event("response.output_audio.delta"); // before any visitor turn: not a reply latency
  clock = 5000; timer.event("input_audio_buffer.speech_stopped");
  clock = 5640; timer.event("response.output_audio_transcript.delta");
  clock = 5900; timer.event("response.output_audio.delta"); // same reply: counted once
  assert.deepEqual(timer.timings(), { startMs: 800, replyMs: [640], bargeInLocalMs: [], bargeInServerMs: [], uiMs: [] });
  // V9.1 measurements: time to silence on interruption (locally, then confirmed by the server) and
  // time from a tool result to the screen showing it.
  clock = 7000; timer.bargeIn(6996);
  clock = 7180; timer.event("output_audio_buffer.cleared");
  timer.event("output_audio_buffer.cleared"); // counted once
  timer.ui(84.6);
  assert.deepEqual(timer.timings(), { startMs: 800, replyMs: [640], bargeInLocalMs: [4], bargeInServerMs: [184], uiMs: [85] });
}

// ————— V9.1 — المقاطعة الفورية (barge-in) —————
{
  // أثناء كلام ونيس: الصوت يتوقف فورًا، يُلغى باقي الرد، ويُنظَّف مخزن التشغيل، ولا يُستأنف الرد القديم.
  const h = harness();
  h.controller.start();
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.output_audio_transcript.delta", delta: "رتبت لكم الجدول وخليت الأنشطة قريبة من بعض وأول محطة" });
  h.clock.value = 1000;
  h.controller.handle({ type: "output_audio_buffer.started" });
  h.sent.length = 0;
  h.clock.value = 2500; // 1.5 s of audio were played
  h.controller.handle({ type: "input_audio_buffer.speech_started" });
  assert.deepEqual(h.bargeIns, [0], "the speaker is silenced before anything is sent to the server");
  assert.deepEqual(h.sent.map((event) => event.type), ["response.cancel", "output_audio_buffer.clear"], "the rest of the response is cancelled and the playback buffer cleared");
  assert.equal(h.states.at(-1), "listening", "WANEES is listening at once");
  // السجل يطابق ما سمعه الزائر فعلًا: الجزء المنطوق فقط، مقطوع عند حد كلمة.
  const logged = h.turns.at(-1);
  assert.equal(logged.interrupted, true);
  assert.ok(logged.text.endsWith("…") && "رتبت لكم الجدول وخليت الأنشطة قريبة من بعض وأول محطة".startsWith(logged.text.slice(0, -1)), "the log holds the part that was heard");
  assert.ok(logged.text.length < "رتبت لكم الجدول وخليت الأنشطة قريبة من بعض وأول محطة".length);
  // ما يصل بعد المقاطعة من الرد القديم لا يظهر ولا يُسجَّل.
  const turnsBefore = h.turns.length;
  h.controller.handle({ type: "response.output_audio_transcript.delta", delta: " هي الزرافات" });
  h.controller.handle({ type: "response.output_audio_transcript.done", transcript: "رتبت لكم الجدول وخليت الأنشطة قريبة من بعض وأول محطة هي الزرافات" });
  h.controller.handle({ type: "output_audio_buffer.started" });
  assert.equal(h.turns.length, turnsBefore, "the cut reply is not logged again in full");
  assert.notEqual(h.states.at(-1), "speaking", "late audio events of the cut reply do not bring «speaking» back");
  // أدوات الرد المقطوع لا تُنفَّذ، وعنصر الاستدعاء المكتمل يأخذ ناتجًا حتى تبقى المحادثة سليمة.
  h.sent.length = 0;
  h.controller.handle({ type: "response.done", response: { status: "cancelled", output: [{ type: "function_call", name: "ask_wanees_engine", call_id: "old", status: "completed", arguments: "{\"request\":\"x\"}" }, { type: "function_call", name: "confirm_plan", call_id: "half", status: "incomplete" }] } });
  await tick();
  assert.equal(h.calls.length, 0, "no tool of an interrupted response is executed");
  assert.deepEqual(h.sent.map((event) => event.item?.call_id), ["old"], "only the finished call item gets an output");
  assert.equal(JSON.parse(h.sent[0].item.output).cancelled, true);
  assert.ok(!h.sent.some((event) => event.type === "response.create"), "WANEES does not answer the old turn: the server answers the new speech");
  // الرد الجديد يُنطق ويُسجَّل طبيعيًا.
  h.controller.handle({ type: "input_audio_buffer.speech_stopped" });
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.output_audio_transcript.delta", delta: "بدلتها بخيار أوفر." });
  h.controller.handle({ type: "output_audio_buffer.started" });
  h.controller.handle({ type: "response.output_audio_transcript.done", transcript: "بدلتها بخيار أوفر." });
  assert.equal(h.states.at(-1), "speaking");
  assert.deepEqual(h.turns.at(-1), { role: "assistant", text: "بدلتها بخيار أوفر." });
}

{
  // مقاطعة أثناء التحية وقبل أي صوت: يُلغى الرد ولا يُسجَّل شيء لم يُسمع.
  const h = harness();
  h.controller.start();
  h.sent.length = 0;
  h.controller.handle({ type: "input_audio_buffer.speech_started" });
  assert.deepEqual(h.sent.map((event) => event.type), ["response.cancel", "output_audio_buffer.clear"]);
  assert.equal(h.turns.length, 0, "nothing was heard, so nothing is logged");
  assert.equal(h.replies.at(-1), "");
}

{
  // مقاطعات متتالية: كل واحدة توقف الرد الجاري، وآخر طلب هو المعتمد.
  const h = harness();
  h.controller.start();
  for (const reply of ["الرد الأول طويل جدًا", "الرد الثاني طويل جدًا"]) {
    h.controller.handle({ type: "response.created" });
    h.controller.handle({ type: "response.output_audio_transcript.delta", delta: reply });
    h.controller.handle({ type: "output_audio_buffer.started" });
    h.clock.value += 600;
    h.controller.handle({ type: "input_audio_buffer.speech_started" });
    h.controller.handle({ type: "response.done", response: { status: "cancelled", output: [] } });
    h.controller.handle({ type: "input_audio_buffer.speech_stopped" });
  }
  assert.equal(h.bargeIns.length, 2);
  assert.equal(h.sent.filter((event) => event.type === "response.cancel").length, 2, "each running reply is cancelled once");
  assert.equal(h.controller.turn, 2);
}

{
  // مقاطعة أثناء استدعاء أداة: الإجراء يكتمل (لا يُلغى بإلغاء الصوت)، نتيجته تُسجَّل كقديمة، ولا يُنطق عنها رد.
  let release;
  const stale = [];
  const h = harness({
    ask_wanees_engine: (args, info) => new Promise((resolve) => { release = () => { stale.push(info.isStale()); resolve({ draft: "جهزت لك جولة", حالة_الجدول: "بُني وعُرض" }); }; }),
  });
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { status: "completed", output: [{ type: "function_call", name: "ask_wanees_engine", call_id: "plan", status: "completed", arguments: "{\"request\":\"ابن جدول\"}" }] } });
  await tick();
  h.sent.length = 0;
  h.controller.handle({ type: "input_audio_buffer.speech_started" }); // «لا لا، أبي شي أرخص»
  assert.deepEqual(h.sent, [], "there is no audio to stop while the tool runs, and the running action is not touched");
  h.controller.handle({ type: "input_audio_buffer.speech_stopped" });
  h.controller.handle({ type: "response.created" }); // the server answers the newer speech by itself
  release();
  await tick();
  assert.deepEqual(stale, [true], "the tool is told the visitor has moved on");
  const output = JSON.parse(h.sent.find((event) => event.item?.call_id === "plan").item.output);
  assert.equal(output.قديمة, true, "the result is recorded as old");
  assert.equal(output.حالة_الجدول, "بُني وعُرض", "with the true state of what the action did");
  assert.match(output.ملاحظة, /طلب شيئًا أحدث/);
  await tick(40);
  assert.ok(!h.sent.some((event) => event.type === "response.create"), "no second reply about the old result");
}

{
  // نفس الحالة لكن الخادم لم يرد على الكلام الجديد (ضجيج): ونيس يطلب ردًا واحدًا بعد المهلة، حتى لا تعلق المكالمة.
  let release;
  const h = harness({ ask_wanees_engine: () => new Promise((resolve) => { release = () => resolve({ draft: "ok" }); }) });
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { status: "completed", output: [{ type: "function_call", name: "ask_wanees_engine", call_id: "c", status: "completed", arguments: "{\"request\":\"x\"}" }] } });
  await tick();
  h.controller.handle({ type: "input_audio_buffer.speech_started" });
  h.controller.handle({ type: "input_audio_buffer.speech_stopped" });
  release();
  await tick(40);
  assert.equal(h.sent.filter((event) => event.type === "response.create").length, 1, "exactly one follow-up when the server stays silent");
}

{
  // استدعاءان في رد واحد، والزائر تكلم أثناء الأول: الثاني لا يُنفَّذ إطلاقًا.
  let release;
  const h = harness({ ask_wanees_engine: () => new Promise((resolve) => { release = () => resolve({ draft: "ok" }); }) });
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { status: "completed", output: [
    { type: "function_call", name: "ask_wanees_engine", call_id: "first", status: "completed", arguments: "{\"request\":\"x\"}" },
    { type: "function_call", name: "confirm_plan", call_id: "second", status: "completed", arguments: "{}" },
  ] } });
  await tick();
  h.controller.handle({ type: "input_audio_buffer.speech_started" });
  release();
  await tick();
  assert.ok(!h.calls.some(([name]) => name === "confirm"), "an approval queued behind an interrupted request is never applied");
  assert.equal(JSON.parse(h.sent.find((event) => event.item?.call_id === "second").item.output).cancelled, true);
}

{
  // «مع السلامة» فوق الوداع ليست مقاطعة: المكالمة تنتهي كما طُلب.
  const h = harness();
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "output_audio_buffer.started" });
  h.controller.handle({ type: "response.done", response: { status: "completed", output: [{ type: "function_call", name: "end_call", call_id: "bye", status: "completed", arguments: "{}" }] } });
  await tick();
  h.sent.length = 0;
  h.controller.handle({ type: "input_audio_buffer.speech_started" });
  assert.ok(!h.sent.some((event) => event.type === "response.cancel"), "the goodbye is not cancelled");
  h.controller.handle({ type: "output_audio_buffer.stopped" });
  await tick(400);
  assert.equal(h.ended, 1);
}

{
  // التنبيهات لا تقاطع: تنتظر انتهاء الأداة والرد وكلام الزائر.
  let release;
  const h = harness({ ask_wanees_engine: () => new Promise((resolve) => { release = () => resolve({ draft: "ok" }); }) });
  h.controller.start();
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { status: "completed", output: [{ type: "function_call", name: "ask_wanees_engine", call_id: "c", status: "completed", arguments: "{\"request\":\"x\"}" }] } });
  await tick();
  h.sent.length = 0;
  h.controller.notify("«عرض» يبدأ 6:30 م");
  assert.equal(h.sent.length, 0, "a routine nudge does not start a reply while a tool is running");
  release();
  await tick();
  assert.deepEqual(h.sent.map((event) => event.type), ["conversation.item.create", "response.create"], "the tool result is answered first");
  h.controller.handle({ type: "response.created" });
  h.controller.handle({ type: "response.done", response: { status: "completed", output: [] } });
  assert.match(h.sent.at(-2).item.content[0].text, /<system_nudge>/, "then the nudge is spoken");
}

// ————— V9.1 — الأدوات الجديدة وحالة الشاشة —————
{
  const h = harness();
  const run = async (name, args) => {
    h.sent.length = 0;
    h.controller.handle({ type: "response.created" });
    h.controller.handle({ type: "response.done", response: { status: "completed", output: [{ type: "function_call", name, call_id: `c-${name}`, status: "completed", arguments: JSON.stringify(args) }] } });
    await tick();
    return JSON.parse(h.sent.find((event) => event.item?.type === "function_call_output").item.output);
  };
  await run("ask_wanees_engine", { request: "أضفها لمساري", item_id: " lions " });
  assert.deepEqual(h.calls.at(-1), ["ask", { request: "أضفها لمساري", itemId: "lions" }], "the on-screen item travels with the request by its stable id");
  await run("ask_wanees_engine", { request: "وش العروض؟", item_id: "" });
  assert.deepEqual(h.calls.at(-1), ["ask", { request: "وش العروض؟" }]);
  assert.deepEqual(await run("show_in_app", { view: "directions", item_id: "dolphinarium" }), { shown: true, view: "directions" });
  assert.deepEqual(h.calls.at(-1), ["show", { view: "directions", itemId: "dolphinarium" }]);
  assert.deepEqual(await run("show_in_app", { view: "hologram" }), { shown: false, error: "unknown_view" }, "a view the app does not have is never claimed");
  assert.equal((await run("decline_suggestion", {})).error, "missing_item");
  assert.deepEqual(await run("decline_suggestion", { item_id: "sample-sweets" }), { recorded: true });
  assert.deepEqual(h.calls.at(-1), ["decline", { itemId: "sample-sweets" }]);
  const failing = harness({ show_in_app: async () => { throw new Error("offline"); } });
  failing.controller.handle({ type: "response.done", response: { status: "completed", output: [{ type: "function_call", name: "show_in_app", call_id: "x", status: "completed", arguments: "{\"view\":\"map\"}" }] } });
  await tick();
  const failed = JSON.parse(failing.sent[0].item.output);
  assert.equal(failed.error, "tool_failed");
  assert.match(failed.note, /لا تقل إنه تم/, "a failed tool is never reported as done");
}

{
  // حالة الشاشة تدخل المحادثة كسياق نظام بدون طلب رد منطوق، وبدون تكرار.
  const h = harness();
  h.controller.context("المعروض الآن: بطاقات");
  assert.equal(h.sent.length, 0, "nothing before the call starts");
  h.controller.start();
  h.sent.length = 0;
  h.controller.context("المعروض الآن: بطاقات ترشيح (2).\n1. [a] «أ»\n2. [b] «ب»");
  h.controller.context("المعروض الآن: بطاقات ترشيح (2).\n1. [a] «أ»\n2. [b] «ب»");
  assert.equal(h.sent.length, 1, "the same state is sent once");
  assert.equal(h.sent[0].item.role, "system");
  assert.match(h.sent[0].item.content[0].text, /^<screen_state>\n[\s\S]*\[b\] «ب»\n<\/screen_state>$/);
  assert.ok(!h.sent.some((event) => event.type === "response.create"), "a screen update does not make WANEES talk");
}

// الجزء المسموع من رد مقطوع: حسب زمن التشغيل، وعند حد كلمة.
{
  assert.equal(heardPortion("رتبت لكم الجدول وخليت الأنشطة قريبة", 0), "");
  assert.equal(heardPortion("", 5000), "");
  assert.equal(heardPortion("تمام", 5000), "تمام", "a reply that finished playing is whole");
  const partial = heardPortion("رتبت لكم الجدول وخليت الأنشطة قريبة من بعض", 1000);
  assert.ok(partial.length > 0 && partial.length < 20 && !partial.endsWith(" "));
  assert.ok("رتبت لكم الجدول وخليت الأنشطة قريبة من بعض".startsWith(partial));
  assert.equal(heardPortion("كلمةطويلةجدًابدونفراغات", 300), "", "less than one word was heard");
}

console.log("realtime call controller tests passed");
