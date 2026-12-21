import { describe, expect, it } from "vitest";
import type { LlmClient } from "./client.js";
import { deriveAttractorResidue, editArchitecture } from "./operations.js";

function fakeClient(payload: unknown): LlmClient {
  return {
    provider: "fake",
    async generateText() {
      return JSON.stringify(payload);
    },
  };
}

const arch = {
  summary: "Parking",
  components: [
    { id: "C01", name: "App", kind: "client" },
    { id: "C02", name: "Billing", kind: "service" },
  ],
  edges: [{ from: "C01", to: "C02", kind: "sync" }],
};

describe("deriveAttractorResidue citation grounding", () => {
  it("does not fabricate a citation when the model omits stack_fit_citations", async () => {
    const derived = await deriveAttractorResidue(
      fakeClient({
        attractor: { name: "A", description: "d", why_system_drifts_here: "w" },
        residue: {
          name: "R",
          intent: "i",
          minimal_change_description: "m",
          estimated_cost: "low",
        },
      }),
      {
        arch,
        userStackFacts: ["Postgres 14"],
        stressor: { id: "S01", name: "outage", category: "tech", description: "db down" },
      },
    );
    expect(derived.residue.stackFitCitations).toEqual([]);
    expect(derived.missingCitations).toBe(true);
    expect(derived.grounded).toBe(false);
    expect(derived.residue.stackFitCitations).not.toContain("Postgres 14");
    expect(derived.residue.stackFitCitations).not.toContain("(unspecified stack)");
  });

  it("flags citations that are not in the confirmed stack facts", async () => {
    const derived = await deriveAttractorResidue(
      fakeClient({
        attractor: { name: "A", description: "d", why_system_drifts_here: "w" },
        residue: {
          name: "R",
          intent: "i",
          minimal_change_description: "m",
          stack_fit_citations: ["invented redis cluster"],
          estimated_cost: "med",
        },
      }),
      {
        arch,
        userStackFacts: ["Postgres 14"],
        stressor: { id: "S01", name: "outage", category: "tech", description: "db down" },
      },
    );
    expect(derived.grounded).toBe(false);
    expect(derived.ungroundedCitations).toEqual(["invented redis cluster"]);
  });

  it("refuses to derive when no stack facts exist", async () => {
    await expect(
      deriveAttractorResidue(fakeClient({}), {
        arch,
        userStackFacts: [],
        stressor: { id: "S01", name: "outage", category: "tech", description: "db down" },
      }),
    ).rejects.toThrow(/stack facts/i);
  });
});

describe("editArchitecture endpoint validation", () => {
  it("keeps edges whose endpoints are existing ids or new names, and rejects the rest", async () => {
    const edit = await editArchitecture(
      fakeClient({
        summary: "Parking",
        add_components: [{ name: "Cache", kind: "datastore", responsibilities: [], tech_assumptions: [] }],
        add_edges: [
          { from: "C02", to: "Cache", kind: "data" },
          { from: "C99", to: "C01", kind: "sync" },
          { from: "Ghost", to: "C01", kind: "sync" },
        ],
        notes: "add a cache",
      }),
      { arch, instruction: "add a cache" },
    );
    expect(edit.addEdges).toEqual([{ from: "C02", to: "Cache", kind: "data" }]);
    expect(edit.rejectedEdges.map((e) => e.from).sort()).toEqual(["C99", "Ghost"]);
  });
});
