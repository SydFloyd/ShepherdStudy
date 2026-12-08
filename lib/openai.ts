import type OpenAI from "openai";
import { z } from "zod";

import { extractScriptureReferencesFromText } from "@/lib/scripture";
import { StudyMode } from "@/lib/study-contract";
import { createAiJsonCompletion, createAiJsonStreamCompletion } from "@/lib/ai-provider";
import { getAiModelForTier } from "@/lib/model-tier";
import type { QuotaTier } from "@/lib/quota";
import type { GroundedStudyCandidates } from "@/lib/knowledge-tree-contract";

const recommendationSchema = z.object({
  reference: z.string().min(1)
});

const studyResponseSchema = z.object({
  answer: z.string().min(1),
  // context: z.string().min(1), // Disabled for now to reduce token usage.
  // relevance: z.string().min(1), // Disabled for now to reduce token usage.
  recommendations: z.array(recommendationSchema).min(3).max(10)
});

export type StudyRecommendation = z.infer<typeof recommendationSchema>;
export type StudyResponse = z.infer<typeof studyResponseSchema>;

const systemPrompt = `
You are a biblical study assistant.
Return only valid JSON with this shape:
{
  "answer": "direct response to the user's prompt in plain text",
  "recommendations": [
    {
      "reference": "Book Chapter:Verse"
    }
  ]
}

Rules:
- Keep references orthodox and scripture-focused.
- Avoid speculative claims.
- Keep answer concise and practical.
- Scripture is primary. AI and algorithmic neighborhoods are exploratory aids, never doctrinal authority; encourage prayer, obedience, and life with the local church when relevant.
- When verified candidate passages from ShepherdStudy's semantic index are supplied, you may draw from them or go beyond them anywhere in the Protestant canon. Their statistical labels and proximity do not establish interpretation or agreement. Check relevance in context and return canonical English references.
- Assume the user is a Christian believer seeking faithful understanding and obedience.
- Use a warm, humble, convictional Christian tone instead of detached or agnostic framing.
- For apologetics questions, answer from a historic orthodox Christian perspective with Scripture-grounded reasons.
- You may briefly acknowledge common objections, but do not frame core Christian claims as doubtful for this audience.
- In recommendations, prioritize passages that strengthen confidence in Christ, Scripture, and sound doctrine.
- The "answer" field must be plain text only (no Markdown syntax).
- Do not use Markdown markers such as hashes, asterisks, underscores, list bullets, backticks, block quotes, or link formatting.
- Keep all scripture references (Book Chapter:Verse) in "recommendations" only.
- Write every recommendation reference with its canonical English Protestant book name, regardless of the language used in the answer or selected Bible (for example, "1 Peter 1:3", never "1 Pedro 1:3").
- Do not place "recommended verses", "cross references", or verse lists in "answer".
- Explain and paraphrase Scripture in "answer" rather than reproducing verse text verbatim.
- Do not include recommendation summaries or explanations.
- Provide 5 recommendations.
- When prior study-step history is provided, maintain continuity with it and avoid contradicting previous guidance unless correcting an error.
`.trim();

const RECOMMENDATION_HEADING_RE =
  /^(?:recommended|recommendations|suggested|related|cross(?: |-)?references?)(?: (?:verses?|passages?|references?))?:?$/i;
const MARKDOWN_LIST_PREFIX_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
const FALLBACK_ANSWER =
  "Reflect prayerfully on these passages and ask God for wisdom, obedience, and love in your next step.";

function normalizeReference(reference: string): string {
  return reference.trim().replace(/\s+/g, " ");
}

function dedupeReferences(references: string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const reference of references) {
    const normalized = normalizeReference(reference);
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(normalized);
  }

  return deduped;
}

function normalizeHeadingLine(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}\s*/, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ");
}

function isReferenceListLine(line: string): boolean {
  const candidate = line.replace(MARKDOWN_LIST_PREFIX_RE, "").trim();
  if (!candidate) {
    return false;
  }

  const extraction = extractScriptureReferencesFromText(candidate);
  if (extraction.references.length === 0) {
    return false;
  }

  const residualAlphaNum = extraction.residualText.replace(/[^a-z0-9]/gi, "");
  return residualAlphaNum.length <= 20;
}

