// مكالمة «ونيس» الحية في المتصفح: صوت ثنائي الاتجاه عبر WebRTC مع OpenAI Realtime.
// النموذج الصوتي يتكلم فقط؛ الحقائق والتعديلات تأتي من أدوات تستدعي محرك WANEES الحتمي.
// لا يُخزَّن صوت ولا نص كامل في المتصفح.
import type { VoiceCallState } from "./voice-call.ts";
import { SPOKEN_IDENTITY_CORRECTION, spokenReplyLeaks } from "./agent-guardrails.ts";
import { createAudioMeter, type AudioMeter } from "./audio-meter.ts";
import { APP_VIEWS, type AppView } from "./app-capabilities.ts";

/** Told to a tool while it runs: the visitor has spoken again since the call was made. */
export type ToolCallInfo = { isStale: () => boolean };

export type RealtimeToolHandlers = {
  ask_wanees_engine: (args: { request: string; itemId?: string }, info: ToolCallInfo) => Promise<unknown>;
  /** V9.1: shows the map, the route, the plan or an item inside the call; resolves once it is on the screen. */
  show_in_app?: (args: { view: AppView; itemId?: string; /** V9.4: where a route starts when the visitor named it. */ fromId?: string }, info: ToolCallInfo) => Promise<unknown>;
  respond_to_proposal: (args: { decision: "accept" | "keep_current" }) => Promise<unknown>;
  /** الزائر وافق على الخطة المعروضة: يتحقق التطبيق من حفظها ثم يعرض التأكيد. */
  confirm_plan?: () => Promise<unknown>;
  /** V9.1: the visitor said no to a suggestion WANEES made; remembered so it is not offered again. */
  decline_suggestion?: (args: { itemId: string }) => Promise<unknown>;
  /** The visitor's opinion of a stop: the stop by name and 1–5 stars, recorded for this visit only. */
  note_stop_feedback?: (args: { activity: string; rating: number }) => Promise<unknown>;
  end_call: () => Promise<unknown> | unknown;
};

export type CallTurn = { role: "visitor" | "assistant"; text: string; /** The visitor cut this reply; `text` is the part they heard. */ interrupted?: boolean };

export type RealtimeControllerOptions = {
  send: (event: Record<string, unknown>) => void;
  tools: RealtimeToolHandlers;
  onState: (state: VoiceCallState) => void;
  onHeard: (text: string) => void;
  onReply: (text: string) => void;
  onTurn?: (turn: CallTurn) => void;
  onEnd: () => void;
  /** الحارس قطع ردًا صوتيًا (لا يُمرَّر نص الرد). */
  onGuardrail?: (kind: "identity-leak") => void;
  /**
   * V9.1 barge-in: the visitor started speaking over WANEES. Called at once, before anything is sent, so the
   * transport can silence the speaker in the same tick.
   */
  onBargeIn?: () => void;
  /** مهلة الإنهاء بعد طلب end_call إن لم يُسمع وداع (ملّي ثانية). */
  endGraceMs?: number;
  /** After a stale tool result, how long to wait for the server's own response to the newer speech (ms). */
  followUpGraceMs?: number;
  now?: () => number;
};

type FunctionCall = { type: "function_call"; name: string; call_id: string; arguments?: string; status?: string };

