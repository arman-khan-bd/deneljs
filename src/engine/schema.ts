import { t, type Static } from "elysia";
import { TypeCompiler } from "elysia/type-system";

export const THEME_SLUG_PATTERN = "^[a-z0-9]+(?:-[a-z0-9]+)*$";
export const LIQUID_FILENAME_PATTERN = "^(?!.*\\.\\.)[a-zA-Z0-9._-]+\\.liquid$";

export const ThemeSettingTypeSchema = t.Union([
  t.Literal("color"),
  t.Literal("text"),
  t.Literal("select"),
]);

export const ThemeSettingFieldSchema = t.Object({
  key: t.String({ minLength: 1, pattern: "^[a-zA-Z_][a-zA-Z0-9_-]*$" }),
  label: t.String({ minLength: 1 }),
  type: ThemeSettingTypeSchema,
  default: t.String(),
  options: t.Optional(t.Array(t.String({ minLength: 1 }))),
});

export const ThemeLayoutsSchema = t.Object({
  home: t.String({ pattern: LIQUID_FILENAME_PATTERN }),
  post: t.String({ pattern: LIQUID_FILENAME_PATTERN }),
  page: t.String({ pattern: LIQUID_FILENAME_PATTERN }),
});

/**
 * TypeBox validation schema for a theme's theme.json manifest.
 */
export const ThemeConfigSchema = t.Object({
  name: t.String({ minLength: 1 }),
  slug: t.String({ pattern: THEME_SLUG_PATTERN }),
  version: t.String({ minLength: 1 }),
  author: t.String({ minLength: 1 }),
  description: t.String(),
  settings: t.Array(ThemeSettingFieldSchema),
  layouts: ThemeLayoutsSchema,
});

export type ThemeSettingType = Static<typeof ThemeSettingTypeSchema>;
export type ThemeSettingField = Static<typeof ThemeSettingFieldSchema>;
export type ThemeLayouts = Static<typeof ThemeLayoutsSchema>;
export type ThemeConfig = Static<typeof ThemeConfigSchema>;
export type ThemeLayoutName = keyof ThemeLayouts;

const compiledThemeConfigCheck = TypeCompiler.Compile(ThemeConfigSchema);

/**
 * Validate raw JSON against ThemeConfigSchema and return error messages if invalid.
 */
export function getThemeConfigErrors(input: unknown): string[] {
  if (compiledThemeConfigCheck.Check(input)) {
    return [];
  }

  return Array.from(compiledThemeConfigCheck.Errors(input)).map((err) => {
    const location = err.path || "/";
    return `${location}: ${err.message}`;
  });
}

/**
 * Parse and validate an unknown object as a ThemeConfig.
 */
export function parseThemeConfig(input: unknown): ThemeConfig {
  const errors = getThemeConfigErrors(input);
  if (errors.length > 0) {
    throw new Error(`Invalid theme.json: ${errors.join("; ")}`);
  }
  return input as ThemeConfig;
}
