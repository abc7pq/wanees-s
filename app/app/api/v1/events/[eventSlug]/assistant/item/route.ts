import { loadVisitorAgentState } from "@/lib/agent-state";
import { sourceForActivity } from "@/lib/assistant";
import { compactSources } from "@/lib/agent-persona";
import { getVisitorToken, resolveVisitorSession } from "@/lib/visitor-auth";
import { enforceRateLimit } from "@/lib/rate-limit";
import { jsonData, jsonError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ eventSlug: string }> };

// V9.1 — «ورني هذي»: حقائق عنصر واحد من الكتالوج المنشور لبطاقته في المكالمة (السعر، المدة، حد العمر،
// الوصف، وما يُباع داخله إن نشره المنظّم). قراءة فقط: لا يُسجَّل دور محادثة ولا يتغير شيء.
export async function GET(request: Request, context: Context) {
  const { eventSlug } = await context.params;
  if (!getVisitorToken(request)) return jsonError(request, "SESSION_TOKEN_REQUIRED", "يلزم رمز جلسة الزيارة.", 401);
  const session = await resolveVisitorSession(eventSlug, request);
  if (!session) return jsonError(request, "SESSION_NOT_FOUND", "جلسة الزيارة غير موجودة أو انتهت.", 404);
  const id = new URL(request.url).searchParams.get("id")?.trim() ?? "";
  if (!id || id.length > 120) return jsonError(request, "VALIDATION_ERROR", "معرّف العنصر مطلوب.", 400);
  const rate = await enforceRateLimit(request, { scope: `assistant-item:${eventSlug}:${session.id}`, limit: 60 });
  if (!rate.allowed) return jsonError(request, "RATE_LIMITED", "حاول بعد قليل.", 429);

  const state = await loadVisitorAgentState(eventSlug, session);
  if (!state) return jsonError(request, "CATALOG_VERSION_UNAVAILABLE", "نسخة الكتالوج المرتبطة بالجلسة غير متاحة.", 409);
  const activity = state.site.activities.get(id);
  if (!activity) return jsonError(request, "ACTIVITY_NOT_FOUND", "ما لقيت هذا النشاط في بيانات الفعالية.", 404);
  const source = { ...sourceForActivity(activity, session.catalogVersionId), zoneName: state.site.zones.get(activity.zone)?.name ?? activity.zone, reasons: [] as string[] };
  const offerings = (activity.offerings ?? []).map((offering) => ({
    الاسم: offering.name,
    ...(offering.price != null ? { السعر: offering.price === 0 ? "مجاني" : `${offering.price} ريال` } : {}),
    ...(offering.trending ? { عليه_ترند: offering.trend_note ?? true } : {}),
  }));
  return jsonData(request, {
    source,
    facts: { ...compactSources([source])[0], ...(offerings.length ? { يُباع_فيه: offerings } : {}), في_مساره: Boolean(state.plan?.stops.some((stop) => stop.act_id === id)) },
  }, { persistence: "none", catalogVersionId: session.catalogVersionId });
}