function parseArguments(raw: string | undefined) {
  try {
    const value = JSON.parse(raw || "{}");
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** Roughly how fast the voice speaks, in transcript characters per second; used only to cut the on-screen log. */
const SPOKEN_CHARS_PER_SECOND = 13;

/**
 * The part of a reply the visitor actually heard before cutting it. The transcript arrives ahead of the
 * audio, so the played time decides how much of it was spoken; the cut falls on a word boundary. The
 * conversation the model sees is truncated by the Realtime server itself (WebRTC output buffer); this keeps
 * the app's own log in step with it.
 */
export function heardPortion(transcript: string, playedMs: number) {
  const text = transcript.trim();
  if (!text || playedMs <= 0) return "";
  const limit = Math.floor((playedMs / 1000) * SPOKEN_CHARS_PER_SECOND);
  if (limit >= text.length) return text;
  const cut = text.slice(0, limit);
  const boundary = cut.lastIndexOf(" ");
  return (boundary > 0 ? cut.slice(0, boundary) : "").trim();
}

const STALE_NOTE = "الزائر تكلم بعد هذا الطلب وطلب شيئًا أحدث. هذه نتيجة الطلب السابق: لا تشرحها. الإجراء نفسه (إن وُجد) اكتمل فعلًا وحالته في النتيجة؛ تعامل مع طلبه الأخير.";
const CANCELLED_NOTE = "الزائر قاطع قبل تنفيذ هذا الطلب، فلم يُنفَّذ شيء. تعامل مع كلامه الأخير.";

// يحوّل أحداث Realtime إلى حالة المكالمة ويشغّل الأدوات. منفصل عن WebRTC ليُختبر وحده.
export function createRealtimeController(options: RealtimeControllerOptions) {
  const now = options.now ?? (() => Date.now());
  let replyText = "";
  let speaking = false;
  let endRequested = false;
  let ended = false;
  let endTimer: ReturnType<typeof setTimeout> | undefined;
  let followUpTimer: ReturnType<typeof setTimeout> | undefined;
  // Nudges wait for a pause: never mid-response (the API rejects a second response), mid-tool or before start.
  let started = false;
  let responding = false;
  let toolsRunning = 0;
  const pendingNudges: string[] = [];
  let guardTripped = false;
  let correctionPending = false;
  let leakedItemId: string | null = null;
  // V9.1 barge-in. `turn` counts the visitor's utterances: anything begun under an older turn is stale.
  let turn = 0;
  let responseTurn = -1;
  let userSpeaking = false;
  let interrupted = false;
  let audioStartedAt: number | null = null;
  let lastContext = "";
  const SPEAK_PREFIX = "\u0001say:";
  let lineInFlight: string | null = null;
  const lineRetried = new Set<string>();
  const flushNudge = () => {
    if (!started || responding || toolsRunning > 0 || userSpeaking || ended || endRequested || !pendingNudges.length) return;
    responding = true;
    const next = pendingNudges.shift()!;
    // A line the app asked for must reach the visitor: if this response is cut before it is heard (a
    // noise, a cough, the visitor's own voice), it is said once more at the next quiet moment.
    lineInFlight = next.startsWith(SPEAK_PREFIX) ? next : null;
    (next.startsWith(SPEAK_PREFIX) ? speakEvents(next.slice(SPEAK_PREFIX.length)) : nudgeEvents(next)).forEach((event) => options.send(event));
  };

  const finish = () => {
    if (ended) return;
    ended = true;
    clearTimeout(endTimer);
    clearTimeout(followUpTimer);
    options.onEnd();
  };

  /** The visitor speaks over WANEES: stop the voice now, cancel the rest, and listen. */
  function bargeIn() {
    const heard = heardPortion(replyText, audioStartedAt === null ? 0 : now() - audioStartedAt);
    interrupted = true;
    // First the speaker (same tick), then the server: nothing queued may play after this point.
    options.onBargeIn?.();
    if (responding) options.send({ type: "response.cancel" });
    options.send({ type: "output_audio_buffer.clear" });
    speaking = false;
    audioStartedAt = null;
    replyText = "";
    if (heard) {
      options.onReply(`${heard}…`);
      options.onTurn?.({ role: "assistant", text: `${heard}…`, interrupted: true });
    } else options.onReply("");
  }

  async function runTool(call: FunctionCall, info: ToolCallInfo) {
    const args = parseArguments(call.arguments);
    const itemId = typeof args.item_id === "string" && args.item_id.trim() ? args.item_id.trim().slice(0, 120) : undefined;
    try {
      if (call.name === "ask_wanees_engine") {
        const request = typeof args.request === "string" ? args.request.trim().slice(0, 500) : "";
        if (!request) return { error: "empty_request" };
        return await options.tools.ask_wanees_engine({ request, ...(itemId ? { itemId } : {}) }, info);
      }
      if (call.name === "show_in_app") {
        const view = APP_VIEWS.find((name) => name === args.view);
        if (!view) return { shown: false, error: "unknown_view" };
        if (!options.tools.show_in_app) return { shown: false, error: "unavailable" };
        const fromId = typeof args.from_id === "string" && args.from_id.trim() ? args.from_id.trim().slice(0, 120) : undefined;
        return await options.tools.show_in_app({ view, ...(itemId ? { itemId } : {}), ...(fromId ? { fromId } : {}) }, info);
      }
      if (call.name === "respond_to_proposal") {
        const decision = args.decision === "accept" ? "accept" : args.decision === "keep_current" ? "keep_current" : null;
        if (!decision) return { error: "invalid_decision" };
        return await options.tools.respond_to_proposal({ decision });
      }
      if (call.name === "confirm_plan") {
        if (!options.tools.confirm_plan) return { error: "unavailable" };
        return await options.tools.confirm_plan();
      }
      if (call.name === "decline_suggestion") {
        if (!itemId) return { error: "missing_item" };
        if (!options.tools.decline_suggestion) return { error: "unavailable" };
        return await options.tools.decline_suggestion({ itemId });
      }
      if (call.name === "note_stop_feedback") {
        const activity = typeof args.activity === "string" ? args.activity.trim().slice(0, 160) : "";
        const rating = typeof args.rating === "number" ? Math.round(args.rating) : Number.NaN;
        if (!activity || !Number.isInteger(rating) || rating < 1 || rating > 5) return { error: "invalid_feedback" };
        if (!options.tools.note_stop_feedback) return { error: "unavailable" };
        return await options.tools.note_stop_feedback({ activity, rating });
      }
      if (call.name === "end_call") {
        endRequested = true;
        await options.tools.end_call();
        return { ok: true };
      }
      return { error: "unknown_tool" };
    } catch {
      return { error: "tool_failed", note: "تعذر الوصول للنظام الآن ولم يُنفَّذ الطلب. لا تقل إنه تم؛ قلها باختصار واقترح المحاولة مرة ثانية أو الكتابة." };
    }
  }

  const sendOutput = (call: FunctionCall, output: unknown) =>
    options.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output: JSON.stringify(output ?? null) } });

  async function handleFunctionCalls(calls: FunctionCall[], startedTurn: number) {
    options.onState("thinking");
    toolsRunning += 1;
    try {
      for (const call of calls) {
        // The visitor already moved on before this call began: it is not run at all.
        if (turn !== startedTurn) {
          sendOutput(call, { cancelled: true, note: CANCELLED_NOTE });
          continue;
        }
        const output = await runTool(call, { isStale: () => turn !== startedTurn });
        if (ended) return;
        // The action is real even when the reply to it is no longer wanted: the result is still recorded,
        // marked as old, so the model works from the true state and does not narrate it.
        sendOutput(call, turn !== startedTurn && output && typeof output === "object" ? { ...(output as Record<string, unknown>), قديمة: true, ملاحظة: STALE_NOTE } : output);
      }
    } finally {
      toolsRunning -= 1;
    }
    if (ended) return;
    if (endRequested) {
      endTimer = setTimeout(finish, speaking ? 8_000 : options.endGraceMs ?? 1_500);
      return;
    }
    if (turn === startedTurn) {
      if (responding) return;
      responding = true;
      options.send({ type: "response.create" });
      return;
    }
    // Stale: the server answers the newer speech by itself (create_response). Only if it does not, ask once.
    if (!userSpeaking && !responding) options.onState("listening");
    clearTimeout(followUpTimer);
    followUpTimer = setTimeout(() => {
      if (ended || responding || userSpeaking || toolsRunning > 0 || responseTurn >= turn) return;
      responding = true;
      options.send({ type: "response.create" });
    }, options.followUpGraceMs ?? 900);
  }

  function handle(event: Record<string, any>) {
    if (ended || !event || typeof event.type !== "string") return;
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        turn += 1;
        userSpeaking = true;
        // «مع السلامة» said back over the goodbye is not an interruption: the call ends as asked.
        if ((speaking || responding) && !endRequested) bargeIn();
        options.onState("listening");
        break;
      case "input_audio_buffer.speech_stopped":
        userSpeaking = false;
        options.onState("thinking");
        break;
      case "conversation.item.input_audio_transcription.completed": {
        const text = String(event.transcript ?? "").trim().slice(0, 500);
        if (text) {
          options.onHeard(text);
          options.onTurn?.({ role: "visitor", text });
        }
        break;
      }
      case "response.created":
        responding = true;
        responseTurn = turn;
        replyText = "";
        guardTripped = false;
        interrupted = false;
        audioStartedAt = null;
        break;
      case "response.output_audio_transcript.delta":
        if (guardTripped || interrupted) break;
        replyText += String(event.delta ?? "");
        if (spokenReplyLeaks(replyText)) {
          // The voice started naming a model provider or its internals: stop the audio now, drop the
          // item from the conversation, and say the fixed identity line once this response is done.
          guardTripped = true;
          leakedItemId = typeof event.item_id === "string" ? event.item_id : null;
          correctionPending = true;
          options.onBargeIn?.();
          options.send({ type: "response.cancel" });
          options.send({ type: "output_audio_buffer.clear" });
          options.onReply("");
          options.onGuardrail?.("identity-leak");
          break;
        }
        options.onReply(replyText.trim());
        break;
      case "response.output_audio_transcript.done": {
        // A reply the visitor cut was already logged as the part they heard.
        const text = guardTripped || interrupted ? "" : String(event.transcript ?? replyText).trim();
        replyText = "";
        if (text) {
          options.onReply(text);
          options.onTurn?.({ role: "assistant", text });
        }
        break;
      }
      case "output_audio_buffer.started":
        if (interrupted) break;
        speaking = true;
        audioStartedAt = now();
        options.onState("speaking");
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        speaking = false;
        audioStartedAt = null;
        if (endRequested) {
          clearTimeout(endTimer);
          endTimer = setTimeout(finish, 300);
        } else if (!userSpeaking && toolsRunning === 0) {
          options.onState("listening");
        }
        break;
      case "response.done": {
        responding = false;
        if (correctionPending) {
          // Tool calls from a cut response are dropped: the visitor never heard what led to them.
          correctionPending = false;
          if (leakedItemId) options.send({ type: "conversation.item.delete", item_id: leakedItemId });
          leakedItemId = null;
          responding = true;
          correctionEvents().forEach((item) => options.send(item));
          break;
        }
        const output = Array.isArray(event.response?.output) ? event.response.output : [];
        const calls = output.filter((item: any) => item?.type === "function_call" && typeof item.call_id === "string") as FunctionCall[];
        const cut = interrupted || event.response?.status === "cancelled";
        if (cut && lineInFlight && !lineRetried.has(lineInFlight)) { lineRetried.add(lineInFlight); pendingNudges.unshift(lineInFlight); }
        lineInFlight = null;
        if (cut) {
          // The visitor spoke over this response: its tool calls are not run. A finished call item still
          // gets an output so the conversation stays well-formed; the server answers the new speech itself.
          for (const call of calls) if (call.status === undefined || call.status === "completed") sendOutput(call, { cancelled: true, note: CANCELLED_NOTE });
          break;
        }
        if (calls.length) void handleFunctionCalls(calls, turn);
        else {
          if (!speaking && !endRequested && !userSpeaking) options.onState("listening");
          flushNudge();
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    handle,
    start() { started = true; responding = true; options.send({ type: "response.create" }); },
    /** يقول تنبيهًا استباقيًا عند أول سكتة (بعد الرد الجاري). */
    notify(text: string) { pendingNudges.push(text); flushNudge(); },
    /** Says one exact line at the first quiet moment (after the reply under way). */
    say(line: string) { if (line.trim()) { pendingNudges.push(SPEAK_PREFIX + line.trim()); flushNudge(); } },
    /**
     * V9.1: the visitor changed what the screen shows (tapped a card, opened the map, approved by button).
     * The new state joins the conversation as system context without asking for a spoken reply.
     */
    context(text: string) {
      const value = text.trim().slice(0, 1200);
      if (!started || ended || !value || value === lastContext) return;
      lastContext = value;
      options.send({ type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text: `<screen_state>\n${value}\n</screen_state>` }] } });
    },
    stop() { finish(); },
    get ended() { return ended; },
    /** The visitor's utterance count: anything started under an older value is stale. */
    get turn() { return turn; },
  };
}

