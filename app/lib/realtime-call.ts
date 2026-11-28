// مكالمة «ونيس» الحية في المتصفح: صوت ثنائي الاتجاه عبر WebRTC مع OpenAI Realtime.
// النموذج الصوتي يتكلم فقط؛ الحقائق والتعديلات تأتي من أدوات تستدعي محرك WANEES الحتمي.
// لا يُخزَّن صوت ولا نص كامل في المتصفح.
import type { VoiceCallState } from "./voice-call.ts";
import { SPOKEN_IDENTITY_CORRECTION, spokenReplyLeaks } from "./agent-guardrails.ts";
import { createAudioMeter, type AudioMeter } from "./audio-meter.ts";
import { readMapRequest } from "./map-request.ts";

export type RealtimeToolHandlers = {
  ask_wanees_engine: (args: { request: string }) => Promise<unknown>;
  respond_to_proposal: (args: { decision: "accept" | "keep_current" }) => Promise<unknown>;
  /** الزائر وافق على الخطة المعروضة: يتحقق التطبيق من حفظها ثم يعرض التأكيد. */
  confirm_plan?: () => Promise<unknown>;
  /** «وش رايك في X؟» answered: the stop by name and 1–5 stars, recorded for this visit only. */
  note_stop_feedback?: (args: { activity: string; rating: number }) => Promise<unknown>;
  end_call: () => Promise<unknown> | unknown;
};

export type RealtimeControllerOptions = {
  send: (event: Record<string, unknown>) => void;
  tools: RealtimeToolHandlers;
  onState: (state: VoiceCallState) => void;
  onHeard: (text: string) => void;
  onReply: (text: string) => void;
  onTurn?: (turn: { role: "visitor" | "assistant"; text: string }) => void;
  onEnd: () => void;
  /** الحارس قطع ردًا صوتيًا (لا يُمرَّر نص الرد). */
  onGuardrail?: (kind: "identity-leak") => void;
  /** مهلة الإنهاء بعد طلب end_call إن لم يُسمع وداع (ملّي ثانية). */
  endGraceMs?: number;
};

type FunctionCall = { type: "function_call"; name: string; call_id: string; arguments?: string };
type SpeechTurn = { id: string | null; transcript: Promise<boolean>; resolve: (heard: boolean) => void; settled: boolean; map: Promise<unknown> | null };

