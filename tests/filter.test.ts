import { describe, expect, it } from "vitest";
import { checkUsername, checkPassword, filterChat, normalise, isOffensiveName } from "../src/shared/filter";

describe("usernames", () => {
  it("accepts ordinary names", () => {
    for (const n of ["magnus", "Rook_Lift", "e4-e5", "kofi1600", "Hana"]) expect(checkUsername(n), n).toBeNull();
  });
  it("rejects bad shapes, reserved and offensive names", () => {
    expect(checkUsername("ab")).not.toBeNull();
    expect(checkUsername("_lead")).not.toBeNull();
    expect(checkUsername("has space")).not.toBeNull();
    expect(checkUsername("a".repeat(21))).not.toBeNull();
    expect(checkUsername("Admin")).toBe("That name is reserved.");
    expect(checkUsername("fuuuck_you")).toBe("Please pick a different name.");
    expect(checkUsername("sh1tlord")).toBe("Please pick a different name.");
  });
  it("does not flag known innocent words that contain a listed word", () => {
    expect(isOffensiveName("Scunthorpe")).toBe(false);
    expect(isOffensiveName("Dickens_fan")).toBe(false);
  });
});

describe("passwords", () => {
  it("enforces length and obvious cases", () => {
    expect(checkPassword("short", "x")).not.toBeNull();
    expect(checkPassword("magnus123", "magnus123")).not.toBeNull();
    expect(checkPassword("password", "bob")).not.toBeNull();
    expect(checkPassword("correct horse battery", "bob")).toBeNull();
  });
});

describe("chat filter", () => {
  it("normalises substitutions and repeats", () => {
    expect(normalise("Sh1111T")).toBe("shit");
    expect(normalise("@$$")).toBe("as");
  });
  it("masks bad words, keeps the rest", () => {
    const r = filterChat("good game you sh!t player");
    expect(r.masked).toBe(true);
    expect(r.text).toMatch(/^good game you s\*+ player$/);
    expect(filterChat("nice fork on f7").masked).toBe(false);
    expect(filterChat("that bishop was a classic sacrifice, assess the position").masked).toBe(false);
  });
  it("removes threats outright", () => {
    expect(filterChat("just k y s").text).toBe("[removed]");
    expect(filterChat("go kill yourself").text).toBe("[removed]");
    expect(filterChat("monkeys sing").masked).toBe(false);
  });
});
it("no false positives on innocent names; spaced-out phrases caught", () => {
  for (const ok of ["Stephens", "Athens", "Spike", "Pisces", "Piston", "Despise", "Dickens", "Retardant", "Chinking", "Scunthorpe", "Hancock", "Spica"]) expect(isOffensiveName(ok), ok).toBe(false);
  for (const bad of ["retard", "x_retard", "fuckface", "f4gg0t", "DICK", "big-dick", "nigg3r"]) expect(isOffensiveName(bad), bad).toBe(true);
  expect(filterChat("k. y. s").text).toBe("[removed]");
  expect(filterChat("k  y  s").text).toBe("[removed]");
  expect(filterChat("you retard").masked).toBe(true);
  expect(filterChat("flame retardant spike").masked).toBe(false);
  expect(checkUsername("Stephens")).toBe(null);
});