export type RealtimeCallHandle = {
  stop: () => void;
  setMuted: (muted: boolean) => void;
  /** تنبيه استباقي من المحرك: يُقال للزائر بصوت ونيس أثناء المكالمة. */
  notify: (text: string) => void;
  /** يقول جملة محددة كما هي عند أول سكتة. */
  say: (line: string) => void;
  /** يكتم صوت ونيس في السماعة (المكالمة تبقى شغالة). */
  setSpeakerMuted: (muted: boolean) => void;
  /** مقياس الصوت الفعلي: ميكروفون الزائر وصوت ونيس، لموجات شاشة المكالمة. لا تسجيل. */
  meters: () => { mic: AudioMeter | null; voice: AudioMeter | null };
  /** مخارج الصوت المتاحة (سماعة الجوال، سماعة بلوتوث…) حيث يدعم المتصفح اختيارها؛ قائمة فارغة إذا لا. */
  outputs: () => Promise<Array<{ id: string; label: string }>>;
  /** يحوّل صوت ونيس إلى المخرج المختار. false إذا المتصفح لا يدعم أو رفض. */
  setOutput: (deviceId: string) => Promise<boolean>;
  /** V9.1: what the visitor's screen shows now; joins the conversation as context, no spoken reply. */
  context: (text: string) => void;
  /** V9.1: a visual update finished this many ms after its tool result arrived (for the evaluation). */
  markUi: (ms: number) => void;
  /** قياسات المكالمة للتقييم (docs/VOICE_EVALUATION.md): زمن البدء، وزمن أول صوت بعد كل دور للزائر، وزمن إيقاف الصوت عند المقاطعة، وزمن تحديث الواجهة. أرقام فقط. */
  timings: () => CallTimings;
};

