export interface ThemeGenerationRequest {
  prompt: string;
  slug: string;
}

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type LlmCompletionFn = (messages: LlmMessage[]) => Promise<string>;

export type GeneratedThemeFilesMap = Record<string, string>;
