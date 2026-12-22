import type { DataAdapter } from 'obsidian';
import type { StoredBackupEntry } from './backupTypes';
import { buildBackupFileName } from './backupPath';
import { isSafeBackupEntryId, isSafeBackupRelativePath } from './backupValidation';

const BACKUP_FILE_PATTERN = /^.*-(\d{8}-\d{6}-\d{3}(?:-\d{2,})?)\.tlbkp$/;
// The content hash only skips identical consecutive backups; an unknown hash costs at most one extra copy.
const UNKNOWN_HASH = 'recovered';

/** Lists backup files that no index entry refers to, for example after the index was lost. */
export async function listUnindexedBackups(
	adapter: DataAdapter,
	backupsDir: string,
	indexedNames: Set<string>
): Promise<Set<string>> {
	const listing = await adapter.list(backupsDir);
	const names = listing.files.map((path) => path.slice(path.lastIndexOf('/') + 1));
	return new Set(names.filter((name) => BACKUP_FILE_PATTERN.test(name) && !indexedNames.has(name)));
}

/** File names carry a hash of the note path, so a note can claim its own files without the index. */
export function matchBackupEntry(fileName: string, filePath: string, extension: string): Omit<StoredBackupEntry, 'size'> | null {
	const id = BACKUP_FILE_PATTERN.exec(fileName)?.[1];
	if (!id || !isSafeBackupRelativePath(filePath) || !isSafeBackupEntryId(id) || buildBackupFileName(filePath, id, extension) !== fileName) {
		return null;
	}
	const createdAt = parseEntryTimestamp(id);
	return createdAt === null ? null : { id, createdAt, hash: UNKNOWN_HASH };
}

function parseEntryTimestamp(id: string): number | null {
	const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})/.exec(id);
	if (!match) {
		return null;
	}
	const [year, month, day, hour, minute, second, ms] = match.slice(1).map(Number);
	const timestamp = new Date(year, month - 1, day, hour, minute, second, ms).getTime();
	return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
}
