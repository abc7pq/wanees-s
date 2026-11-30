// Wanees V9.4 — maps and directions stand on their own, and are understood from the context.
// «أنا عند KSA1، دلني على أفريقيا» has an origin and a destination; «اعرض لي الطريق من محطة لمحطة» means
// the stop the visitor is at and the next one of their plan; «ورني المسار كامل» is every stop on the map.
// No plan is needed for a map or a route, and asking for directions never adds the place to the plan.
import type { Site } from "../engine/site.ts";
import type { Itinerary, Stop } from "../engine/types.ts";
import { norm, placeMentions, type PlaceHit } from "./compare.ts";

export type NavPlace = { kind: "activity" | "zone" | "location"; id: string; name: string; zone: string | null };
export type NavigationRequest =
  /** Walking directions; `from` is null when the visitor did not say where they are (their position is used). */
  | { kind: "route"; from: NavPlace | null; to: NavPlace; fromStop?: boolean }
  /** The interactive map, focused on a place when one was named. */
  | { kind: "map"; focus: NavPlace | null }
  /** The whole plan on the map, stop by stop in order. */
  | { kind: "tour" }
  /** The visitor means a stop of their plan but has none yet. */
  | { kind: "no_plan" };

const ROUTE = / (?:دلني|دلنا|دليني|ودني|ودنا|وديني|وصلني|وصلنا|خذني|امشي|نمشي|اروح|نروح|اوصل|نوصل|الطريق|طريق|طريقي|اتجاهات|الاتجاهات|توجيه|التوجيه|وجهني|route|directions|navigate|take me|way to|get to) /;
const MAP = / (?:الخريطه|خريطه|خريطة|الخريطة|عالخريطه|بالخريطه|map) /;
const SHOW = / (?:ورني|ورنا|وريني|اعرض|اعرضي|افتح|افتحي|طلع|شوفني|ابي اشوف|show|open) /;
const TOUR = / (?:المسار كامل|كامل المسار|المسار كله|مساري كامل|مساري كله|الجدول كامل|كل المحطات|كل محطاتي|جميع المحطات|المسار علي الخريطه|مساري علي الخريطه|الجدول علي الخريطه|محطاتي علي الخريطه|whole route|full route|all stops) /;
const LEG = / (?:من محطه ل محطه|من محطه لمحطه|من محطه الي محطه|من محطه لين محطه|بين المحطات|بين المحطتين|محطه محطه|المحطه الجايه|المحطه التاليه|المحطه القادمه|محطتي الجايه|محطتي التاليه|الجايه|التاليه|next stop|stop to stop) /;
const FROM_MARK = /(?:^| )(?:من|عند|انا عند|انا في|انا ب|واقف عند|واقفين عند|حنا عند|احنا عند|نحن عند|موقعي|from|at)$/;
const TO_MARK = /(?:^| )(?:الي|ل|علي|لين|حتي|نحو|صوب|to)$/;

const place = (hit: PlaceHit): NavPlace => ({ kind: hit.kind, id: hit.id, name: hit.name, zone: hit.zone });
const stopPlace = (site: Site, stop: Stop): NavPlace => ({ kind: "activity", id: stop.act_id, name: stop.name, zone: site.activities.get(stop.act_id)?.zone ?? stop.zone });

/** The stop the visitor is at (under way, else the last finished one), and the one that comes next. */
export function currentAndNextStop(plan: Itinerary | null, nowMin: number): { current: Stop | null; next: Stop | null } {
  const stops = plan?.stops ?? [];
  // A stop that begins this very minute has not begun: before the visit starts, «the next stop» is the first one.
  const underWay = stops.find((stop) => stop.start < nowMin && stop.end > nowMin) ?? null;
  const finished = stops.filter((stop) => stop.end <= nowMin).at(-1) ?? null;
  const next = stops.find((stop) => stop.start >= nowMin && stop !== underWay) ?? null;
  return { current: underWay ?? finished, next };
}

/**
 * What the visitor wants from the map, or null when the sentence is about something else (the general
 * location search then handles «وين دورات المياه؟» and the like).
 */