export type CallTimings = {
  startMs: number | null;
  /** End of the visitor's speech → first audio of the reply. */
  replyMs: number[];
  /** Visitor speech detected over WANEES → speaker silenced locally (same tick), and → server confirmed the buffer cleared. */
  bargeInLocalMs: number[];
  bargeInServerMs: number[];
  /** Tool result received → the screen showed it. */
  uiMs: number[];
};

/** يقيس من أحداث Realtime نفسها: نهاية كلام الزائر ← أول صوت من الرد. منفصل ليُختبر وحده. */
export function createCallTimer(now: () => number = () => Date.now()) {
  const startedAt = now();
  let startMs: number | null = null;
  let stoppedAt: number | null = null;
  let bargeAt: number | null = null;
  const replyMs: number[] = [];
  const bargeInLocalMs: number[] = [];
  const bargeInServerMs: number[] = [];
  const uiMs: number[] = [];
  const keep = (list: number[], value: number) => { list.push(Math.max(0, Math.round(value))); if (list.length > 50) list.shift(); };
  return {
    opened() { if (startMs === null) startMs = now() - startedAt; },
    event(type: unknown) {
      if (type === "input_audio_buffer.speech_stopped") stoppedAt = now();
      else if (stoppedAt !== null && (type === "response.output_audio.delta" || type === "response.output_audio_transcript.delta" || type === "output_audio_buffer.started")) {
        keep(replyMs, now() - stoppedAt);
        stoppedAt = null;
      }
      if (bargeAt !== null && type === "output_audio_buffer.cleared") {
        keep(bargeInServerMs, now() - bargeAt);
        bargeAt = null;
      }
    },
    /** The visitor's speech was detected over WANEES at `detectedAt`; the speaker is silent now. */
    bargeIn(detectedAt: number) {
      bargeAt = detectedAt;
      keep(bargeInLocalMs, now() - detectedAt);
    },
    ui(ms: number) { keep(uiMs, ms); },
    timings: (): CallTimings => ({ startMs, replyMs: [...replyMs], bargeInLocalMs: [...bargeInLocalMs], bargeInServerMs: [...bargeInServerMs], uiMs: [...uiMs] }),
  };
}

