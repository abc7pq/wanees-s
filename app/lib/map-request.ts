import { normalizeTagText } from "../../packages/engine/src/tags.ts";
import type { Site } from "../../packages/engine/src/site.ts";

export type MapRequest = { kind: "venue" | "previous" } | { kind: "named"; query: string };
export type MapView = { focusId: string | null; label: string | null };

/** UI commands are read before the model. Questions about the map and requests for directions
 * stay on their normal paths; named destinations and pronouns must resolve in the catalog. */
export function readMapRequest(message: string): MapRequest | null {
  const text = normalizeTagText(message)
    .replace(/^(?:please|لو سمحت|تكفي|تكفين|ممكن|can you|could you) +/, "")
    .replace(/ +(?:please|لو سمحت|تكفي|تكفين)$/, "");
  if (/^(?:(?:ابغي|ابي|نبي|وين|[ات]فتح(?: لي)?|اعرض(?: لي)?|تعرض(?: لي)?|ت?ورني|ت?وريني|ارني|طلع(?: لي)?) )?(?:خريطه|الخريطه)(?: (?:الفعاليه|الموقع|المكان|مساري))?$/.test(text)
    || /^(?:(?:show(?: me)?|open|display|pull up|where is) )?(?:(?:the|a) )?(?:(?:venue|event) )?map$/.test(text)) return { kind: "venue" };
  const named = /^(?:show(?: me)?|display|pin) (.+?) on (?:the )?map$/.exec(text)?.[1]
    ?? /^(?:ورني|وريني|ارني|اعرض(?: لي)?|حط(?: لي)?) (.+?) (?:علي|في) الخريطه$/.exec(text)?.[1];
  if (/^(?:ورنيها|ورني اياها|ورني اياه|حطها|حطه|اعرضها|اعرضه|وينها|وينه) (?:علي|في) الخريطه$/.test(text)
    || (named && /^(?:it|that|this|there|ها|ه|هذا|هذي|هذه|هالمكان|المكان)$/.test(named))) return { kind: "previous" };
  if (named && /^(?:my (?:route|plan|itinerary)|مساري|مسارنا|خطتي|جولتي)$/.test(named)) return { kind: "venue" };
  if (named && !/^(?:how|where|كيف|وين) /.test(named)) return { kind: "named", query: named };
  return null;
}

type MapCatalog = Pick<Site, "locations" | "zones" | "activities" | "routeGraphNodes">;

/** Exact aliases can denote more than one place. Keep all matches rather than picking by order. */
export function namedMapTargets(query: string, catalog: MapCatalog) {
  const name = normalizeTagText(query).replace(/^the /, "");
  if (!name) return [];
  const exact = (values: Array<string | undefined>) => values.some((value) => value && normalizeTagText(value) === name);
  return [...new Set([
    ...[...catalog.locations.values()].filter((place) => exact([place.id, place.label, ...place.aliases])).map((place) => place.id),
    ...[...catalog.zones.values()].filter((zone) => exact([zone.id, zone.name])).map((zone) => zone.id),
    ...[...catalog.activities.values()].filter((activity) => exact([activity.id, activity.name, activity.name.split("—")[0], activity.name_en])).map((activity) => activity.id),
    ...[...catalog.routeGraphNodes.values()].filter((node) => exact([node.id, node.label])).map((node) => node.id),
  ])];
}

/** Renderers accept published location/zone IDs, not arbitrary activity or walkway identifiers. */
export function renderableMapTarget(id: string, catalog: MapCatalog) {
  const known = catalog.locations.get(id)?.label ?? catalog.zones.get(id)?.name;
  if (known) return { focusId: id, label: known, zoneLabel: null };
  const activity = catalog.activities.get(id);
  const node = catalog.routeGraphNodes.get(id);
  const label = activity?.name ?? node?.label;
  if (!label) return null;
  if (activity?.entrance_node && catalog.locations.has(activity.entrance_node)) return { focusId: activity.entrance_node, label, zoneLabel: null };
  const zone = catalog.zones.get(activity?.zone ?? node?.zone ?? "");
  return zone ? { focusId: zone.id, label, zoneLabel: zone.name } : null;
}

/** Aliases that converge on one published point are not ambiguous. */
export function uniqueMapTarget(ids: readonly string[], catalog: MapCatalog) {
  const targets = ids.flatMap((id) => {
    const target = renderableMapTarget(id, catalog);
    return target ? [{ id, ...target }] : [];
  });
  if (!targets.length || targets.length !== ids.length || new Set(targets.map(({ focusId }) => focusId)).size !== 1) return null;
  return targets.find(({ id, focusId }) => id === focusId) ?? targets[0];
}
