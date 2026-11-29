import assert from "node:assert/strict";
import { createVoiceCall } from "./voice-call.ts";

function setup(requestReply) {
  const microphones = [];
  const spoken = [];
  const states = [];
  const requests = [];
  const visibleReplies = [];
  let reviews = 0;
  const call = createVoiceCall({
    createRecognition() {
      const mic = { start() { this.started = true; }, abort() { this.aborted = true; } };
      microphones.push(mic);
      return mic;
    },
    requestReply(text) { requests.push(text); return requestReply(text); },
    speak(text, done, failed) {
      const speech = { text, done, failed, cancelled: false };
      spoken.push(speech);
      return () => { speech.cancelled = true; };
    },
    onHeard() {},
    onState(state) { states.push(state); },
    onReply(text) { visibleReplies.push(text); },
    onReview() { reviews += 1; },
  });
  return { call, requests, microphones, spoken, states, visibleReplies, reviews: () => reviews };
}

function recognize(mic, text, isFinal = true) {
  mic.onresult({ results: [{ isFinal, 0: { transcript: text } }] });
}

const multi = setup(async (text) => ({ text: `رد على ${text}` }));
multi.call.start();
assert.equal(multi.microphones[0].lang, "ar-SA");
recognize(multi.microphones[0], "هلا", false);
assert.equal(multi.requests.length, 0);
recognize(multi.microphones[0], "هلا ونيس");
assert.equal(multi.requests.length, 0, "wait for the mic to close before requesting a reply");
multi.microphones[0].onend();
await Promise.resolve();
assert.deepEqual(multi.requests, ["هلا ونيس"]);
assert.equal(multi.microphones.length, 1, "microphone must stay closed during playback");
assert.equal(multi.visibleReplies[0], "رد على هلا ونيس");
multi.spoken[0].done();
assert.equal(multi.microphones.length, 2, "resume listening automatically after the reply");
recognize(multi.microphones[1], "كيف الحال؟");
multi.microphones[1].onend();
await Promise.resolve();
assert.deepEqual(multi.requests, ["هلا ونيس", "كيف الحال؟"]);
multi.call.stop();
assert.equal(multi.spoken[1].cancelled, true);
multi.spoken[1].done();
assert.equal(multi.microphones.length, 2, "late playback callbacks must not reopen the mic");

let finishReply;
const pending = setup(() => new Promise((resolve) => { finishReply = resolve; }));
pending.call.start();
recognize(pending.microphones[0], "سولف معي");
pending.microphones[0].onend();
pending.call.stop();
finishReply({ text: "أبشر" });
await Promise.resolve();
assert.equal(pending.spoken.length, 0, "a response arriving after hangup must not play");

const review = setup(async () => ({ text: "راجع الاقتراح", needsReview: true }));
review.call.start();
recognize(review.microphones[0], "قصر الجولة");
review.microphones[0].onend();
await Promise.resolve();
review.spoken[0].done();
assert.equal(review.reviews(), 1);
assert.equal(review.microphones.length, 1, "proposal review requires a visitor decision outside the call");

const silent = setup(async () => ({ text: "رد" }));
silent.call.start();
silent.microphones[0].onerror({ error: "no-speech" });
assert.equal(silent.states.at(-1), "paused");
assert.equal(silent.microphones[0].aborted, true);
assert.equal(silent.requests.length, 0);

