import assert from "node:assert/strict";
import { createRealtimeController } from "./realtime-call.ts";
import { namedMapTargets, readMapRequest, renderableMapTarget, uniqueMapTarget } from "./map-request.ts";

for (const text of ["ورّني الخريطة", "ممكن تفتح الخريطة؟", "Can you show me the venue map?", "Where is the map?", "Show my route on the map"]) assert.deepEqual(readMapRequest(text), { kind: "venue" });
assert.deepEqual(readMapRequest("Show it on the map"), { kind: "previous" });
assert.deepEqual(readMapRequest("Show Africa on the map"), { kind: "named", query: "africa" });
for (const text of ["Don't open the map", "دلني على أقرب حمام", "How do I use the map?"]) assert.equal(readMapRequest(text), null);
const mapCatalog = {
  locations: new Map([["west", { id: "west", label: "West washroom", aliases: ["washroom"] }], ["east", { id: "east", label: "East washroom", aliases: ["washroom"] }]]),
  zones: new Map([["amazon", { id: "amazon", name: "Amazonia" }]]),
  activities: new Map([["show", { id: "show", name: "عرض أمازونيا", name_en: "Amazonia Awakens", zone: "amazon" }]]),
  routeGraphNodes: new Map([["missing-pin", { id: "missing-pin", label: "Path node", zone: "amazon" }]]),
};
assert.deepEqual(namedMapTargets("washroom", mapCatalog), ["west", "east"], "a shared alias stays ambiguous");
assert.deepEqual(namedMapTargets("Amazonia Awakens", mapCatalog), ["show"]);
assert.deepEqual(renderableMapTarget("show", mapCatalog), { focusId: "amazon", label: "عرض أمازونيا", zoneLabel: "Amazonia" });
assert.equal(renderableMapTarget("missing-pin", mapCatalog)?.focusId, "amazon");
assert.equal(renderableMapTarget("stale-id", mapCatalog), null);
assert.equal(uniqueMapTarget(["west", "east"], mapCatalog), null);
assert.deepEqual(uniqueMapTarget(["show", "amazon"], mapCatalog), { id: "amazon", focusId: "amazon", label: "Amazonia", zoneLabel: null });

function harness(overrides = {}) {
  const sent = [];
  const states = [];
  const turns = [];
  const calls = [];
  let ended = 0;
  const controller = createRealtimeController({
    send: (event) => sent.push(event),
    onState: (state) => states.push(state),
    onHeard: () => {},
    onReply: () => {},
    onTurn: (turn) => turns.push(turn),
    onEnd: () => { ended += 1; },
    endGraceMs: 5,
    tools: {
      ask_wanees_engine: async (args) => { calls.push(["ask", args]); return { draft: "ok", facts: { البيانات: [] } }; },
      respond_to_proposal: async (args) => { calls.push(["proposal", args]); return { outcome: "applied" }; },
      end_call: () => { calls.push(["end"]); },
      ...overrides,
    },
  });
  return { controller, sent, states, turns, calls, get ended() { return ended; } };
}

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

{
  const h = harness();
  h.controller.handle({ type: "input_audio_buffer.speech_started", item_id: "stale" });
  h.controller.handle({ type: "response.created", response: { id: "old-response" } });
  h.controller.handle({ type: "response.done", response: { id: "old-response", output: [
    { type: "function_call", name: "respond_to_proposal", call_id: "stale-accept", arguments: '{"decision":"accept"}' },
  ] } });
  h.controller.handle({ type: "input_audio_buffer.speech_started", item_id: "latest" });
  h.controller.handle({ type: "response.created", response: { id: "new-response" } });
  await tick();
  assert.deepEqual(h.calls, [], "superseded turns cannot accept a proposal");
  assert.ok(!h.sent.some((event) => event.type === "response.create"), "stale tool results do not interrupt the new response");
}

{
  const h = harness();
  h.controller.handle({ type: "input_audio_buffer.speech_started", item_id: "map-turn" });
  h.controller.handle({ type: "conversation.item.input_audio_transcription.completed", item_id: "map-turn", transcript: "ورّنيها على الخريطة" });
  await tick();
  assert.deepEqual(h.calls, [["ask", { request: "ورّنيها على الخريطة" }]], "the map opens without waiting for the voice model to call a tool");
  h.controller.handle({ type: "response.done", response: { output: [
    { type: "function_call", name: "ask_wanees_engine", call_id: "map-tool", arguments: '{"request":"دلني عليها"}' },
    { type: "function_call", name: "respond_to_proposal", call_id: "unexpected-change", arguments: '{"decision":"accept"}' },
  ] } });
  await tick();
  assert.equal(h.calls.length, 1, "the tool reuses the map result and does not change a plan");
  h.controller.handle({ type: "input_audio_buffer.speech_started", item_id: "next-turn" });
  h.controller.handle({ type: "conversation.item.input_audio_transcription.completed", item_id: "map-turn", transcript: "اعرض الخريطة" });
  h.controller.handle({ type: "conversation.item.input_audio_transcription.completed", item_id: "next-turn", transcript: "وين المخرج؟" });
  h.controller.handle({ type: "response.done", response: { output: [{ type: "function_call", name: "ask_wanees_engine", call_id: "next-tool", arguments: '{"request":"وين المخرج؟"}' }] } });
  await tick();
  assert.deepEqual(h.calls.at(-1), ["ask", { request: "وين المخرج؟" }], "old transcripts do not hijack a later turn");
}

{
  const h = harness();
  h.controller.handle({ type: "input_audio_buffer.speech_started", item_id: "delayed" });
  h.controller.handle({ type: "response.created", response: { id: "before-transcription" } });
  h.controller.handle({ type: "response.done", response: { id: "before-transcription", output: [
    { type: "function_call", name: "ask_wanees_engine", call_id: "lookup", arguments: '{"request":"دلني عليها"}' },
    { type: "function_call", name: "respond_to_proposal", call_id: "accept", arguments: '{"decision":"accept"}' },
  ] } });
  await tick();
  assert.deepEqual(h.calls, [], "tools wait for the utterance even when the voice model finishes first");
  h.controller.handle({ type: "conversation.item.input_audio_transcription.completed", item_id: "delayed", transcript: "اعرض الخريطة" });
  await tick();
  assert.deepEqual(h.calls, [["ask", { request: "اعرض الخريطة" }]]);
  const blocked = h.sent.find((event) => event.item?.call_id === "accept");
  assert.equal(JSON.parse(blocked.item.output).error, "map_request_is_read_only");
}

{
  const h = harness();
  h.controller.start();
  assert.deepEqual(h.sent[0], { type: "response.create" }, "the call opens with the personal greeting");
  h.controller.handle({ type: "input_audio_buffer.speech_started" });
  h.controller.handle({ type: "conversation.item.input_audio_transcription.completed", transcript: "  وش يناسب العيال؟ " });
  h.controller.handle({ type: "response.output_audio_transcript.done", transcript: "ثواني أشيّك لك" });
  h.controller.handle({ type: "output_audio_buffer.started" });
  h.controller.handle({ type: "output_audio_buffer.stopped" });
  assert.deepEqual(h.turns, [{ role: "visitor", text: "وش يناسب العيال؟" }, { role: "assistant", text: "ثواني أشيّك لك" }]);
  assert.deepEqual(h.states, ["listening", "speaking", "listening"]);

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
  assert.deepEqual(timer.timings(), { startMs: 800, replyMs: [640] });
}

console.log("realtime call controller tests passed");
