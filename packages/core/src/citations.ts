/**
 * Stack-citation grounding. A residue is grounded only when every citation
 * matches a confirmed user stack fact. Missing or invented citations are
 * reported; they are never filled in from an unrelated fact.
 */

export interface CitationGrounding {
  grounded: string[];
  ungrounded: string[];
  missing: boolean;
}

function normaliseFact(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/** True when `citation` is the same text as a confirmed stack fact (trim + case). */
export function citationMatchesFact(citation: string, facts: string[]): boolean {
  const needle = normaliseFact(citation);
  if (!needle) return false;
  return facts.some((fact) => normaliseFact(fact) === needle);
}

export function groundCitations(citations: string[] | undefined, facts: string[]): CitationGrounding {
  const raw = (citations ?? []).map((c) => String(c).trim()).filter(Boolean);
  if (raw.length === 0) {
    return { grounded: [], ungrounded: [], missing: true };
  }
  const grounded: string[] = [];
  const ungrounded: string[] = [];
  for (const citation of raw) {
    if (citationMatchesFact(citation, facts)) grounded.push(citation);
    else ungrounded.push(citation);
  }
  return { grounded, ungrounded, missing: false };
}

export function isGrounded(citations: string[] | undefined, facts: string[]): boolean {
  const result = groundCitations(citations, facts);
  return !result.missing && result.ungrounded.length === 0 && result.grounded.length > 0;
}
