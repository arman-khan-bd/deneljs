export {
  AiConfigurationError,
  AiProviderError,
  completeWithOpenAiCompatible,
  createThemeGenerator,
  generateAndInstallTheme,
  validateGenerationRequest,
  type ThemeGenerator,
  type ThemeGeneratorOptions,
  type ThemeGenerationResult,
} from "./generator";
export type {
  GeneratedThemeFilesMap,
  LlmCompletionFn,
  LlmMessage,
  ThemeGenerationRequest,
} from "./schema";
export {
  buildThemeGeneratorSystemPrompt,
  getAiThemeSpec,
  type AiThemeSpec,
} from "./spec";
