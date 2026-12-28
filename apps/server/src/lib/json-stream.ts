const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' };

/**
 * Reads a JSON object while it is still arriving and reports the text of its
 * top-level string fields as they grow. This is how code appears on a monitor
 * while the model is still writing the tool call.
 */
export class JsonFieldStream {
  private depth = 0;
  private inString = false;
  private escaped = false;
  private unicode: string | null = null;
  private isValue = false;
  private key = '';
  private buf = '';
  private readonly onText: (field: string, text: string) => void;

  constructor(onText: (field: string, text: string) => void) {
    this.onText = onText;
  }

  push(chunk: string): void {
    for (const c of chunk) this.step(c);
    this.flushValue();
  }

  private flushValue(): void {
    if (this.inString && this.depth === 1 && this.isValue && this.buf) {
      this.onText(this.key, this.buf);
      this.buf = '';
    }
  }

  private step(c: string): void {
    if (this.inString) {
      if (this.unicode !== null) {
        this.unicode += c;
        if (this.unicode.length === 4) {
          this.buf += String.fromCharCode(parseInt(this.unicode, 16) || 0xfffd);
          this.unicode = null;
        }
      } else if (this.escaped) {
        this.escaped = false;
        if (c === 'u') this.unicode = '';
        else this.buf += ESCAPES[c] ?? c;
      } else if (c === '\\') this.escaped = true;
      else if (c === '"') {
        if (this.depth === 1) {
          if (this.isValue) this.flushValue();
          else this.key = this.buf;
        }
        this.inString = false;
        this.buf = '';
      } else this.buf += c;
      return;
    }
    if (c === '"') {
      this.inString = true;
      this.buf = '';
    } else if (c === '{' || c === '[') {
      this.depth++;
      if (this.depth === 1) this.isValue = false;
    } else if (c === '}' || c === ']') this.depth--;
    else if (this.depth === 1 && c === ':') this.isValue = true;
    else if (this.depth === 1 && c === ',') this.isValue = false;
  }
}
