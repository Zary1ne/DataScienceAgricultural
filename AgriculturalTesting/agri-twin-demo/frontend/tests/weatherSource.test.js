import assert from "node:assert/strict";
import test from "node:test";
import { applyCurrentHourPrecipitation } from "../src/scene/weatherSource.js";

test("current weather receives the matching hourly precipitation probability and amount", () => {
  const raw = {
    current: {
      time: "2026-12-13T14:20",
      precipitation: 0.02,
    },
    daily: {
      precipitation_probability_max: [70],
    },
    hourly: {
      time: ["2026-12-13T13:00", "2026-12-13T14:00", "2026-12-13T15:00"],
      precipitation_probability: [18, 46, 62],
      precipitation: [0, 1.4, 2.1],
    },
  };

  const result = applyCurrentHourPrecipitation(raw);
  assert.equal(result.current.precipitation_probability, 46);
  assert.equal(result.current.precipitation, 1.4);
});

test("daily probability is used when hourly probability is unavailable", () => {
  const raw = {
    current: {
      time: "2026-12-13T09:00",
      precipitation: 0.1,
    },
    daily: {
      precipitation_probability_max: [63],
    },
    hourly: {
      time: [],
      precipitation_probability: [],
      precipitation: [],
    },
  };

  const result = applyCurrentHourPrecipitation(raw);
  assert.equal(result.current.precipitation_probability, 63);
  assert.equal(result.current.precipitation, 0.1);
});