/** بعد قطع رد سرّب مزوّد النموذج: الصوت يقول سطر الهوية الثابت فقط. */
export function correctionEvents() {
  return [
    { type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text: `<system_correction>${SPOKEN_IDENTITY_CORRECTION}</system_correction>` }] } },
    { type: "response.create", response: { instructions: `قل للزائر هذا النص فقط بصوتك الطبيعي ثم اسكت واسمع: «${SPOKEN_IDENTITY_CORRECTION}»`, tool_choice: "none" } },
  ];
}

/** حدث نظام يطلب من الصوت أن ينقل تنبيهًا حتميًا كما هو، ثم يسمع الزائر. */
/** V9.4.1: the voice says exactly this line and nothing about how it reached it (no «a card appeared»). */
export function speakEvents(line: string) {
  return [{ type: "response.create", response: { instructions: `قل للزائر هذا النص فقط بصوتك الطبيعي ثم اسكت واسمع، ولا تضف عليه ولا تصف الشاشة: «${line.slice(0, 300)}»`, tool_choice: "none" } }];
}

export function nudgeEvents(text: string) {
  return [
    { type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text: `<system_nudge>${text.slice(0, 400)}</system_nudge>` }] } },
    { type: "response.create" },
  ];
}

type StartOptions = Omit<RealtimeControllerOptions, "send" | "onEnd"> & {
  clientSecret: string;
  onEnd: (reason: "ended" | "error") => void;
};

