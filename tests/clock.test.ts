import { describe, expect, it } from "vitest";
import { newClock, start, press, pressAt, remaining, flagged } from "../src/shared/clock";

describe("server clock", () => {
  const c0 = start(newClock({ initial: 60, increment: 2 }), "white", 1000);

  it("press charges elapsed time and adds the increment", () => {
    const c = press(c0, 11_000);
    expect(c.white).toBe(52_000);
    expect(c.running).toBe("black");
  });

  it("lag credit lowers the mover's charge but never starts the opponent early", () => {
    const now = 11_000;
    const c = pressAt(c0, now - 200, now); // 200 ms credited back
    expect(c.white).toBe(52_200);
    expect(c.since).toBe(now);
    expect(remaining(c, "black", now)).toBe(60_000); // nothing taken from black
  });

  it("a move after the flag fell freezes the clock instead", () => {
    const c = pressAt(c0, 70_000, 70_000);
    expect(c.white).toBe(0);
    expect(c.running).toBe(null);
    expect(flagged(c, 70_000)).toBe("white");
  });
});
