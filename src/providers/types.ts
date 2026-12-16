import type { Speech } from "../compiler";

export type Voice = { id: string; name: string };

export interface Provider {
	voices(): Voice[] | Promise<Voice[]>;
	cacheIdentity: string;
	readiness():
		| { ready: boolean; message?: string }
		| Promise<{ ready: boolean; message?: string }>;
	synthesize(c: Speech): Promise<Buffer>;
	close(): void | Promise<void>;
}

export type Registry = Record<string, Provider>;
