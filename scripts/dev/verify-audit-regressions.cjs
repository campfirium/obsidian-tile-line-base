// Run with: node scripts/dev/verify-audit-regressions.cjs
// Vault operations are mocked; this script never reads or writes user notes.
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const assert = require('node:assert/strict');
const Module = require('node:module');
const { performance } = require('node:perf_hooks');
const originalLoad = Module._load;
class TFile { constructor() { this.path = 'audit.md'; } }
global.window = globalThis;
global.__LOG_PROD__ = true;
Module._load = function (id, parent, main) {
	if (id === 'obsidian') return { TFile, Notice: class {}, normalizePath: value => value.replace(/\\/g, '/'), Plugin: class {} };
	return originalLoad.call(this, id, parent, main);
};
const { scanCellLinkTokens } = require('../../src/utils/cellLinkTokens');
const { parseCellLinkSegments } = require('../../src/utils/linkDetection');
const { resolveDirectImage } = require('../../src/table-view/slide/SlideContentResolver');
const { parseBackupIndex } = require('../../src/services/backupIndexParser');
const { buildBackupFileName, buildLegacyEntryPath, getLegacyPathSegments } = require('../../src/services/backupPath');
const { TablePersistenceService } = require('../../src/table-view/TablePersistenceService');
const { BackupManager } = require('../../src/services/BackupManager');

function deferred() {
	let resolve;
	const promise = new Promise(done => { resolve = done; });
	return { promise, resolve };
}

async function verifySave(phase, flushImmediately) {
	const file = new TFile();
	const entered = deferred();
	const gate = deferred();
	let blocked = false;
	let content = 'first edit';
	let disk = '';
	let dirty = true;
	const writes = [];
	const baselines = [];
	async function pause(name) {
		if (phase === name && !blocked) {
			blocked = true;
			entered.resolve();
			await gate.promise;
		}
	}
	const service = new TablePersistenceService({
		app: { vault: {
			getAbstractFileByPath: () => file,
			process: async (_, change) => { await pause('modify'); disk = change(disk); writes.push(disk); }
		} },
		getFile: () => file,
		dataStore: { blocksToMarkdown: () => content },
		getBackupManager: () => ({ ensureBackup: () => pause('backup') }),
		configManager: { save: () => pause('config'), getContentIdentity: () => null, acknowledgeContent: async () => {} },
		shouldAllowSave: () => dirty,
		replaceConversionBaseline: value => { dirty = false; baselines.push(value); },
		getSaveDelayMs: () => 5
	});
	service.getConfigPayload = () => ({});
	service.captureNoteBaseline(file, disk);
	const first = service.save();
	await entered.promise;
	content = 'second edit';
	service.scheduleSave();
	assert.equal(service.hasPendingSave(), true);
	// A close/switch flush must join the writer and wait for the newest edit.
	const flush = flushImmediately ? service.save() : Promise.resolve();
	gate.resolve();
	await Promise.all([first, flush]);
	assert.deepEqual(writes, ['first edit\n', 'second edit\n']);
	assert.deepEqual(baselines, ['second edit\n']);
	assert.equal(service.hasPendingSave(), false);
	assert.equal(dirty, false);
	service.dispose();
	console.log(`PASS save during ${phase}, flush=${flushImmediately}, latest baseline`);
}

function verifyBackupPaths() {
	const validId = '20260920-123456-001';
	const entry = { id: validId, createdAt: 1, size: 0, hash: 'test' };
	const parse = (file, id) => parseBackupIndex(JSON.stringify({ version: 1, files: { [file]: { entries: [{ ...entry, id }] } } }), 1);
	assert.equal(parse('笔记/测试.md', validId).files['笔记/测试.md'].entries.length, 1);
	assert.ok(buildBackupFileName('笔记/测试.md', `${validId}-100`, '.tlbkp').endsWith('-100.tlbkp'));
	assert.equal(buildLegacyEntryPath('.obsidian/plugins/tlb/backups', ['笔记', '测试'], validId, '.tlbkp'), `.obsidian/plugins/tlb/backups/笔记/测试/${validId}.tlbkp`);
	for (const id of ['x/../../../../target', '../x', '..\\x', '/absolute', 'C:\\x', `${validId}\u0000`, `${validId}\n`, `${validId}/child`]) {
		assert.deepEqual(Object.keys(parse('audit.md', id).files), []);
		assert.throws(() => buildBackupFileName('audit.md', id, '.tlbkp'));
		assert.throws(() => buildLegacyEntryPath('backups', ['audit'], id, '.tlbkp'));
	}
	for (const file of ['../note.md', 'x/../../note.md', '/note.md', 'C:/note.md', 'x\\..\\note.md', './note.md']) {
		assert.deepEqual(Object.keys(parse(file, validId).files), []);
		assert.throws(() => getLegacyPathSegments(file));
		assert.throws(() => buildBackupFileName(file, validId, '.tlbkp'));
	}
	assert.throws(() => buildLegacyEntryPath('backups', ['..', 'outside'], validId, '.tlbkp'));
	assert.throws(() => buildLegacyEntryPath('../backups', ['note'], validId, '.tlbkp'));
	console.log('PASS backup index/path rejection, Unicode and legacy paths, empty snapshots');
}

