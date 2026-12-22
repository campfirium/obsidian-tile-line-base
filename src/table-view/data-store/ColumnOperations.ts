import type { ColumnConfig, H2Block } from '../MarkdownBlockParser';
import type { Schema } from '../SchemaBuilder';
import { isReservedColumnId } from '../../grid/systemColumnUtils';
import { PARENT_ENTRY_FIELD } from '../entryFields';
import type { FormulaState } from './FormulaManager';

export function reorderColumns(schema: Schema | null, orderedFields: string[]): boolean {
	if (!schema) {
		return false;
	}

	const currentOrder = schema.columnNames;
	if (currentOrder.length === 0) {
		return false;
	}

	const primaryField = currentOrder[0] ?? null;
	const fixedFields = new Set<string>();
	if (primaryField) {
		fixedFields.add(primaryField);
	}
	if (currentOrder.includes('status')) {
		fixedFields.add('status');
	}
	const trailingFixedFields = new Set<string>(currentOrder.includes(PARENT_ENTRY_FIELD) ? [PARENT_ENTRY_FIELD] : []);

	const movableFields = currentOrder.filter((field) => !fixedFields.has(field) && !trailingFixedFields.has(field));
	if (movableFields.length === 0) {
		return false;
	}

	const normalizedOrder = orderedFields
		.map((field) => (typeof field === 'string' ? field.trim() : ''))
		.filter((field) => field.length > 0 && !isReservedColumnId(field));

	const reorderedMovable: string[] = [];
	for (const field of normalizedOrder) {
		if (fixedFields.has(field)) {
			continue;
		}
		if (!movableFields.includes(field)) {
			continue;
		}
		if (!reorderedMovable.includes(field)) {
			reorderedMovable.push(field);
		}
	}

	for (const field of movableFields) {
		if (!reorderedMovable.includes(field)) {
			reorderedMovable.push(field);
		}
	}

	const nextOrder: string[] = [];
	const appendUnique = (field: string | null) => {
		if (!field || nextOrder.includes(field)) {
			return;
		}
		nextOrder.push(field);
	};

	appendUnique(primaryField);
	if (fixedFields.has('status')) {
		appendUnique('status');
	}
	for (const field of reorderedMovable) {
		appendUnique(field);
	}
	for (const field of trailingFixedFields) {
		appendUnique(field);
	}

	if (nextOrder.length !== currentOrder.length) {
		return false;
	}

	let changed = false;
	for (let i = 0; i < nextOrder.length; i++) {
		if (nextOrder[i] !== currentOrder[i]) {
			changed = true;
			break;
		}
	}

	if (!changed) {
		return false;
	}

	schema.columnNames.splice(0, schema.columnNames.length, ...nextOrder);

	if (schema.columnConfigs && schema.columnConfigs.length > 0) {
		const configMap = new Map(schema.columnConfigs.map((config) => [config.name, config]));
		const orderedConfigs: ColumnConfig[] = [];
		const seen = new Set<string>();

		for (const field of nextOrder) {
			const config = configMap.get(field);
			if (config && !seen.has(config.name)) {
				orderedConfigs.push(config);
				seen.add(config.name);
			}
		}

		for (const config of schema.columnConfigs) {
			if (!seen.has(config.name)) {
				orderedConfigs.push(config);
				seen.add(config.name);
			}
		}

		schema.columnConfigs = orderedConfigs.length > 0 ? orderedConfigs : undefined;
	}

	return true;
}

export function reorderSchemaBlockFields(
	schema: Schema | null,
	blocks: H2Block[],
	hiddenSortableFields: Set<string>
): boolean {
	if (!schema || blocks.length === 0) {
		return false;
	}

	const schemaBlock = blocks[0];
	const hiddenFields = new Set<string>(hiddenSortableFields);
	for (const config of schema.columnConfigs ?? []) {
		if (config.hide) {
			hiddenFields.add(config.name);
		}
	}

	const visibleFields = schema.columnNames.filter((field) => !hiddenFields.has(field));
	return reorderBlockFieldOrder(schemaBlock, visibleFields);
}

export function reorderAllBlockFields(schema: Schema | null, blocks: H2Block[]): boolean {
	if (!schema || blocks.length === 0) {
		return false;
	}

	let changed = false;
	for (const block of blocks) {
		if (reorderBlockFieldOrder(block, schema.columnNames)) {
			changed = true;
		}
	}

	return changed;
}

