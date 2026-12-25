import {
  CheckViolationError,
  ConstraintViolationError,
  ForeignKeyViolationError,
  UniqueViolationError,
} from 'db-errors';
import { ValidationErrorType, type ValidationError } from './ValidationError';
import type { ModelClass } from './Model';

// `static constraintFields`: the constraints of the database whose violations
// a query of the model rejects with as a ValidationError on fields, like
// `{ users_email_unique: 'email' }`, as if the model's validation had found
// them. The ValidationError has the database's error as its `cause`.

type Fields = string | readonly string[];
type ConstraintField = Fields | { fields: Fields; message?: string };
type ConstraintFields = Record<string, ConstraintField>;

interface ConstraintError extends Error {
  constraint?: string | null;
  columns?: string[] | null;
}

// The keyword and the message of each kind of violation, in the format of the
// errors of Ajv: `email: must be unique`.
const KINDS = [
  { error: UniqueViolationError, keyword: 'unique', message: 'must be unique' },
  {
    error: ForeignKeyViolationError,
    keyword: 'foreignKey',
    message: 'must reference an existing row',
  },
  { error: CheckViolationError, keyword: 'check', message: 'is not allowed' },
];

function toFieldError(modelClass: ModelClass, err: unknown): unknown {
  const map = modelClass.constraintFields as ConstraintFields | null | undefined;

  if (!map || !(err instanceof ConstraintViolationError)) {
    return err;
  }

  const kind = KINDS.find((it) => err instanceof it.error);
  const name = kind && constraintOf(modelClass, map, err as ConstraintError);

  if (!kind || name === null || name === undefined) {
    return err;
  }

  const entry = map[name];
  const fields = fieldsOf(modelClass, name, entry);
  const item = {
    message: (isEntryObject(entry) && entry.message) || kind.message,
    keyword: kind.keyword,
    params: { constraint: name },
  };
  const data: Record<string, (typeof item)[]> = {};

  for (const field of fields) {
    data[field] = [item];
  }

  const validationError: ValidationError = modelClass.createValidationError({
    type: ValidationErrorType.ModelValidation,
    data,
  });

  // Like `new Error(message, { cause })`: not enumerable, so the JSON of the
  // error is the same as the model's validation errors.
  Object.defineProperty(validationError, 'cause', {
    value: err,
    writable: true,
    configurable: true,
    enumerable: false,
  });

  return validationError;
}

// The key of `map` that the violation is of, or null.
function constraintOf(
  modelClass: ModelClass,
  map: ConstraintFields,
  err: ConstraintError,
): string | null {
  const constraint = err.constraint;

  if (constraint) {
    if (Object.hasOwn(map, constraint)) {
      return constraint;
    }

    // MySQL 8 names the key of a duplicate with its table: `users.users_email_unique`.
    const dot = constraint.indexOf('.');
    const name = dot === -1 ? null : constraint.slice(dot + 1);
    return name !== null && Object.hasOwn(map, name) ? name : null;
  }

  // SQLite names the columns of a unique violation, not its constraint: the
  // entry whose fields are those columns.
  if (err instanceof UniqueViolationError && err.columns && err.columns.length > 0) {
    const columns = new Set(err.columns);

    for (const name of Object.keys(map)) {
      const fields = fieldsOf(modelClass, name, map[name]);

      if (
        fields.length === columns.size &&
        fields.every((field) => columns.has(modelClass.propertyNameToColumnName(field)))
      ) {
        return name;
      }
    }
  }

  return null;
}

function isEntryObject(entry: unknown): entry is { fields: Fields; message?: string } {
  return entry !== null && typeof entry === 'object' && !Array.isArray(entry);
}

function fieldsOf(modelClass: ModelClass, name: string, entry: ConstraintField): string[] {
  const fields = isEntryObject(entry) ? entry.fields : entry;
  const list = typeof fields === 'string' ? [fields] : fields;

  if (
    !Array.isArray(list) ||
    list.length === 0 ||
    !list.every((it) => typeof it === 'string' && it !== '')
  ) {
    throw new Error(
      `${modelClass.name}.constraintFields: the fields of ${name} must be a property name, ` +
        "an array of them, or { fields, message }, like { users_email_unique: 'email' }",
    );
  }

  return list as string[];
}

export { toFieldError };
export type { ConstraintFields };
