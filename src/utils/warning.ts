const EMITTED_WARNINGS = new Set<string>();

// Emits a Node.js process warning with `code`, once for each message. Node
// prints it to stderr, and `node --disable-warning=<code>` or
// `--disable-warning=ObjectionWarning` turns it off. `process.on('warning')`
// receives it, with `name` 'ObjectionWarning' and the `code`.
function warnOnce(message: string, code: string): void {
  if (!EMITTED_WARNINGS.has(message)) {
    EMITTED_WARNINGS.add(message);
    process.emitWarning(message, { type: 'ObjectionWarning', code });
  }
}

// For tests, which check the warnings.
function resetWarnings(): void {
  EMITTED_WARNINGS.clear();
}

export { warnOnce, resetWarnings };
