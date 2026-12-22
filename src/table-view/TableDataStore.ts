import { ROW_ID_FIELD, type RowData } from '../grid/GridAdapter';
import {
	getCurrentLocalDateTime,
	normalizeDateFormatPreset,
	normalizeTimeFormatPreset,
	type DateFormatPreset,
	type TimeFormatPreset
} from '../utils/datetime';
import type { ColumnConfig, H2Block } from './MarkdownBlockParser';
import type { Schema, SchemaBuildResult } from './SchemaBuilder';
import { t } from '../i18n';
import { normalizeParentLinks, syncParentEntryProjection } from './DisplayListBuilder';
import { isParentEntryProjectionField } from './entryFields';
import { isPersistableColumnName } from './columnName';
import {
	createFormulaState,
	getFormulaTooltipField as getTooltipFieldInternal,
	isFormulaColumn as isFormulaColumnInternal,
	prepareFormulaColumns,
	type FormulaState
} from './data-store/FormulaManager';
import {
	addRow as addRowInternal,
	addChildRow as addChildRowInternal,
	deleteRow as deleteRowInternal,
	deleteRows as deleteRowsInternal,
	duplicateRow as duplicateRowInternal,
	duplicateRows as duplicateRowsInternal
} from './data-store/RowOperations';
import {
	blockToMarkdown as blockToMarkdownInternal,
	blocksToMarkdown as blocksToMarkdownInternal
} from './data-store/MarkdownSerializer';
import {
	generateUniqueColumnName,
	insertColumn,
	normalizeColumnConfigs as normalizeColumnConfigsInternal,
	removeColumn as removeColumnInternal,
	renameColumn as renameColumnInternal,
	applyBlockFieldOrder as applyBlockFieldOrderInternal,
	reorderAllBlockFields as reorderAllBlockFieldsInternal,
	reorderColumns as reorderColumnsInternal,
	reorderSchemaBlockFields as reorderSchemaBlockFieldsInternal
} from './data-store/ColumnOperations';
import {
	hasColumnConfigContent as hasColumnConfigContentInternal,
	serializeColumnConfig as serializeColumnConfigInternal
} from './data-store/ColumnConfigUtils';
import type { ExtractRowOptions, FormulaOptions } from './data-store/types';
import { extractRowData as extractRowDataInternal } from './data-store/RowDataExtractor';

export type ColumnDisplayType = 'formula' | 'number' | 'date' | 'time' | 'image' | 'text';

export class TableDataStore {
	private blocks: H2Block[] = [];
	private schema: Schema | null = null;
	private hiddenSortableFields: Set<string> = new Set();
	private schemaDirty = false; private sparseCleanupRequired = false;
	private readonly formulaState: FormulaState = createFormulaState();
	private frontmatter: string | null = null; private frontmatterPadding = '';
	private leadingHeading: string | null = null;

	constructor(private readonly formulaOptions: FormulaOptions) {}

	private refreshFormulaState(): void {
		prepareFormulaColumns(this.formulaState, this.schema, this.schema?.columnConfigs ?? null);
	}

	isComputedDisplayColumn(name: string): boolean {
		return this.isFormulaColumn(name) || isParentEntryProjectionField(name);
	}

	initialise(
		result: SchemaBuildResult,
		columnConfigs: ColumnConfig[] | null,
		options?: { frontmatter?: string | null; frontmatterPadding?: string | null; leadingHeading?: string | null }
	): void {
		this.blocks = result.blocks;
		this.schema = result.schema;
		this.hiddenSortableFields = new Set(result.hiddenSortableFields);
		this.schemaDirty = result.schemaDirty;
		this.sparseCleanupRequired = result.sparseCleanupRequired;
		if (normalizeParentLinks(this.blocks)) {
			this.sparseCleanupRequired = true;
		}
		if (syncParentEntryProjection(this.schema, this.blocks)) {
			this.sparseCleanupRequired = true;
		}
		this.setFrontmatter(options?.frontmatter ?? null, options?.frontmatterPadding ?? null);
		this.leadingHeading = options?.leadingHeading ?? null;
		prepareFormulaColumns(this.formulaState, this.schema, columnConfigs ?? null);
	}

	getSchema(): Schema | null {
		return this.schema;
	}

	getColumnNames(): string[] {
		return this.schema?.columnNames ?? [];
	}

	getColumnConfigs(): ColumnConfig[] | undefined {
		return this.schema?.columnConfigs;
	}

	getColumnConfig(name: string): ColumnConfig | null {
		const configs = this.schema?.columnConfigs;
		if (!configs) return null;
		return configs.find((config) => config.name === name) ?? null;
	}

	getColumnDisplayType(name: string): ColumnDisplayType {
		if (this.isFormulaColumn(name)) {
			return 'formula';
		}
		const config = this.getColumnConfig(name);
		if (config?.type === 'number') {
			return 'number';
		}
		if (config?.type === 'date') {
			return 'date';
		}
		if (config?.type === 'time') {
			return 'time';
		}
		if (config?.type === 'image') {
			return 'image';
		}
		return 'text';
	}

