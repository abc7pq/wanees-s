import { prisma } from "@/lib/db";
import { loadVisitorAgentState } from "@/lib/agent-state";
import { contextExpiresAt, mergeAssistantContext, readAssistantContext } from "@/lib/assistant-context";
import { getVisitorToken, resolveVisitorSession } from "@/lib/visitor-auth";
import { enforceRateLimit } from "@/lib/rate-limit";
import { opportunityDecisionRequestSchema } from "@/lib/api-contracts";
import { jsonData, jsonError } from "@/lib/api-response";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ eventSlug: string }> };

// V9.1 — «لا شكرًا» على فرصة اقترحها ونيس (في المكالمة أو من زر البطاقة): تُحفظ في سياق الزيارة المؤقت
// (معرّف النشاط فقط، 24 ساعة) حتى لا تُقترح مرة ثانية. لا يتغير المسار ولا يُحفظ أي نص.
export async function POST(request: Request, context: Context) {
  const { eventSlug } = await context.params;
  if (!getVisitorToken(request)) return jsonError(request, "SESSION_TOKEN_REQUIRED", "يلزم رمز جلسة الزيارة.", 401);
  const session = await resolveVisitorSession(eventSlug, request);
  if (!session) return jsonError(request, "SESSION_NOT_FOUND", "جلسة الزيارة غير موجودة أو انتهت.", 404);
  const parsed = opportunityDecisionRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(request, "VALIDATION_ERROR", "الطلب غير صالح.", 400);
  const rate = await enforceRateLimit(request, { scope: `assistant-opportunity:${eventSlug}:${session.id}`, limit: 30, windowMs: 10 * 60_000 });
  if (!rate.allowed) return jsonError(request, "RATE_LIMITED", "حاول بعد قليل.", 429);

  const state = await loadVisitorAgentState(eventSlug, session);
  if (!state) return jsonError(request, "CATALOG_VERSION_UNAVAILABLE", "نسخة الكتالوج المرتبطة بالجلسة غير متاحة.", 409);
  const activity = state.site.activities.get(parsed.data.itemId);
  if (!activity) return jsonError(request, "ACTIVITY_NOT_FOUND", "ما لقيت هذا النشاط في بيانات الفعالية.", 404);

  const now = new Date();
  const stored = readAssistantContext(session.assistantContext, session.assistantContextExpiresAt, now);
  const assistantContext = mergeAssistantContext(stored, {
    declinedOpportunityIds: [...(stored?.declinedOpportunityIds ?? []), activity.id],
    // The question is answered: a later «إيه» is not about this suggestion.
    ...(stored?.lastOpportunityId === activity.id ? { lastOpportunityId: null } : {}),
  }, now);
  await prisma.visitorSession.update({ where: { id: session.id }, data: { lastSeenAt: now, assistantContext, assistantContextExpiresAt: contextExpiresAt(now) } });
  return jsonData(request, { recorded: true, activity: activity.name, decision: parsed.data.decision }, { persistence: "postgresql", retention: "assistant_context_expires_after_24h" });
}
