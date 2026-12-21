import { describe, expect, it } from "vitest";
import { parseStressorPatch } from "./validate.js";

describe("update_stressor patch validation", () => {
  it("accepts known fields", () => {
    expect(parseStressorPatch({ name: "Region outage", novelty: 4, split: "holdout" })).toEqual({
      name: "Region outage",
      novelty: 4,
      split: "holdout",
    });
  });

  it("rejects unknown keys and illegal values", () => {
    expect(() => parseStressorPatch({ hacked: true })).toThrow();
    expect(() => parseStressorPatch({ novelty: 9 })).toThrow();
    expect(() => parseStressorPatch({ category: "not-a-category" })).toThrow();
  });
});
