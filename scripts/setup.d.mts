export function parseDatabaseId(output: string): string | null;
export function setDatabaseId(toml: string, id: string): string;
export function currentDatabaseId(toml: string): string | null;
export function databaseIdFromList(output: string, name: string): string | null;
export function parseWorkerUrl(output: string): string | null;
export function chatIdFromUpdates(updates: unknown): string | null;
