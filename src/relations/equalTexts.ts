import type { Knex } from 'knex';
import { PROP_KEY_PREFIX, valuesKey } from '../model/modelValues';
import { asArray, chunk, isObject } from '../utils/objectUtils';
import type { RelationQueryBuilder } from './Relation';

// A database can take two texts as equal that aren't the same: the default
// collations of MySQL and MariaDB ignore the case and accents, and some ignore
// spaces at the end. So a row with the foreign key `us` refers to the row `US`,
// also with a foreign key constraint. A Map of keys doesn't find such a row.
//
// What is equal depends on the column, so the database is asked, and only when
// there are two keys that could be equal.

// The key of one or more values, see `valueKey()` and `propKey()`.
type Key = string | number;

interface KeyColumns {
  table: string;
  columns: string[];
}

// Two different texts can only be equal if one of them has an upper case letter,
// a space or a character that isn't ASCII, or is a UUID without its dashes, which
// the `uuid` type of PostgreSQL and MariaDB takes.
const MayEqualAnother = /[^!-@[-~]|(?:^|[_,])[0-9a-f]{32}(?:,|$)/;
const UuidWithDashes =
  /([0-9A-F]{8})-([0-9A-F]{4})-([0-9A-F]{4})-([0-9A-F]{4})-([0-9A-F]{12})(?=,|$)/g;
const Marks = /\p{M}+/gu;
// Only from the first of the spaces: a search from each of them takes seconds for the
// 100 KB that a request can have.
const SpacesAtEnd = /(?<! ) +(?=,|$)/g;
// Letters that some collations take as others, and that `normalize()` keeps.
const Letters: Record<string, string> = { Æ: 'AE', Œ: 'OE', Ø: 'O', Đ: 'D', Ł: 'L' };
const QUESTIONS_PER_QUERY = 200;
const DateText = /^\d{4}-\d\d?-\d\d?/;
const DatesInKey = /\d{4}-\d\d?-\d\d?[^,]*/g;
const Time = /\d\d:\d\d/;
const TimeZoneAtEnd = /(?:Z|[+-]\d\d(?::?\d\d)?)$/i;

// The groups of different text keys in `keys` that the database may take as equal.
function similarTexts(keys: (Key | null)[]): string[][] {
  const texts = keys.filter((key) => typeof key === 'string');

  if (!texts.some((text) => MayEqualAnother.test(text))) {
    return [];
  }

  const textsBySimplified = new Map<string, string[]>();

  for (const text of new Set(texts)) {
    const simplified = simplify(text);
    const similar = textsBySimplified.get(simplified);

    if (similar === undefined) {
      textsBySimplified.set(simplified, [text]);
    } else {
      similar.push(text);
    }
  }

  return [...textsBySimplified.values()].filter((similar) => similar.length > 1);
}

// Whether two values of a key are different for every database. Texts that differ
// in case, accents or the dashes of a UUID can be equal, and so can two forms of a
// number or of a date.
function areDifferentKeys(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined || b === null || b === undefined || a == b) {
    return false;
  }

  if (isObject(a) || isObject(b) || isDateText(a) || isDateText(b)) {
    return false;
  }

  return (
    Number(a) !== Number(b) &&
    simplify(String(a)).replace(/[-{}]/g, '') !== simplify(String(b)).replace(/[-{}]/g, '')
  );
}

// Texts that a collation can take as equal are the same text here. Others can be
// too: the database has the last word.
function simplify(text: string): string {
  return text
    .normalize('NFKD')
    .replace(Marks, '')
    .toUpperCase()
    .replace(/[ÆŒØĐŁ]/g, (letter) => Letters[letter])
    .replace(SpacesAtEnd, '')
    .replace(UuidWithDashes, '$1$2$3$4$5');
}

