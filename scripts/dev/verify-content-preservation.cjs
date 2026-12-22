// Run with: node scripts/dev/verify-content-preservation.cjs
// Note and vault operations are in memory; this script never reads or writes user notes.
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
class TFile { constructor(path) { this.path = path; } }
global.window = globalThis;
global.__LOG_PROD__ = true;
Module._load = function (id, parent, main) {
	if (id === 'obsidian') return { TFile, Notice: class {}, Modal: class {}, normalizePath: value => value, Plugin: class {} };
	return originalLoad.call(this, id, parent, main);
};
const { MarkdownBlockParser } = require('../../src/table-view/MarkdownBlockParser');
const { SchemaBuilder } = require('../../src/table-view/SchemaBuilder');
const { TableDataStore } = require('../../src/table-view/TableDataStore');
const { TableHistoryManager } = require('../../src/table-view/TableHistoryManager');
const { isPersistableColumnName, toPersistableColumnName } = require('../../src/table-view/columnName');
const { buildColumnNames, buildRegex, countPlaceholders } = require('../../src/table-view/magicMigrationPatterns');
const csv = require('../../src/table-view/TableCsvController');
const { BackupManager } = require('../../src/services/BackupManager');

function load(text) {
	const parsed = new MarkdownBlockParser().parseH2(text);
	const store = new TableDataStore({});
	if (parsed.blocks.length > 0) {
		store.initialise(new SchemaBuilder().buildSchema(parsed.blocks, null), null, { leadingHeading: parsed.leadingHeading });
	}
	return { parsed, store };
}