function parseArguments(raw: string | undefined) {
  try {
    const value = JSON.parse(raw || "{}");
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

// يحوّل أحداث Realtime إلى حالة المكالمة ويشغّل الأدوات. منفصل عن WebRTC ليُختبر وحده.
export function createRealtimeController(options: RealtimeControllerOptions) {
  let replyText = "";
  let speaking = false;
  let endRequested = false;
  let ended = false;
  let endTimer: ReturnType<typeof setTimeout> | undefined;
  // Nudges wait for a pause: never mid-response (the API rejects a second response) or before start.
  let started = false;
  let responding = false;
  const pendingNudges: string[] = [];
  let guardTripped = false;
  let correctionPending = false;
  let leakedItemId: string | null = null;
  let speechTurn: SpeechTurn | null = null;
  const responseTurns = new Map<string, SpeechTurn | null>();
  const flushNudge = () => {
    if (!started || responding || ended || endRequested || !pendingNudges.length) return;
    responding = true;
    nudgeEvents(pendingNudges.shift()!).forEach((event) => options.send(event));
  };

  const finish = () => {
    if (ended) return;
    ended = true;
    clearTimeout(endTimer);
    options.onEnd();
  };

  async function runTool(call: FunctionCall, readOnlyMap: Promise<unknown> | null) {
    const args = parseArguments(call.arguments);
    try {
      // A recognized map turn is read-only. Reuse the literal request, not the model's paraphrase.
      if (readOnlyMap) return call.name === "ask_wanees_engine" ? await readOnlyMap : { error: "map_request_is_read_only" };
      if (call.name === "ask_wanees_engine") {
        const request = typeof args.request === "string" ? args.request.trim().slice(0, 500) : "";
        if (!request) return { error: "empty_request" };
        return await options.tools.ask_wanees_engine({ request });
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
      return { error: "tool_failed", note: "تعذر الوصول للنظام الآن؛ اعتذر باختصار واقترح المحاولة مرة ثانية أو الكتابة." };
    }
  }

  async function handleFunctionCalls(calls: FunctionCall[], turn: SpeechTurn | null) {
    options.onState("thinking");
    let heard = true;
    if (turn) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try { heard = await Promise.race([turn.transcript, new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 2000); })]); }
      finally { clearTimeout(timer); }
    }
    if (ended) return;
    const readOnlyMap = turn?.map ?? null;
    for (const call of calls) {
      const output = turn && turn !== speechTurn ? { error: "superseded_turn" }
        : !heard ? { error: "unclear_utterance", note: "لم يصل كلام واضح. لا تنفّذ أي تغيير؛ اطلب من الزائر يعيد طلبه." }
        : await runTool(call, readOnlyMap);
      if (ended) return;
      options.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output: JSON.stringify(output ?? null) } });
    }
    if (turn && turn !== speechTurn) return;
    if (endRequested) {
      endTimer = setTimeout(finish, speaking ? 8_000 : options.endGraceMs ?? 1_500);
      return;
    }
    if (responding) return;
    responding = true;
    options.send({ type: "response.create" });
  }

  function handle(event: Record<string, any>) {
    if (ended || !event || typeof event.type !== "string") return;
    switch (event.type) {
      case "input_audio_buffer.speech_started":
        speechTurn?.resolve(false);
        {
          let resolve!: SpeechTurn["resolve"];
          const transcript = new Promise<boolean>((complete) => { resolve = complete; });
          speechTurn = { id: typeof event.item_id === "string" ? event.item_id : null, transcript, resolve, settled: false, map: null };
        }
        options.onState("listening");
        break;
      case "input_audio_buffer.speech_stopped":
        options.onState("thinking");
        break;
      case "conversation.item.input_audio_transcription.completed": {
        const text = String(event.transcript ?? "").trim().slice(0, 500);
        const turn = speechTurn;
        if (turn?.id && event.item_id && turn.id !== event.item_id) break;
        if (turn?.settled) break;
        if (text) {
          options.onHeard(text);
          options.onTurn?.({ role: "visitor", text });
          if (turn && readMapRequest(text)) {
            turn.map = Promise.resolve().then(() => options.tools.ask_wanees_engine({ request: text })).catch(() => ({
              error: "tool_failed", note: "تعذر فتح الخريطة. لا تقل إنها فُتحت؛ اطلب منه المحاولة أو فتح تبويب الخريطة.",
            }));
          }
        }
        if (turn) { turn.settled = true; turn.resolve(Boolean(text)); }
        break;
      }
      case "conversation.item.input_audio_transcription.failed": {
        const turn = speechTurn;
        if (turn && (!turn.id || !event.item_id || turn.id === event.item_id)) {
          turn.settled = true;
          turn.resolve(false);
        }
        break;
      }
      case "response.created":
        if (typeof event.response?.id === "string") responseTurns.set(event.response.id, speechTurn);
        responding = true;
        replyText = "";
        guardTripped = false;
        break;
      case "response.output_audio_transcript.delta":
        if (guardTripped) break;
        replyText += String(event.delta ?? "");
        if (spokenReplyLeaks(replyText)) {
          // The voice started naming a model provider or its internals: stop the audio now, drop the
          // item from the conversation, and say the fixed identity line once this response is done.
          guardTripped = true;
          leakedItemId = typeof event.item_id === "string" ? event.item_id : null;
          correctionPending = true;
          options.send({ type: "response.cancel" });
          options.send({ type: "output_audio_buffer.clear" });
          options.onReply("");
          options.onGuardrail?.("identity-leak");
          break;
        }
        options.onReply(replyText.trim());
        break;
      case "response.output_audio_transcript.done": {
        const text = guardTripped ? "" : String(event.transcript ?? replyText).trim();
        replyText = "";
        if (text) {
          options.onReply(text);
          options.onTurn?.({ role: "assistant", text });
        }
        break;
      }
      case "output_audio_buffer.started":
        speaking = true;
        options.onState("speaking");
        break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared":
        speaking = false;
        if (endRequested) {
          clearTimeout(endTimer);
          endTimer = setTimeout(finish, 300);
        } else {
          options.onState("listening");
        }
        break;
      case "response.done": {
        responding = false;
        const responseId = typeof event.response?.id === "string" ? event.response.id : "";
        const turn = responseTurns.has(responseId) ? responseTurns.get(responseId) ?? null : speechTurn;
        responseTurns.delete(responseId);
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
        if (calls.length) void handleFunctionCalls(calls, turn);
        else {
          if (!speaking && !endRequested) options.onState("listening");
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
    stop() { finish(); },
    get ended() { return ended; },
  };
}

export type RealtimeCallHandle = {
  stop: () => void;
  setMuted: (muted: boolean) => void;
  /** تنبيه استباقي من المحرك: يُقال للزائر بصوت ونيس أثناء المكالمة. */
  notify: (text: string) => void;
  /** يكتم صوت ونيس في السماعة (المكالمة تبقى شغالة). */
  setSpeakerMuted: (muted: boolean) => void;
  /** مقياس الصوت الفعلي: ميكروفون الزائر وصوت ونيس، لموجات شاشة المكالمة. لا تسجيل. */
  meters: () => { mic: AudioMeter | null; voice: AudioMeter | null };
  /** مخارج الصوت المتاحة (سماعة الجوال، سماعة بلوتوث…) حيث يدعم المتصفح اختيارها؛ قائمة فارغة إذا لا. */
  outputs: () => Promise<Array<{ id: string; label: string }>>;
  /** يحوّل صوت ونيس إلى المخرج المختار. false إذا المتصفح لا يدعم أو رفض. */
  setOutput: (deviceId: string) => Promise<boolean>;
  /** قياسات المكالمة للتقييم (docs/VOICE_EVALUATION.md): زمن البدء، وزمن أول صوت بعد كل دور للزائر. أرقام فقط. */
  timings: () => CallTimings;
};

export type CallTimings = { startMs: number | null; replyMs: number[] };

/** يقيس من أحداث Realtime نفسها: نهاية كلام الزائر ← أول صوت من الرد. منفصل ليُختبر وحده. */
export function createCallTimer(now: () => number = () => Date.now()) {
  const startedAt = now();
  let startMs: number | null = null;
  let stoppedAt: number | null = null;
  const replyMs: number[] = [];
  return {
    opened() { if (startMs === null) startMs = now() - startedAt; },
    event(type: unknown) {
      if (type === "input_audio_buffer.speech_stopped") stoppedAt = now();
      else if (stoppedAt !== null && (type === "response.output_audio.delta" || type === "response.output_audio_transcript.delta" || type === "output_audio_buffer.started")) {
        replyMs.push(now() - stoppedAt);
        if (replyMs.length > 50) replyMs.shift();
        stoppedAt = null;
      }
    },
    timings: (): CallTimings => ({ startMs, replyMs: [...replyMs] }),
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
  controller = createRealtimeController({ ...options, send, onEnd: () => close("ended") });
  channel.onmessage = (message) => {
    try {
      const event = JSON.parse(String(message.data));
      timer.event(event?.type);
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
    setSpeakerMuted: (muted) => { audio.muted = muted; },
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