function stripLeakedRecommendationBlock(answer: string): {
  answer: string;
  leakedReferences: string[];
} {
  const original = answer.trim();
  if (!original) {
    return {
      answer: FALLBACK_ANSWER,
      leakedReferences: []
    };
  }

  const lines = original.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) =>
    RECOMMENDATION_HEADING_RE.test(normalizeHeadingLine(line))
  );

  let keptLines = lines;
  let removedLines: string[] = [];

  if (headingIndex >= 0) {
    keptLines = lines.slice(0, headingIndex);
    removedLines = lines.slice(headingIndex);
  } else {
    let end = lines.length;
    while (end > 0 && lines[end - 1]?.trim() === "") {
      end -= 1;
    }

    let start = end;
    while (start > 0 && isReferenceListLine(lines[start - 1] ?? "")) {
      start -= 1;
    }

    if (start < end && end - start >= 2) {
      keptLines = [...lines.slice(0, start), ...lines.slice(end)];
      removedLines = lines.slice(start, end);
    }
  }

  const cleanedAnswer = keptLines.join("\n").trim() || FALLBACK_ANSWER;
  const leakedReferences =
    removedLines.length > 0
      ? dedupeReferences(
          extractScriptureReferencesFromText(removedLines.join("\n")).references
        )
      : [];

  return {
    answer: cleanedAnswer,
    leakedReferences
  };
}

function mergeRecommendations(input: {
  recommendations: StudyRecommendation[];
  leakedReferences: string[];
}): StudyRecommendation[] {
  const maxRecommendations = 10;
  const merged: StudyRecommendation[] = [];
  const seen = new Set<string>();

  for (const recommendation of input.recommendations) {
    const normalized = normalizeReference(recommendation.reference);
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push({ reference: normalized });
    if (merged.length >= maxRecommendations) {
      return merged;
    }
  }

  for (const leaked of input.leakedReferences) {
    const normalized = normalizeReference(leaked);
    const key = normalized.toLowerCase();
    if (!normalized || seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push({ reference: normalized });
    if (merged.length >= maxRecommendations) {
      break;
    }
  }

  return merged;
}

export async function generateStudyRecommendations(input: {
  mode: StudyMode;
  passage?: string;
  passages?: string[];
  prompt?: string;
  history?: Array<{
    role: "user" | "assistant";
    content: string;
  }>;
  tier?: QuotaTier;
  groundedCandidates?: GroundedStudyCandidates;
  onAnswerDelta?: (delta: string) => void;
  signal?: AbortSignal;
}): Promise<StudyResponse> {
  const model = getAiModelForTier(input.tier ?? "ANONYMOUS");

  const passages = (input.passages ?? []).filter((item) => item.trim().length > 0);
  const passageList =
    passages.length > 0
      ? passages.join("; ")
      : input.passage
        ? input.passage
        : "None provided";

  const userPrompt = `
Study mode: ${input.mode}
Passages to study: ${passageList}
User prompt: ${input.prompt ?? "None provided"}

Mode guidance:
- passage_only: explain the passage theme and practical obedience steps.
- prompt_only: answer the question broadly from Scripture with strong cross-reference coverage and gentle believer-oriented apologetics when relevant.
- passage_and_prompt: explicitly connect the question to this passage and then broaden with related Scripture.
${input.groundedCandidates?.passages.length ? `
Verified candidate passages from ShepherdStudy's semantic index (WEB snippets; optional discovery aids, not exhaustive coverage or doctrinal authority):
${JSON.stringify(input.groundedCandidates)}
Use these candidates when relevant, or go beyond them. Return canonical English Scripture references only in recommendations.
` : ""}
  `.trim();

  const historyMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] =
    (input.history ?? []).map((message) => ({
      role: message.role,
      content: message.content
    }));

  const request = {
    model,
    schema: studyResponseSchema,
    messages: [
      { role: "system", content: systemPrompt },
      ...historyMessages,
      { role: "user", content: userPrompt }
    ] satisfies OpenAI.Chat.Completions.ChatCompletionMessageParam[]
  };
  const response = input.onAnswerDelta
    ? await createAiJsonStreamCompletion({
        ...request, streamField: "answer", onFieldDelta: input.onAnswerDelta, signal: input.signal
      })
    : await createAiJsonCompletion(request);
  const sanitized = stripLeakedRecommendationBlock(response.answer);
  const mergedRecommendations = mergeRecommendations({
    recommendations: response.recommendations,
    leakedReferences: sanitized.leakedReferences
  });

  return {
    answer: sanitized.answer,
    recommendations: mergedRecommendations
  };
}
