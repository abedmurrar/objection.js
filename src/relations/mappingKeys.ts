import { get, isFunction, isObject } from '../utils/objectUtils';
import { isMisspelled } from '../utils/misspelled';

type CreateError = (message: string) => Error;

// The keys of a relation mapping that can be left out, and where they go. A mapping without
// one of the others, like `join`, throws already.
const OPTIONAL_KEYS: Record<string, readonly string[]> = {
  modify: ['', 'join.through'],
  filter: ['', 'join.through'],
  beforeInsert: ['', 'join.through'],
  setNull: ['join'],
  extra: ['join.through'],
};

const PLACES = ['', 'join', 'join.through'];

// `fitler: { active: true }` loaded every row without an error. Only keys that look like one
// of objection's throw, as an app can keep keys of its own in its mappings.
function checkMappingKeys(mapping: unknown, createError: CreateError): void {
  for (const place of PLACES) {
    const keysOfPlace = place === '' ? mapping : get(mapping, place.split('.'));

    if (isObject(keysOfPlace)) {
      checkKeysOf(keysOfPlace as Record<string, unknown>, place, createError);
    }
  }
}

function checkKeysOf(
  mapping: Record<string, unknown>,
  place: string,
  createError: CreateError,
): void {
  const inPlace = place === '' ? '' : ` in ${place}`;

  for (const key of Object.keys(mapping)) {
    const meant = Object.keys(OPTIONAL_KEYS).find((optional) => isSpellingOf(key, optional));

    if (meant === undefined || (meant === key && OPTIONAL_KEYS[meant].includes(place))) {
      continue;
    }

    const places = OPTIONAL_KEYS[meant];
    const right = places.includes(place) ? '' : ` in ${places[0]}`;
    throw createError(`unknown key "${key}"${inPlace}. Did you mean "${meant}"${right}?`);
  }

  if (mapping.modify && mapping.filter) {
    throw createError(
      `modify and filter${inPlace} are two names of one option, so only one of them can be given.`,
    );
  }

  if (mapping.beforeInsert && !isFunction(mapping.beforeInsert)) {
    throw createError(`beforeInsert${inPlace} must be a function.`);
  }
}

// Whether `key` is `known`, or `known` with one mistake, or two in a long name.
function isSpellingOf(key: string, known: string): boolean {
  return key === known || isMisspelled(key, known, known.length > 6 ? 2 : 1);
}

export { checkMappingKeys };
