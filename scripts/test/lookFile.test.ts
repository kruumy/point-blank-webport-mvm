// node --test scripts/test/lookFile.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { DOF_DEFAULT, DOF_RANGE, lookFile, parseLook } from "../../src/mvm/lookFile.ts";
import type { Look } from "../../src/mvm/looks.ts";

// the keys parseLook checks by type: a number, a colour, the sky's map id
const base = { sunAzimuth: 10, sunColor: "#ffffff", sky: "" } as unknown as Look;

test("a saved look and its depth of field load back as they were, a player focus as the nearest player", () => {
  const look = { ...base, sunAzimuth: 42, sunColor: "#ff8000", sky: "ui_sky-2" } as Look;
  const dof = { ...DOF_DEFAULT, mode: 3, focus: 7, stretch: 2.5 };
  const file = JSON.parse(JSON.stringify(lookFile(look, dof)));
  assert.deepEqual(parseLook(file, base, DOF_DEFAULT), { look, dof: { ...dof, mode: 4 } });
});

test("only what the file sets changes: the rest of the look and the depth of field stay as they are", () => {
  const cur = { ...base, sunColor: "#123456" } as Look, mine = { ...DOF_DEFAULT, mode: 2, speed: 9 };
  assert.deepEqual(parseLook({ sunAzimuth: 5 }, cur, mine), { look: { ...cur, sunAzimuth: 5 }, dof: mine });
  assert.deepEqual(parseLook({ dof: { far: 2 } }, cur, mine), { look: cur, dof: { ...mine, far: 2 } });
});

test("wrong types, non-finite numbers and unknown keys change nothing; depth of field is held to its sliders' ranges", () => {
  const j = { sunAzimuth: "5", sunColor: "red", sky: "../x", extra: 1, dof: { mode: 2.6, speed: -5, maxBlur: 500, stretch: 0, near: null, far: 1e999 } };
  const { look, dof } = parseLook(JSON.parse(JSON.stringify(j).replace("null", "-1")), base, DOF_DEFAULT);
  assert.deepEqual(look, base);
  assert.deepEqual(dof, { ...DOF_DEFAULT, mode: 3, speed: DOF_RANGE.speed[0], maxBlur: DOF_RANGE.maxBlur[1], stretch: DOF_RANGE.stretch[0], near: 0 });
  assert.deepEqual(parseLook(null, base, DOF_DEFAULT), { look: base, dof: DOF_DEFAULT });
});
