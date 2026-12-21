import { describe, expect, it } from "vitest";
import synthetic from "../__fixtures__/synthetic_state.json" with { type: "json" };
import ev from "../__fixtures__/ev_charging.json" with { type: "json" };
import { groundCitations, isGrounded } from "../citations.js";
import { computeContagion } from "./contagion.js";
import { computeCriticality, computeK } from "./criticality.js";
import { collectInputResidues, dedupeResidues } from "./dedupe.js";
import { checkDiversity } from "./diversity.js";
import { computeIncidenceMetrics, evaluateHoldout } from "./incidence.js";
import type { Coupling, Residue, Stressor } from "../schema.js";

describe("contagion: honest pairing, coverage counts, numeric hotspots", () => {
  const residues = synthetic.residue_stack as unknown as Residue[];
  const stressors = synthetic.stressors as unknown as Stressor[];
  const couplings = (synthetic.contagion?.couplings ?? []) as Coupling[];
  const out = computeContagion(residues, stressors, couplings);

  it("keeps the residue × stressor incidence matrix", () => {
    expect(out.incidence).toEqual(synthetic.contagion!.incidence);
  });

  it("reports unclamped residue counts per stressor, including zeros", () => {
    expect(out.stressor_coverage.S01).toBeGreaterThanOrEqual(1);
    expect(out.stressor_coverage.S03).toBe(0);
    expect(out.uncovered_stressors).toEqual(expect.arrayContaining(["S03", "S05", "S06"]));
    const multi = Object.values(out.stressor_coverage).filter((n) => n > 1);
    expect(multi.length).toBeGreaterThan(0);
  });

  it("pairs each residue with its own brittleness, not the sorted rank", () => {
    const n = residues.length;
    const own = residues.map((r, i) => {
      const rowSum = out.coupling_matrix[i]!.reduce((a, b) => a + b, 0);
      const avg = rowSum / Math.max(1, n - 1);
      const score = Number((out.residue_load[r.id]! * avg).toFixed(4));
      return { id: r.id, score, load: out.residue_load[r.id]! };
    });
    const combined = own.map((r) => ({ id: r.id, score: r.load * r.score }));
    const ranked = [...combined].filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
    expect(out.hotspots.map((h) => h.residue_id)).toEqual(ranked.slice(0, out.hotspots.length).map((c) => c.id));

    // The old bug multiplied residues[i].load by the i-th highest brittleness.
    const sortedBrit = [...own].sort((a, b) => b.score - a.score);
    const buggy = residues.map((r, i) => ({
      id: r.id,
      score: out.residue_load[r.id]! * sortedBrit[i]!.score,
    }));
    const buggyTop = [...buggy].filter((c) => c.score > 0).sort((a, b) => b.score - a.score)[0]!.id;
    if (buggyTop !== ranked[0]!.id) {
      expect(out.hotspots[0]!.residue_id).not.toBe(buggyTop);
    }
  });

  it("sorts hotspots by numeric score, not lexicographic reason strings", () => {
    const scores = out.hotspots.map((h) => {
      const m = h.reason.match(/load\*brittleness=([0-9.]+)/);
      return m ? Number(m[1]) : 0;
    });
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i]!).toBeLessThanOrEqual(scores[i - 1]!);
    }
  });
});

describe("criticality: documented incidence K, no EV heuristics", () => {
  const arch = synthetic.naive_architecture as any;

  it("computes K from shared-stressor coupling plus architecture edges", () => {
    const K = computeK(
      {
        summary: "t",
        components: [
          { id: "C01", name: "A", kind: "service" },
          { id: "C02", name: "B", kind: "service" },
          { id: "C03", name: "C", kind: "service" },
          { id: "C04", name: "D", kind: "service" },
        ],
        edges: [{ from: "C01", to: "C02", kind: "sync" }],
      },
      [{ id: "S01" }, { id: "S02" }],
      [
        { stressorId: "S01", componentId: "C02" },
        { stressorId: "S01", componentId: "C03" },
      ],
    );
    // edges: C01-C02 (architecture) and C02-C03 (shared S01) => 2 edges, N=4, K=1
    expect(K).toBe(1);
  });

  it("does not emit a regime verdict or constraint-density P", () => {
    const crit = computeCriticality({
      naive_architecture: arch,
      stressors: synthetic.stressors,
    });
    expect(crit.N).toBe(arch.components.length);
    expect(crit.K).toBeGreaterThanOrEqual(0);
    expect(crit).not.toHaveProperty("P");
    expect(crit).not.toHaveProperty("regime");
    expect(crit.notes?.join(" ")).toMatch(/not a resilience grade/i);
  });

  it("ignores residue source_pattern names when computing K", () => {
    const withPatterns = computeCriticality({
      naive_architecture: arch,
      residue_stack: [
        { source_pattern: "alpr_camera_fallback_identity" },
        { source_pattern: "per_minute_billing_path" },
      ],
      stressors: synthetic.stressors,
    });
    const without = computeCriticality({
      naive_architecture: arch,
      stressors: synthetic.stressors,
    });
    expect(withPatterns.K).toBe(without.K);
  });
});

