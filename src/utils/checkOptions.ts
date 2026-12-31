// The options of `withGraphFetched()` and `withGraphJoined()`.
const GRAPH_OPTIONS = [
  'maxBatchSize',
  'joinOperation',
  'minimize',
  'separator',
  'aliases',
  'skipFetched',
];

// An option with a typing mistake was left out without an error: `$fetchGraph('actors',
// { trx })` ran outside of the transaction. `method` is the name for the error.
function checkOptions(method: string, options: unknown, known: readonly string[]): void {
  const error = unknownOptionError(method, options, known);

  if (error !== null) {
    throw error;
  }
}

function unknownOptionError(
  method: string,
  options: unknown,
  known: readonly string[],
): Error | null {
  if (typeof options === 'object' && options !== null) {
    for (const key of Object.keys(options)) {
      if (!known.includes(key)) {
        return new Error(
          `${method}: unknown option "${key}". The known options: ${known.join(', ')}.`,
        );
      }
    }
  }

  return null;
}

export { GRAPH_OPTIONS, checkOptions, unknownOptionError };
