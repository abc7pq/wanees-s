export type VoiceCallState = "idle" | "listening" | "thinking" | "speaking" | "paused" | "error";
/** `language` is the reply language the server understood (ar, en, fr, ur); the next turn listens in it. */
export type VoiceReply = { text: string; needsReview?: boolean; language?: string };

// The browser-speech fallback (V9.1 §10): the same WANEES, one or two short sentences, Saudi Arabic by
// default, the visitor's language when they switch, and the voice stops when the visitor starts to speak,
// as far as the browser allows.

/** The recognition and speech locale for a reply language. Saudi Arabic unless the visitor switched. */
export function speechLocale(language: string | null | undefined) {
  return language === "en" ? "en-US" : language === "fr" ? "fr-FR" : language === "ur" ? "ur-PK" : "ar-SA";
}

type SpeechVoiceLike = { name: string; lang: string; localService?: boolean };
const MALE_VOICE_HINTS = ["hamed", "naayf", "maged", "majed", "tarik", "fahed", "shakir", "hamdan", "bassel", "abdullah", "moaz", "jamal", "taim", "omar", "male", "ذكر", "رجل", "daniel", "alex", "fred", "aaron", "arthur", "guy", "david", "mark", "thomas", "henri", "asad"];

/**
 * The installed voice closest to WANEES (a male Saudi voice): a male voice in the exact locale, then a male
 * voice in the language, then any voice in the locale, then any in the language. Null leaves the browser's
 * default for the utterance's language. Browsers do not say a voice's gender, so known names are the hint.
 */
export function pickSpeechVoice<T extends SpeechVoiceLike>(voices: readonly T[], locale: string): T | null {
  const language = locale.slice(0, 2).toLowerCase();
  const inLanguage = voices.filter((voice) => voice.lang.toLowerCase().replace("_", "-").startsWith(language));
  const inLocale = inLanguage.filter((voice) => voice.lang.toLowerCase().replace("_", "-") === locale.toLowerCase());
  const male = (voice: T) => MALE_VOICE_HINTS.some((hint) => voice.name.toLowerCase().includes(hint));
  return inLocale.find(male) ?? inLanguage.find(male) ?? inLocale[0] ?? inLanguage[0] ?? null;
}

/**
 * Hears the visitor start to speak while the browser voice is talking. The first moments set the baseline
 * (the room plus whatever of WANEES's own voice the microphone picks up); after that, a level clearly above
 * it that holds for a moment is the visitor. Pure, so the thresholds are tested without a microphone.
 */
export function createSpeechOnsetDetector(options: { calibrateMs?: number; holdMs?: number; ratio?: number; floor?: number } = {}) {
  const calibrateMs = options.calibrateMs ?? 400;
  const holdMs = options.holdMs ?? 240;
  const ratio = options.ratio ?? 2.2;
  const floor = options.floor ?? 0.14;
  let startedAt: number | null = null;
  let baseline = 0;
  let aboveSince: number | null = null;
  return {
    /** Feed one loudness sample (0..1) with its time in ms; true once the visitor is speaking. */
    push(level: number, at: number) {
      if (startedAt === null) startedAt = at;
      if (at - startedAt < calibrateMs) {
        baseline = Math.max(baseline, level);
        return false;
      }
      if (level > Math.max(floor, baseline * ratio)) {
        aboveSince ??= at;
        return at - aboveSince >= holdMs;
      }
      aboveSince = null;
      // The voice gets louder and quieter: let the baseline follow slowly so it never triggers on itself.
      baseline = Math.max(baseline * 0.995, Math.min(level, baseline * 1.5));
      return false;
    },
  };
}

export type VoiceRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
};

type VoiceCallOptions = {
  createRecognition: () => VoiceRecognition;
  requestReply: (text: string) => Promise<VoiceReply | null>;
  speak: (text: string, done: () => void, failed: () => void, locale: string) => (() => void);
  onState: (state: VoiceCallState) => void;
  onHeard: (text: string) => void;
  onReply: (text: string) => void;
  onReview: () => void;
  /**
   * V9.1 barge-in for the fallback: starts watching for the visitor's voice while WANEES speaks and calls
   * `interrupt` when it hears it. Returns how to stop watching. Optional: a browser that cannot do it still
   * has the on-screen «تكلّم الآن» button, which calls interrupt() on the call.
   */
  watchInterruption?: (interrupt: () => void) => (() => void);
};