export function applyBlockFieldOrder(block: H2Block, orderedFields: string[]): boolean {
	return reorderBlockFieldOrder(block, orderedFields);
}

function reorderBlockFieldOrder(block: H2Block, orderedFields: string[]): boolean {
	const currentEntries = Object.entries(block.data);
	if (currentEntries.length === 0) {
		return false;
	}

	const nextEntries: Array<[string, string]> = [];
	const seen = new Set<string>();

	for (const field of orderedFields) {
		if (!Object.prototype.hasOwnProperty.call(block.data, field)) {
			continue;
		}
		nextEntries.push([field, block.data[field]]);
		seen.add(field);
	}

	for (const [field, value] of currentEntries) {
		if (seen.has(field)) {
			continue;
		}
		nextEntries.push([field, value]);
		seen.add(field);
	}

	if (!hasEntryOrderChanged(currentEntries, nextEntries)) {
		return false;
	}

	block.data = Object.fromEntries(nextEntries);
	return true;
}

function hasEntryOrderChanged(
	currentEntries: Array<[string, string]>,
	nextEntries: Array<[string, string]>
): boolean {
	if (nextEntries.length !== currentEntries.length) {
		return true;
	}

	for (let index = 0; index < currentEntries.length; index++) {
		const [currentKey] = currentEntries[index];
		const [nextKey] = nextEntries[index];
		if (currentKey !== nextKey) {
			return true;
		}
	}

	return false;
}

interface InsertColumnParams {
	schema: Schema | null;
	blocks: H2Block[];
	hiddenSortableFields: Set<string>;
	formulaState: FormulaState;
	newName: string;
	afterField?: string | null;
	templateField?: string | null;
	copyData?: boolean;
}

export function insertColumn(params: InsertColumnParams): boolean {
	const { schema, blocks, hiddenSortableFields, formulaState, newName, afterField, templateField, copyData } = params;
	if (!schema) {
		return false;
	}

	const trimmedName = newName.trim();
	if (!trimmedName || schema.columnNames.includes(trimmedName)) {
		return false;
	}

	let insertIndex = schema.columnNames.length;
	if (afterField) {
		const idx = schema.columnNames.indexOf(afterField);
		if (idx !== -1) {
			insertIndex = idx + 1;
		}
	}
	schema.columnNames.splice(insertIndex, 0, trimmedName);

	const currentConfigs = schema.columnConfigs ?? [];
	const clonedConfigs = currentConfigs.map((config) => ({ ...config }));
	if (templateField) {
		const sourceConfig = currentConfigs.find((config) => config.name === templateField) ?? null;
		if (sourceConfig) {
			clonedConfigs.push({ ...sourceConfig, name: trimmedName });
		} else {
			const compiled = formulaState.columns.get(templateField);
			if (compiled) {
				const formatPreset = formulaState.formats.get(templateField);
				const newConfig: ColumnConfig = { name: trimmedName, formula: compiled.original };
				if (formatPreset) {
					newConfig.formulaFormat = formatPreset;
				}
				clonedConfigs.push(newConfig);
			}
		}
	}
	schema.columnConfigs = normalizeColumnConfigs(schema, clonedConfigs);

	const shouldCopyData = Boolean(copyData && templateField);
	for (const block of blocks) {
		const baseValue = shouldCopyData && templateField ? block.data[templateField] ?? '' : '';
		block.data[trimmedName] = baseValue;
	}

	if (templateField && hiddenSortableFields.has(templateField)) {
		hiddenSortableFields.add(trimmedName);
	}

	return true;
}

export function removeColumn(
	schema: Schema | null,
	blocks: H2Block[],
	hiddenSortableFields: Set<string>,
	formulaState: FormulaState,
	field: string
): boolean {
	if (!schema) {
		return false;
	}

	const target = field.trim();
	if (!target || isReservedColumnId(target)) {
		return false;
	}

	const index = schema.columnNames.indexOf(target);
	if (index === -1) {
		return false;
	}

	schema.columnNames.splice(index, 1);

	if (schema.columnConfigs && schema.columnConfigs.length > 0) {
		const nextConfigs = schema.columnConfigs.filter((config) => config.name !== target);
		schema.columnConfigs = normalizeColumnConfigs(schema, nextConfigs);
	}

	hiddenSortableFields.delete(target);
	formulaState.columns.delete(target);
	formulaState.compileErrors.delete(target);
	formulaState.formats.delete(target);
	const orderIndex = formulaState.columnOrder.indexOf(target);
	if (orderIndex !== -1) {
		formulaState.columnOrder.splice(orderIndex, 1);
	}

	for (const block of blocks) {
		if (Object.prototype.hasOwnProperty.call(block.data, target)) {
			delete block.data[target];
		}
	}

	return true;
}

