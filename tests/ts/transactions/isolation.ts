import { transaction, type TransactionWithHooks } from '../../../';
import { Person } from '../fixtures/person';
import { Animal } from '../fixtures/animal';
import { expectType } from '../_utils/expect';

// The config of knex's `transaction()` comes after the callback, or alone in
// the ways to start a transaction without one.
(async () => {
  const knex = Person.knex();
  const serializable = { isolationLevel: 'serializable' } as const;

  expectType<number>()(await Person.transaction(async () => 1, serializable));
  expectType<number>()(await Person.transaction(knex, async () => 1, { readOnly: true }));
  expectType<string>()(await Person.fromJson({}).$transaction(async () => 'a', serializable));
  expectType<number>()(
    await transaction(Person, Animal, async (BoundPerson, BoundAnimal) => 1, serializable),
  );
  expectType<number>()(await transaction(knex, async () => 1, serializable));

  expectType<TransactionWithHooks>()(await Person.startTransaction(serializable));
  expectType<TransactionWithHooks>()(await Person.startTransaction(knex, { readOnly: true }));
  expectType<TransactionWithHooks>()(await transaction.start(Person, serializable));

  // @ts-expect-error knex's levels only
  await Person.transaction(async () => 1, { isolationLevel: 'bogus' });
})();
