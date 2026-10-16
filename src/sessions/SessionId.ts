import { randomUUID } from 'node:crypto';
export function createSessionId(): string { return `HK4K-${randomUUID()}`; }
