// Typings that objection.js 3.1.5 got wrong, from its issues and the 2026-11
// triage. Each block compiles only with the typings fixed.
import { Model, QueryBuilder, raw } from '../../';
import { Person } from './fixtures/person';
import { expectType } from './_utils/expect';

async () => {
  // bigint values in where clauses, as the pg and mysql2 drivers return them.
  await Person.query().where('id', 1n);
  await Person.query().where('id', '>', 1n);
  await Person.query().whereIn('id', [1n, 2n]);
  await Person.query().findById(1n);

  // Methods that exist at runtime.
  const builder = Person.query();
  expectType<string>()(builder.tableRef());
  expectType<string>()(builder.tableName());
  expectType<typeof builder>()(builder.emptyInstance());

  // with() with the column names of the CTE.
  await Person.query()
    .with('adults', ['id', 'age'], Person.query().select('id', 'age'))
    .from('adults');

  // returning() with a readonly array, and with knex's options.
  const columns = ['id', 'age'] as const;
  await Person.query().insert({ lastName: 'a' }).returning(columns);
  await Person.query()
    .insert({ lastName: 'a' })
    .returning('*', { includeTriggerModifications: true });

  // The object form of join().
  await Person.query().join('animals', { 'animals.ownerId': 'persons.id' });

  // limit() with knex's options.
  await Person.query().limit(10, { skipBinding: true });

  // fetchStrategy of upsertGraph().
  await Person.query().upsertGraph({ id: 1, lastName: 'a' }, { fetchStrategy: 'OnlyNeeded' });

  // A query builder made from a model class.
  const qb = new QueryBuilder<Person>(Person);
  expectType<QueryBuilder<Person>>()(qb);

  // A raw value where a column is expected still works.
  await Person.query().where(raw('lower(??)', ['lastName']), 'a');
};

// A model without a primary key.
class LogEntry extends Model {
  // Annotated, as `null` widens to `any` without strictNullChecks.
  static idColumn: null = null;
  static tableName = 'logEntries';
}

// Readonly static properties.
class Tagged extends Model {
  static readonly idColumn = ['a', 'b'] as const;
  static readonly jsonAttributes = ['data'] as const;
  static tableName = 'tagged';
}

// Static methods of an abstract base class return the subclass.
abstract class BaseModel extends Model {
  createdAt?: string;

  static findRecent<M extends BaseModel>(this: typeof BaseModel & (abstract new () => M)) {
    return this.query().orderBy('createdAt', 'desc');
  }

  static async latest() {
    return this.query().orderBy('createdAt', 'desc').first();
  }
}

class Item extends BaseModel {
  static tableName = 'items';
  name!: string;
}

async () => {
  expectType<Item[]>()(await Item.query());
  expectType<Item>()(Item.fromJson({ name: 'a' }));
  await BaseModel.query();
  await BaseModel.latest();
  await LogEntry.query().insert({});
  await Tagged.query();
};
