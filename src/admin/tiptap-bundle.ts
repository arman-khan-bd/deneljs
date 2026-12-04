import { resolve } from "node:path";

const TIPTAP_ENTRYPOINT = resolve(import.meta.dir, "tiptap-entry.ts");

let cachedBundleJs: string | null = null;
let inFlightBuild: Promise<string> | null = null;

/**
 * Compile and cache the browser IIFE bundle for the Tiptap rich-text editor.
 */
export async function getTiptapBundleJs(): Promise<string> {
  if (cachedBundleJs) {
    return cachedBundleJs;
  }

  if (inFlightBuild) {
    return inFlightBuild;
  }

  inFlightBuild = (async () => {
    const result = await Bun.build({
      entrypoints: [TIPTAP_ENTRYPOINT],
      target: "browser",
      format: "iife",
      minify: true,
    });

    if (!result.success) {
      const messages = result.logs.map((log) => log.message).join("; ");
      throw new Error(`Failed to bundle Tiptap editor: ${messages || "unknown build error"}`);
    }

    const output = result.outputs[0];
    if (!output) {
      throw new Error("Tiptap bundle produced no output artifact.");
    }

    const code = await output.text();
    cachedBundleJs = code;
    return code;
  })();

  try {
    return await inFlightBuild;
  } finally {
    inFlightBuild = null;
  }
}
