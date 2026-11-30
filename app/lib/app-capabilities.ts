// وعي ونيس بإمكانيات التطبيق (V9.1 — Application Capability Awareness).
// سجل واحد لكل ما يستطيع ونيس فعله أو عرضه أو تحديثه فعليًا، مأخوذ من فحص الكود لا من التمني:
// لكل إمكانية: ماذا تفعل، متى تُستخدم، ما تحتاجه، ماذا يظهر للزائر، هل تحتاج موافقة، وكيف يُعرف نجاحها.
// الاختبار lib/app-capabilities-test.mjs يتأكد أن كل إمكانية هنا موصولة بمعالج حقيقي (نية في المحرك،
// أداة في جلسة المكالمة، أو عرض في شاشة المكالمة)، حتى لا يوصف للنموذج شيء غير موجود.

export type CapabilityChannel = "call" | "text" | "voice" | "kiosk";

/** What runs the capability: an engine intent, a realtime tool, or a view the call screen opens. */
export type CapabilityBinding =
  | { via: "engine"; intent: string }
  | { via: "tool"; tool: string }
  | { via: "view"; view: AppView };

export const APP_VIEWS = ["map", "directions", "plan", "plan_page", "item", "back"] as const;
export type AppView = (typeof APP_VIEWS)[number];

export type AppCapability = {
  id: string;
  /** ماذا تفعل؟ */
  what: string;
  /** متى يستخدمها ونيس؟ (مقاصد لا كلمات مفتاحية) */
  when: string;
  /** ما البيانات المطلوبة لتنفيذها؟ */
  needs: string;
  /** ما العنصر الذي ستعرضه؟ */
  shows: string;
  /** هل تحتاج إلى موافقة؟ */
  approval: string;
  /** كيف يعرف النموذج أنها نجحت؟ */
  success: string;
  binding: CapabilityBinding;
  channels: readonly CapabilityChannel[];
};

const ALL: readonly CapabilityChannel[] = ["call", "text", "voice", "kiosk"];
const OWN_ROUTE: readonly CapabilityChannel[] = ["call", "text", "voice"];
const CALL: readonly CapabilityChannel[] = ["call"];

