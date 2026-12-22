import { App, Menu, Notice } from 'obsidian';
import { ROW_ID_FIELD, type RowData } from '../grid/GridAdapter';
import { isDisplayedSystemColumn, isReservedColumnId } from '../grid/systemColumnUtils';
import type { Schema } from './SchemaBuilder';
import type { TableDataStore } from './TableDataStore';
import type { ColumnLayoutStore } from './ColumnLayoutStore';
import { ColumnEditorModal, type ColumnEditorResult, type ColumnFieldType } from './ColumnEditorModal';
import { t } from '../i18n';
import { PARENT_ENTRY_FIELD } from './entryFields';
import { isPersistableColumnName } from './columnName';

interface ColumnInteractionDeps {
	app: App;
	dataStore: TableDataStore;
	columnLayoutStore: ColumnLayoutStore;
	getSchema: () => Schema | null;
	getVisibleRows: () => RowData[];
	renameColumnInFilterViews: (oldName: string, newName: string) => void;
	removeColumnFromFilterViews: (name: string) => void;
	persistColumnStructureChange: (options?: { notice?: string }) => void;
	writeClipboard: (text: string, ownerDocument: Document) => Promise<void>;
}

export class ColumnInteractionController {
	private readonly app: App;
	private readonly dataStore: TableDataStore;
	private readonly columnLayoutStore: ColumnLayoutStore;
	private readonly getSchema: () => Schema | null;
	private readonly getVisibleRows: () => RowData[];
	private readonly renameColumnInFilterViews: (oldName: string, newName: string) => void;
	private readonly removeColumnFromFilterViews: (name: string) => void;
	private readonly persistColumnStructureChange: (options?: { notice?: string }) => void;
	private readonly writeClipboard: (text: string, ownerDocument: Document) => Promise<void>;

	constructor(deps: ColumnInteractionDeps) {
		this.app = deps.app;
		this.dataStore = deps.dataStore;
		this.columnLayoutStore = deps.columnLayoutStore;
		this.getSchema = deps.getSchema;
		this.getVisibleRows = deps.getVisibleRows;
		this.renameColumnInFilterViews = deps.renameColumnInFilterViews;
		this.removeColumnFromFilterViews = deps.removeColumnFromFilterViews;
		this.persistColumnStructureChange = deps.persistColumnStructureChange;
		this.writeClipboard = deps.writeClipboard;
	}

	private getEventOwnerDocument(event: MouseEvent): Document {
		const target = event.currentTarget ?? event.target;
		return (target as { ownerDocument?: Document } | null)?.ownerDocument ?? activeDocument;
	}

	handleColumnHeaderContextMenu(field: string, event: MouseEvent): void {
		const schema = this.getSchema();
		if (!schema) {
			return;
		}
		if (!field || field === ROW_ID_FIELD) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();

		if (field === '#') {
			this.openIndexHeaderMenu(event);
			return;
		}

		if (field === 'status') {
			this.openStatusColumnMenu(event);
			return;
		}

		if (field === PARENT_ENTRY_FIELD) {
			this.openParentEntryColumnMenu(event);
			return;
		}

		if (isDisplayedSystemColumn(field)) {
			return;
		}

		this.openColumnHeaderMenu(field, event);
	}

