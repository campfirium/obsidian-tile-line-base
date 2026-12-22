import type { H2Block } from '../MarkdownBlockParser';
import type { Schema } from '../SchemaBuilder';
import { collectCascadeDeleteIndexes } from '../DisplayListBuilder';
import {
	assignFreshEntryId,
	COLLAPSED_STATE_FIELD,
	ENTRY_ID_FIELD,
	PARENT_ENTRY_ID_FIELD,
	STATUS_CHANGED_FIELD
} from '../entryFields';

interface AddRowParams {
	schema: Schema | null;
	blocks: H2Block[];
	beforeRowIndex?: number | null;
	prefills?: Record<string, string>;
	newRowPrefix: string;
	getTimestamp: () => string;
}

export function addRow(params: AddRowParams): number {
	const { schema, blocks, beforeRowIndex, prefills, newRowPrefix, getTimestamp } = params;
	if (!schema) {
		return -1;
	}

	const entryNumber = blocks.length + 1;
	const newBlock: H2Block = {
		title: '',
		data: {},
		collapsedFields: []
	};

	for (let i = 0; i < schema.columnNames.length; i++) {
		const key = schema.columnNames[i];
		const prefilledValue = prefills ? prefills[key] : undefined;
		if (prefilledValue !== undefined) {
			newBlock.data[key] = prefilledValue;
		} else if (key === 'status') {
			newBlock.data[key] = 'todo';
		} else if (i === 0) {
			newBlock.data[key] = `${newRowPrefix} ${entryNumber}`;
		} else {
			newBlock.data[key] = '';
		}
	}

	newBlock.data[STATUS_CHANGED_FIELD] = getTimestamp();
	newBlock.data[PARENT_ENTRY_ID_FIELD] = prefills?.[PARENT_ENTRY_ID_FIELD] ?? '';
	newBlock.data[COLLAPSED_STATE_FIELD] = prefills?.[COLLAPSED_STATE_FIELD] ?? 'false';
	assignFreshEntryId(newBlock);

	if (beforeRowIndex !== undefined && beforeRowIndex !== null) {
		blocks.splice(beforeRowIndex, 0, newBlock);
		return beforeRowIndex;
	}

	blocks.push(newBlock);
	return blocks.length - 1;
}

export function addChildRow(params: AddRowParams & { parentRowIndex: number }): number {
	const { blocks, parentRowIndex } = params;
	if (parentRowIndex < 0 || parentRowIndex >= blocks.length) {
		return -1;
	}

	const parentBlock = blocks[parentRowIndex];
	const parentEntryId = String(parentBlock?.data?.[PARENT_ENTRY_ID_FIELD] ?? '').trim();
	if (parentEntryId) {
		return -1;
	}

	const currentEntryId = String(parentBlock?.data?.[ENTRY_ID_FIELD] ?? '').trim();
	if (!currentEntryId) {
		return -1;
	}

	let insertIndex = parentRowIndex + 1;
	for (let index = parentRowIndex + 1; index < blocks.length; index++) {
		const blockParentEntryId = String(blocks[index]?.data?.[PARENT_ENTRY_ID_FIELD] ?? '').trim();
		if (blockParentEntryId !== currentEntryId) {
			break;
		}
		insertIndex = index + 1;
	}

	const childIndex = addRow({
		...params,
		beforeRowIndex: insertIndex,
		prefills: {
			...(params.prefills ?? {}),
			[PARENT_ENTRY_ID_FIELD]: currentEntryId
		}
	});

	if (childIndex < 0) {
		return childIndex;
	}

	parentBlock.data[COLLAPSED_STATE_FIELD] = 'false';
	return childIndex;
}

export function deleteRow(schema: Schema | null, blocks: H2Block[], rowIndex: number): number | null {
	if (!schema) {
		return null;
	}
	if (rowIndex < 0 || rowIndex >= blocks.length) {
		return null;
	}
	const indexesToDelete = collectCascadeDeleteIndexes(blocks, [rowIndex]);
	for (let index = indexesToDelete.length - 1; index >= 0; index--) {
		blocks.splice(indexesToDelete[index], 1);
	}
	if (blocks.length === 0) {
		return null;
	}
	return Math.min(rowIndex, blocks.length - 1);
}

export function deleteRows(schema: Schema | null, blocks: H2Block[], rowIndexes: number[]): number | null {
	if (!schema || rowIndexes.length === 0) {
		return null;
	}

	const sorted = collectCascadeDeleteIndexes(blocks, rowIndexes).sort((a, b) => b - a);
	for (const index of sorted) {
		if (index >= 0 && index < blocks.length) {
			blocks.splice(index, 1);
		}
	}

	if (blocks.length === 0) {
		return null;
	}

	const minIndex = Math.min(...rowIndexes);
	return Math.min(minIndex, blocks.length - 1);
}

export function duplicateRow(schema: Schema | null, blocks: H2Block[], rowIndex: number): number | null {
	if (!schema) {
		return null;
	}
	if (rowIndex < 0 || rowIndex >= blocks.length) {
		return null;
	}

	const source = blocks[rowIndex];
	const duplicated: H2Block = {
		title: source.title,
		data: { ...source.data },
		codeBlocks: source.codeBlocks,
		collapsedFields: source.collapsedFields
			? source.collapsedFields.map((entry) => ({ ...entry }))
			: []
	};
	assignFreshEntryId(duplicated);
	blocks.splice(rowIndex + 1, 0, duplicated);
	return rowIndex + 1;
}

export function duplicateRows(schema: Schema | null, blocks: H2Block[], rowIndexes: number[]): number | null {
	if (!schema || rowIndexes.length === 0) {
		return null;
	}

	const sorted = [...rowIndexes].sort((a, b) => b - a);
	for (const index of sorted) {
		if (index < 0 || index >= blocks.length) {
			continue;
		}
		const sourceBlock = blocks[index];
		const duplicated: H2Block = {
			title: sourceBlock.title,
			data: { ...sourceBlock.data },
			codeBlocks: sourceBlock.codeBlocks,
			collapsedFields: sourceBlock.collapsedFields
				? sourceBlock.collapsedFields.map((entry) => ({ ...entry }))
				: []
		};
		assignFreshEntryId(duplicated);
		blocks.splice(index + 1, 0, duplicated);
	}

	const minIndex = Math.min(...rowIndexes);
	return minIndex + 1;
}