	getDateFormat(name: string): DateFormatPreset {
		const config = this.getColumnConfig(name);
		if (config && config.type === 'date') {
			return normalizeDateFormatPreset(config.dateFormat ?? null);
		}
		return 'iso';
	}

	getTimeFormat(name: string): TimeFormatPreset {
		const config = this.getColumnConfig(name);
		if (config && config.type === 'time') {
			return normalizeTimeFormatPreset(config.timeFormat ?? null);
		}
		return 'hh_mm';
	}

	setColumnConfigs(configs: ColumnConfig[] | undefined): void {
		if (!this.schema) return;
		this.schema.columnConfigs = configs;
		this.refreshFormulaState();
	}

	getBlocks(): H2Block[] {
		return this.blocks;
	}

	getHiddenSortableFields(): Set<string> {
		return this.hiddenSortableFields;
	}

	consumeDirtyFlags(): { schemaDirty: boolean; sparseCleanupRequired: boolean } {
		const flags = {
			schemaDirty: this.schemaDirty,
			sparseCleanupRequired: this.sparseCleanupRequired
		};
		this.schemaDirty = false;
		this.sparseCleanupRequired = false;
		return flags;
	}

	hasColumnConfigContent(config: ColumnConfig): boolean {
		return hasColumnConfigContentInternal(config);
	}

	serializeColumnConfig(config: ColumnConfig): string {
		return serializeColumnConfigInternal(config);
	}

	isFormulaColumn(name: string): boolean {
		return isFormulaColumnInternal(this.formulaState, name);
	}

	getFormulaTooltipField(columnName: string): string {
		return getTooltipFieldInternal(this.formulaOptions, columnName);
	}

	extractRowData(options?: ExtractRowOptions): RowData[] {
		return extractRowDataInternal({
			schema: this.schema,
			blocks: this.blocks,
			hiddenSortableFields: this.hiddenSortableFields,
			formulaState: this.formulaState,
			formulaOptions: this.formulaOptions,
			options,
			getTimestamp: getCurrentLocalDateTime
		});
	}

	blockToMarkdown(block: H2Block): string {
		return blockToMarkdownInternal(this.schema, block, this.hiddenSortableFields);
	}

	blocksToMarkdownForFields(fields: string[], rowIndexes?: number[]): string {
		if (!this.schema) {
			return '';
		}
		const allowed = new Set(fields);
		const sourceBlocks = Array.isArray(rowIndexes)
			? rowIndexes
				.map((index) => this.blocks[index])
				.filter((block): block is H2Block => Boolean(block))
			: this.blocks;
		const scopedBlocks = sourceBlocks.map((block) => ({
			...block,
			data: Object.fromEntries(
				Object.entries(block.data).filter(([name]) => allowed.has(name))
			),
			collapsedFields: [],
			codeBlocks: block.codeBlocks?.filter((codeBlock) => allowed.has(codeBlock.afterField))
		}));
		const scopedSchema: Schema = {
			...this.schema,
			columnNames: this.schema.columnNames.filter((name) => allowed.has(name)),
			columnConfigs: this.schema.columnConfigs?.filter((config) => allowed.has(config.name))
		};
		return scopedBlocks
			.map((block) => blockToMarkdownInternal(scopedSchema, block, this.hiddenSortableFields))
			.filter((markdown) => markdown.trim().length > 0)
			.join('\n\n');
	}

	blocksToMarkdown(): string {
		const body = blocksToMarkdownInternal(this.schema, this.blocks, this.hiddenSortableFields);
		const heading = this.leadingHeading ? `${this.leadingHeading}\n` : '';
		if (!this.frontmatter) { return `${heading}${body}`; }
		const padding = this.normaliseFrontmatterPadding(this.frontmatterPadding);
		return `${this.frontmatter.trimEnd()}${padding}${heading}${body}`;
	}

	updateCell(rowIndex: number, field: string, newValue: string): boolean {
		if (!this.schema) return false;
		if (this.isComputedDisplayColumn(field)) return false;
		if (rowIndex < 0 || rowIndex >= this.blocks.length) return false;
		const block = this.blocks[rowIndex];
		block.data[field] = newValue;
		return true;
	}

	addRow(beforeRowIndex?: number | null, prefills?: Record<string, string>): number {
		return addRowInternal({
			schema: this.schema,
			blocks: this.blocks,
			beforeRowIndex: beforeRowIndex ?? null,
			prefills,
			newRowPrefix: t('tableDataStore.newRowPrefix'),
			getTimestamp: getCurrentLocalDateTime
		});
	}

	addChildRow(parentRowIndex: number, prefills?: Record<string, string>): number {
		return addChildRowInternal({
			schema: this.schema,
			blocks: this.blocks,
			parentRowIndex,
			prefills,
			newRowPrefix: t('tableDataStore.newRowPrefix'),
			getTimestamp: getCurrentLocalDateTime
		});
	}

