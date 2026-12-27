import { transaction } from '../../../';
import { Person } from '../fixtures/person';
import { Animal } from '../fixtures/animal';
import { expectType } from '../_utils/expect';

// `signal` in the config of the ways to run a callback in a transaction.
(async () => {
  const knex = Person.knex();
  const limit = { signal: AbortSignal.timeout(5000) };

  expectType<number>()(await Person.transaction(async () => 1, limit));
  expectType<number>()(await Person.transaction(knex, async () => 1, { ...limit, attempts: 3 }));
  expectType<string>()(await Person.fromJson({}).$transaction(async () => 'a', limit));
  expectType<number>()(
    await transaction(Person, Animal, async (BoundPerson, BoundAnimal) => 1, limit),
  );
  expectType<number>()(await transaction(knex, async () => 1, limit));

  // @ts-expect-error a signal, not its controller
  await Person.transaction(async () => 1, { signal: new AbortController() });
  // @ts-expect-error a transaction you commit yourself has no callback
  await Person.startTransaction(limit);
  // @ts-expect-error the same
  await transaction.start(Person, limit);
})();
