import { strToU8, zipSync, type Zippable } from "fflate";
import { getSiteSettings } from "../db";
import {
  THEME_SLUG_PATTERN,
  validateAndInstallThemeZip,
  type InstalledThemeSummary,
} from "../engine";
import type {
  GeneratedThemeFilesMap,
  LlmCompletionFn,
  LlmMessage,
  ThemeGenerationRequest,
} from "./schema";
import { buildThemeGeneratorSystemPrompt } from "./spec";

const THEME_SLUG_REGEX = new RegExp(THEME_SLUG_PATTERN);
const DEFAULT_AI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_AI_MODEL = "gpt-4o-mini";

export class AiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigurationError";
  }
}

export class AiProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiProviderError";
  }
}

export interface ThemeGenerationResult {
  success: boolean;
  attempts: number;
  errors: string[];
  theme?: InstalledThemeSummary;
  files?: string[];
}

export interface ThemeGeneratorOptions {
  complete?: LlmCompletionFn;
}

/**
 * Strip optional Markdown code fences around JSON responses from an LLM.
 */
function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
  return fenceMatch?.[1] ? fenceMatch[1].trim() : trimmed;
}

function parseFileMapResponse(rawText: string): {
  files?: GeneratedThemeFilesMap;
  errors: string[];
} {
  const cleaned = stripCodeFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const detail = err instanceof Error ? err.message : "Invalid JSON";
    return { errors: [`LLM output is not valid JSON: ${detail}`] };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { errors: ["LLM output must be a JSON object mapping filepath to string content."] };
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) {
    return { errors: ["LLM output file map cannot be empty."] };
  }

  const fileMap: GeneratedThemeFilesMap = {};
  const errors: string[] = [];

  for (const [filepath, content] of entries) {
    if (!filepath || filepath.endsWith("/")) {
      errors.push(`Invalid file path "${filepath}": file paths cannot be empty or end with "/".`);
      continue;
    }
    if (typeof content !== "string") {
      errors.push(`Content for "${filepath}" must be a UTF-8 string.`);
      continue;
    }
    fileMap[filepath] = content;
  }

  if (errors.length > 0) {
    return { errors };
  }

  return { files: fileMap, errors: [] };
}

function packageAndValidateGeneratedTheme(
  fileMap: GeneratedThemeFilesMap,
  expectedSlug: string,
): { valid: boolean; errors: string[]; theme?: InstalledThemeSummary } {
  if (Object.hasOwn(fileMap, "theme.json")) {
    try {
      const manifest = JSON.parse(fileMap["theme.json"]!) as { slug?: unknown };
      if (manifest && typeof manifest === "object" && manifest.slug !== expectedSlug) {
        return {
          valid: false,
          errors: [
            `theme.json "slug" must be "${expectedSlug}", received "${String(manifest.slug ?? "")}".`,
          ],
        };
      }
    } catch {
      // Let validateAndInstallThemeZip report the exact JSON parse error.
    }
  }

  const zippable: Zippable = {};
  for (const [filepath, content] of Object.entries(fileMap)) {
    zippable[filepath] = strToU8(content);
  }

  const zipBytes = zipSync(zippable);
  return validateAndInstallThemeZip(zipBytes);
}

/**
 * Call an OpenAI-compatible chat completions endpoint using AI_API_KEY.
 */
export async function completeWithOpenAiCompatible(messages: LlmMessage[]): Promise<string> {
  const apiKey = process.env.AI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiConfigurationError(
      "AI_API_KEY environment variable is not configured.",
    );
  }

  const baseUrl = (process.env.AI_BASE_URL?.trim() || DEFAULT_AI_BASE_URL).replace(/\/+$/, "");
  const configuredModel = getSiteSettings().ai_model;
  const model = process.env.AI_MODEL?.trim() || configuredModel || DEFAULT_AI_MODEL;

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.4,
        response_format: { type: "json_object" },
      }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Network failure";
    throw new AiProviderError(`Failed to reach LLM provider: ${message}`);
  }

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    throw new AiProviderError(
      `LLM provider returned HTTP ${response.status}: ${errorBody.slice(0, 300)}`,
    );
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new AiProviderError("LLM provider returned an empty completion.");
  }

  return content;
}

/**
 * Validate generation request input fields.
 */
export function validateGenerationRequest(request: unknown): {
  valid: boolean;
  errors: string[];
  parsed?: ThemeGenerationRequest;
} {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return { valid: false, errors: ["Request body must be a JSON object."] };
  }

  const raw = request as Record<string, unknown>;
  const errors: string[] = [];

  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  if (!prompt) {
    errors.push("Prompt is required and must be a non-empty string.");
  }

  const slug = typeof raw.slug === "string" ? raw.slug.trim() : "";
  if (!slug || !THEME_SLUG_REGEX.test(slug)) {
    errors.push("Slug must be lowercase alphanumeric with hyphens only (^[a-z0-9]+(?:-[a-z0-9]+)*$).");
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, errors: [], parsed: { prompt, slug } };
}

/**
 * Generate a theme via LLM, zip in memory with fflate, validate via validator.ts,
 * and perform one automatic self-correction pass if validation fails.
 */
export async function generateAndInstallTheme(
  request: ThemeGenerationRequest,
  options: ThemeGeneratorOptions = {},
): Promise<ThemeGenerationResult> {
  const complete = options.complete ?? completeWithOpenAiCompatible;
  const systemPrompt = buildThemeGeneratorSystemPrompt();

  const messages: LlmMessage[] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: [
        `Create a complete theme for slug "${request.slug}".`,
        `Design prompt: ${request.prompt}`,
        `Remember: theme.json must set "slug": "${request.slug}", include layouts/base.liquid, layouts/home.liquid, layouts/post.liquid, layouts/page.liquid, and assets/style.css referenced via /themes/${request.slug}/assets/style.css.`,
        "Return ONLY the JSON object mapping filepath to string file content.",
      ].join("\n"),
    },
  ];

  const maxAttempts = 2;
  let lastErrors: string[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const rawCompletion = await complete(messages);
    const parsed = parseFileMapResponse(rawCompletion);

    if (parsed.files) {
      const validation = packageAndValidateGeneratedTheme(parsed.files, request.slug);
      if (validation.valid && validation.theme) {
        return {
          success: true,
          attempts: attempt,
          errors: [],
          theme: validation.theme,
          files: Object.keys(parsed.files).sort(),
        };
      }
      lastErrors = validation.errors;
    } else {
      lastErrors = parsed.errors;
    }

    if (attempt < maxAttempts) {
      messages.push(
        { role: "assistant", content: rawCompletion },
        {
          role: "user",
          content: [
            "Your generated theme failed validation with the following exact error(s):",
            ...lastErrors.map((err) => `- ${err}`),
            "",
            "Fix all reported issues and return ONLY the corrected JSON object mapping filepath to string file content.",
          ].join("\n"),
        },
      );
    }
  }

  return {
    success: false,
    attempts: maxAttempts,
    errors: lastErrors,
  };
}

export interface ThemeGenerator {
  generate(request: ThemeGenerationRequest): Promise<ThemeGenerationResult>;
}

/**
 * Create an AI theme generator bound to an optional custom completion adapter.
 */
export function createThemeGenerator(options: ThemeGeneratorOptions = {}): ThemeGenerator {
  return {
    generate(request: ThemeGenerationRequest) {
      return generateAndInstallTheme(request, options);
    },
  };
}
