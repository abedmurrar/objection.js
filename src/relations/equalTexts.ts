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
// a space or a character that isn't ASCII.
const MayEqualAnother = /[^!-@[-~]/;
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

// The pairs of different text keys in `keys` that the database may take as equal.
function similarTexts(keys: (Key | null)[]): [string, string][] {
  const texts = keys.filter((key) => typeof key === 'string');
  const pairs: [string, string][] = [];

  if (!texts.some((text) => MayEqualAnother.test(text))) {
    return pairs;
  }

  const textsBySimplified = new Map<string, string[]>();

  for (const text of new Set(texts)) {
    const simplified = simplify(text);
    const similar = textsBySimplified.get(simplified);

    if (similar === undefined) {
      textsBySimplified.set(simplified, [text]);
    } else {
      similar.forEach((other) => pairs.push([other, text]));
      similar.push(text);
    }
  }

  return pairs;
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
    .replace(SpacesAtEnd, '');
}

// Asks the database which of `pairs` are equal in the columns of the key. Returns
// a function that gives all equal keys the same key.
async function readEqualTexts(
  builder: RelationQueryBuilder,
  { table, columns }: KeyColumns,
  pairs: [string, string][],
): Promise<(key: Key) => Key> {
  const questions = new Map<string, { column: string; a: string; b: string }>();
  // Of each pair, the questions whose answers must all be yes.
  const questionsOfPairs = pairs.map((pair) => {
    const [a, b] = pair.map((key) => (columns.length === 1 ? [key] : valuesOf(key)));
    const ids: string[] = [];

    columns.forEach((column, i) => {
      if (a[i] !== b[i]) {
        const id = JSON.stringify([i, a[i], b[i]]);
        ids.push(id);
        questions.set(id, { column, a: a[i], b: b[i] });
      }
    });

    return ids;
  });

  const equal = new Set<string>();
  const ids = [...questions.keys()];
  const knex = builder.knex();
  const { schema } = builder.internalOptions();

  for (let start = 0; start < ids.length; start += QUESTIONS_PER_QUERY) {
    const batch = ids.slice(start, start + QUESTIONS_PER_QUERY);
    const row = asArray(
      await knex.queryBuilder().select(
        batch.map((id, i) => {
          const { column, a, b } = questions.get(id)!;
          // A row has one of the values, so one has `a` if they are equal. MySQL
          // compares the values with each other in `column = a and column = b`,
          // by another collation than the one of the column. The limit makes it
          // read the stored value first.
          const stored = knex.queryBuilder().select(column).from(table).where(column, a).limit(1);

          if (schema) {
            stored.withSchema(schema);
          }

          const matching = knex
            .queryBuilder()
            .select(knex.raw('1'))
            .from(stored.as('stored'))
            .where(column, b);

          return knex.raw('case when exists ? then 1 else 0 end as ??', [matching, `equal${i}`]);
        }),
      ),
    )[0] as Record<string, unknown>;

    Object.values(row).forEach((isEqual, i) => {
      if (Number(isEqual) === 1) {
        equal.add(batch[i]);
      }
    });
  }

  const sameAs = new Map<Key, Key>();
  const keyOf = (key: Key): Key => {
    let result = key;

    while (sameAs.has(result)) {
      result = sameAs.get(result)!;
    }

    return result;
  };

  pairs.forEach(([a, b], i) => {
    if (questionsOfPairs[i].every((id) => equal.has(id)) && keyOf(a) !== keyOf(b)) {
      sameAs.set(keyOf(b), keyOf(a));
    }
  });

  return keyOf;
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
  const { schema } = builder.internalOptions();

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