describe("diversity floors are actually checked", () => {
  it("fails a short, low-novelty list even when categories are covered", () => {
    const stressors: Stressor[] = [];
    const cats = ["regulatory", "market", "tech", "human", "adversarial", "environmental", "supply-chain", "scale", "time"] as const;
    let n = 1;
    for (const cat of cats) {
      const min = cat === "market" || cat === "environmental" || cat === "supply-chain" || cat === "time" ? 1 : 2;
      for (let i = 0; i < min; i++) {
        stressors.push({
          id: `S${String(n).padStart(2, "0")}`,
          name: `${cat}-${i}`,
          category: cat,
          novelty: 1,
          description: "x",
          horizon: "now",
          source: "human",
          split: "train",
        });
        n++;
      }
    }
    const report = checkDiversity(stressors);
    expect(report.missing_categories).toEqual([]);
    expect(report.boring_score).toBeLessThanOrEqual(report.boring_score_threshold);
    expect(report.passes).toBe(false);
    expect(report.suggestions.some((s) => s.includes("novelty") || s.includes("black-swan") || s.includes("stressors"))).toBe(true);
  });

  it("still flags the EV fixture black-swan shortfall", () => {
    const report = checkDiversity(ev.stressors as unknown as Stressor[]);
    expect(report.black_swan_count).toBe(2);
    expect(report.passes).toBe(false);
  });
});

describe("dedupe on ev_charging attractors_residues", () => {
  const input = collectInputResidues(ev as any);
  const stack = dedupeResidues(input);

  it("collects the 14 per-stressor residues", () => {
    expect(input.length).toBe(14);
  });
  it("produces a non-empty, no-larger deduped stack", () => {
    expect(stack.length).toBeGreaterThan(0);
    expect(stack.length).toBeLessThanOrEqual(input.length);
  });
});

describe("interactive incidence metrics", () => {
  const base = {
    components: [{ id: "C01" }, { id: "C02" }, { id: "C03" }, { id: "C04" }],
    affects: [
      { stressorId: "S01", componentId: "C01" },
      { stressorId: "S01", componentId: "C02" },
      { stressorId: "S02", componentId: "C02" },
      { stressorId: "S02", componentId: "C03" },
      { stressorId: "S03", componentId: "C04" },
    ],
  };

  it("counts criticality only for enabled stressors", () => {
    const all = computeIncidenceMetrics({
      ...base,
      stressors: [
        { id: "S01", enabled: true },
        { id: "S02", enabled: true },
        { id: "S03", enabled: true },
      ],
    });
    expect(all.componentCriticality).toEqual({ C01: 1, C02: 2, C03: 1, C04: 1 });
    expect(all.coupledPairs.length).toBe(2);
    expect(all).not.toHaveProperty("regime");
    expect(all).not.toHaveProperty("residualIndex");
  });

  it("recomputes when a stressor is toggled off", () => {
    const toggled = computeIncidenceMetrics({
      ...base,
      stressors: [
        { id: "S01", enabled: false },
        { id: "S02", enabled: true },
        { id: "S03", enabled: true },
      ],
    });
    expect(toggled.componentCriticality.C01).toBe(0);
    expect(toggled.componentCriticality.C02).toBe(1);
    expect(toggled.coupledPairs.length).toBe(1);
    expect(toggled.enabledStressorCount).toBe(2);
  });

  it("reports uncovered stressors and ungrounded residues instead of a residual index", () => {
    const m = computeIncidenceMetrics({
      ...base,
      stressors: [
        { id: "S01", enabled: true, split: "train" },
        { id: "S02", enabled: true, split: "train" },
        { id: "S03", enabled: true, split: "holdout" },
      ],
      residues: [
        {
          id: "R01",
          appliesToStressors: ["S01", "S02"],
          integrated: true,
          stackFitCitations: ["invented cloud"],
        },
      ],
      userStackFacts: ["Postgres 14"],
      assumptions: ["Stripe stays available"],
      couplings: [{ fromResidue: "R01", toResidue: "R01", weight: 0.2 }],
    });
    expect(m.coverage).toBeCloseTo(2 / 3, 3);
    expect(m.uncoveredStressors).toEqual(["S03"]);
    expect(m.ungroundedResidues).toEqual(["R01"]);
    expect(m.openAssumptions).toEqual(["Stripe stays available"]);
    expect(m.holdout.holdoutUncovered).toEqual(["S03"]);
    expect(m.holdout.trainCoverage).toBe(1);
  });
});

describe("hold-out split against a frozen residue stack", () => {
  it("does not treat train coverage as hold-out survival", () => {
    const report = evaluateHoldout({
      stressors: [
        { id: "S01", split: "train" },
        { id: "S02", split: "train" },
        { id: "S03", split: "holdout" },
      ],
      residues: [{ id: "R01", appliesToStressors: ["S01", "S02"], integrated: true }],
    });
    expect(report.trainCoverage).toBe(1);
    expect(report.holdoutCoverage).toBe(0);
    expect(report.holdoutUncovered).toEqual(["S03"]);
    expect(report.leakageResidueIds).toEqual([]);
  });

  it("flags residues that already name a hold-out stressor", () => {
    const report = evaluateHoldout({
      stressors: [
        { id: "S01", split: "train" },
        { id: "S09", split: "holdout" },
      ],
      residues: [{ id: "R02", appliesToStressors: ["S01", "S09"], integrated: true }],
    });
    expect(report.leakageResidueIds).toEqual(["R02"]);
    expect(report.holdoutCovered).toEqual(["S09"]);
  });
});

describe("stack citation grounding", () => {
  it("accepts only citations that match a confirmed fact", () => {
    expect(isGrounded(["Postgres 14"], ["Postgres 14", "Stripe"])).toBe(true);
    expect(isGrounded(["postgres 14"], ["Postgres 14"])).toBe(true);
    expect(isGrounded(["made up"], ["Postgres 14"])).toBe(false);
    expect(groundCitations([], ["Postgres 14"]).missing).toBe(true);
  });
});
