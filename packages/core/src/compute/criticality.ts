/**
 * Descriptive coupling diagnostics.
 *
 * N = number of components
 * K = average coupling per component on the stressor × component incidence
 *     matrix: two components are coupled when a single enabled stressor hits
 *     both, plus any explicit architecture edges. This matches the glossary.
 *
 * There is no constraint-density P, no frozen/edge/chaotic classifier, and no
 * catalogue-pattern lookup. Those turned a descriptive graph into a verdict.
 */
import type { Architecture, Criticality } from "../schema.js";
import { pyRound } from "./util.js";

export interface IncidenceAffect {
  stressorId: string;
  componentId: string;
}

export interface CriticalityInput {
  naive_architecture: Architecture;
  residue_stack?: unknown[];
  stressors: { id: string }[];
  /** Stressor × component hits. When omitted, K uses architecture edges only. */
  affects?: IncidenceAffect[];
  enabledStressorIds?: string[];
}

export function computeN(arch: Architecture): number {
  return (arch.components ?? []).length;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Documented K: average degree of the coupling graph.
 * Coupled pairs come from shared enabled stressors and from architecture edges.
 */
export function computeK(
  arch: Architecture,
  stressors: { id: string }[],
  affects: IncidenceAffect[] = [],
  enabledStressorIds?: string[],
): number {
  const components = arch.components ?? [];
  if (components.length === 0) return 0;
  const compIds = new Set(components.map((c) => c.id));
  const enabled = enabledStressorIds
    ? new Set(enabledStressorIds)
    : new Set(stressors.map((s) => s.id));

  const stressorComponents = new Map<string, Set<string>>();
  for (const a of affects) {
    if (!enabled.has(a.stressorId) || !compIds.has(a.componentId)) continue;
    let set = stressorComponents.get(a.stressorId);
    if (!set) {
      set = new Set();
      stressorComponents.set(a.stressorId, set);
    }
    set.add(a.componentId);
  }

  const edges = new Set<string>();
  for (const e of arch.edges ?? []) {
    if (compIds.has(e.from) && compIds.has(e.to) && e.from !== e.to) {
      edges.add(pairKey(e.from, e.to));
    }
  }
  for (const set of stressorComponents.values()) {
    const arr = [...set];
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        edges.add(pairKey(arr[i]!, arr[j]!));
      }
    }
  }

  return pyRound((2 * edges.size) / components.length, 3);
}

export function computeCriticality(input: CriticalityInput): Criticality {
  const arch = input.naive_architecture;
  const N = computeN(arch);
  const K = computeK(arch, input.stressors ?? [], input.affects ?? [], input.enabledStressorIds);
  const notes: string[] = [
    "K is the average coupling per component on the stressor × component incidence matrix (shared-stressor pairs plus architecture edges).",
    "These numbers describe the current graph. They are not a resilience grade or a regime verdict.",
  ];
  if ((input.affects ?? []).length === 0) {
    notes.push("No stressor × component hits were supplied, so K currently reflects architecture edges only.");
  }
  return { N, K, notes };
}
