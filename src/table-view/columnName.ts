import { MarkdownBlockParser } from './MarkdownBlockParser';
import { HIDDEN_ENTRY_FIELD_SET, normalizeEntryFieldName } from './entryFields';

const PROBE_VALUE = 'x';
const parser = new MarkdownBlockParser();

/** Checks a name against the real parser: it must read back as the same field after saving. */
export function isPersistableColumnName(name: string): boolean {
	const key = normalizeEntryFieldName(name);
	if (!key || /[\r\n]/.test(key)) {
		return false;
	}
	// System fields are stored in the collapsed payload, not as field lines.
	if (HIDDEN_ENTRY_FIELD_SET.has(key)) {
		return true;
	}
	const primary = key === 'a' ? 'b' : 'a';
	const result = parser.parseH2(`## ${primary}\uFF1A${PROBE_VALUE}\n${key}\uFF1A${PROBE_VALUE}`);
	return result.straySections.length === 0 &&
		result.invalidSections.length === 0 &&
		Object.entries(result.blocks[0]?.data ?? {}).some(([field, value]) => field === key && value === PROBE_VALUE);
}

/** Imported names cannot be corrected interactively, so drop the characters that break field lines. */
export function toPersistableColumnName(name: string, fallback: string): string {
	const trimmed = name.trim();
	if (isPersistableColumnName(trimmed)) {
		return trimmed;
	}
	const cleaned = trimmed
		.replace(/[:\uFF1A\s]+/g, ' ')
		.replace(/^(?:(?:#{1,6}|[-*+>]|\d+\.)\s+|[>|`]+)+/, '')
		.trim();
	return isPersistableColumnName(cleaned) ? cleaned : fallback;
}