export function createVoiceCall(options: VoiceCallOptions) {
  let active = false;
  let recognition: VoiceRecognition | null = null;
  let cancelSpeech: (() => void) | null = null;
  let stopWatching: (() => void) | null = null;
  let afterSpeech: (() => void) | null = null;
  let locale = speechLocale(null);
  let speechToken = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unwatch = () => { const stop = stopWatching; stopWatching = null; try { stop?.(); } catch { /* already stopped */ } };

  function detachRecognition() {
    const listening = recognition;
    recognition = null;
    if (listening) {
      listening.onresult = null;
      listening.onerror = null;
      listening.onend = null;
    }
    return listening;
  }

  function end(state: VoiceCallState = "idle") {
    active = false;
    clearTimeout(timer);
    const listening = detachRecognition();
    try { listening?.abort(); } catch { /* capture may already be closed */ }
    unwatch();
    afterSpeech = null;
    cancelSpeech?.();
    cancelSpeech = null;
    options.onState(state);
  }

  async function answer(text: string) {
    options.onState("thinking");
    let reply: VoiceReply | null;
    try {
      reply = await options.requestReply(text);
    } catch {
      if (active) end("error");
      return;
    }
    if (!active) return;
    if (!reply?.text) return end("paused");

    options.onReply(reply.text);
    options.onState("speaking");
    // The reply's language is the one the visitor is speaking: say it and listen for the next turn in it.
    if (reply.language) locale = speechLocale(reply.language);
    // One reply, one ending: a late «ended» from speech that was cut must not start another turn.
    const token = ++speechToken;
    const nextTurn = () => {
      if (!active || token !== speechToken) return;
      speechToken += 1;
      clearTimeout(timer);
      unwatch();
      afterSpeech = null;
      cancelSpeech = null;
      if (reply.needsReview) {
        end();
        options.onReview();
      } else {
        listen();
      }
    };
    const speechFailed = () => {
      if (active && token === speechToken) end("error");
    };
    timer = setTimeout(speechFailed, 55_000);
    try {
      cancelSpeech = options.speak(reply.text, nextTurn, speechFailed, locale);
      afterSpeech = nextTurn;
      // The visitor's voice over WANEES's: stop speaking at once and listen; the old reply is not resumed.
      if (options.watchInterruption) stopWatching = options.watchInterruption(() => interrupt());
    } catch {
      speechFailed();
    }
  }

  function interrupt() {
    if (!active || !cancelSpeech || !afterSpeech) return false;
    const next = afterSpeech;
    const cancel = cancelSpeech;
    cancelSpeech = null;
    afterSpeech = null;
    unwatch();
    clearTimeout(timer);
    cancel();
    next();
    return true;
  }

  function listen() {
    let heard = "";
    try {
      options.onState("listening");
      const current = options.createRecognition();
      recognition = current;
      current.lang = locale;
      current.continuous = false;
      current.interimResults = true;
      current.onresult = ({ results }) => {
        if (!active || recognition !== current) return;
        const segments = Array.from(results);
        heard = segments.filter((segment) => segment.isFinal)
          .map((segment) => segment[0]?.transcript ?? "").join(" ").trim().slice(0, 500);
        options.onHeard(segments.map((segment) => segment[0]?.transcript ?? "").join(" ").trim().slice(0, 500));
      };
      current.onend = () => {
        if (!active || recognition !== current) return;
        clearTimeout(timer);
        detachRecognition();
        if (heard) void answer(heard);
        else end("paused");
      };
      current.onerror = ({ error }) => {
        if (active && recognition === current) end(error === "no-speech" ? "paused" : "error");
      };
      timer = setTimeout(() => end("paused"), 30_000);
      current.start();
    } catch {
      end("error");
    }
  }

  return {
    start() {
      if (active) return;
      active = true;
      listen();
    },
    stop() { end(); },
    /** Stops WANEES mid-sentence and listens (the visitor spoke, or tapped «تكلّم الآن»). */
    interrupt,
  };
}
