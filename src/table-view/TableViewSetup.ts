import { Notice } from 'obsidian';
import { getLogger } from '../utils/logger';
import { TableConfigManager } from './TableConfigManager';
import { ColumnInteractionController } from './ColumnInteractionController';
import { RowInteractionController } from './RowInteractionController';
import { GlobalQuickFilterController } from './GlobalQuickFilterController';
import { FilterViewOrchestrator } from './FilterViewOrchestrator';
import { GalleryFilterOrchestrator } from './gallery/GalleryFilterOrchestrator';
import { GridInteractionController } from './GridInteractionController';
import { RowMigrationController } from './RowMigrationController';
import { GridLayoutController } from './GridLayoutController';
import { FocusManager } from './FocusManager';
import { FilterViewController } from './filter/FilterViewController';
import { TagGroupController } from './filter/tag-group/TagGroupController';
import { TablePersistenceService } from './TablePersistenceService';
import { t } from '../i18n';
import { CopyTemplateController } from './CopyTemplateController';
import {
	getActiveFilterPrefills,
	persistColumnStructureChange,
	renameColumnInFilterViews,
	removeColumnFromFilterViews
} from './TableViewInteractions';
import { getAvailableColumns, getFilterColumnOptions, persistFilterViews, persistTagGroups, syncFilterViewState, updateFilterViewBarTagGroupState } from './TableViewFilterPresenter';
import type { TableView } from '../TableView';
import { getPluginContext } from '../pluginContext';
import { ParagraphPromotionController } from './paragraph/ParagraphPromotionController';
import { TableRefreshCoordinator } from './TableRefreshCoordinator';
import { TableCreationController } from './TableCreationController';
import { TableFileDuplicationController } from './TableFileDuplicationController';
import { KanbanBoardController } from './kanban/KanbanBoardController';
import { RowOrderController } from './row-sort/RowOrderController';
import { MagicMigrationController } from './MagicMigrationController';
import { initializeGalleryFilters } from './gallery/initGalleryFilters';
import { installTableViewGridF2Keybinding } from './TableViewKeymap';
import { SharedRowDataProvider } from './filter/SharedRowDataProvider';
const logger = getLogger('table-view:setup');
export function initializeTableView(view: TableView): void {
	logger.info(t('tableViewSetup.constructorStart'));
	logger.debug('leaf', view.leaf);

	installTableViewGridF2Keybinding(view);

	view.refreshCoordinator = new TableRefreshCoordinator(view);
	view.configManager = new TableConfigManager();
	function refreshCurrentTableRows(): void {
		view.filterOrchestrator.invalidateRows();
		view.filterOrchestrator.refresh();
	}
	view.persistenceService = new TablePersistenceService({
		app: view.app,
		dataStore: view.dataStore,
		columnLayoutStore: view.columnLayoutStore,
		configManager: view.configManager,
		filterStateStore: view.filterStateStore,
		galleryFilterStateStore: view.galleryFilterStateStore,
		getFile: () => view.file,
		getFilterViewState: () => view.filterViewState,
		getTagGroupState: () => view.tagGroupState,
		getCopyTemplate: () => view.copyTemplate ?? null,
		isCopyTemplateLoaded: () => view.copyTemplateLoaded,
		getPersistedCopyTemplate: (filePath) => {
			const plugin = getPluginContext();
			return plugin ? plugin.getSettingsService().getCopyTemplateForFile(filePath) : null;
		},
		getBackupManager: () => getPluginContext()?.getBackupManager() ?? null,
		getViewPreference: () => view.activeViewMode,
		getKanbanConfig: () => ({
			laneField: view.kanbanLaneField,
			sortField: view.kanbanSortField,
			sortDirection: view.kanbanSortDirection,
			heightMode: view.kanbanHeightMode,
			fontScale: view.kanbanFontScale,
			multiRow: view.kanbanMultiRowEnabled
		}),
		getKanbanBoards: () => view.kanbanBoardStore.getState(),
		getSlideConfig: () => view.slideConfig ?? null,
			getGalleryConfig: () => view.galleryConfig ?? null,
			getGalleryViews: () => view.galleryViewStore.getState(),
			getGlobalSlideConfig: () => getPluginContext()?.getDefaultSlideConfig() ?? null,
			getGlobalGalleryConfig: () => getPluginContext()?.getDefaultGalleryConfig() ?? null,
			getGalleryFilterViewState: () => view.galleryFilterViewState,
			getGalleryTagGroupState: () => view.galleryTagGroupState,
			markSelfMutation: (file) => view.refreshCoordinator.markSelfMutation(file),
			onConflict: () => view.refreshCoordinator.deferExternalRefresh(),
			replaceConversionBaseline: (content) => view.replaceConversionBaseline(content),
			shouldAllowSave: () => view.hasUserMutations(),
			onSaveSettled: () => view.refreshCoordinator.handleSaveSettled(),
			getSaveDelayMs: () => (view.refreshCoordinator.hasSiblingForTrackedFile() ? 120 : 500)
		});
	view.columnInteractionController = new ColumnInteractionController({
		app: view.app,
		dataStore: view.dataStore,
		columnLayoutStore: view.columnLayoutStore,
		getSchema: () => view.schema,
		getVisibleRows: () => view.filterOrchestrator.getVisibleRows(),
		renameColumnInFilterViews: (oldName, newName) => renameColumnInFilterViews(view, oldName, newName),
		removeColumnFromFilterViews: (name) => removeColumnFromFilterViews(view, name),
		persistColumnStructureChange: (options) => persistColumnStructureChange(view, options),
		writeClipboard: (text, ownerDocument) => view.writeClipboardText(text, ownerDocument)
	});
	view.rowInteractionController = new RowInteractionController({
		dataStore: view.dataStore,
		getSchema: () => view.schema,
		getFocusedField: () => view.gridAdapter?.getFocusedCell?.()?.field ?? null,
		refreshGridData: refreshCurrentTableRows,
		focusRow: (rowIndex, field) => view.focusManager.focusRow(rowIndex, field ?? null),
		scheduleSave: () => { view.markUserMutation('row-interaction'); view.persistenceService.scheduleSave(); },
		getActiveFilterPrefills: () => getActiveFilterPrefills(view),
		history: view.historyManager,
		getCurrentFilePath: () => view.file?.path ?? null
	});
	view.rowMigrationController = new RowMigrationController({
		app: view.app,
		dataStore: view.dataStore,
		persistence: view.persistenceService,
		rowInteraction: view.rowInteractionController,
		getCurrentFile: () => view.file
	});
	view.rowOrderController = new RowOrderController({
		app: view.app,
		dataStore: view.dataStore,
		history: view.historyManager,
		filterStateStore: view.filterStateStore,
		getSchema: () => view.schema,
		getAvailableColumns: () => getAvailableColumns(view),
		refreshGrid: refreshCurrentTableRows,
		scheduleSave: () => { view.markUserMutation('column-order-physical'); view.persistenceService.scheduleSave(); }
	});
	view.copyTemplateController = new CopyTemplateController({
		app: view.app,
		dataStore: view.dataStore,
		getSchema: () => view.schema,
		getBlocks: () => view.blocks,
		getTemplate: () => view.copyTemplate,
		setTemplate: (template) => {
			view.copyTemplateLoaded = true;
			view.copyTemplate = template;
		},
		beginEdit: () => view.persistenceService.beginConfigEdit(),
		persistTemplate: () => view.persistenceService.saveConfig()
	});
	view.paragraphPromotionController = new ParagraphPromotionController({
		app: view.app,
		dataStore: view.dataStore,
		history: view.historyManager,
		getSchema: () => view.schema,
		getFile: () => view.file,
		persistColumnStructureChange: (options) => persistColumnStructureChange(view, options),
		refreshGrid: refreshCurrentTableRows,
		scheduleSave: () => { view.markUserMutation('paragraph-promotion'); view.persistenceService.scheduleSave(); }
	});
	view.tableCreationController = new TableCreationController({ app: view.app, getCurrentFile: () => view.file });
	view.fileDuplicationController = new TableFileDuplicationController({ app: view.app, configManager: view.configManager, persistence: view.persistenceService, getCurrentFile: () => view.file, getOwnerDocument: () => view.containerEl.ownerDocument ?? activeDocument });
	view.magicMigrationController = new MagicMigrationController(view);
	view.kanbanBoardController = new KanbanBoardController({ app: view.app, view, store: view.kanbanBoardStore });
	view.globalQuickFilterController = new GlobalQuickFilterController({ getGridAdapter: () => view.gridAdapter, quickFilterManager: view.globalQuickFilterManager });
	view.galleryQuickFilterController = new GlobalQuickFilterController({ getGridAdapter: () => null, quickFilterManager: view.galleryQuickFilterManager });
	const emitFormulaLimitNotice = (limit: number): void => {
		new Notice(t('tableViewSetup.formulaLimitNotice', { limit: String(limit) }));
	};
	const rowDataProvider = new SharedRowDataProvider({
		dataStore: view.dataStore,
		emitFormulaLimitNotice
	});
	view.filterOrchestrator = new FilterViewOrchestrator({
		rowDataProvider,
		getFilterViewState: () => view.filterViewState,
		getGridAdapter: () => view.gridAdapter,
		getSchemaColumns: () => view.schema?.columnNames ?? null,
		reapplyGlobalQuickFilter: () => view.globalQuickFilterController.reapply(),
	});
	view.galleryFilterOrchestrator = new GalleryFilterOrchestrator({
		rowDataProvider,
		getFilterViewState: () => view.galleryFilterViewState,
	});
	view.gridInteractionController = new GridInteractionController({
		app: view.app,
		columnInteraction: view.columnInteractionController,
		rowInteraction: view.rowInteractionController,
		rowMigration: view.rowMigrationController,
		dataStore: view.dataStore,
		getGridAdapter: () => view.gridAdapter,
		copyTemplate: view.copyTemplateController,
		history: view.historyManager,
		paragraphPromotion: view.paragraphPromotionController,
		getFilterViewController: () => view.filterViewController
	});
	view.gridLayoutController = new GridLayoutController(view.app, view.gridController);
	view.focusManager = new FocusManager({
		getSchema: () => view.schema,
		getBlockCount: () => view.blocks.length,
		getVisibleRows: () => view.filterOrchestrator.getVisibleRows(),
		getGridAdapter: () => view.gridAdapter
	});
	view.filterViewController = new FilterViewController({
		app: view.app,
		stateStore: view.filterStateStore,
		getAvailableColumns: () => getAvailableColumns(view),
		getFilterColumnOptions: () => getFilterColumnOptions(view),
		persist: () => persistFilterViews(view),
		persistPreferences: () => view.persistenceService.saveConfig({ writeNote: false }),
		applyActiveFilterView: () => view.filterOrchestrator.applyActiveView(),
		syncState: () => syncFilterViewState(view),
		renderBar: () => {
			if (view.filterViewBar) {
				updateFilterViewBarTagGroupState(view);
				view.filterViewBar.render(view.filterViewState);
			}
		},
		tagGroupSupport: {
			onFilterViewRemoved: (viewId) => {
				view.tagGroupController?.handleFilterViewRemoval(viewId);
			},
			onFilterViewCreated: (filterView) => {
				view.tagGroupController?.handleFilterViewCreated(filterView);
			},
			onShowAddToGroupMenu: (filterView, evt) => {
				view.tagGroupController?.openAddToGroupMenu(filterView, evt);
			},
			onFilterViewsUpdated: () => {
				view.tagGroupController?.syncWithAvailableViews();
			}
		}
	});
	view.tagGroupController = new TagGroupController({
		app: view.app,
		store: view.tagGroupStore,
		getFilterViewState: () => view.filterViewState,
		getAvailableColumns: () => getAvailableColumns(view),
		getUniqueFieldValues: (field, limit) => collectUniqueFieldValues(view, field, limit),
		ensureFilterViewsForFieldValues: (field, values) => view.filterViewController.ensureFilterViewsForFieldValues(field, values),
		activateFilterView: (viewId) => view.filterViewController.activateFilterView(viewId),
		renderBar: () => {
			if (view.filterViewBar) {
				updateFilterViewBarTagGroupState(view);
				view.filterViewBar.render(view.filterViewState);
			}
		},
		persist: () => persistTagGroups(view),
		persistPreferences: () => view.persistenceService.saveConfig({ writeNote: false }),
		isStatusBaselineSeeded: () => view.filterStateStore.isStatusBaselineSeeded(),
		markStatusBaselineSeeded: () => view.filterStateStore.markStatusBaselineSeeded(),
			cloneFilterView: (filterView, options) => view.filterViewController.cloneFilterView(filterView.id, options)
		});
		initializeGalleryFilters(view);

		logger.info(t('tableViewSetup.constructorComplete'));
	}
function collectUniqueFieldValues(view: TableView, field: string, limit: number): string[] {
	const rows = view.dataStore.extractRowData();
	const seen = new Set<string>();
	const result: string[] = [];
	for (const row of rows) {
		const raw = row[field];
		if (raw == null) {
			continue;
		}
		const value = typeof raw === 'string' ? raw : String(raw);
		const trimmed = value.trim();
		if (!trimmed || seen.has(trimmed)) {
			continue;
		}
		seen.add(trimmed);
		result.push(trimmed);
		if (Number.isFinite(limit) && limit > 0 && result.length >= limit) {
			break;
		}
	}
	return result;
}
