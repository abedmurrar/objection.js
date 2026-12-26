import { transaction, type StartTransactionConfig } from '../../../';
import { Person } from '../fixtures/person';
import { expectType } from '../_utils/expect';

// `immediate` in the config of a transaction, on SQLite.
(async () => {
  const knex = Person.knex();

  expectType<number>()(await Person.transaction(async () => 1, { immediate: true }));
  expectType<number>()(await transaction(knex, async () => 1, { immediate: true, attempts: 3 }));

  const config: StartTransactionConfig = { immediate: false };
  const trx = await Person.startTransaction(config);
  await trx.commit();
  await transaction.start(knex, { immediate: true });

  // @ts-expect-error immediate is true or false
  await Person.transaction(async () => 1, { immediate: 'yes' });
})();