	private openColumnHeaderMenu(field: string, event: MouseEvent): void {
		const menu = new Menu();
		const ownerDocument = this.getEventOwnerDocument(event);
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuEdit')).setIcon('pencil').onClick(() => {
				this.openColumnEditModal(field);
			});
		});
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuDuplicate')).setIcon('copy').onClick(() => {
				this.duplicateColumn(field);
			});
		});
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuInsert')).setIcon('plus').onClick(() => {
				this.insertColumnAfter(field);
			});
		});
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuCopyVisibleRowsToColumn')).setIcon('copy').onClick(() => {
				void this.copyColumnsToHere(field, ownerDocument);
			});
		});
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuHide')).setIcon('eye-off').onClick(() => {
				this.setColumnHidden(field, true);
			});
		});
		menu.addSeparator();
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuDelete')).setIcon('trash').onClick(() => {
				this.removeColumn(field);
			});
		});
		menu.showAtPosition({ x: event.pageX, y: event.pageY }, ownerDocument);
	}

	private openStatusColumnMenu(event: MouseEvent): void {
		const menu = new Menu();
		const ownerDocument = this.getEventOwnerDocument(event);
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuHide')).setIcon('eye-off').onClick(() => {
				this.setColumnHidden('status', true);
			});
		});
		menu.showAtPosition({ x: event.pageX, y: event.pageY }, ownerDocument);
	}

	private openParentEntryColumnMenu(event: MouseEvent): void {
		const menu = new Menu();
		const ownerDocument = this.getEventOwnerDocument(event);
		menu.addItem((item) => {
			item.setTitle(t('columnInteraction.menuHide')).setIcon('eye-off').onClick(() => {
				this.setColumnHidden(PARENT_ENTRY_FIELD, true);
			});
		});
		menu.showAtPosition({ x: event.pageX, y: event.pageY }, ownerDocument);
	}

	private openIndexHeaderMenu(event: MouseEvent): void {
		const schema = this.getSchema();
		if (!schema) {
			return;
		}

		const hiddenSet = new Set(
			(schema.columnConfigs ?? []).filter((config) => config.hide).map((config) => config.name)
		);
		const hiddenColumns = schema.columnNames.filter((name) => hiddenSet.has(name));

		const menu = new Menu();
		const ownerDocument = this.getEventOwnerDocument(event);
		if (hiddenColumns.length === 0) {
			menu.addItem((item) => {
				item.setTitle(t('columnVisibility.empty')).setDisabled(true);
			});
			menu.showAtPosition({ x: event.pageX, y: event.pageY }, ownerDocument);
			return;
		}

		menu.addItem((item) => {
			item.setTitle(t('columnVisibility.menuTitle')).setIcon('eye').onClick(() => {
				this.openHiddenColumnChooser(hiddenColumns, {
					x: event.pageX + 12,
					y: event.pageY + 12
				}, ownerDocument);
			});
		});
		menu.showAtPosition({ x: event.pageX, y: event.pageY }, ownerDocument);
	}

	private openHiddenColumnChooser(hiddenColumns: string[], anchor: { x: number; y: number }, ownerDocument: Document): void {
		if (hiddenColumns.length === 0) {
			return;
		}
		const menu = new Menu();
		for (const columnName of hiddenColumns) {
			menu.addItem((item) => {
				item.setTitle(columnName).setIcon('eye').onClick(() => {
					this.setColumnHidden(columnName, false);
				});
			});
		}
		menu.showAtPosition(anchor, ownerDocument);
	}

	openColumnSettingsMenu(anchor: HTMLElement): void {
		const schema = this.getSchema();
		if (!schema) {
			return;
		}

		const hiddenSet = new Set(
			(schema.columnConfigs ?? []).filter((config) => config.hide).map((config) => config.name)
		);
		const columnOrder: string[] = [];
		const collected = new Set<string>();
		const primaryField = schema.columnNames[0] ?? null;

		for (const name of schema.columnNames) {
			if (!name) {
				continue;
			}
			if (isReservedColumnId(name) && name !== 'status') {
				continue;
			}
			if (!collected.has(name)) {
				collected.add(name);
				columnOrder.push(name);
			}
		}

		for (const config of schema.columnConfigs ?? []) {
			const name = config?.name;
			if (!name) {
				continue;
			}
			if (collected.has(name)) {
				continue;
			}
			if (isReservedColumnId(name) && name !== 'status') {
				continue;
			}
			collected.add(name);
			columnOrder.push(name);
		}

		const menu = new Menu();
		if (columnOrder.length === 0) {
			menu.addItem((item) => {
				item.setTitle(t('columnSettings.menuEmpty')).setDisabled(true);
			});
		} else {
			menu.addItem((item) => {
				item.setTitle(t('columnSettings.menuTitle')).setDisabled(true);
			});
			menu.addSeparator();
			for (const name of columnOrder) {
				const hidden = hiddenSet.has(name);
				const isPrimaryField = primaryField !== null && name === primaryField;
				menu.addItem((item) => {
					item.setTitle(name);
					if (isPrimaryField) {
						item.setIcon('lock').setDisabled(true);
						return;
					}
					item.setIcon(hidden ? 'eye-off' : 'eye').onClick(() => {
						this.setColumnHidden(name, !hidden);
					});
				});
			}
		}

		const rect = anchor.getBoundingClientRect();
		const ownerDocument = anchor.ownerDocument;
		const win = ownerDocument?.defaultView ?? window;
		menu.showAtPosition({
			x: rect.left + win.scrollX,
			y: rect.bottom + win.scrollY
		}, ownerDocument);
	}

	private openColumnEditModal(field: string): void {
		const schema = this.getSchema();
		if (!schema) {
			return;
		}
		const configs = schema.columnConfigs ?? [];
		const existing = configs.find((config) => config.name === field);
		const initialType: ColumnFieldType = existing?.formula?.trim()
			? 'formula'
			: existing?.type === 'number'
				? 'number'
				: existing?.type === 'date'
				? 'date'
				: existing?.type === 'time'
					? 'time'
					: existing?.type === 'image'
						? 'image'
						: 'text';
		const initialFormula = existing?.formula ?? '';
		const initialFormulaFormat = existing?.formulaFormat;
		const initialDateFormat = existing?.type === 'date' ? existing.dateFormat ?? 'iso' : undefined;
		const initialTimeFormat = existing?.type === 'time' ? existing.timeFormat ?? 'hh_mm' : undefined;
		const availableFields = schema.columnNames.filter((name) => name && !isReservedColumnId(name));
		const validateName = (name: string): string | null => {
			const trimmed = name.trim();
			if (trimmed.length === 0) {
				return t('columnInteraction.nameEmptyError');
			}
			if (trimmed === field) {
				return null;
			}
			if (isReservedColumnId(trimmed)) {
				return t('columnInteraction.nameReservedError');
			}
			if (this.getSchema()?.columnNames?.some((item) => item === trimmed)) {
				return t('columnInteraction.nameExistsError');
			}
			if (!isPersistableColumnName(trimmed)) {
				return t('columnInteraction.nameFormatError');
			}
			return null;
		};
		const modal = new ColumnEditorModal(this.app, {
			columnName: field,
			initialType,
			initialFormula,
			initialFormulaFormat,
			initialDateFormat,
			initialTimeFormat,
			validateName,
			availableFields,
			onSubmit: (result) => {
				this.applyColumnEditResult(field, result);
			},
			onCancel: () => undefined
		});
		modal.open();
	}

	private applyColumnEditResult(field: string, result: ColumnEditorResult): void {
		const schema = this.getSchema();
		if (!schema) {
			return;
		}

		const trimmedName = result.name.trim();
		const targetName = trimmedName.length > 0 ? trimmedName : field;
		const nameChanged = targetName !== field;
		let activeField = field;

		if (nameChanged) {
			const renamed = this.dataStore.renameColumn(field, targetName);
			if (!renamed) {
				new Notice(t('columnInteraction.renameFailed', { target: targetName }));
				return;
			}
			this.columnLayoutStore.rename(field, targetName);
			this.renameColumnInFilterViews(field, targetName);
			activeField = targetName;
		}

		const existingConfigs = schema.columnConfigs ?? [];
		const previousConfig = existingConfigs.find((item) => item.name === activeField) ?? null;
		const nextConfigs = existingConfigs.map((config) => ({ ...config }));
		let config = nextConfigs.find((item) => item.name === activeField);
		if (!config) {
			config = { name: activeField };
			nextConfigs.push(config);
		}

		if (result.type === 'formula') {
			config.formula = result.formula;
			if (result.formulaFormatPreset !== undefined) {
				config.formulaFormat = result.formulaFormatPreset;
			} else {
				delete config.formulaFormat;
			}
			delete config.type;
			delete config.dateFormat;
			delete config.timeFormat;
		} else if (result.type === 'number') {
			delete config.formula;
			delete config.formulaFormat;
			delete config.dateFormat;
			delete config.timeFormat;
			config.type = 'number';
		} else if (result.type === 'date') {
			delete config.formula;
			delete config.formulaFormat;
			config.type = 'date';
			const preset = result.dateFormat ?? 'iso';
			if (preset === 'iso') {
				delete config.dateFormat;
			} else {
				config.dateFormat = preset;
			}
			delete config.timeFormat;
		} else if (result.type === 'time') {
			delete config.formula;
			delete config.formulaFormat;
			delete config.dateFormat;
			config.type = 'time';
			const preset = result.timeFormat ?? 'hh_mm';
			if (preset === 'hh_mm') {
				delete config.timeFormat;
			} else {
				config.timeFormat = preset;
			}
		} else if (result.type === 'image') {
			delete config.formula;
			delete config.formulaFormat;
			delete config.dateFormat;
			delete config.timeFormat;
			config.type = 'image';
		} else {
			delete config.formula;
			delete config.formulaFormat;
			delete config.dateFormat;
			delete config.timeFormat;
			if (
				previousConfig?.type === 'number' ||
				previousConfig?.type === 'date' ||
				previousConfig?.type === 'time' ||
				previousConfig?.type === 'text'
			) {
				config.type = 'text';
			} else if (previousConfig?.type === 'image') {
				config.type = 'image';
			} else {
				delete config.type;
			}
		}

		if (!this.dataStore.hasColumnConfigContent(config)) {
			const index = nextConfigs.findIndex((item) => item.name === activeField);
			if (index !== -1) {
				nextConfigs.splice(index, 1);
			}
		}

		const normalized = this.dataStore.normalizeColumnConfigs(nextConfigs);
		schema.columnConfigs = normalized;
		this.dataStore.setColumnConfigs(normalized);
		this.persistColumnStructureChange();
	}

	private duplicateColumn(field: string): void {
		if (!this.getSchema()) {
			return;
		}
		const newName = this.dataStore.duplicateColumn(field);
		if (!newName) {
			new Notice(t('columnInteraction.duplicateFailed'));
			return;
		}
		this.columnLayoutStore.clone(field, newName);
		this.persistColumnStructureChange({ notice: t('columnInteraction.duplicateSuccess', { name: newName }) });
		this.openColumnEditModal(newName);
	}

	private insertColumnAfter(field: string): void {
		if (!this.getSchema()) {
			return;
		}
		const newName = this.dataStore.insertColumnAfter(field);
		if (!newName) {
			new Notice(t('columnInteraction.insertFailed'));
			return;
		}
		this.persistColumnStructureChange({ notice: t('columnInteraction.insertSuccess', { name: newName }) });
		this.openColumnEditModal(newName);
	}

	private async copyColumnsToHere(field: string, ownerDocument: Document): Promise<void> {
		const schema = this.getSchema();
		if (!schema) {
			return;
		}
		const fieldIndex = schema.columnNames.indexOf(field);
		if (fieldIndex < 0) {
			return;
		}
		const fields = schema.columnNames.slice(0, fieldIndex + 1).filter((name) => name !== 'status');
		const rowIndexes = this.getVisibleRows()
			.map((row) => Number.parseInt(String(row[ROW_ID_FIELD] ?? ''), 10))
			.filter((index) => Number.isInteger(index));
		const payload = this.dataStore.blocksToMarkdownForFields(fields, rowIndexes).trimEnd();
		if (!payload) {
			new Notice(t('columnInteraction.copyColumnsEmpty'));
			return;
		}
		try {
			await this.writeClipboard(payload, ownerDocument);
			new Notice(t('columnInteraction.copyColumnsSuccess'));
		} catch {
			new Notice(t('columnInteraction.copyColumnsFailed'));
		}
	}

	private removeColumn(field: string): void {
		if (!this.getSchema()) {
			return;
		}
		const target = field.trim();
		if (!target || isReservedColumnId(target)) {
			return;
		}
		const removed = this.dataStore.removeColumn(target);
		if (!removed) {
			return;
		}
		this.columnLayoutStore.remove(target);
		this.removeColumnFromFilterViews(target);
		this.persistColumnStructureChange({ notice: t('columnInteraction.deleteSuccess', { name: target }) });
	}

	setColumnHidden(field: string, hidden: boolean): void {
		const schema = this.getSchema();
		if (!schema) {
			return;
		}
		const target = field.trim();
		const isStatusColumn = target === 'status';
		const isParentEntryColumn = target === PARENT_ENTRY_FIELD;
		if (!target || (isReservedColumnId(target) && !isStatusColumn)) {
			return;
		}

		const existingConfigs = schema.columnConfigs ?? [];
		const nextConfigs = existingConfigs.map((config) => ({ ...config }));
		let config = nextConfigs.find((item) => item.name === target);

		if (!config && hidden) {
			config = { name: target };
			nextConfigs.push(config);
		}

		if (!config) {
			return;
		}
		if (hidden && config.hide) {
			return;
		}
		if (!hidden && !config.hide) {
			return;
		}

		if (hidden) {
			config.hide = true;
		} else {
			delete config.hide;
		}

		if (!this.dataStore.hasColumnConfigContent(config)) {
			const index = nextConfigs.findIndex((item) => item.name === target);
			if (index !== -1) {
				nextConfigs.splice(index, 1);
			}
		}

		const normalized = this.dataStore.normalizeColumnConfigs(nextConfigs);
		schema.columnConfigs = normalized;
		this.dataStore.setColumnConfigs(normalized);

		const noticeKey = isParentEntryColumn
			? hidden
				? 'columnVisibility.hideMarkdownOnlyNotice'
				: 'columnVisibility.showMarkdownOnlyNotice'
			: hidden
				? 'columnVisibility.hideNotice'
				: 'columnVisibility.showNotice';
		this.persistColumnStructureChange({ notice: t(noticeKey, { name: target }) });
	}
}
