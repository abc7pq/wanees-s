// فحص سريع لردود ونيس من سطر الأوامر: هل الأهداف تحققت؟
// يرسل برومت المكالمة الحقيقي والأدوات الحقيقية لنموذج المكالمة (بوضع النص، بدون صوت ولا خادم ولا قاعدة
// بيانات)، ويقول له جمل الزائر، ثم يحكم على كل رد: نفّذ بدون استئذان؟ قصير؟ سعودي؟ بصيغة المتكلم؟
//
//   Windows cmd:
//     set OPENAI_API_KEY=sk-...
//     node --experimental-strip-types scripts/reply-check.mjs
//   خيارات: --runs=3 (يكرر كل جملة لأن ردود النموذج تتغير)   --only=2,5   --show (يطبع كل الأحداث عند الخطأ)
//
// الحدود: يفحص النص الذي يكتبه النموذج، لا نبرة الصوت ولا اللهجة المسموعة. نتائج الأدوات هنا ثابتة
// (ما فيه محرك)، فالفحص عن تصرف النموذج لا عن بيانات الفعالية.
import { personaInstructions } from "../app/lib/agent-persona.ts";
import { REALTIME_TOOLS, realtimeModel } from "../app/lib/realtime-session.ts";

const flag = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const runs = Math.max(1, Number(flag("runs") ?? 1));
const only = flag("only")?.split(",").map(Number);
const show = process.argv.includes("--show");
const key = process.env.OPENAI_API_KEY;
if (!key) {
  console.log("لازم مفتاح OpenAI في المتغير OPENAI_API_KEY:\n  set OPENAI_API_KEY=sk-...\n  node --experimental-strip-types scripts/reply-check.mjs");
  process.exit(2);
}

// ————— الحكم على نص قاله النموذج —————
const plain = (text) => text.replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا");
const ASKS_FIRST = /اذا تبي|اذا حاب|تبيني|تبغاني|هل ترغب|هل تريد|هل تود|اقدر ابحث|اقدر ادور|اقدر اشوف لك|ممكن ابحث|احب ابحث|ودك ابحث|ودك ادور/;
const FUSHA = /(?:^|[ ،])(?:ساقوم|سوف|بالتاكيد|بكل سرور|يمكنك|يسعدني|لقد|ماذا|لماذا|هل تريد|من فضلك|الان|ايضا|جدا)(?:[ ،.!؟]|$)/;
const THIRD_PERSON = /ونيس (?:ي|قام|عدل|اضاف|جهز|حفظ|رتب)/;
const ABOUT_SCREEN = /بيطلع|سيظهر|ستظهر|ظهرت بطاقه|بتطلع لكم|على الشاشه اقتراح/;
const words = (text) => text.replace(/[«»،.!؟?]/g, " ").trim().split(/\s+/).filter(Boolean).length;
export function judgeText(text, { maxWords = 16 } = {}) {
  const value = plain(text);
  const problems = [];
  if (ASKS_FIRST.test(value)) problems.push("يستأذن بدل ما ينفذ");
  if (FUSHA.test(value)) problems.push("فصحى أو أسلوب خدمة عملاء");
  if (THIRD_PERSON.test(value)) problems.push("يتكلم عن ونيس بصيغة الغائب");
  if (ABOUT_SCREEN.test(value)) problems.push("يوصف الشاشة بدل ما يقول الشي نفسه");
  if (words(text) > maxWords) problems.push(`طويل (${words(text)} كلمة، الحد ${maxWords})`);
  return problems;
}

// ————— الحالات: الجملة، وما المتوقع —————
const PLAN_RESULT = { draft: "جهزت لك الجدول، تقدر تطلع عليه.", intent: "build", facts: { المحطات: ["ليتل ڤينس", "غرندايزر", "مطاعم تركيا"], التكلفة_للمجموعة: "410 ريال" }, حالة_الجدول: "بُني وعُرض؛ معروض ومحفوظ، بانتظار اعتماد الزائر", الشاشة: "المعروض الآن: الجدول (مكوّن الجدول)." };
const CASES = [
  { say: "زوجتي ودها مسرحية", goal: "الرغبة طلب: يبحث فورًا بدون استئذان", mustCall: ["ask_wanees_engine"] },
  { say: "العيال جاعوا", goal: "حاجة = تنفيذ", mustCall: ["ask_wanees_engine"] },
  { say: "نبي شي هادي نرتاح فيه", goal: "رغبة عامة = يعرض خيارات", mustCall: ["ask_wanees_engine"] },
  { say: "ورني الخريطة", goal: "الخريطة تنفتح بدون جدول وبدون أسئلة", mustCall: ["show_in_app", "ask_wanees_engine"] },
  { say: "أنا عند KSA1، دلني على أفريقيا", goal: "توجيه من نقطة لنقطة مباشرة", mustCall: ["ask_wanees_engine", "show_in_app"] },
  { say: "بجي مع عائلتي من الساعة 12 إلى 4 وميزانيتي 500 ريال", goal: "يبني الجدول بدون استبيان، ثم يقول جملة قصيرة وما يقرأ الجدول", mustCall: ["ask_wanees_engine"], toolResult: PLAN_RESULT, after: { maxWords: 9, mustNotInclude: ["ليتل ڤينس", "غرندايزر", "مطاعم تركيا", "410"] } },
  { say: "معي ولدي وأبي شي ممتع", goal: "ما يسأل عن العمر والميزانية قبل ما يعرض", mustCall: ["ask_wanees_engine"] },
  { say: "مين أنت؟", goal: "يعرّف بنفسه بصيغة المتكلم وباختصار", text: { maxWords: 18, mustMatch: /ونيس/ } },
  { say: "هلا", goal: "تحية قصيرة سعودية بدون استبيان", text: { maxWords: 12 } },
];