export const APP_CAPABILITIES: readonly AppCapability[] = [
  {
    id: "plan.build",
    what: "يبني جدول الزيارة كاملًا من الكتالوج المنشور: المحطات ومواعيدها والمشي والانتظار والتكلفة للمجموعة، ومعه تحليل الوقت والميزانية المتبقيين وفرصة واحدة إن وُجدت.",
    when: "«رتب لي يومي»، أو أي وصف للزيارة (مين معه، وقت الوصول والمغادرة، الميزانية، وش يحبون).",
    needs: "أي جزء مما قاله الزائر؛ الناقص يكمله المحرك بافتراضات آمنة قابلة للتعديل. لا يُسأل عن شيء لا يمنع البناء.",
    shows: "الجدول بمكوّن الجدول الموجود كمسودة (في المكالمة: شاشة الخطة بملخصها وزر الاعتماد، والفرصة إن وُجدت تأتي بعدها في مشهد مستقل؛ في الشات: بطاقة الجدول تحت الرد).",
    approval: "يُعرض أولًا ويُحفظ كمسار الزائر، ثم يعتمده الزائر (بصوته عبر confirm_plan أو بزر الشاشة).",
    success: "النتيجة فيها «مسار_جديد_محفوظ» وحالة الشاشة تقول إن الجدول ظاهر.",
    binding: { via: "engine", intent: "build" },
    channels: OWN_ROUTE,
  },
  {
    id: "plan.update_details",
    what: "يحدّث معلومات الزيارة (أعمار، عدد، اهتمامات، ميزانية، وقت، كرسي متحرك أو عربة) ويعيد بناء المسار عليها.",
    when: "الزائر ذكر معلومة جديدة عنه أو عن من معه، أو غيّر وقته أو ميزانيته.",
    needs: "المعلومة كما قالها؛ لا يُخترع عمر ولا عدد.",
    shows: "الجدول المحدّث، أو بطاقة اقتراح إذا بدأت الزيارة.",
    approval: "قبل بداية الزيارة يُطبّق مباشرة؛ بعدها يصير اقتراحًا ينتظر الموافقة.",
    success: "«مسار_جديد_محفوظ» أو «اقتراح_بانتظار_موافقة_الزائر» في النتيجة.",
    binding: { via: "engine", intent: "profile" },
    channels: OWN_ROUTE,
  },
  {
    id: "plan.confirm",
    what: "يعتمد الخطة المعروضة بعد التحقق من حفظها في جدول الزائر.",
    when: "موافقة واضحة على الخطة المعروضة («اعتمد الجدول»، «تمام اعتمدها»).",
    needs: "خطة ظاهرة بحالة «بانتظار اعتماد الزائر».",
    shows: "شاشة تأكيد الحفظ مع زر «عرض جدولي».",
    approval: "موافقة الزائر الصوتية كافية.",
    success: "saved: true في النتيجة.",
    binding: { via: "tool", tool: "confirm_plan" },
    channels: CALL,
  },
  {
    id: "plan.add",
    what: "يضيف نشاطًا للمسار بعد التحقق من الوقت والميزانية والعمر، ويعيد حساب المواعيد.",
    when: "«أضفها»، «الثانية أحلى، أضفها»، أو موافقته على فرصة اقترحتها.",
    needs: "النشاط: اسمه، أو معرّفه من الشاشة في item_id.",
    shows: "الجدول بعد الإضافة، أو بطاقة اقتراح إذا لزم شيل محطة لإفساح مكان.",
    approval: "في المكالمة الأمر المباشر يُنفّذ فورًا إذا دخل النشاط بدون شيل شيء؛ غير ذلك اقتراح. في الشات من زر البطاقة.",
    success: "«تعديل_نُفّذ_بأمر_الزائر» مع «مسار_جديد_محفوظ»، أو اقتراح مفتوح.",
    binding: { via: "engine", intent: "add" },
    channels: OWN_ROUTE,
  },
  {
    id: "plan.remove",
    what: "يشيل محطة قادمة ويعيد ترتيب ما بعدها.",
    when: "«شيل…»، «ما أبي…»، «احذف…».",
    needs: "المحطة: اسمها، ترتيبها، أو معرّفها من الشاشة.",
    shows: "الجدول بعد الشيل، أو بطاقة اقتراح.",
    approval: "في المكالمة يُنفّذ فورًا إذا كان التغيير هو المطلوب فقط؛ غير ذلك اقتراح.",
    success: "«تعديل_نُفّذ_بأمر_الزائر» أو اقتراح مفتوح.",
    binding: { via: "engine", intent: "remove" },
    channels: OWN_ROUTE,
  },
  {
    id: "plan.swap",
    what: "يبدّل محطة ببديل: أرخص، أقرب، أهدى، أحمس، أو بنشاط يسمّيه الزائر.",
    when: "«بدّلها»، «المطعم غالي»، «بعيد»، «أبي شي أهدى مكانها».",
    needs: "المحطة المقصودة، ونوع البديل أو اسمه إن ذكره.",
    shows: "بطاقة الاقتراح بالتغيير (جديدة، تُشال، تغيّر وقتها).",
    approval: "البديل اللي يختاره المحرك اقتراح يحتاج موافقة؛ البديل اللي سمّاه الزائر في المكالمة يُنفّذ فورًا إذا دخل مكانها.",
    success: "اقتراح مفتوح، أو «تعديل_نُفّذ_بأمر_الزائر».",
    binding: { via: "engine", intent: "swap" },
    channels: OWN_ROUTE,
  },
  {
    id: "plan.move",
    what: "يغيّر ترتيب محطة في نفس المسار (قبل أو بعد محطة ثانية، أول شي، آخر شي) ويعيد حساب المواعيد بدون إضافة أو حذف.",
    when: "«خلها قبل المطعم»، «قدّم العرض»، «خل العشا آخر شي».",
    needs: "المحطة اللي تتحرك والمحطة المرجعية؛ «ها» = العنصر المحدد على الشاشة.",
    shows: "الجدول بالترتيب الجديد.",
    approval: "في المكالمة يُنفّذ فورًا؛ في الشات اقتراح يُعتمد من زره.",
    success: "«تعديل_نُفّذ_بأمر_الزائر»، أو سبب واضح إذا الترتيب ما يمشي (عرض بموعد ثابت).",
    binding: { via: "engine", intent: "move" },
    channels: OWN_ROUTE,
  },
  {
    id: "plan.shorten",
    what: "يخفف الجولة بشيل آخر محطة قادمة.",
    when: "«تعبنا»، «قصّر الجولة»، «نبي نطلع بدري».",
    needs: "مسار فيه محطات قادمة.",
    shows: "بطاقة الاقتراح.",
    approval: "اقتراح يحتاج موافقة.",
    success: "اقتراح مفتوح في النتيجة.",
    binding: { via: "engine", intent: "shorten" },
    channels: OWN_ROUTE,
  },
  {
    id: "plan.alternatives",
    what: "يعرض بدائل لمحطة بدون تغيير المسار.",
    when: "«وش البدائل؟»، «فيه شي غيرها؟».",
    needs: "المحطة المقصودة (الافتراضي: الجاية).",
    shows: "بطاقات البدائل.",
    approval: "لا يغيّر شيئًا؛ اختيار بديل يصير تبديلًا.",
    success: "بيانات فيها «بديل_مقترح_لا_يغير_المسار_حتى_يختاره».",
    binding: { via: "engine", intent: "alternatives" },
    channels: OWN_ROUTE,
  },
  {
    id: "proposal.respond",
    what: "ينفّذ قرار الزائر على اقتراح التعديل المفتوح.",
    when: "جوابه الواضح على اقتراح معروض: موافقة أو رفض.",
    needs: "اقتراح مفتوح (<active_proposal> أو حالة الشاشة).",
    shows: "تأكيد التعديل، أو الرجوع للمسار كما هو.",
    approval: "هذا هو الاعتماد نفسه.",
    success: "outcome: applied أو kept.",
    binding: { via: "tool", tool: "respond_to_proposal" },
    channels: CALL,
  },
  {
    id: "discover.recommend",
    what: "يرشّح أنشطة تناسب الزائر ومن معه، ويجاوب عن نشاط بعينه (سعر، موعد، مدة، حد عمر).",
    when: "«وش تنصحني؟»، «معي ولدي وأبي شي ممتع»، «عيالي طفشوا»، «كم سعرها؟».",
    needs: "لا شيء إلزامي؛ العمر غير المعروف يجعل الترشيح مشروطًا بحد العمر.",
    shows: "بطاقات الترشيح (حتى ثلاث) بالسعر والمدة وحد العمر.",
    approval: "لا يغيّر شيئًا.",
    success: "«البيانات» في النتيجة فيها الأنشطة، والشاشة تعرض بطاقاتها بمعرّفاتها.",
    binding: { via: "engine", intent: "search" },
    channels: ALL,
  },
  {
    id: "discover.compare",
    what: "المقارنة الذكية: يوازن بين خيارين (نشاطين، منطقتين، مطعمين، منتجين، تجربتين) لهذا الزائر تحديدًا على التكلفة والمدة والأجواء والمسافة والملاءمة، مع ميزانيته ووقته الباقيين ومن معه وما رفضه أو جرّبه، ويرشّح الأفضل بسببه.",
    when: "لا تنتظر كلمة «قارن»: «X ولا Y؟»، «محتار بينهم»، «أيهم أحسن؟»، «وش الفرق؟»، «مدري آخذ هذا أو ذاك»، أو أي تردد بين خيارين ظاهرين أو مذكورين. أرسل طلب الزائر كما قاله.",
    needs: "خياران يُفهمان من كلامه أو من الشاشة أو مما عُرض للتو؛ إذا ذكر واحدًا فقط والثاني على الشاشة أرسل معرّف المعروض في item_id.",
    shows: "بطاقتان متجاورتان بحقائق المقارنة، والمرشَّح عليه شارة «ترشيح ونيس» وسببه تحتهما، وزر الاختيار.",
    approval: "المقارنة لا تغيّر شيئًا. اختيار الزائر لأحدهما بالصوت («الأولى»، «خلنا على X») أو باللمس يضيفه لمساره، أو يبدّل به الآخر إذا كان الآخر في المسار.",
    success: "في النتيجة «مقارنة» و«ترشيح_ونيس» بسببه، والشاشة «بطاقتان جنب بعض للمقارنة». قل الترشيح وسببه بجملة قصيرة ولا تسرد البطاقتين.",
    binding: { via: "engine", intent: "compare" },
    channels: ALL,
  },
  {
    id: "discover.nearby",
    what: "أقرب مطاعم أو تسوق أو عروض أو جلسات أو خدمات (دورات مياه، مصلى، إسعاف، بوابات) بدقائق المشي من مكان الزائر، ومكان أي نشاط أو منطقة.",
    when: "«وين المطعم؟»، «وين أقرب شي للعيال؟»، «وين أقرب دورة مياه؟»، «تعبت أبي أقعد».",
    needs: "موقع حديث إن وُجد؛ وإلا البوابة أو المحطة الحالية ويُقال الأساس.",
    shows: "بطاقات الأماكن مع دقائق المشي، والوجهة الوحيدة تفتح خريطتها.",
    approval: "لا يغيّر شيئًا.",
    success: "«اتجاهات_المشي» أو قائمة الأماكن في النتيجة.",
    binding: { via: "engine", intent: "location" },
    channels: ALL,
  },
  {
    id: "discover.schedule",
    what: "العروض والأنشطة بمواعيد اللي تبدأ قريب.",
    when: "«وش العروض الجاية؟»، «وش فيه الحين؟».",
    needs: "لا شيء.",
    shows: "بطاقات العروض بمواعيدها.",
    approval: "لا يغيّر شيئًا.",
    success: "بيانات فيها «يبدأ» لكل عرض.",
    binding: { via: "engine", intent: "schedule" },
    channels: ALL,
  },
  {
    id: "route.status",
    what: "وين وصل الزائر في مساره: المحطة الجاية، وكم باقي من الوقت والميزانية.",
    when: "«وش باقي؟»، «وش محطتي الجاية؟».",
    needs: "مسار محفوظ.",
    shows: "الجدول.",
    approval: "لا يغيّر شيئًا.",
    success: "«المحطة_التالية» و«الموارد_المتبقية» في النتيجة.",
    binding: { via: "engine", intent: "status" },
    channels: OWN_ROUTE,
  },
  {
    id: "route.opportunities",
    what: "يحلل الوقت والميزانية المتبقيين ويرجع فرصة واحدة حقيقية على طريق الزائر (منتج عليه ترند من المنظّم، أكلة ناقصة من الجولة، عرض يبدأ قريب، نشاط قصير يملأ انتظارًا).",
    when: "تلقائيًا مع كل بناء أو إعادة بناء للمسار، وعند السؤال: «وش أسوي بالوقت الباقي؟»، «كم باقي من ميزانيتي؟».",
    needs: "مسار محفوظ.",
    shows: "في المكالمة: بطاقة الفرصة وحدها على الشاشة بزرّي «أضفه» و«لا شكرًا» (الجدول يختفي مؤقتًا ويرجع بعد رد الزائر: نفسه عند الرفض، ومحدّثًا والمحطة المضافة مميّزة عند الموافقة). في الشات: بطاقة تحت الرد.",
    approval: "اقتراح منك: يُضاف فقط إذا وافق الزائر؛ وإذا رفض يُسجَّل الرفض ولا يتكرر.",
    success: "«فرصة_مقترحة_تحتاج_موافقة_الزائر» بمعرّفها، أو تصريح أن لا فرصة الآن.",
    binding: { via: "engine", intent: "opportunity" },
    channels: OWN_ROUTE,
  },
  {
    id: "route.decline_suggestion",
    what: "يسجل رفض الزائر لفرصة اقترحها ونيس حتى لا تتكرر في هذه الزيارة.",
    when: "رفض واضح لفرصة معروضة («لا شكرًا»، «مو لازم»).",
    needs: "معرّف الفرصة من الشاشة أو النتيجة.",
    shows: "تختفي بطاقة الفرصة ويرجع الجدول السابق نفسه بلا تغيير.",
    approval: "لا.",
    success: "recorded: true.",
    binding: { via: "tool", tool: "decline_suggestion" },
    channels: CALL,
  },
  {
    id: "route.explain",
    what: "يشرح ليش اختير نشاط في المسار.",
    when: "«ليش هذي؟»، «ليش اخترت لي…؟».",
    needs: "المحطة المقصودة.",
    shows: "الجدول.",
    approval: "لا يغيّر شيئًا.",
    success: "أسباب_الترشيح في النتيجة.",
    binding: { via: "engine", intent: "explain" },
    channels: OWN_ROUTE,
  },
  {
    id: "live.crowd",
    what: "حالة الزحام في المناطق (قياس أو تقدير، ويُقال أيهما) وأهدى الخيارات.",
    when: "«كم الزحمة؟»، «وين أهدى؟».",
    needs: "لا شيء.",
    shows: "بطاقات الخيارات الأهدى.",
    approval: "لا يغيّر شيئًا.",
    success: "صفوف «زحام» بمصدرها في النتيجة.",
    binding: { via: "engine", intent: "crowd" },
    channels: ALL,
  },
  {
    id: "venue.faq",
    what: "ساعات العمل، والطقس في الموقع، وسعر التذكرة إذا كان في بيانات الفعالية (وإلا يوجَّه لقناة الحجز).",
    when: "«متى تقفلون؟»، «كيف الجو؟»، «بكم الدخول؟».",
    needs: "لا شيء.",
    shows: "نص الرد فقط.",
    approval: "لا يغيّر شيئًا.",
    success: "صف «الفعالية» في النتيجة.",
    binding: { via: "engine", intent: "faq" },
    channels: ALL,
  },
  {
    id: "staff.handoff",
    what: "يرفع بلاغًا أو طلب موظف لغرفة العمليات (طفل مفقود له أولوية).",
    when: "مشكلة، شكوى، طلب موظف، أو طفل مفقود (بعد توجيه السلامة أولًا).",
    needs: "وصف المشكلة؛ بيانات الاتصال تُحجب.",
    shows: "بطاقة البلاغ.",
    approval: "لا.",
    success: "«تحويل_للمشغل» في النتيجة؛ قبلها لا يُقال إن البلاغ أُرسل.",
    binding: { via: "engine", intent: "help" },
    channels: ALL,
  },
  {
    id: "view.map",
    what: "يعرض خريطة الفعالية الموجودة في التطبيق داخل المكالمة، مع محطات الزائر إن وُجدت. وظيفة مستقلة: لا تحتاج جدولًا ولا تضيف شيئًا له. «ورني المسار كامل» يرسم كل محطات الجدول بالترتيب (عبر المحرك).",
    when: "«ورني الخريطة»، «ورني منطقة كذا على الخريطة»، «ورني المسار كامل».",
    needs: "لا شيء؛ عنصر محدد اختياري للتركيز عليه. لا يشترط وجود جدول.",
    shows: "خريطة التطبيق في شاشة المكالمة.",
    approval: "لا.",
    success: "shown: true.",
    binding: { via: "view", view: "map" },
    channels: CALL,
  },
  {
    id: "view.directions",
    what: "يفتح التوجيه التفاعلي من نقطة إلى نقطة على خريطة التطبيق: الطريق من مكان الزائر (GPS إن توفر) أو من النقطة التي سماها إلى الوجهة، مع دقائق المشي والتعليمة الجاية. وظيفة مستقلة: تشتغل بدون جدول، ولا تضيف الوجهة للجدول.",
    when: "«كيف أروح له؟»، «دلني عليها»، «أنا عند KSA1، دلني على أفريقيا»، «اعرض لي الطريق من محطة لمحطة» (= المحطة الحالية والجاية، بدون سؤال).",
    needs: "الوجهة: معرّفها من الشاشة أو اسمها؛ بدون وجهة تُستخدم المحطة الجاية. نقطة الانطلاق: ما سماه الزائر (from_id) وإلا موقعه أو محطته الحالية أو البوابة.",
    shows: "الخريطة والطريق وبطاقة التوجيه داخل المكالمة.",
    approval: "لا.",
    success: "shown: true مع «إلى» و«دقائق_المشي» و«من»؛ shown: false مع السبب إذا تعذر.",
    binding: { via: "view", view: "directions" },
    channels: CALL,
  },
  {
    id: "view.plan",
    what: "يعرض جدول الزائر الحالي داخل المكالمة.",
    when: "«ورني جدولي»، «وش صار في الجدول؟».",
    needs: "مسار محفوظ.",
    shows: "شاشة الخطة بمحطاتها.",
    approval: "لا.",
    success: "shown: true مع عدد المحطات وحالة الاعتماد.",
    binding: { via: "view", view: "plan" },
    channels: CALL,
  },
  {
    id: "view.plan_page",
    what: "يفتح صفحة «مساري» في التطبيق والمكالمة شغالة (تتصغّر).",
    when: "«افتح صفحة الجدول»، «أبي أشوفه كامل».",
    needs: "لا شيء.",
    shows: "صفحة الجدول، والمكالمة في شريط صغير.",
    approval: "لا.",
    success: "shown: true.",
    binding: { via: "view", view: "plan_page" },
    channels: CALL,
  },
  {
    id: "view.item",
    what: "يعرض بطاقة تفاصيل عنصر واحد: صورته، وصفه، سعره، مدته، حد العمر.",
    when: "«ورني هذي»، «وش الثانية؟».",
    needs: "معرّف العنصر من الشاشة، أو اسمه.",
    shows: "بطاقة العنصر بزر الإضافة أو «على الخريطة».",
    approval: "لا.",
    success: "shown: true مع حقائق العنصر.",
    binding: { via: "view", view: "item" },
    channels: CALL,
  },
  {
    id: "view.back",
    what: "يرجع للعرض السابق في شاشة المكالمة.",
    when: "«رجعني»، «ارجع للبطاقات».",
    needs: "لا شيء.",
    shows: "العرض السابق.",
    approval: "لا.",
    success: "shown: true مع اسم العرض.",
    binding: { via: "view", view: "back" },
    channels: CALL,
  },
  {
    id: "visit.feedback",
    what: "يسجل رأي الزائر في محطة خلّصها ليحسّن الترشيحات التالية.",
    when: "الزائر عبّر عن رأيه في نشاط جرّبه.",
    needs: "اسم المحطة وتقدير واضح من كلامه (1 إلى 5).",
    shows: "لا شيء.",
    approval: "لا.",
    success: "recorded: true.",
    binding: { via: "tool", tool: "note_stop_feedback" },
    channels: CALL,
  },
  {
    id: "call.end",
    what: "ينهي المكالمة.",
    when: "الزائر ودّع أو طلب الإنهاء بوضوح.",
    needs: "وداع قصير قبلها.",
    shows: "تُغلق شاشة المكالمة.",
    approval: "لا.",
    success: "ok: true.",
    binding: { via: "tool", tool: "end_call" },
    channels: CALL,
  },
];

