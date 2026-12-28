import type { QueryBuilder } from './types';

// The input that `onAdd()` made the models of a write from. The clones of the
// operation share it, and each run of a query runs a clone.
interface WriteInput {
  readonly args: unknown[];
  hasRun: boolean;
}

interface WriteOperation {
  // `null` once the run that the operation is for has its models.
  input: WriteInput | null;
  onAdd(builder: QueryBuilder, args: unknown[]): boolean;
}

function createWriteInput(args: unknown[]): WriteInput {
  return { args, hasRun: false };
}

// Gives each run of a write, after the first one, models of its own. A run
// changes its models: the hooks, like a `$beforeInsert()` that hashes a password,
// the ids of an insert, and the JSON fields of a patch, which are removed. With the
// same models, a second run inserted the same ids, hashed the hash and left the
// JSON fields out. They are made from the input again, by the same `onAdd()`. A
// model that the user gave stays the same one, as in another query with it.
//
// The operations call it at the start of the first hook that they have anyway: a
// hook only for it made an insert of one row run 2.4% more instructions.
function renewModels(op: WriteOperation, builder: QueryBuilder): void {
  const { input } = op;

  if (input === null) {
    return;
  }

  if (input.hasRun) {
    op.onAdd(builder, input.args);
  } else {
    input.hasRun = true;
  }

  op.input = null;
}

export { createWriteInput, renewModels };
export type { WriteInput };