export function renameColumn(
	schema: Schema | null,
	blocks: H2Block[],
	hiddenSortableFields: Set<string>,
	oldName: string,
	newName: string
): boolean {
	if (!schema) {
		return false;
	}
	const trimmed = newName.trim();
	if (!trimmed || isReservedColumnId(trimmed)) {
		return false;
	}
	if (trimmed === oldName) {
		return true;
	}
	if (schema.columnNames.includes(trimmed)) {
		return false;
	}
	const index = schema.columnNames.indexOf(oldName);
	if (index === -1) {
		return false;
	}
	schema.columnNames[index] = trimmed;

	if (schema.columnConfigs && schema.columnConfigs.length > 0) {
		const nextConfigs = schema.columnConfigs.map((config) => ({ ...config }));
		for (const config of nextConfigs) {
			if (config.name === oldName) {
				config.name = trimmed;
			}
		}
		schema.columnConfigs = normalizeColumnConfigs(schema, nextConfigs);
	}

	if (hiddenSortableFields.has(oldName)) {
		hiddenSortableFields.delete(oldName);
		hiddenSortableFields.add(trimmed);
	}

	for (const block of blocks) {
		if (Object.prototype.hasOwnProperty.call(block.data, oldName)) {
			const value = block.data[oldName];
			delete block.data[oldName];
			block.data[trimmed] = value;
		}
		if (block.codeBlocks?.some((codeBlock) => codeBlock.afterField === oldName)) {
			block.codeBlocks = block.codeBlocks.map((codeBlock) =>
				codeBlock.afterField === oldName ? { ...codeBlock, afterField: trimmed } : codeBlock);
		}
	}

	return true;
}

function splitTrailingNumber(value: string): { root: string; index: number | null } {
	const trimmed = value.trim();
	if (!trimmed) {
		return { root: '', index: null };
	}
	const match = trimmed.match(/^(.*?)(?:\s+(\d+))$/);
	if (!match) {
		return { root: trimmed, index: null };
	}
	const root = match[1].trim();
	const index = Number(match[2]);
	if (!Number.isFinite(index)) {
		return { root: trimmed, index: null };
	}
	return { root: root.length > 0 ? root : trimmed, index };
}

export function generateUniqueColumnName(schema: Schema | null, base: string, fallback: string): string {
	const fallbackName = fallback.trim();
	const preferredBase = base.trim().length > 0 ? base.trim() : fallbackName;
	const { root, index } = splitTrailingNumber(preferredBase);
	const effectiveRoot = root.length > 0 ? root : fallbackName || 'Field';
	const shouldForceSequence = preferredBase === fallbackName;

	if (!schema) {
		if (shouldForceSequence || index !== null) {
			const start = shouldForceSequence ? 1 : (index ?? 1);
			return `${effectiveRoot} ${start}`;
		}
		return preferredBase;
	}

	const existing = new Set(schema.columnNames);
	if (!shouldForceSequence && index === null && !existing.has(preferredBase)) {
		return preferredBase;
	}

	let counter: number;
	if (shouldForceSequence) {
		counter = 1;
	} else if (index !== null) {
		counter = index + 1;
	} else {
		counter = 2;
	}

	let candidate = `${effectiveRoot} ${counter}`;
	while (existing.has(candidate)) {
		counter += 1;
		candidate = `${effectiveRoot} ${counter}`;
	}
	return candidate;
}

export function normalizeColumnConfigs(
	schema: Schema | null,
	configs: ColumnConfig[] | undefined
): ColumnConfig[] | undefined {
	if (!configs || configs.length === 0) {
		return undefined;
	}
	if (!schema) {
		return configs;
	}
	const orderMap = new Map<string, number>();
	schema.columnNames.forEach((name, index) => orderMap.set(name, index));
	const filtered = configs.filter((config) => orderMap.has(config.name));
	if (filtered.length === 0) {
		return undefined;
	}
	filtered.sort((a, b) => (orderMap.get(a.name) ?? 0) - (orderMap.get(b.name) ?? 0));
	return filtered;
}
