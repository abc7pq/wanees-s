// Wanees V9.2 — where the scenario engine's completions live: with the event's own catalog version, so
// they are generated once and then reused by every channel and every visitor (prototype.ts decides what).
import { prisma } from "./prisma.ts";
import { readOfferings } from "./offerings.ts";
import { PROTOTYPE_SOURCE_REF, planScenarioCompletion, readPrototypeData, type ScenarioActivity } from "./prototype.ts";

type VersionRows = {
  id: string;
  zones: Array<{ id: string; stableKey: string; nameAr: string; popularityWeight: number }>;
  activities: Array<{
    stableKey: string; zoneId: string; nameAr: string; type: string; durationMin: number; priceMinCents: number | null;
    descriptionAr: string | null; offerings: unknown; interests: string[]; moods: string[]; simulated: boolean; prototype: unknown; status: string;
  }>;
};

/**
 * Stores what the catalog version still lacks. Returns true when something was written (the caller then
 * reads the version again). Idempotent and safe to run from several servers at once: keys are stable,
 * values are deterministic, and an existing row or completion is never replaced.
 * A failure (a read-only database user, for one) is logged and the catalog loads without the completion.
 */
export async function ensureScenarioData(version: VersionRows): Promise<boolean> {
  const zoneKey = new Map(version.zones.map((zone) => [zone.id, zone.stableKey]));
  const rows: ScenarioActivity[] = version.activities.filter((activity) => activity.status === "ACTIVE").map((activity) => ({
    key: activity.stableKey,
    zoneKey: zoneKey.get(activity.zoneId) ?? "unknown",
    name: activity.nameAr,
    type: activity.type,
    durationMin: activity.durationMin,
    priceCents: activity.priceMinCents,
    description: activity.descriptionAr,
    hasOfferings: readOfferings(activity.offerings).length > 0,
    interests: activity.interests,
    moods: activity.moods,
    simulated: activity.simulated,
    prototype: readPrototypeData(activity.prototype),
  }));
  const plan = planScenarioCompletion(version.zones.map((zone) => ({ key: zone.stableKey, name: zone.nameAr, popularity: zone.popularityWeight })), rows);
  if (!plan.completions.length && !plan.generated.length) return false;
  const zoneId = new Map(version.zones.map((zone) => [zone.stableKey, zone.id]));
  try {
    await prisma.$transaction([
      ...plan.completions.map((completion) => prisma.activity.updateMany({
        where: { catalogVersionId: version.id, stableKey: completion.key, simulated: false },
        data: { prototype: completion.data as object },
      })),
      prisma.activity.createMany({
        skipDuplicates: true,
        data: plan.generated.flatMap((item) => {
          const zone = zoneId.get(item.zoneKey);
          return zone ? [{
            catalogVersionId: version.id,
            zoneId: zone,
            stableKey: item.key,
            nameAr: item.name,
            nameEn: item.nameEn,
            descriptionAr: item.description,
            type: item.type,
            durationMin: item.durationMin,
            priceMinCents: item.priceCents,
            priceMaxCents: item.priceCents,
            familyFriendly: true,
            walkingLevel: "low",
            interests: item.interests,
            tags: item.tags,
            moods: item.moods,
            popularityWeight: item.popularity,
            sourceRefs: [PROTOTYPE_SOURCE_REF],
            simulated: true,
            prototype: item.data as object,
          }] : [];
        }),
      }),
    ]);
    console.info(JSON.stringify({ level: "info", logger: "wanees.prototype", event: "scenario_data_stored", catalogVersionId: version.id, completions: plan.completions.length, generated: plan.generated.length }));
    return true;
  } catch (error) {
    const failure = error as { name?: string; code?: string };
    console.warn(JSON.stringify({ level: "warn", logger: "wanees.prototype", event: "scenario_data_not_stored", catalogVersionId: version.id, error: failure?.name ?? "Error", code: failure?.code ?? null }));
    return false;
  }
}
