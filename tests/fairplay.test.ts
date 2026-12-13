import { describe, expect, it } from "vitest";
import { fairplaySignals } from "../src/shared/fairplay";

describe("fair-play signals", () => {
  it("says nothing about short games", () => {
    expect(fairplaySignals({ moveTimes: Array(10).fill(4000), hiddenTurns: 10 })).toEqual([]);
  });
  it("flags a nearly constant thinking time", () => {
    const times = Array.from({ length: 30 }, (_, i) => 4000 + (i % 3) * 150);
    expect(fairplaySignals({ moveTimes: times, hiddenTurns: 0 }).map((s) => s.kind)).toEqual(["uniform-timing"]);
  });
  it("leaves human-looking time use alone", () => {
    const times = [800, 1200, 400, 9000, 2500, 15000, 3000, 700, 22000, 5000, 1100, 6000, 30000, 2000, 900, 4000, 12000, 1500, 600, 8000, 3500, 2200];
    expect(fairplaySignals({ moveTimes: times, hiddenTurns: 2 })).toEqual([]);
  });
  it("ignores premoves when judging timing", () => {
    const times = Array.from({ length: 30 }, (_, i) => (i % 2 ? 100 : 2000 + i * 400));
    expect(fairplaySignals({ moveTimes: times, hiddenTurns: 0 })).toEqual([]);
  });
  it("flags leaving the tab on most turns", () => {
    expect(fairplaySignals({ moveTimes: Array.from({ length: 25 }, (_, i) => 1000 + i * 700), hiddenTurns: 15 }).map((s) => s.kind)).toEqual(["focus-loss"]);
  });
});
