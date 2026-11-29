/**
 * The demo code on «ابدأ مع ونيس». The s copy is shown to juries and investors, so the call and the chat
 * open only after the visitor types the code once; the browser then keeps a cookie for 30 days.
 *
 * This keeps casual visitors out of the demo. It is not access control: the code ships in the page, and
 * every API stays open as before.
 */
export const START_CODE = "2030";
export const START_GATE_COOKIE_NAME = "wanees_start";
export const START_GATE_COOKIE = `${START_GATE_COOKIE_NAME}=1; Max-Age=${60 * 60 * 24 * 30}; Path=/; SameSite=Lax`;

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** True when the typed code is the demo code; Arabic-Indic digits count the same as Western ones. */
export function isStartCode(typed: string): boolean {
  const western = typed.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit))).replace(/\s/g, "");
  return western === START_CODE;
}

/** True when this browser has already entered the code (reads `document.cookie`). */
export function startUnlocked(cookie: string): boolean {
  return cookie.split(";").some((part) => part.trim() === `${START_GATE_COOKIE_NAME}=1`);
}
