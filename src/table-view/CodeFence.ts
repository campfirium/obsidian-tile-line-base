/** Fenced code kept verbatim inside a row, since table cells cannot represent it. */
export interface PreservedCodeBlock {
	text: string;
	/** Field line the block followed in the note, used to write it back in the same place. */
	afterField: string;
}

export interface ConsumedCodeFence {
	endIndex: number;
	info: string;
	text: string;
}

const OPENING_FENCE = /^\s*(`{3,})([^`]*)$/;
const CLOSING_FENCE = /^\s*(`{3,})\s*$/;

/** Returns null for inline code and for a fence that is never closed, so following rows stay readable. */
export function consumeCodeFence(lines: string[], startIndex: number): ConsumedCodeFence | null {
	const opening = OPENING_FENCE.exec(stripCarriageReturn(lines[startIndex] ?? ''));
	if (!opening) {
		return null;
	}
	const minimumLength = opening[1].length;
	for (let index = startIndex + 1; index < lines.length; index++) {
		const closing = CLOSING_FENCE.exec(stripCarriageReturn(lines[index]));
		if (closing && closing[1].length >= minimumLength) {
			const text = lines.slice(startIndex, index + 1).map(stripCarriageReturn).join('\n');
			return { endIndex: index, info: opening[2].trim(), text };
		}
	}
	return null;
}

function stripCarriageReturn(line: string): string {
	return line.endsWith('\r') ? line.slice(0, -1) : line;
}
