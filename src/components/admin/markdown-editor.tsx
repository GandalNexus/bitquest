"use client";

import {
  MDXEditor,
  type MDXEditorMethods,
  headingsPlugin,
  listsPlugin,
  quotePlugin,
  thematicBreakPlugin,
  markdownShortcutPlugin,
  linkPlugin,
  linkDialogPlugin,
  codeBlockPlugin,
  toolbarPlugin,
  UndoRedo,
  BoldItalicUnderlineToggles,
  BlockTypeSelect,
  CreateLink,
  ListsToggle,
} from "@mdxeditor/editor";
import { useRef } from "react";
import "@mdxeditor/editor/style.css";

/**
 * Shared WYSIWYG Markdown editor (admin content). Client-side only,
 * mounting (dynamic import { ssr: false } on the caller) because
 * `@mdxeditor/editor` depends on Lexical, so no SSR.
 *
 * Plugins actifs :
 *   - headings (H1-H6), listes (bullet/ordered), citations, HR
 *   - inline links + edit dialog (title + href)
 *   - inline code blocks (no highlighting, plain Markdown only,
 *     the public rendering uses react-syntax-highlighter)
 *   - markdown shortcuts (# → H1, * → bullet, > → blockquote, etc.)
 *
 * Propagation: `onChange(nextMarkdown)` is called on every keystroke.
 * The caller owns the parent state and can pass `value` back to reset.
 */
export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  minHeight = 400,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  minHeight?: number;
}) {
  const ref = useRef<MDXEditorMethods>(null);

  return (
    <div className="mdx-editor-wrapper" style={{ minHeight }}>
      <MDXEditor
        ref={ref}
        markdown={value}
        onChange={onChange}
        placeholder={placeholder ?? "Écris le contenu Markdown…"}
        contentEditableClassName="prose prose-invert max-w-none dark:prose-invert"
        plugins={[
          headingsPlugin(),
          listsPlugin(),
          quotePlugin(),
          thematicBreakPlugin(),
          linkPlugin(),
          linkDialogPlugin(),
          codeBlockPlugin({ defaultCodeBlockLanguage: "" }),
          markdownShortcutPlugin(),
          toolbarPlugin({
            toolbarContents: () => (
              <>
                <UndoRedo />
                <BoldItalicUnderlineToggles />
                <BlockTypeSelect />
                <CreateLink />
                <ListsToggle />
              </>
            ),
          }),
        ]}
      />
      <style jsx global>{`
        .mdx-editor-wrapper .mdxeditor {
          border-radius: 0.375rem;
          border-width: 1px;
          background-color: hsl(var(--background));
        }
        .mdx-editor-wrapper .mdxeditor-toolbar {
          background-color: hsl(var(--muted));
          border-bottom-width: 1px;
        }
        .mdx-editor-wrapper .mdxeditor-root-contenteditable {
          min-height: 320px;
          padding: 0.75rem 1rem;
          font-size: 0.875rem;
        }
      `}</style>
    </div>
  );
}
