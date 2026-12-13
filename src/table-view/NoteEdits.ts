import { extractFrontmatter } from './MarkdownFrontmatter';
import { hasConfigBlock, stripExistingConfigBlock } from './config/ConfigBlockIO';

export class NoteChangedError extends Error {}

export function requireUnchangedNote(current: string, original: string): void {
	if (current !== original) throw new NoteChangedError();
}

export function sameNoteBody(current: string, original: string): boolean {
	if (current === original) return true;
	if (!hasConfigBlock(current) && !hasConfigBlock(original)) return false;
	return stripExistingConfigBlock(current).trimEnd() === stripExistingConfigBlock(original).trimEnd();
}

export function replaceMalformedSections(content: string, edits: Array<{
	section: { startLine: number; endLine: number };
	text: string;
}>): string {
	// Parser offsets are relative to the body. Preserve the exact YAML and padding bytes.
	const { body } = extractFrontmatter(content);
	const prefix = content.slice(0, content.length - body.length);
	const newline = body.includes('\r\n') ? '\r\n' : '\n';
	const lines = body.split(/\r?\n/);
	for (const { section, text } of [...edits].sort((a, b) => b.section.startLine - a.section.startLine)) {
		lines.splice(section.startLine, section.endLine - section.startLine + 1, ...text.replace(/\r$/u, '').split(/\r?\n/));
	}
	return prefix + lines.join(newline);
}