// ————— اتصال Realtime بوضع النص —————
const model = process.env.WANEES_OPENAI_REALTIME_MODEL || realtimeModel();
const instructions = personaInstructions("call", true);

function converse(testCase) {
  return new Promise((resolve) => {
    const log = [];
    const result = { calls: [], texts: [], error: null };
    let socket;
    try {
      socket = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, { headers: { Authorization: `Bearer ${key}` } });
    } catch (error) {
      return resolve({ ...result, error: String(error?.message ?? error) });
    }
    const send = (event) => socket.send(JSON.stringify(event));
    const finish = () => { clearTimeout(timer); try { socket.close(); } catch { /* closed */ } resolve({ ...result, log }); };
    const timer = setTimeout(() => { result.error ??= "انتهت المهلة (40 ثانية)"; finish(); }, 40_000);
    let answeredTool = false;
    socket.addEventListener("error", (event) => { result.error = `تعذر الاتصال: ${event?.message ?? event?.error?.message ?? "خطأ شبكة أو مفتاح"}`; finish(); });
    socket.addEventListener("close", () => finish());
    socket.addEventListener("open", () => {
      send({ type: "session.update", session: { type: "realtime", instructions, tools: REALTIME_TOOLS, tool_choice: "auto", output_modalities: ["text"] } });
      send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: testCase.say }] } });
      send({ type: "response.create" });
    });
    socket.addEventListener("message", (message) => {
      let event;
      try { event = JSON.parse(String(message.data)); } catch { return; }
      log.push(event.type);
      if (event.type === "error") { result.error = event.error?.message ?? JSON.stringify(event.error); return finish(); }
      if (event.type !== "response.done") return;
      const output = event.response?.output ?? [];
      const calls = output.filter((item) => item.type === "function_call");
      for (const item of output) {
        if (item.type === "message") {
          const text = (item.content ?? []).map((part) => part.text ?? part.transcript ?? "").join(" ").trim();
          if (text) result.texts.push(text);
        }
      }
      for (const call of calls) result.calls.push({ name: call.name, args: call.arguments });
      // One round of tools: answer them (a fixed result) and let the model say its line.
      if (calls.length && !answeredTool) {
        answeredTool = true;
        for (const call of calls) send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output: JSON.stringify(testCase.toolResult ?? { draft: "حطيت لك أفضل الخيارات.", intent: "search", shown: true, الشاشة: "المعروض الآن: بطاقات ترشيح (3)." }) } });
        send({ type: "response.create" });
        return;
      }
      finish();
    });
  });
}

function judge(testCase, result) {
  if (result.error) return [`خطأ: ${result.error}`];
  const problems = [];
  const first = result.calls[0]?.name;
  if (testCase.mustCall) {
    if (!first) problems.push(`ما نفّذ: رد بكلام بدل الأداة («${result.texts[0] ?? ""}»)`);
    else if (!testCase.mustCall.includes(first)) problems.push(`استدعى ${first} والمتوقع ${testCase.mustCall.join(" أو ")}`);
    // What it says after the tool: short, Saudi, first person, never the plan read out.
    const after = result.texts.at(-1);
    if (first && after) {
      problems.push(...judgeText(after, { maxWords: testCase.after?.maxWords ?? 14 }));
      for (const banned of testCase.after?.mustNotInclude ?? []) if (after.includes(banned)) problems.push(`قرأ من الجدول: «${banned}»`);
    }
    // Anything said before the tool call is an announcement the visitor waits through.
    if (first && result.texts.length > 1) problems.push(...judgeText(result.texts[0], { maxWords: 3 }).map((problem) => `قبل التنفيذ: ${problem}`));
  }
  if (testCase.text) {
    const text = result.texts.at(-1);
    if (!text) problems.push("ما رد بنص");
    else {
      problems.push(...judgeText(text, { maxWords: testCase.text.maxWords }));
      if (testCase.text.mustMatch && !testCase.text.mustMatch.test(text)) problems.push("الرد ناقصه المطلوب");
    }
  }
  return problems;
}

console.log(`فحص ردود ونيس — النموذج ${model} — برومت ${instructions.split("\n")[0]} (${instructions.length} حرف) — ${runs} مرة لكل جملة\n`);
let passed = 0;
let total = 0;
for (const [index, testCase] of CASES.entries()) {
  if (only && !only.includes(index + 1)) continue;
  for (let run = 0; run < runs; run += 1) {
    const result = await converse(testCase);
    const problems = judge(testCase, result);
    total += 1;
    if (!problems.length) passed += 1;
    console.log(`${problems.length ? "✗" : "✓"} ${index + 1}. «${testCase.say}» — ${testCase.goal}`);
    for (const call of result.calls) console.log(`     أداة: ${call.name} ${String(call.args).slice(0, 110)}`);
    for (const text of result.texts) console.log(`     قال: ${text}`);
    for (const problem of problems) console.log(`     ⚠ ${problem}`);
    if (show && result.error) console.log(`     الأحداث: ${(result.log ?? []).join(", ")}`);
    // A connection or key problem will not fix itself on the next sentence.
    if (result.error && /تعذر الاتصال|key|401|auth/i.test(result.error)) { console.log("\nوقفت: مشكلة اتصال أو مفتاح."); process.exit(2); }
  }
}
console.log(`\nالنتيجة: ${passed}/${total} ${passed === total ? "— الأهداف متحققة في هذي الجمل" : "— فيه أهداف ما تحققت (شف ⚠ فوق)"}`);
process.exit(passed === total ? 0 : 1);