function invocation(capability: AppCapability) {
  if (capability.binding.via === "tool") return capability.binding.tool;
  if (capability.binding.via === "view") return `show_in_app(view="${capability.binding.view}")`;
  return "ask_wanees_engine";
}

/** Short names for the written channels, where one line is enough. */
export const CAPABILITY_LABELS: Record<string, string> = {
  "plan.build": "بناء جدول الزيارة",
  "plan.update_details": "تحديث معلومات الزيارة وإعادة البناء",
  "plan.confirm": "اعتماد الخطة",
  "plan.add": "إضافة نشاط",
  "plan.remove": "حذف محطة",
  "plan.swap": "تبديل محطة ببديل أرخص أو أقرب أو أهدى",
  "plan.move": "ترتيب المحطات",
  "plan.shorten": "تقصير الجولة",
  "plan.alternatives": "عرض البدائل",
  "proposal.respond": "اعتماد أو رفض اقتراح",
  "discover.recommend": "الترشيح وتفاصيل الأنشطة",
  "discover.compare": "مقارنة خيارين مع ترشيح",
  "discover.nearby": "أقرب المطاعم والخدمات والأماكن بدقائق المشي",
  "discover.schedule": "العروض الجاية",
  "route.status": "حالة المسار والمحطة الجاية",
  "route.opportunities": "تحليل الوقت والميزانية المتبقيين واقتراح فرصة",
  "route.decline_suggestion": "تسجيل رفض اقتراح",
  "route.explain": "شرح سبب الترشيح",
  "live.crowd": "حالة الزحام",
  "venue.faq": "ساعات العمل والطقس",
  "staff.handoff": "رفع بلاغ أو طلب موظف",
  "view.map": "عرض الخريطة",
  "view.directions": "التوجيه التفاعلي من نقطة إلى نقطة",
  "view.plan": "عرض الجدول",
  "view.plan_page": "فتح صفحة مساري",
  "view.item": "عرض تفاصيل عنصر",
  "view.back": "الرجوع للعرض السابق",
  "visit.feedback": "تسجيل رأي الزائر",
  "call.end": "إنهاء المكالمة",
};