	deleteRow(rowIndex: number): number | null {
		return deleteRowInternal(this.schema, this.blocks, rowIndex);
	}

	deleteRows(rowIndexes: number[]): number | null {
		return deleteRowsInternal(this.schema, this.blocks, rowIndexes);
	}

	duplicateRow(rowIndex: number): number | null {
		return duplicateRowInternal(this.schema, this.blocks, rowIndex);
	}

	duplicateRows(rowIndexes: number[]): number | null {
		return duplicateRowsInternal(this.schema, this.blocks, rowIndexes);
	}

	reorderColumns(orderedFields: string[]): boolean {
		const reordered = reorderColumnsInternal(this.schema, orderedFields);
		if (!reordered) {
			return false;
		}
		reorderSchemaBlockFieldsInternal(this.schema, this.blocks, this.hiddenSortableFields);
		return true;
	}

	reorderAllBlockFields(): boolean {
		return reorderAllBlockFieldsInternal(this.schema, this.blocks);
	}

	applyBlockFieldOrder(rowIndex: number, orderedFields: string[]): boolean {
		if (rowIndex < 0 || rowIndex >= this.blocks.length) {
			return false;
		}

		const block = this.blocks[rowIndex];
		return applyBlockFieldOrderInternal(block, orderedFields);
	}

	duplicateColumn(field: string): string | null {
		const baseName = t('tableDataStore.duplicateColumnBase', { field });
		const fallback = t('tableDataStore.newColumnName');
		const newName = generateUniqueColumnName(this.schema, baseName, fallback);
		const created = insertColumn({
			schema: this.schema,
			blocks: this.blocks,
			hiddenSortableFields: this.hiddenSortableFields,
			formulaState: this.formulaState,
			newName,
			afterField: field,
			templateField: field,
			copyData: true
		});
		if (!created) return null;
		this.refreshFormulaState();
		return newName;
	}

	insertColumnAfter(field: string, baseName?: string): string | null {
		const fallback = t('tableDataStore.newColumnName');
		const effectiveBaseName = baseName ?? fallback;
		const newName = generateUniqueColumnName(this.schema, effectiveBaseName, fallback);
		const created = insertColumn({
			schema: this.schema,
			blocks: this.blocks,
			hiddenSortableFields: this.hiddenSortableFields,
			formulaState: this.formulaState,
			newName,
			afterField: field
		});
		if (!created) return null;
		this.refreshFormulaState();
		return newName;
	}

	removeColumn(field: string): boolean {
		if (isParentEntryProjectionField(field)) return false;
		if (!removeColumnInternal(
			this.schema,
			this.blocks,
			this.hiddenSortableFields,
			this.formulaState,
			field
		)) return false;
		this.refreshFormulaState();
		return true;
	}

	renameColumn(oldName: string, newName: string): boolean {
		if (isParentEntryProjectionField(oldName) || isParentEntryProjectionField(newName)) return false;
		if (oldName !== newName.trim() && !isPersistableColumnName(newName)) return false;
		if (!renameColumnInternal(
			this.schema,
			this.blocks,
			this.hiddenSortableFields,
			oldName,
			newName
		)) return false;
		this.refreshFormulaState();
		return true;
	}

	getBlockIndexFromRow(rowData: RowData | undefined): number | null {
		if (!rowData) {
			return null;
		}
		const direct = rowData[ROW_ID_FIELD];
		if (direct !== undefined) {
			const parsed = parseInt(String(direct), 10);
			if (!Number.isNaN(parsed)) {
				return parsed;
			}
		}
		const fallback = rowData['#'];
		if (fallback !== undefined) {
			const parsedFallback = parseInt(String(fallback), 10) - 1;
			if (!Number.isNaN(parsedFallback)) {
				return parsedFallback;
			}
		}
		return null;
	}

	setFrontmatter(frontmatter: string | null, padding?: string | null): void {
		this.frontmatter = this.normaliseFrontmatter(frontmatter);
		this.frontmatterPadding = this.normaliseFrontmatterPadding(padding ?? '');
	}

	getFrontmatter(): string | null { return this.frontmatter; }

	getLeadingHeading(): string | null { return this.leadingHeading; }

	getFrontmatterPadding(): string { return this.frontmatterPadding; }

	private normaliseFrontmatter(frontmatter: string | null): string | null {
		if (frontmatter == null) {
			return null;
		}
		const normalised = frontmatter.replace(/\r\n/g, '\n');
		return normalised.trim().length === 0 ? null : normalised;
	}

	private normaliseFrontmatterPadding(padding: string): string {
		const normalised = (padding ?? '').replace(/\r\n/g, '\n');
		if (normalised.includes('\n')) {
			return normalised;
		}
		return '\n';
	}

	normalizeColumnConfigs(configs: ColumnConfig[] | undefined): ColumnConfig[] | undefined {
		return normalizeColumnConfigsInternal(this.schema, configs);
	}
}

export type { FormulaOptions, ExtractRowOptions } from './data-store/types';
