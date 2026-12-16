import type { Speech } from "../compiler";

export type Voice = { id: string; name: string };

export interface Provider {
	voices(): Promise<Voice[]>;
	cacheIdentity: string;
	readiness(): Promise<{ ready: boolean; message?: string }>;
	synthesize(c: Speech): Promise<Buffer>;
	close(): Promise<void>;
}

export type Registry = Record<string, Provider>;