// يفتح اتصال WebRTC: ميكروفون الزائر ← نموذج الصوت → سماعة الزائر، وقناة بيانات للأحداث والأدوات.
export async function startRealtimeCall(options: StartOptions): Promise<RealtimeCallHandle> {
  const pc = new RTCPeerConnection();
  const audio = document.createElement("audio");
  audio.autoplay = true;
  let mic: MediaStream | null = null;
  let closed = false;
  let controller: ReturnType<typeof createRealtimeController> | null = null;
  const timer = createCallTimer();
  // Analysers for the call screen's waveform. Optional: a browser without Web Audio still gets the call.
  let audioContext: AudioContext | null = null;
  let micMeter: AudioMeter | null = null;
  let voiceMeter: AudioMeter | null = null;
  const meterContext = () => {
    if (audioContext) return audioContext;
    try {
      const Ctor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      audioContext = Ctor ? new Ctor() : null;
    } catch { audioContext = null; }
    return audioContext;
  };

  const close = (reason: "ended" | "error") => {
    if (closed) return;
    closed = true;
    clearTimeout(bargeTimer);
    micMeter?.close();
    voiceMeter?.close();
    void audioContext?.close().catch(() => undefined);
    try { channel.close(); } catch { /* already closed */ }
    try { pc.close(); } catch { /* already closed */ }
    mic?.getTracks().forEach((track) => track.stop());
    audio.srcObject = null;
    options.onEnd(reason);
  };

  pc.ontrack = (event) => {
    audio.srcObject = event.streams[0];
    const context = meterContext();
    if (context && event.streams[0]) {
      voiceMeter?.close();
      voiceMeter = createAudioMeter(context, event.streams[0]);
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed" || pc.connectionState === "disconnected") close("error");
  };
  const channel = pc.createDataChannel("oai-events");
  const send = (event: Record<string, unknown>) => {
    if (channel.readyState === "open") channel.send(JSON.stringify(event));
  };
  // V9.1 barge-in: the speaker is silenced in the same tick the visitor's speech is detected, without
  // waiting for the server. The server drops its queued audio (output_audio_buffer.clear); the speaker
  // opens again when it confirms, when the next reply starts, or after a short safety delay.
  let speakerMuted = false;
  let bargeMuted = false;
  let bargeTimer: ReturnType<typeof setTimeout> | undefined;
  let eventAt = 0;
  const applyMute = () => { audio.muted = speakerMuted || bargeMuted; };
  const releaseBarge = () => { clearTimeout(bargeTimer); if (bargeMuted) { bargeMuted = false; applyMute(); } };
  controller = createRealtimeController({
    ...options,
    send,
    onEnd: () => close("ended"),
    onBargeIn: () => {
      bargeMuted = true;
      applyMute();
      timer.bargeIn(eventAt || Date.now());
      clearTimeout(bargeTimer);
      bargeTimer = setTimeout(releaseBarge, 1_500);
      options.onBargeIn?.();
    },
  });
  channel.onmessage = (message) => {
    try {
      const event = JSON.parse(String(message.data));
      eventAt = Date.now();
      timer.event(event?.type);
      if (event?.type === "output_audio_buffer.cleared" || event?.type === "output_audio_buffer.started") releaseBarge();
      controller?.handle(event);
    } catch { /* ignore malformed event */ }
  };
  channel.onopen = () => {
    timer.opened();
    options.onState("speaking");
    controller?.start();
  };

  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    for (const track of mic.getAudioTracks()) pc.addTrack(track, mic);
    const context = meterContext();
    if (context) micMeter = createAudioMeter(context, mic);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const response = await fetch("https://api.openai.com/v1/realtime/calls", {
      method: "POST",
      body: offer.sdp,
      headers: { Authorization: `Bearer ${options.clientSecret}`, "Content-Type": "application/sdp" },
    });
    if (!response.ok) throw new Error(`realtime_sdp_${response.status}`);
    await pc.setRemoteDescription({ type: "answer", sdp: await response.text() });
  } catch (error) {
    close("error");
    throw error;
  }

  return {
    stop: () => close("ended"),
    setMuted: (muted) => mic?.getAudioTracks().forEach((track) => { track.enabled = !muted; }),
    notify: (text) => { if (!closed) controller?.notify(text); },
    say: (line) => { if (!closed) controller?.say(line); },
    setSpeakerMuted: (muted) => { speakerMuted = muted; applyMute(); },
    context: (text) => { if (!closed) controller?.context(text); },
    markUi: (ms) => timer.ui(ms),
    meters: () => ({ mic: micMeter, voice: voiceMeter }),
    timings: () => timer.timings(),
    outputs: async () => {
      const sink = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof sink.setSinkId !== "function" || !navigator.mediaDevices?.enumerateDevices) return [];
      try {
        const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "audiooutput" && device.label);
        return devices.map((device) => ({ id: device.deviceId, label: device.label }));
      } catch { return []; }
    },
    setOutput: async (deviceId) => {
      const sink = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof sink.setSinkId !== "function") return false;
      try { await sink.setSinkId(deviceId); return true; } catch { return false; }
    },
  };
}
