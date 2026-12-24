import { transaction, type TransactionConfig } from '../../../';
import { Person } from '../fixtures/person';
import { Animal } from '../fixtures/animal';
import { expectType } from '../_utils/expect';

// `attempts` in the config of the ways to run a callback in a transaction.
(async () => {
  const knex = Person.knex();
  const retry = { attempts: 3 } as const;

  expectType<number>()(await Person.transaction(async () => 1, retry));
  expectType<number>()(
    await Person.transaction(knex, async () => 1, { attempts: 3, isolationLevel: 'serializable' }),
  );
  expectType<string>()(await Person.fromJson({}).$transaction(async () => 'a', retry));
  expectType<number>()(
    await transaction(Person, Animal, async (BoundPerson, BoundAnimal) => 1, retry),
  );
  expectType<number>()(await transaction(knex, async () => 1, retry));

  const config: TransactionConfig = { attempts: 2, readOnly: true };
  expectType<number>()(await Person.transaction(async () => 1, config));

  // @ts-expect-error a number of attempts
  await Person.transaction(async () => 1, { attempts: '3' });
  // @ts-expect-error a transaction you commit yourself has no callback to run again
  await Person.startTransaction({ attempts: 2 });
  // @ts-expect-error the same
  await transaction.start(Person, { attempts: 2 });
  // @ts-expect-error a savepoint of a transaction can't run again on its own
  await (await Person.startTransaction()).transaction(async () => 1, { attempts: 2 });
})();
