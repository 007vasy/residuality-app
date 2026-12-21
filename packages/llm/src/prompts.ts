/**
 * Prompt builders for stressor generation, attractor/residue proposals, and
 * architecture-edit proposals. Residues must cite confirmed stack facts.
 * Outputs are drafts for a human to accept, edit, or discard.
 */
import { STRESSOR_CATEGORY_META } from "@stressforge/core";

export interface ArchInput {
  summary: string;
  businessContext?: string;
  components: { id: string; name: string; kind: string; responsibilities?: string[]; techAssumptions?: string[] }[];
  edges: { from: string; to: string; kind: string }[];
}

export function renderArchitecture(arch: ArchInput): string {
  const comps = arch.components
    .map(
      (c) =>
        `  ${c.id} "${c.name}" [${c.kind}]${c.responsibilities?.length ? ` — ${c.responsibilities.join("; ")}` : ""}`,
    )
    .join("\n");
  const edges = arch.edges.map((e) => `  ${e.from} --${e.kind}--> ${e.to}`).join("\n");
  return `SUMMARY: ${arch.summary}\n${arch.businessContext ? `BUSINESS CONTEXT: ${arch.businessContext}\n` : ""}COMPONENTS:\n${comps || "  (none)"}\nEDGES:\n${edges || "  (none)"}`;
}

const CATEGORY_LIST = STRESSOR_CATEGORY_META.map((c) => `- ${c.id}: ${c.label}`).join("\n");

export function stressorGenerationPrompt(args: {
  arch: ArchInput;
  userStackFacts: string[];
  existingStressorNames: string[];
  focus: string[];
  count: number;
}): string {
  const { arch, userStackFacts, existingStressorNames, focus, count } = args;
  return `You are helping a human stress-test an architecture. Generate candidate stressors for the human to review. A stressor is any external event that could perturb the system — technical, regulatory, market, human, adversarial, environmental, supply-chain, scale, or time-related. Describe each from the BUSINESS side (readable by a non-engineer).

ARCHITECTURE:
${renderArchitecture(arch)}

CONFIRMED TECH STACK FACTS:
${userStackFacts.length ? userStackFacts.map((f) => `- ${f}`).join("\n") : "- (none provided)"}

CATEGORIES (each stressor must use exactly one id):
${CATEGORY_LIST}
${focus.length ? `\nFOCUS AREAS (weight these categories more heavily, but never below the floors): ${focus.join(", ")}` : ""}

RULES:
- Generate ${count} NEW candidate stressors. Cover ALL nine categories. Aim for average novelty >= 3.0 and include at least 3 "black swan" stressors (novelty = 5).
- novelty is an integer 1..5. horizon is one of: now, 1y, 5y.
- Each stressor names which components it would directly hit, by component id (from the list above).
- Do NOT repeat these existing stressor names: ${existingStressorNames.join(", ") || "(none)"}.
- These are drafts. Do not claim the list is complete or that the architecture is resilient.

Return ONLY a JSON array, no prose, of objects with EXACTLY these fields:
[{"name": string, "category": one-of-the-category-ids, "novelty": 1-5, "description": string (business consequence), "horizon": "now"|"1y"|"5y", "affects": [componentId, ...]}]`;
}

export function attractorResiduePrompt(args: {
  arch: ArchInput;
  userStackFacts: string[];
  stressor: { id: string; name: string; category: string; description: string };
}): string {
  const { arch, userStackFacts, stressor } = args;
  return `You are helping a human review one stressor. First derive the ATTRACTOR (the business state the system drifts into if nothing is done — business language, not tech), then a candidate RESILIENT ELEMENT / residue (the minimal architectural change that lets the business survive that attractor). This is a proposal for the human to accept, rewrite, or reject.

ARCHITECTURE:
${renderArchitecture(arch)}

CONFIRMED TECH STACK FACTS (every citation MUST be copied verbatim from this list):
${userStackFacts.map((f) => `- ${f}`).join("\n")}

STRESSOR ${stressor.id} [${stressor.category}]: ${stressor.name}
${stressor.description}

RULES:
- The attractor is a BUSINESS state ("we double-charge customers", not "the DB fails"). Include why_system_drifts_here (the failing assumption / missing fallback / feedback loop).
- The residue is MINIMAL: 1-3 sentences, an obvious implementation hint. If it requires REPLACING a component, you have written another attractor — go smaller.
- stack_fit_citations must be copied verbatim from the confirmed tech facts above. Do not invent, paraphrase, or substitute a different fact. If none of the facts fit, return an empty stack_fit_citations array and say so in intent.
- estimated_cost is one of: low, med, high.
- Do not claim the residue certifies the architecture.

Return ONLY a JSON object, no prose, with EXACTLY:
{"attractor": {"name": string, "description": string, "why_system_drifts_here": string},
 "residue": {"name": string, "intent": string, "minimal_change_description": string, "stack_fit_citations": [string, ...], "estimated_cost": "low"|"med"|"high", "source_pattern": string|null}}`;
}

export function architectureEditPrompt(args: { arch: ArchInput; instruction: string }): string {
  const { arch, instruction } = args;
  return `You are proposing architecture edits for a human to review. Apply the user's instruction and return the components/edges to ADD (new C-ids will be assigned by the system, so reference new components by name in edges). Keep changes minimal. Do not invent component ids that are not in the current architecture.

CURRENT ARCHITECTURE:
${renderArchitecture(arch)}

INSTRUCTION:
${instruction}

Component kinds: service, datastore, queue, client, external, human, device, edge.
Edge kinds: sync, async, data, human, device.

Return ONLY a JSON object, no prose, with EXACTLY:
{"summary": string (updated one-line summary, or the same if unchanged),
 "add_components": [{"name": string, "kind": kind, "responsibilities": [string], "tech_assumptions": [string]}],
 "add_edges": [{"from": string (existing component id OR a new component name), "to": string, "kind": kind}],
 "notes": string (what you propose and why, one or two sentences)}`;
}
