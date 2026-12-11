export type EmbeddingTask = "retrieval.passage" | "retrieval.query";

export interface MultimodalInput {
  text?: string;
  imageDataUrl?: string;
  audioDataUrl?: string;
}

export interface EmbeddingResult {
  vector: number[];
  model: string;
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

function averageAndNormalize(vectors: number[][]): number[] {
  if (vectors.length === 1) return l2Normalize(vectors[0]);
  const dim = vectors[0].length;
  const out = new Array<number>(dim).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < dim; i++) out[i] += v[i];
  }
  for (let i = 0; i < dim; i++) out[i] /= vectors.length;
  return l2Normalize(out);
}

function splitDataUrl(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    return { mimeType: "application/octet-stream", base64: dataUrl };
  }
  return { mimeType: match[1], base64: match[2] };
}

async function embedWithJina(
  input: MultimodalInput,
  task: EmbeddingTask,
  apiKey: string
): Promise<EmbeddingResult> {
  const items: Array<Record<string, string>> = [];
  if (input.imageDataUrl) items.push({ image: input.imageDataUrl });
  if (input.audioDataUrl) items.push({ audio: input.audioDataUrl });
  if (input.text && input.text.trim()) items.push({ text: input.text.trim() });

  if (items.length === 0) {
    throw new Error("At least one modality (image, audio, or text) is required");
  }

  const res = await fetch("https://api.jina.ai/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "jina-embeddings-v5-omni-nano",
      task,
      normalized: true,
      input: items,
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Jina API ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    data?: Array<{ embedding: number[] }>;
    model?: string;
  };
  const vectors = (data.data ?? []).map((d) => d.embedding).filter((v) => Array.isArray(v) && v.length === 768);
  if (vectors.length === 0) {
    throw new Error("Jina API returned empty 768-dim embeddings");
  }

  return {
    vector: averageAndNormalize(vectors),
    model: data.model || "jina-embeddings-v5-omni-nano",
  };
}

async function embedWithGemini(
  input: MultimodalInput,
  task: EmbeddingTask,
  apiKey: string
): Promise<EmbeddingResult> {
  const parts: Array<Record<string, unknown>> = [];
  if (input.text && input.text.trim()) {
    parts.push({ text: input.text.trim() });
  }
  if (input.imageDataUrl) {
    const { mimeType, base64 } = splitDataUrl(input.imageDataUrl);
    parts.push({ inline_data: { mime_type: mimeType, data: base64 } });
  }
  if (input.audioDataUrl) {
    const { mimeType, base64 } = splitDataUrl(input.audioDataUrl);
    parts.push({ inline_data: { mime_type: mimeType, data: base64 } });
  }

  if (parts.length === 0) {
    throw new Error("At least one modality is required for Gemini Embedding 2");
  }

  const taskType = task === "retrieval.passage" ? "RETRIEVAL_DOCUMENT" : "RETRIEVAL_QUERY";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2-preview:embedContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "models/gemini-embedding-2-preview",
      taskType,
      outputDimensionality: 768,
      content: { parts },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini Embedding 2 API ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as { embedding?: { values?: number[] } };
  const values = data.embedding?.values;
  if (!Array.isArray(values) || values.length !== 768) {
    throw new Error("Gemini Embedding 2 returned invalid dimensions");
  }

  return {
    vector: l2Normalize(values),
    model: "gemini-embedding-2-preview",
  };
}

/**
 * Generates a unified 768-dimensional L2-normalized multimodal vector.
 * Primary: jina-embeddings-v5-omni-nano; Fallback: gemini-embedding-2-preview.
 */
export async function generateMultimodalEmbedding(
  input: MultimodalInput,
  task: EmbeddingTask,
  env: { JINA_API_KEY?: string; GOOGLE_AI_API_KEY?: string }
): Promise<EmbeddingResult> {
  const errors: string[] = [];

  if (env.JINA_API_KEY) {
    try {
      return await embedWithJina(input, task, env.JINA_API_KEY);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (env.GOOGLE_AI_API_KEY) {
    try {
      return await embedWithGemini(input, task, env.GOOGLE_AI_API_KEY);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  throw new Error(`All embedding providers failed: ${errors.join(" | ")}`);
}