// ————— V9.1 — الصوت البديل: مقاطعة، تبديل لغة، وصوت رجالي عربي حيث يتوفر —————
{
  const { createSpeechOnsetDetector, pickSpeechVoice, speechLocale } = await import("./voice-call.ts");
  // المقاطعة: ونيس يسكت فورًا ويسمع، والرد القديم لا يُستأنف.
  const microphones = [];
  const spoken = [];
  const states = [];
  let watching = 0;
  let stoppedWatching = 0;
  let hear = null;
  const call = createVoiceCall({
    createRecognition() { const mic = { start() {}, abort() {} }; microphones.push(mic); return mic; },
    requestReply: async (text) => (text === "hello" ? { text: "Hi there", language: "en" } : { text: "رتبت لكم الجدول وخليت الأنشطة قريبة من بعض" }),
    speak(text, done, failed, locale) { const speech = { text, locale, cancelled: false, done }; spoken.push(speech); return () => { speech.cancelled = true; }; },
    onHeard() {}, onState(state) { states.push(state); }, onReply() {}, onReview() {},
    watchInterruption(interrupt) { watching += 1; hear = interrupt; return () => { stoppedWatching += 1; }; },
  });
  call.start();
  recognize(microphones[0], "رتب لي يومي");
  microphones[0].onend();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(states.at(-1), "speaking");
  assert.equal(watching, 1, "the visitor's voice is watched for while WANEES speaks");
  assert.equal(spoken[0].locale, "ar-SA", "Saudi Arabic is the default");
  hear(); // the visitor starts talking over the reply
  assert.equal(spoken[0].cancelled, true, "the voice stops mid-sentence");
  assert.equal(stoppedWatching, 1, "the microphone watcher is released before recognition takes the microphone");
  assert.equal(states.at(-1), "listening");
  assert.equal(microphones.length, 2, "a new listening turn starts at once");
  assert.equal(call.interrupt(), false, "nothing to interrupt while listening");
  spoken[0].done(); // a late end of the cancelled speech changes nothing
  assert.equal(microphones.length, 2);
  // تبديل اللغة: الرد بالإنجليزية يُنطق ويُسمع بعده بالإنجليزية، حتى يغيّر الزائر.
  recognize(microphones[1], "hello");
  microphones[1].onend();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(spoken[1].locale, "en-US");
  assert.equal(call.interrupt(), true, "the on-screen «تكلّم الآن» button does the same as the watcher");
  assert.equal(microphones[2].lang, "en-US", "the next turn listens in the visitor's language");
  call.stop();
  assert.equal(speechLocale("ar"), "ar-SA");
  assert.equal(speechLocale(undefined), "ar-SA");
  assert.equal(speechLocale("fr"), "fr-FR");
  assert.equal(speechLocale("ur"), "ur-PK");

  // اختيار الصوت: رجالي سعودي أولًا، ثم رجالي عربي، ثم أي صوت باللغة؛ بدونها يُترك للمتصفح.
  const voices = [
    { name: "Microsoft Zira - English (United States)", lang: "en-US" },
    { name: "Laila", lang: "ar-EG" },
    { name: "Microsoft Hamed Online (Natural) - Arabic (Saudi Arabia)", lang: "ar-SA" },
    { name: "Microsoft Zariyah Online (Natural) - Arabic (Saudi Arabia)", lang: "ar-SA" },
    { name: "Daniel", lang: "en-GB" },
  ];
  assert.match(pickSpeechVoice(voices, "ar-SA").name, /Hamed/);
  assert.match(pickSpeechVoice([voices[1], { name: "Maged", lang: "ar_001" }], "ar-SA").name, /Maged/, "a male Arabic voice of another locale beats a female one");
  assert.match(pickSpeechVoice([voices[3], voices[1]], "ar-SA").name, /Zariyah/, "with no known male voice, the Saudi locale still wins");
  assert.equal(pickSpeechVoice([voices[1]], "ar-SA").name, "Laila", "any Arabic voice is better than none");
  assert.match(pickSpeechVoice(voices, "en-US").name, /Daniel/);
  assert.equal(pickSpeechVoice(voices, "ur-PK"), null, "no voice in the language: the browser's default is used");
  assert.equal(pickSpeechVoice([], "ar-SA"), null);

  // كاشف بداية كلام الزائر: يعاير على صوت ونيس نفسه، ولا ينطلق من ارتفاع عابر.
  const steady = createSpeechOnsetDetector();
  let fired = false;
  for (let at = 0; at <= 3000; at += 16) fired ||= steady.push(0.2 + 0.05 * Math.sin(at / 90), at);
  assert.equal(fired, false, "WANEES's own voice at a steady level never interrupts itself");
  const spike = createSpeechOnsetDetector();
  let spiked = false;
  for (let at = 0; at <= 1500; at += 16) spiked ||= spike.push(at >= 800 && at < 900 ? 0.9 : 0.15, at);
  assert.equal(spiked, false, "a short bang (100 ms) is not speech");
  const talk = createSpeechOnsetDetector();
  let heardAt = null;
  for (let at = 0; at <= 2000 && heardAt === null; at += 16) if (talk.push(at >= 800 ? 0.7 : 0.15, at)) heardAt = at;
  assert.ok(heardAt !== null && heardAt - 800 >= 240 && heardAt - 800 < 320, `the visitor is heard about a quarter of a second after starting (${heardAt - 800} ms)`);
  const quiet = createSpeechOnsetDetector();
  let quietFired = false;
  for (let at = 0; at <= 1500; at += 16) quietFired ||= quiet.push(at >= 600 ? 0.1 : 0.01, at);
  assert.equal(quietFired, false, "a level under the floor is room noise");
}

console.log("voice call lifecycle: multi-turn, hangup, silence, and review passed");
