import type { Speech } from "../compiler";

export type Voice = { id: string; name: string };

export type SynthesisContext = {
	isCancelled(): boolean;
	onWait(wait?: { reason: string; retryAt: number; attempt: number }): void;
};

export interface Provider {
	voices(): Promise<Voice[]>;
	cacheIdentity: string;
	readiness(): Promise<{ ready: boolean; message?: string }>;
	synthesize(c: Speech, context?: SynthesisContext): Promise<Buffer>;
	close(): Promise<void>;
}

export type Registry = Record<string, Provider>;
