import assert from "node:assert/strict";
import { START_CODE, START_GATE_COOKIE, isStartCode, startUnlocked } from "./start-gate.ts";

assert.equal(START_CODE, "2030");
assert.ok(isStartCode("2030"));
assert.ok(isStartCode("٢٠٣٠"), "Arabic-Indic digits are the same code");
assert.ok(isStartCode(" 2030 "));
assert.ok(!isStartCode("2031"));
assert.ok(!isStartCode(""));
assert.ok(!isStartCode("20300"));

assert.ok(START_GATE_COOKIE.startsWith("wanees_start=1;"));
assert.ok(startUnlocked("a=1; wanees_start=1; b=2"));
assert.ok(!startUnlocked("a=1; wanees_start=0"));
assert.ok(!startUnlocked("x_wanees_start=1"));
assert.ok(!startUnlocked(""));
console.log("start gate: demo code assertions passed");