/**
 * The <application_capabilities> block for one channel. The call gets the full definition (how each one
 * is invoked and how its success is known). In the written channels the engine has already run before the
 * model writes, so one compact line is enough: the reply points at what the app shows instead of
 * describing it (and the context stays small on every turn).
 */
export function capabilitiesBlock(channel: CapabilityChannel) {
  const available = APP_CAPABILITIES.filter((capability) => capability.channels.includes(channel));
  if (channel !== "call") {
    return [
      `ما يسويه التطبيق في هذه القناة (المحرك ينفّذ، وأنت تصيغ النتيجة): ${available.map((capability) => CAPABILITY_LABELS[capability.id] ?? capability.id).join("، ")}.`,
      channel === "kiosk"
        ? "الشاشة العامة للقراءة والتوجيه من موقعها؛ تعديل المسار من جوال الزائر."
        : "أزرار البطاقات تحت ردك: «أضف لمساري»، «دلّني» (التوجيه التفاعلي على الخريطة)، «على الخريطة»، واعتماد الاقتراح أو إبقاء المسار.",
    ].join("\n");
  }
  return [
    "كل ما تقدر تسويه أو تعرضه أو تحدّثه في هذه المكالمة. لا يوجد غيره، وكله موصول فعليًا بالتطبيق:",
    ...available.map((capability) => [
      `- [${capability.id}] ${capability.what}`,
      `  متى: ${capability.when}`,
      `  كيف: ${invocation(capability)}. يحتاج: ${capability.needs}`,
      `  يظهر: ${capability.shows}`,
      `  الموافقة: ${capability.approval}`,
      `  النجاح: ${capability.success}`,
    ].join("\n")),
    "على شاشة المكالمة أزرار يستخدمها الزائر بنفسه: كتم الميكروفون، مخرج الصوت، تصغير المكالمة، إكمال المحادثة بالكتابة، وإنهاء المكالمة.",
  ].join("\n");
}
