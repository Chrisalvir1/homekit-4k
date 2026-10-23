const REDACTED = '[REDACTED]';
const sensitiveKey = /password|passwd|username|authorization|cookie|token|secret|privatekey|apikey|srtp.*key|srtp.*salt|sframe.*key|masterkey|mastersalt|setupuri|pincode|homekitpin|certificate|credential/i;
export class SecretRedactor {
  text(input: string): string {
    return input
      .replace(/-----BEGIN [^-]*(?:PRIVATE KEY|CERTIFICATE)[^-]*-----[\s\S]*?-----END [^-]+-----/g, REDACTED)
      .replace(/\b(?:rtsp|rtsps|https?|wss?):\/\/[^\s/]*@/gi, match => `${match.split('://')[0]}://${REDACTED}@`)
      .replace(/([?&#](?:[^=&#\s]*(?:token|key|pass|secret|auth|credential|user)[^=&#\s]*)=)[^&#\s"']*/gi, `$1${REDACTED}`)
      .replace(/\b(?:Bearer|Basic)\s+[^\s"',;]+/gi, REDACTED)
      .replace(/\b(?:authorization|cookie|set-cookie)\s*:\s*[^\r\n]+/gi, REDACTED)
      .replace(/(["']?(?:password|passwd|username|token|access_token|refresh_token|api[_-]?key|secret|pin|srtp[\s_-]*(?:key|salt)|sframe[\s_-]*key|private[\s_-]*key|master[\s_-]*(?:key|salt)|setupuri|session[_-]?secret)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}&#]+)/gi, `$1${REDACTED}`)
      .replace(/X-HM:\/\/[^\s"'<>]+/gi, REDACTED)
      .replace(/\b\d{3}-\d{2}-\d{3}\b/g, REDACTED)
      .slice(0, 16_384);
  }
  redact(value: unknown): unknown {
    const seen = new WeakSet<object>();
    let nodes = 2000;
    let characters = 65_536;
    const walk = (item: unknown, depth: number): unknown => {
      if (--nodes < 0) return '[ENTRY LIMIT]';
      if (depth > 12) return '[DEPTH LIMIT]';
      if (typeof item === 'string') {
        const text = this.text(item).slice(0, characters);
        characters -= text.length;
        return text;
      }
      if (typeof item === 'bigint') return item.toString();
      if (item === null || typeof item !== 'object') return item;
      if (ArrayBuffer.isView(item) || item instanceof ArrayBuffer) return REDACTED;
      if (seen.has(item)) return '[CIRCULAR]';
      seen.add(item);
      if (item instanceof Error) {
        return walk({ name: item.name, message: item.message, stack: item.stack, cause: item.cause,
          errors: item instanceof AggregateError ? item.errors : undefined,
          context: 'context' in item ? item.context : undefined }, depth + 1);
      }
      if (Array.isArray(item)) return item.slice(0, 1000).map(v => walk(v, depth + 1));
      const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const [key, entry] of Object.entries(item).slice(0, 1000)) {
        output[this.text(key)] = sensitiveKey.test(key.replace(/[^a-z0-9]/gi, '')) || /^(pin|key|salt)$/i.test(key)
          ? REDACTED : walk(entry, depth + 1);
      }
      return output;
    };
    return walk(value, 0);
  }
}
