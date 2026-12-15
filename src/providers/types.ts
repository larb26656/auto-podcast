import type { Speech } from "../compiler";

export interface Provider {
	cacheIdentity?: string;
	readiness?(): { ready: boolean; message?: string };
	synthesize(c: Speech): Promise<Buffer>;
	close?(): void | Promise<void>;
}

export type Voice = { id: string; name: string };

export type ProviderDefinition = {
	/** Present on application-composed providers; create remains for legacy callers. */
	instance?: Provider;
	voices(): Voice[];
	cacheIdentity: string;
	create(): Provider;
	readiness(): { ready: boolean; message?: string };
};

export type Registry = Record<string, ProviderDefinition>;