export function parseNavigation(text: string, site: Site, context: { plan: Itinerary | null; nowMin: number; focusId?: string | null }): NavigationRequest | null {
  const value = norm(text);
  const wantsRoute = ROUTE.test(value);
  const wantsMap = MAP.test(value);
  const stops = context.plan?.stops ?? [];
  const hits = placeMentions(text, site);
  // «من بوابة KSA 2»: the generic noun before a name is part of the mention, not of the sentence.
  const before = (hit: PlaceHit) => value.slice(0, hit.at).trimEnd().replace(/ (?:بوابه|البوابه|منطقه|المنطقه|مدخل|المدخل|محطه|جناح|ركن)$/, "");
  const marked = hits.map((hit) => {
    const lead = before(hit);
    // «لأفريقيا» / «للبوابة»: the «ل» is attached to the name itself.
    const attached = value.slice(Math.max(0, hit.at - 2), hit.at);
    return { hit, from: FROM_MARK.test(lead), to: TO_MARK.test(lead) || / لل?$/.test(attached) && !FROM_MARK.test(lead) };
  });

  // The plan as a whole, on the map.
  if (TOUR.test(value) && (wantsMap || wantsRoute || SHOW.test(value))) return stops.length ? { kind: "tour" } : { kind: "no_plan" };

  // Two places: an origin and a destination («من X إلى Y»، «أنا عند X دلني على Y»، «الطريق بين X و Y»).
  if (hits.length === 2 && (wantsRoute || wantsMap || marked.some((item) => item.from))) {
    const origin = marked.find((item) => item.from && !item.to) ?? (marked[1].to || / بين /.test(value) || marked[0].from ? marked[0] : null);
    if (origin) {
      const destination = marked.find((item) => item !== origin)!;
      return { kind: "route", from: place(origin.hit), to: place(destination.hit) };
    }
  }

  // A stop of the plan, by its place in it, with no name said.
  if (!hits.length && (wantsRoute || wantsMap)) {
    const focusIndex = context.focusId ? stops.findIndex((stop) => stop.act_id === context.focusId) : -1;
    const { current, next } = currentAndNextStop(context.plan, context.nowMin);
    const anchor = focusIndex >= 0 ? focusIndex : next ? stops.indexOf(next) : -1;
    const relative = / (?:اللي قبلها|الي قبلها|اللي قبله|الي قبله|قبلها|السابقه|اللي قبل) /.test(value) ? stops[anchor - 1]
      : / (?:اللي بعدها|الي بعدها|اللي بعده|الي بعده|بعدها|اللي بعد) /.test(value) ? stops[anchor + 1]
      : / (?:اول محطه|المحطه الاولي|الاولي|الاول|للاول|للاولي|first stop) /.test(value) ? stops[0]
      : / (?:اخر محطه|المحطه الاخيره|الاخيره|الاخير|last stop) /.test(value) ? stops.at(-1)
      : undefined;
    const ordinal = / (?:المحطه|محطه) /.test(value) || relative !== undefined || LEG.test(value);
    if (ordinal && !stops.length) return { kind: "no_plan" };
    if (relative) return { kind: "route", from: null, to: stopPlace(site, relative) };
    if (LEG.test(value)) {
      // «من محطة لمحطة»: from where the visitor is in the plan to what comes next. Before the first stop
      // the origin is their own position; after the last one there is nothing ahead, so the last leg is shown.
      // Asked for the walk «between stops» before the visit has begun: the first leg of the plan, stop to stop.
      const between = / (?:من محطه|بين المحطات|بين المحطتين|محطه محطه) /.test(value);
      const index = next ? stops.indexOf(next) : -1;
      if (!current && between && next && stops[index + 1]) return { kind: "route", from: stopPlace(site, next), to: stopPlace(site, stops[index + 1]), fromStop: true };
      if (next) return { kind: "route", from: current ? stopPlace(site, current) : null, to: stopPlace(site, next), fromStop: Boolean(current) };
      if (stops.length >= 2) return { kind: "route", from: stopPlace(site, stops.at(-2)!), to: stopPlace(site, stops.at(-1)!), fromStop: true };
      if (stops.length === 1) return { kind: "route", from: null, to: stopPlace(site, stops[0]) };
    }
  }

  // One place: where the visitor wants to go, or what they want to see on the map.
  if (hits.length === 1) {
    const only = marked[0];
    if (wantsRoute && !only.from) return { kind: "route", from: null, to: place(only.hit) };
    if (wantsMap) return { kind: "map", focus: place(only.hit) };
    return null;
  }
  // «ورني الخريطة»، «افتح الخريطة»: the map by itself.
  if (!hits.length && wantsMap && !wantsRoute) return { kind: "map", focus: null };
  return null;
}
