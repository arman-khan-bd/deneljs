import {
  ALLOWED_THEME_EXTENSIONS,
  MAX_THEME_ZIP_BYTES,
  MAX_THEME_ZIP_FILES,
  REQUIRED_THEME_FILES,
  ThemeConfigSchema,
  type ThemeConfig,
} from "../engine";

export interface AiThemeSpec {
  version: string;
  themeConfigSchema: Record<string, unknown>;
  constraints: {
    maxZipBytes: number;
    maxFiles: number;
    allowedExtensions: string[];
    requiredFiles: string[];
    pathRules: string[];
    directoryStructure: {
      root: string[];
      layouts: string[];
      partials: string[];
      assets: string[];
    };
  };
  liquid: {
    engine: string;
    security: {
      strictFilters: boolean;
      strictVariables: boolean;
      outputEscape: string;
      relativeReference: boolean;
      ownPropertyOnly: boolean;
    };
    variables: {
      site: Record<string, string>;
      theme: Record<string, unknown>;
      page: Record<string, string>;
      posts: string;
    };
    layoutVariables: Record<"home" | "post" | "page", string[]>;
  };
  examples: {
    "theme.json": ThemeConfig;
    "layouts/home.liquid": string;
  };
}

const EXAMPLE_THEME_CONFIG: ThemeConfig = {
  name: "Minimal Starter",
  slug: "minimal-starter",
  version: "1.0.0",
  author: "AI Agent",
  description: "Minimal blog theme example.",
  settings: [
    {
      key: "primary_color",
      label: "Primary Color",
      type: "color",
      default: "#18181b",
    },
    {
      key: "hero_title",
      label: "Hero Title",
      type: "text",
      default: "Minimal Journal",
    },
    {
      key: "font_style",
      label: "Font Style",
      type: "select",
      default: "sans",
      options: ["sans", "serif", "mono"],
    },
  ],
  layouts: {
    home: "home.liquid",
    post: "post.liquid",
    page: "page.liquid",
  },
};

const EXAMPLE_HOME_LIQUID = `{% layout 'base' %}

{% block content %}
<section class="hero">
  <h1>{{ theme.settings.hero_title }}</h1>
</section>

<section class="posts">
  {% for post in posts %}
    <article class="post-card">
      <h2><a href="/post/{{ post.slug }}">{{ post.title }}</a></h2>
      <time>{{ post.created_at | date: "%B %d, %Y" }}</time>
      <p>{{ post.content }}</p>
    </article>
  {% endfor %}
</section>
{% endblock %}`;

/**
 * Build the canonical machine-readable AI specification for theme creation.
 */
export function getAiThemeSpec(): AiThemeSpec {
  return {
    version: "1.0",
    themeConfigSchema: JSON.parse(JSON.stringify(ThemeConfigSchema)) as Record<string, unknown>,
    constraints: {
      maxZipBytes: MAX_THEME_ZIP_BYTES,
      maxFiles: MAX_THEME_ZIP_FILES,
      allowedExtensions: Array.from(ALLOWED_THEME_EXTENSIONS),
      requiredFiles: Array.from(REQUIRED_THEME_FILES),
      pathRules: [
        "Paths must be relative to the archive root (no leading '/').",
        "Paths must not contain '..' or backslashes ('\\').",
        "All layout filenames in theme.json must end in '.liquid' with no path separators.",
        "Slug must match ^[a-z0-9]+(?:-[a-z0-9]+)*$.",
      ],
      directoryStructure: {
        root: ["theme.json"],
        layouts: [
          "layouts/base.liquid",
          "layouts/home.liquid",
          "layouts/post.liquid",
          "layouts/page.liquid",
        ],
        partials: ["partials/*.liquid (optional; include via {% render 'name', site: site, theme: theme %})"],
        assets: ["assets/style.css (and optional .webp/.png/.jpg/.jpeg/.woff2 served at /themes/<slug>/assets/<file>)"],
      },
    },
    liquid: {
      engine: "liquidjs",
      security: {
        strictFilters: true,
        strictVariables: false,
        outputEscape: "escape",
        relativeReference: false,
        ownPropertyOnly: true,
      },
      variables: {
        site: {
          title: "string (Site title)",
          active_theme: "string (Active theme slug)",
        },
        theme: {
          name: "string",
          slug: "string",
          version: "string",
          author: "string",
          description: "string",
          settings: "Record<string, string> (Merged theme.json defaults and SQLite custom_settings_json)",
        },
        page: {
          title: "string",
          slug: "string (post/page slug)",
          content: "string (post/page body)",
          status: "string ('draft' | 'published')",
          created_at: "number (Unix epoch seconds)",
        },
        posts: "Array<{ id: number, slug: string, title: string, content: string, status: string, created_at: number }>",
      },
      layoutVariables: {
        home: ["site", "theme", "page (title)", "posts (published posts array)"],
        post: ["site", "theme", "page (single post object)", "posts ([])"],
        page: ["site", "theme", "page (page object)", "posts ([])"],
      },
    },
    examples: {
      "theme.json": EXAMPLE_THEME_CONFIG,
      "layouts/home.liquid": EXAMPLE_HOME_LIQUID,
    },
  };
}

/**
 * Render the AI specification as a system prompt for theme generation LLMs.
 */
export function buildThemeGeneratorSystemPrompt(spec: AiThemeSpec = getAiThemeSpec()): string {
  return [
    "You are an expert web theme designer building themes for a sandboxed Bun + ElysiaJS + LiquidJS CMS.",
    "Follow the specification below strictly:",
    JSON.stringify(spec, null, 2),
    "",
    "OUTPUT FORMAT REQUIREMENTS:",
    "- Respond with ONLY a valid JSON object mapping relative file paths to UTF-8 string file contents.",
    '- Example shape: { "theme.json": "...", "layouts/base.liquid": "...", "layouts/home.liquid": "...", "layouts/post.liquid": "...", "layouts/page.liquid": "...", "assets/style.css": "..." }',
    "- Do NOT wrap the JSON in markdown code fences or include commentary.",
    "- Every file value MUST be a string (including theme.json, which must be a JSON-encoded string).",
    "- Use ONLY allowed extensions (.liquid, .json, .css, .webp, .png, .jpg, .jpeg, .woff2). Never generate .js, .ts, .html, or .svg files.",
    "- Reference stylesheets in layouts/base.liquid using /themes/<slug>/assets/style.css and inject CSS variables from theme.settings.",
    "- Use only standard LiquidJS tags/filters (strictFilters is enabled) and only variables in { site, theme, page, posts }.",
  ].join("\n");
}