function verifyCodeBlocks() {
	const js = '```js\nconst a = 1;\n\n## not a row: x\nkey: value\n```';
	const nested = '````md\n```\ninner\n```\n````';
	const note = ['```text', 'intro', '```', '# Title', '## name: A', 'code:', js, 'note: n', nested, '', '## name: B', 'code:', js, 'note: m', ''].join('\n');
	for (const source of [note, note.replace(/\n/g, '\r\n')]) {
		const { parsed, store } = load(source);
		assert.equal(parsed.blocks.length, 2);
		assert.deepEqual([parsed.straySections, parsed.invalidSections], [[], []]);
		store.updateCell(0, 'note', 'edited');
		const saved = store.blocksToMarkdown();
		assert.ok(saved.startsWith('```text\nintro\n```\n# Title\n## name'));
		// Each block stays behind its own field, including a field without a value.
		assert.equal(saved.split(`code：\n${js}\nnote：`).length, 3);
		assert.ok(saved.includes(`note：edited\n${nested}\n`));
		assert.equal(load(saved).store.blocksToMarkdown(), saved);
	}

	const { store } = load(note);
	const history = new TableHistoryManager({ dataStore: store, markUserMutation() {} });
	assert.deepEqual(history.snapshotBlock(store.getBlocks()[0]).codeBlocks, store.getBlocks()[0].codeBlocks);
	store.duplicateRow(0);
	assert.equal(store.blocksToMarkdown().split(js).length, 4);
	assert.ok(!store.blocksToMarkdownForFields(['name', 'note']).includes(js));
	assert.ok(store.renameColumn('code', 'snippet'));
	assert.ok(store.blocksToMarkdown().includes(`snippet：\n${js}`));
	assert.ok(store.removeColumn('snippet'));
	assert.equal(store.blocksToMarkdown().split(js).length, 4);

	// An unclosed fence must not hide the rows after it, and is reported instead of dropped.
	const unclosed = load('## name: A\n```js\nx: 1\n\n## name: B\nx: 2').parsed;
	assert.deepEqual(unclosed.blocks.map(block => block.data.name), ['A', 'B']);
	assert.match(unclosed.straySections[0].text, /```js/);
	assert.match(load('## name: A\n```inline```\n\n## name: B').parsed.straySections[0].text, /```inline```/);
	const config = '## name: A\n```tlb\nname (width: 10)\n```\n';
	assert.ok(!load(config).store.blocksToMarkdown().includes('```'));
	const invalid = load('## broken\n```\n## inside\n```\n## name: A').parsed;
	assert.equal(invalid.invalidSections[0].endLine, 3);
	assert.equal(invalid.blocks.length, 1);
}

function verifyRepeatedFields() {
	const { store } = load('## name: A\ntag: one\ntag: two\ntag:\nsame: s\nsame: s\nlong:\n~~~\nx\ny\n~~~\nlong: z\nconstructor: c');
	const data = store.getBlocks()[0].data;
	assert.equal(data.tag, 'one\ntwo');
	assert.equal(data.same, 's');
	assert.equal(data.long, 'x\ny\nz');
	assert.equal(data.constructor, 'c');
	assert.equal(load(store.blocksToMarkdown()).store.getBlocks()[0].data.tag, 'one\ntwo');
}

function verifyColumnNames() {
	for (const name of ['Age: years', 'Age：years', '# Age', '1. Age', '- Age', '> Age', '| Age', '```Age', 'Collapsed', 'a\nb', '']) {
		assert.equal(isPersistableColumnName(name), false, name);
		assert.ok(isPersistableColumnName(toPersistableColumnName(name, 'Column 1')), name);
	}
	for (const name of ['Age', 'a', '年龄', 'Age (years)', '#Age', '-5', 'parent', 'entryId']) {
		assert.equal(isPersistableColumnName(name), true, name);
		assert.equal(toPersistableColumnName(name, 'x'), name);
	}
	assert.equal(toPersistableColumnName('Age: years', 'x'), 'Age years');
	assert.deepEqual(buildColumnNames(3, ['a: b', '', '1. c']), ['a b', 'Column 2', 'c']);
	const { store } = load('## name: A\nAge: 30');
	assert.equal(store.renameColumn('Age', 'Age: years'), false);
	assert.equal(store.getBlocks()[0].data.Age, '30');
	assert.equal(store.renameColumn('Age', 'Years'), true);
}

async function verifyCsv() {
	const { store } = load('# Title\n## name: old\nn: 1');
	let saved = '';
	const view = {
		dataStore: store, schemaBuilder: new SchemaBuilder(), markUserMutation() {}, render: async () => {},
		persistenceService: { cancelScheduledSave() {}, save: async () => { saved = store.blocksToMarkdown(); } }
	};
	const values = ['-5', '=A1', '+1', '@x', ' =1', 'plain', "it's", "'quoted'"];
	const rows = values.map(value => `row,"${csv.escapeCsvFormulaValue(value)}"`);
	const parsed = csv.parseCsv(['name,Age: years', ...rows].join('\r\n'));
	assert.deepEqual(parsed.headers, ['name', 'Age years']);
	assert.deepEqual(parsed.rows.map(row => row[1]), values);
	assert.deepEqual(csv.parseCsv("name,'-5\na,b").headers, ['name', '-5']);
	await csv.applyParsedCsvToView(view, parsed);
	assert.ok(saved.startsWith('# Title\n## name：row\n'));
	assert.ok(saved.includes('Age years：-5'));
}

function verifyTemplates() {
	const cases = [
		['* (*)', 'Dune (1965)', ['Dune', '1965']], ['- [ ] *', '- [ ] buy milk', ['buy milk']],
		['* | *', 'a | b', ['a', 'b']], ['$* *', '$5 tea', ['5', 'tea']], ['*. *', '1. one', ['1', 'one']],
		['* - *', 'a - b', ['a', 'b']], ['{*} ^*? \\*', '{a} ^b? \\c', ['a', 'b', 'c']]
	];
	for (const [template, line, expected] of cases) {
		const regex = buildRegex(template, countPlaceholders(template), { warn() {} });
		assert.deepEqual([...(regex.exec(line) ?? [])].slice(1), expected, template);
	}
	assert.equal(buildRegex('*. *', 2, { warn() {} }).exec('1x one'), null);
}

async function verifyBackups() {
	const root = '.obsidian/plugins/tlb/backups';
	const indexPath = `${root}/index.json`;
	const disk = new Map();
	const missing = () => Object.assign(new Error('missing'), { code: 'ENOENT' });
	const read = async path => { if (!disk.has(path)) throw missing(); return disk.get(path); };
	const adapter = {
		exists: async () => true, read,
		write: async (path, data) => { disk.set(path, data); },
		stat: async path => ({ type: 'file', size: (await read(path)).length }),
		remove: async path => { await read(path); disk.delete(path); },
		rename: async (from, to) => { const data = await read(from); assert.ok(!disk.has(to)); disk.delete(from); disk.set(to, data); },
		list: async () => ({ files: [...disk.keys()], folders: [] })
	};
	const open = () => new BackupManager({
		plugin: { manifest: { id: 'tlb' }, app: { vault: { configDir: '.obsidian', adapter } } },
		getSettings: () => ({ enabled: true, maxSizeMB: 10 })
	});
	const contents = async (manager, path) => {
		const list = await manager.listBackups(path);
		return Promise.all(list.map(entry => manager.readBackupContent(new TFile(path), entry.id)));
	};
	const pause = () => new Promise(resolve => setTimeout(resolve, 3));

	let manager = open();
	for (const text of ['one', 'two', 'three']) { await manager.ensureBackup(new TFile('a.md'), text); await pause(); }
	await manager.migrateBackups('a.md', '笔记/b.md');
	assert.deepEqual(await contents(manager, 'a.md'), []);
	assert.deepEqual(await contents(manager, '笔记/b.md'), ['three', 'two', 'one']);
	manager = open();
	assert.deepEqual(await contents(manager, '笔记/b.md'), ['three', 'two', 'one']);

	// Renaming onto a path with leftover history keeps both histories.
	await manager.ensureBackup(new TFile('c.md'), 'other');
	await manager.migrateBackups('笔记/b.md', 'c.md');
	assert.deepEqual(await contents(manager, 'c.md'), ['other', 'three', 'two', 'one']);

	// A damaged index is kept, and every note finds its files again, even if its first use comes sessions later.
	const damaged = disk.get(indexPath).slice(0, 80);
	disk.set(indexPath, damaged);
	manager = open();
	await manager.initialize();
	assert.equal(disk.get(`${root}/index.damaged.json`), damaged);
	manager = open();
	await manager.ensureBackup(new TFile('new.md'), 'new note');
	manager = open();
	assert.deepEqual(await contents(manager, 'c.md'), ['other', 'three', 'two', 'one']);
	assert.deepEqual(await contents(manager, 'a.md'), []);
	assert.deepEqual(await contents(open(), 'c.md'), ['other', 'three', 'two', 'one']);
	assert.deepEqual(await manager.listBackups('../../outside.md'), []);
}

async function main() {
	verifyCodeBlocks();
	verifyRepeatedFields();
	verifyColumnNames();
	await verifyCsv();
	verifyTemplates();
	await verifyBackups();
	console.log('PASS code blocks, repeated fields, column names, CSV, templates and backup recovery');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
