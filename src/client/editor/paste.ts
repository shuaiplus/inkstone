import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { truncateText } from '@shared/text-utils';
import { escapeMarkdownLabel, htmlToMarkdown, markdownLink } from '../lib/markdown/html-to-markdown';
import { t } from "../lib/i18n";

export { htmlToMarkdown };


export interface PasteHandlers {
    uploadFile: (file: File) => Promise<{
        url: string;
        filename: string;
        isImage: boolean;
    } | null>;
    replaceDetachedUpload?: (placeholder: string, replacement: string) => void;
}
const URL_RE = /^https?:\/\/\S+$/i;
export function pasteExtension(handlers: PasteHandlers) {
    return EditorView.domEventHandlers({
        paste(event, view) {
            const clipboard = event.clipboardData;
            if (!clipboard)
                return false;

            const files = [...clipboard.files];
            if (!files.length) {
                const types = clipboard.types ? Array.from(clipboard.types) : [];
                const hasRichText = types.includes('text/html') || types.includes('text/plain');
                if (!hasRichText && clipboard.items) {
                    for (const item of [...clipboard.items]) {
                        if (item.kind === 'file' && item.type.startsWith('image/')) {
                            const file = item.getAsFile();
                            if (file) files.push(file);
                        }
                    }
                }
            }
            if (files.length) {
                event.preventDefault();
                void insertFiles(view, files, handlers);
                return true;
            }
            const text = clipboard.getData('text/plain')?.trim();

            if (text && URL_RE.test(text)) {
                const range = view.state.selection.main;
                if (!range.empty) {
                    const selected = view.state.sliceDoc(range.from, range.to);
                    if (!URL_RE.test(selected.trim())) {
                        event.preventDefault();
                        const insert = markdownLink(selected, text);
                        view.dispatch({
                            changes: { from: range.from, to: range.to, insert },
                            selection: EditorSelection.cursor(range.from + insert.length),
                            userEvent: 'input.paste',
                        });
                        return true;
                    }
                }
            }

            const html = clipboard.getData('text/html');
            if (html && !looksLikeMarkdown(text)) {
                const markdown = htmlToMarkdown(html);
                if (markdown && markdown !== text) {
                    event.preventDefault();
                    const range = view.state.selection.main;
                    view.dispatch({
                        changes: { from: range.from, to: range.to, insert: markdown },
                        selection: EditorSelection.cursor(range.from + markdown.length),
                        userEvent: 'input.paste',
                    });
                    return true;
                }
            }
            return false;
        },
        drop(event, view) {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (!files.length)
                return false;
            event.preventDefault();
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
            if (pos != null)
                view.dispatch({ selection: EditorSelection.cursor(pos) });
            void insertFiles(view, files, handlers);
            return true;
        },
        dragover(event) {
            if (event.dataTransfer?.types.includes('Files'))
                event.preventDefault();
            return false;
        },
    });
}
export async function insertFiles(view: EditorView, files: File[], handlers: PasteHandlers): Promise<void> {


    const pending = files.map((file) => {
        const range = view.state.selection.main;
        const marker = `<!-- inkstone-upload:${uploadId()} -->`;
        const placeholder = `${t("editor.uploading_value0", { value0: escapeMarkdownLabel(file.name) })}${marker}`;
        view.dispatch({
            changes: { from: range.from, to: range.to, insert: placeholder },
            selection: EditorSelection.cursor(range.from + placeholder.length),
            userEvent: 'input.paste',
        });
        return { file, placeholder };
    });
    await Promise.all(pending.map(async ({ file, placeholder }) => {
        let result: Awaited<ReturnType<PasteHandlers['uploadFile']>> = null;
        try {
            result = await handlers.uploadFile(file);
        }
        catch {
        }
        const markdown = result
            ? uploadedFileMarkdown(result)
            : t("editor.upload_failed_value0", { value0: safeHtmlComment(file.name) });
        if (!view.dom.isConnected) {
            handlers.replaceDetachedUpload?.(placeholder, markdown);
            return;
        }
        const doc = view.state.doc.toString();
        const at = doc.indexOf(placeholder);
        if (at < 0) {
            handlers.replaceDetachedUpload?.(placeholder, markdown);
            return;
        }
        view.dispatch({
            changes: { from: at, to: at + placeholder.length, insert: markdown },
            userEvent: 'input.paste',
        });
    }));
}
export function uploadedFileMarkdown(result: {
    url: string;
    filename: string;
    isImage: boolean;
}): string {
    const label = escapeMarkdownLabel(result.isImage ? stripExt(result.filename) : result.filename);
    return markdownLink(label, result.url, result.isImage, true);
}
function stripExt(name: string): string {
    const dot = name.lastIndexOf('.');
    return dot > 0 ? name.slice(0, dot) : name;
}
function safeHtmlComment(value: string): string {
    return truncateText(value.replace(/[\r\n<>]+/g, ' ').replace(/--+/g, '\u2014'), 240);
}
function uploadId(): string {
    return typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
function looksLikeMarkdown(text: string | undefined): boolean {
    if (!text)
        return false;
    return /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s|```|\|)/m.test(text) || /\[[^\]]*\]\([^)]*\)/.test(text);
}