function verifyLinkCompatibility() {
	const original = /\[\[([^[\]]+)\]\]|\[([^\]]+)\]\(([^)]+)\)|(https?:\/\/[^\s<>"')]+)/gi;
	const parts = ['[', ']', '(', ')', '[[note]]', '[label](https://a)', 'https://a', 'H', 'a', ' ', '\n', '|', '[[]](x)'];
	let seed = 42;
	for (let i = 0; i < 3000; i++) {
		let input = '';
		for (let j = 0; j < 20; j++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			input += parts[seed % parts.length];
		}
		const expected = [...input.matchAll(original)].map(m => [m[0], m.index, m[1], m[2], m[3], m[4]]);
		const actual = [...scanCellLinkTokens(input)].map(m => [m.text, m.index, m.wikiInner, m.markdownText, m.markdownTarget, m.bareUrl]);
		assert.deepEqual(actual, expected, input);
	}
	console.log('PASS 3000 seeded link token compatibility cases');
}

async function verifyBackupAdapterBoundary() {
	const calls = [];
	const root = '.obsidian/plugins/tlb';
	const id = '20260920-123456-001';
	const raw = JSON.stringify({ version: 1, files: {
		'audit.md': { entries: [{ id, createdAt: 1, size: 1, hash: 'test' }, { id: 'x/../../../../outside', createdAt: 1, size: 1, hash: 'test' }] },
		'../../outside.md': { entries: [{ id, createdAt: 1, size: 1, hash: 'test' }] }
	} });
	const adapter = {
		exists: async name => { calls.push(name); return true; },
		read: async name => { calls.push(name); return raw; },
		write: async name => { calls.push(name); },
		stat: async name => { calls.push(name); return { type: 'file', size: 1 }; }
	};
	const manager = new BackupManager({
		plugin: { manifest: { id: 'tlb' }, app: { vault: { configDir: '.obsidian', adapter } } },
		getSettings: () => ({ enabled: true, maxSizeMB: 10 })
	});
	await manager.initialize();
	const backups = await manager.listBackups('audit.md');
	assert.deepEqual(backups.map(entry => entry.id), [id]);
	assert.deepEqual(await manager.listBackups('../../outside.md'), []);
	assert.ok(calls.every(name => (name === root || name.startsWith(root + '/')) && !name.includes('..')));
	assert.ok(!calls.some(name => name.includes('outside')));
	console.log('PASS malformed backup entries never reach the adapter');
}

function verifyLongText() {
	for (const size of [8000, 16000, 32000, 128000]) {
		const start = performance.now();
		assert.deepEqual(parseCellLinkSegments('['.repeat(size)), [{ kind: 'text', text: '['.repeat(size) }]);
		const linkMs = performance.now() - start;
		const imageStart = performance.now();
		assert.equal(resolveDirectImage('a'.repeat(size)), null);
		const imageMs = performance.now() - imageStart;
		assert.ok(linkMs < 1000 && imageMs < 1000, 'Long text exceeded the conservative 1s regression budget');
		console.log(JSON.stringify({ size, linkMs: +linkMs.toFixed(2), imageMs: +imageMs.toFixed(2) }));
	}
	assert.equal(parseCellLinkSegments(`[${'a'.repeat(32000)}](https://example.com)`)[0].kind, 'link');
	assert.equal(resolveDirectImage(`${'a'.repeat(32000)} image.png`), '![[image.png]]');
	for (let i = 0; i < 3; i++) assert.equal(resolveDirectImage('![alt](https://example.com/render?id=1)'), '![alt](https://example.com/render?id=1)');
}

function verifySectionOffsets() {
	const { extractFrontmatter } = require('../../src/table-view/MarkdownFrontmatter');
	const { MarkdownBlockParser } = require('../../src/table-view/MarkdownBlockParser');
	const { replaceMalformedSections, requireUnchangedNote, NoteChangedError } = require('../../src/table-view/NoteEdits');
	for (const newline of ['\n', '\r\n']) {
		for (const prefix of ['', ['---', 'tags: [keep]', '---', '', ''].join(newline)]) {
			const content = prefix + ['## broken', '## name: Alice', '## invalid'].join(newline);
			const parsed = new MarkdownBlockParser().parseH2(extractFrontmatter(content).body);
			assert.equal(replaceMalformedSections(content, parsed.invalidSections.map(section => ({ section, text: section.text }))), content);
			const edits = parsed.invalidSections.map((section, i) => ({ section, text: i ? '' : '## name: Bob' }));
			assert.equal(replaceMalformedSections(content, edits), prefix + ['## name: Bob', '## name: Alice', ''].join(newline));
			assert.throws(() => requireUnchangedNote('new' + content, content), NoteChangedError);
		}
	}
}

async function verifyConcurrentNotes() {
	const { buildConfigCalloutBlock } = require('../../src/table-view/config/ConfigBlockIO');
	const { appendTextFromClipboardToFile } = require('../../src/table-view/AppendFromClipboard');
	const file = new TFile();
	const copies = [];
	const original = '## name: Alice\n';
	let disk = original;
	const { TableRefreshCoordinator } = require('../../src/table-view/TableRefreshCoordinator');
	const leaf = {};
	let renders = 0;
	const view = { leaf, app: { workspace: { getMostRecentLeaf: () => leaf } }, render: async () => { renders++; } };
	const coordinator = new TableRefreshCoordinator(view);
	coordinator.setTrackedFile(file);
	const vault = {
		getAbstractFileByPath: () => file,
		read: async () => disk,
		process: async (_, change) => (disk = change(disk)),
		create: async (path, data) => copies.push({ path, data })
	};
	const service = new TablePersistenceService({
		app: { vault }, getFile: () => file, getBackupManager: () => null,
		dataStore: { blocksToMarkdown: () => '## name: Bob' },
		configManager: { save: async () => {}, acknowledgeContent: async () => {} },
		onConflict: () => coordinator.deferExternalRefresh(),
		onSaveSettled: () => coordinator.handleSaveSettled()
	});
	service.getConfigPayload = () => ({});
	service.captureNoteBaseline(file, original);
	disk += '\n' + buildConfigCalloutBlock({}) + '\n';
	await service.save();
	assert.equal(disk, '## name: Bob\n');
	assert.equal(copies.length, 0);
	view.persistenceService = service;
	disk = '## name: Carol\n';
	const create = vault.create;
	vault.create = async () => { throw new Error('simulated conflict copy failure'); };
	coordinator.handleVaultModify(file);
	service.scheduleSave();
	coordinator.flushPendingRefresh();
	assert.equal(renders, 0);
	await service.save();
	assert.equal(renders, 0);
	assert.equal(service.hasPendingSave(), true);
	assert.equal(copies.length, 0);
	assert.equal(disk, '## name: Carol\n');
	vault.create = create;
	await service.save();
	assert.equal(disk, '## name: Carol\n');
	assert.equal(copies.length, 1);
	assert.match(copies[0].path, /^audit \(conflict \d+\)\.md$/);
	assert.equal(copies[0].data, '## name: Bob\n');
	assert.equal(renders, 1);
	assert.equal(service.hasPendingSave(), false);
	coordinator.dispose();
	service.dispose();
	await appendTextFromClipboardToFile({
		app: { vault }, file, text: '## name: Eve',
		getBackupManager: () => ({ ensureBackup: async () => { disk += '## name: Dan\n'; } }),
		markSelfMutation() {}, replaceConversionBaseline() {}
	});
	assert.equal(disk, '## name: Carol\n## name: Dan\n\n## name: Eve\n');
}

function verifyOrderHistory() {
	const { TableHistoryManager } = require('../../src/table-view/TableHistoryManager');
	const blocks = Array.from({ length: 100 }, (_, i) => ({ title: String(i), data: { value: String(i) } }));
	const original = blocks.slice();
	const history = new TableHistoryManager({ dataStore: { getBlocks: () => blocks }, markUserMutation() {} });
	let count = 0;
	const snapshot = history.snapshotBlock.bind(history);
	history.snapshotBlock = block => { count++; return snapshot(block); };
	history.applyRowOrderChange(original.slice().reverse());
	assert.equal(count, blocks.length);
	assert.equal(blocks[0], original[99]);
	blocks[0] = { ...blocks[0] };
	history.undo();
	assert.deepEqual(blocks, original);
	history.redo();
	assert.deepEqual(blocks, original.slice().reverse());
}

async function verifyRowMigration() {
	const { RowMigrationController } = require('../../src/table-view/RowMigrationController');
	const { RowInteractionController } = require('../../src/table-view/RowInteractionController');
	const { TableHistoryManager } = require('../../src/table-view/TableHistoryManager');
	const { TableDataStore } = require('../../src/table-view/TableDataStore');
	const { SchemaBuilder } = require('../../src/table-view/SchemaBuilder');
	const { MarkdownBlockParser } = require('../../src/table-view/MarkdownBlockParser');
	const load = blocks => {
		const store = new TableDataStore({});
		store.initialise(new SchemaBuilder().buildSchema(blocks, null), null);
		return store;
	};
	for (const scenario of ['parent', 'overlap', 'child', 'copy', 'failed', 'switch', 'edit', 'new-child', 'target-edit']) {
		const row = (name, parentEntryId = '') => ({
			title: name, data: { name, entryId: name, parentEntryId, collapsed: String(name === 'A'), note: name === 'B' ? 'one\ntwo' : '' }
		});
		const dataStore = load([row('A'), row('B', 'A'), row('C'), row('D', 'A')]);
		const file = new TFile();
		file.basename = 'audit';
		let current = file;
		let saved = false;
		let output = '';
		const history = new TableHistoryManager({ dataStore, markUserMutation() {} });
		const rowInteraction = new RowInteractionController({
			dataStore, getSchema: () => dataStore.getSchema(), history,
			refreshGridData() {}, focusRow() {}, scheduleSave() { saved = true; }
		});
		const target = new TFile();
		target.path = 'audit selection.md';
		const vault = {
			getAbstractFileByPath: path => path === file.path ? file : output ? target : null,
			create: async (_, text) => {
				if (scenario === 'failed') throw new Error('simulated creation failure');
				output = text;
				if (scenario === 'switch') current = new TFile();
				if (scenario === 'edit') dataStore.getBlocks()[1].data.note = 'changed';
				if (scenario === 'new-child') dataStore.getBlocks().push(row('E', 'A'));
				return target;
			},
			read: async () => scenario === 'target-edit' ? output + 'changed' : output
		};
		const controller = new RowMigrationController({
			app: { vault, fileManager: { trashFile: async () => { output = ''; } } },
			dataStore, rowInteraction, persistence: { getConfigPayload: () => ({}) }, getCurrentFile: () => current
		});
		if (scenario === 'copy') await controller.copySelectionToNewFile([0]);
		else await controller.moveSelectionToNewFile(scenario === 'overlap' ? [1, 0, 1] : scenario === 'child' ? [1] : [0]);
		const names = store => store.getBlocks().map(block => block.data.name);
		const moved = ['parent', 'overlap', 'child'].includes(scenario);
		assert.equal(saved, moved, scenario);
		assert.deepEqual(names(dataStore), scenario === 'child' ? ['A', 'C', 'D'] : moved ? ['C'] :
			scenario === 'new-child' ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D'], scenario);
		if (moved) {
			const remaining = names(dataStore);
			history.undo();
			assert.deepEqual(names(dataStore), ['A', 'B', 'C', 'D']);
			history.redo();
			assert.deepEqual(names(dataStore), remaining);
		}
		if (!moved && scenario !== 'copy') continue;
		if (moved) assert.equal(output.split('one\ntwo').length, 2);
		if (scenario === 'child') assert.ok(!output.includes('"parentEntryId":"A"'));
		const parsed = new MarkdownBlockParser().parseH2(output);
		assert.deepEqual(parsed.invalidSections, []);
		assert.deepEqual(parsed.straySections, []);
		const destination = load(parsed.blocks);
		assert.deepEqual(names(destination), scenario === 'copy' ? ['A'] : scenario === 'child' ? ['B'] : ['A', 'B', 'D'], scenario);
		if (scenario === 'parent' || scenario === 'overlap') {
			assert.deepEqual(destination.getBlocks().map(block => block.data.parentEntryId), ['', 'A', 'A']);
			assert.equal(destination.getBlocks()[0].data.collapsed, 'true');
			assert.equal(destination.getBlocks()[1].data.note, 'one\ntwo');
		}
	}
	console.log('PASS row migration, hidden children, overlapping selection and interrupted moves');
}

async function main() {
	await verifyRowMigration();
	verifySectionOffsets();
	verifyOrderHistory();
	await verifyConcurrentNotes();
	verifyBackupPaths();
	await verifyBackupAdapterBoundary();
	verifyLinkCompatibility();
	verifyLongText();
	for (const phase of ['backup', 'modify', 'config']) {
		await verifySave(phase, false);
		await verifySave(phase, true);
	}
}
main().catch(error => { console.error(error); process.exitCode = 1; });