// Asks the database which keys of `groups`, those of `similarTexts()`, are equal in the
// columns of the key. Returns a function that gives all equal keys the same key.
//
// Equal texts find the same row, so each text is a question of its own: how is it stored?
// Comparing them with each other would take a million questions for the 1,500 ways to
// write one id that a request can have.
async function readEqualTexts(
  builder: RelationQueryBuilder,
  { table, columns }: KeyColumns,
  groups: string[][],
): Promise<(key: Key) => Key> {
  const valuesOfKeys = new Map(
    groups.flat().map((key) => [key, columns.length === 1 ? [key] : valuesOf(key)]),
  );
  const storedTexts: Map<unknown, Key>[] = [];

  for (const [i, column] of columns.entries()) {
    const texts = new Set<string>();

    for (const group of groups) {
      const values = new Set(group.map((key) => valuesOfKeys.get(key)![i]));

      if (values.size > 1) {
        values.forEach((value) => texts.add(value));
      }
    }

    const ids = [...texts].map((text) => [text]);
    const keys = await readStoredKeys(builder, { table, columns: [column] }, ids);
    storedTexts.push(new Map([...keys].map(([[text], key]) => [text, key])));
  }

  const sameAs = new Map<Key, Key>();

  for (const group of groups) {
    const firstKeys = new Map<string, string>();

    for (const key of group) {
      // A text without a row is only equal to itself.
      const stored = JSON.stringify(
        valuesOfKeys.get(key)!.map((text, i) => storedTexts[i].get(text) ?? [text]),
      );
      const first = firstKeys.get(stored);

      if (first === undefined) {
        firstKeys.set(stored, key);
      } else {
        sameAs.set(key, first);
      }
    }
  }

  return (key) => sameAs.get(key) ?? key;
}

// The keys that the columns have where the database finds `ids` in them, as the
// driver returns them: that of a `Date` for `'2026-01-02'`. An id without a row
// has none.
async function readStoredKeys(
  builder: RelationQueryBuilder,
  { table, columns }: KeyColumns,
  ids: unknown[][],
): Promise<Map<unknown[], Key>> {
  const keys = new Map<unknown[], Key>();
  const knex = builder.knex();
  const { schema } = builder.$$fields.context.options;

  for (const batch of chunk(ids, QUESTIONS_PER_QUERY)) {
    const selects = batch.flatMap((id, i) =>
      columns.map((column, j) => {
        const query = knex.queryBuilder().select(column).from(table).limit(1);

        columns.forEach((idColumn, k) => query.where(idColumn, id[k] as Knex.Value));

        if (schema) {
          query.withSchema(schema);
        }

        return query.as(`id${i}x${j}`);
      }),
    );
    const [row] = asArray(await knex.queryBuilder().select(selects)) as Record<string, unknown>[];

    chunk(Object.values(row), columns.length).forEach((id, i) => {
      if (!id.includes(null)) {
        keys.set(batch[i], valuesKey(id));
      }
    });
  }

  return keys;
}

function isDateText(value: unknown): value is string {
  return typeof value === 'string' && DateText.test(value) && !Number.isNaN(Date.parse(value));
}

// Whether `value` is a text of a date with a time zone, like the JSON of a `Date`.
// It's the same moment everywhere, and a database can take it as another one:
// PostgreSQL ignores the time zone for a `date` column, and the text of midnight
// at +02:00 is on the day before.
function isMoment(value: unknown): value is string {
  if (!isDateText(value)) {
    return false;
  }

  const time = value.search(Time);
  return time !== -1 && TimeZoneAtEnd.test(value.slice(time + '00:00'.length));
}

// How the dates in the text or key are written: '0000-00-00 00:00:00' for
// `'2026-01-02 03:04:05'`, and an empty text without a date. Equal dates of one
// form are the same text.
function dateFormOf(text: string): string {
  const dates = text.match(DatesInKey);
  return dates === null ? '' : dates.join().replace(/\d/g, '0');
}

// The values of a composite key, as texts. `compositePropToStr()` wrote them.
function valuesOf(key: string): string[] {
  const values = [''];

  for (let i = PROP_KEY_PREFIX.length; i < key.length; ++i) {
    if (key[i] === ',') {
      values.push('');
    } else {
      values[values.length - 1] += key[i] === '\\' ? key[++i] : key[i];
    }
  }

  return values;
}

export {
  areDifferentKeys,
  dateFormOf,
  isDateText,
  isMoment,
  readEqualTexts,
  readStoredKeys,
  similarTexts,
  simplify,
};
export type { Key, KeyColumns };
