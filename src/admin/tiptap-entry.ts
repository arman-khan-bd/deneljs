/// <reference lib="dom" />

import { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import StarterKit from "@tiptap/starter-kit";

export interface TiptapToolbarState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  paragraph: boolean;
  heading1: boolean;
  heading2: boolean;
  heading3: boolean;
  bulletList: boolean;
  orderedList: boolean;
  blockquote: boolean;
  codeBlock: boolean;
  link: boolean;
  linkHref: string;
  canUndo: boolean;
  canRedo: boolean;
}

export interface CreateTiptapEditorOptions {
  element: HTMLElement;
  content: string;
  placeholder?: string;
  onUpdate?: (payload: { html: string; text: string }) => void;
  onStateChange?: (state: TiptapToolbarState) => void;
}

export interface CmsTiptapHandle {
  getHTML: () => string;
  getText: () => string;
  setContent: (html: string) => void;
  focus: () => void;
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleUnderline: () => void;
  toggleStrike: () => void;
  toggleCode: () => void;
  setParagraph: () => void;
  toggleHeading: (level: 1 | 2 | 3) => void;
  toggleBulletList: () => void;
  toggleOrderedList: () => void;
  toggleBlockquote: () => void;
  toggleCodeBlock: () => void;
  setHorizontalRule: () => void;
  clearFormatting: () => void;
  setLink: (url: string) => void;
  unsetLink: () => void;
  insertImage: (src: string, alt?: string) => void;
  undo: () => void;
  redo: () => void;
  getState: () => TiptapToolbarState;
  destroy: () => void;
}

function readToolbarState(editor: Editor): TiptapToolbarState {
  const linkAttrs = editor.getAttributes("link") as { href?: unknown };
  return {
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
    code: editor.isActive("code"),
    paragraph: editor.isActive("paragraph"),
    heading1: editor.isActive("heading", { level: 1 }),
    heading2: editor.isActive("heading", { level: 2 }),
    heading3: editor.isActive("heading", { level: 3 }),
    bulletList: editor.isActive("bulletList"),
    orderedList: editor.isActive("orderedList"),
    blockquote: editor.isActive("blockquote"),
    codeBlock: editor.isActive("codeBlock"),
    link: editor.isActive("link"),
    linkHref: typeof linkAttrs.href === "string" ? linkAttrs.href : "",
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
  };
}

function createEditor(options: CreateTiptapEditorOptions): CmsTiptapHandle {
  const notifyState = (instance: Editor) => {
    options.onStateChange?.(readToolbarState(instance));
  };

  const editor = new Editor({
    element: options.element,
    content: options.content || "",
    extensions: [
      StarterKit.configure({
        heading: {
          levels: [1, 2, 3],
        },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          HTMLAttributes: {
            rel: "noopener noreferrer",
          },
        },
      }),
      Image.configure({
        inline: false,
        allowBase64: false,
      }),
      Placeholder.configure({
        placeholder: options.placeholder || "Write your post content...",
      }),
    ],
    editorProps: {
      attributes: {
        class: "tiptap-prose focus:outline-none min-h-[320px] px-4 py-3 text-sm text-slate-800",
      },
    },
    onCreate({ editor: instance }) {
      notifyState(instance);
    },
    onUpdate({ editor: instance }) {
      const html = instance.isEmpty ? "" : instance.getHTML();
      options.onUpdate?.({
        html,
        text: instance.getText({ blockSeparator: " " }),
      });
      notifyState(instance);
    },
    onSelectionUpdate({ editor: instance }) {
      notifyState(instance);
    },
    onTransaction({ editor: instance }) {
      notifyState(instance);
    },
  });

  return {
    getHTML: () => (editor.isEmpty ? "" : editor.getHTML()),
    getText: () => editor.getText({ blockSeparator: " " }),
    setContent: (html: string) => {
      editor.commands.setContent(html || "", { emitUpdate: false });
      notifyState(editor);
    },
    focus: () => {
      editor.chain().focus().run();
    },
    toggleBold: () => {
      editor.chain().focus().toggleBold().run();
    },
    toggleItalic: () => {
      editor.chain().focus().toggleItalic().run();
    },
    toggleUnderline: () => {
      editor.chain().focus().toggleUnderline().run();
    },
    toggleStrike: () => {
      editor.chain().focus().toggleStrike().run();
    },
    toggleCode: () => {
      editor.chain().focus().toggleCode().run();
    },
    setParagraph: () => {
      editor.chain().focus().setParagraph().run();
    },
    toggleHeading: (level: 1 | 2 | 3) => {
      editor.chain().focus().toggleHeading({ level }).run();
    },
    toggleBulletList: () => {
      editor.chain().focus().toggleBulletList().run();
    },
    toggleOrderedList: () => {
      editor.chain().focus().toggleOrderedList().run();
    },
    toggleBlockquote: () => {
      editor.chain().focus().toggleBlockquote().run();
    },
    toggleCodeBlock: () => {
      editor.chain().focus().toggleCodeBlock().run();
    },
    setHorizontalRule: () => {
      editor.chain().focus().setHorizontalRule().run();
    },
    clearFormatting: () => {
      editor.chain().focus().unsetAllMarks().clearNodes().run();
    },
    setLink: (url: string) => {
      const trimmed = url.trim();
      if (!trimmed) {
        editor.chain().focus().extendMarkRange("link").unsetLink().run();
        return;
      }
      editor.chain().focus().extendMarkRange("link").setLink({ href: trimmed }).run();
    },
    unsetLink: () => {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    },
    insertImage: (src: string, alt?: string) => {
      const trimmed = src.trim();
      if (!trimmed) return;
      editor.chain().focus().setImage({ src: trimmed, alt: alt || "" }).run();
    },
    undo: () => {
      editor.chain().focus().undo().run();
    },
    redo: () => {
      editor.chain().focus().redo().run();
    },
    getState: () => readToolbarState(editor),
    destroy: () => {
      editor.destroy();
    },
  };
}

declare global {
  interface Window {
    CmsTiptap?: {
      createEditor: typeof createEditor;
    };
  }
}

window.CmsTiptap = { createEditor };
