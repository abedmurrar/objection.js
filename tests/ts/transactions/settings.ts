import { transaction, type StartTransactionConfig } from '../../../';
import { Person } from '../fixtures/person';
import { expectType } from '../_utils/expect';

// `settings` in the config of a transaction, on PostgreSQL.
(async () => {
  const knex = Person.knex();
  const settings = { 'app.tenant_id': 7, statement_timeout: '5s', 'app.admin': false };

  expectType<number>()(await Person.transaction(async () => 1, { settings }));
  expectType<number>()(await transaction(knex, async () => 1, { settings, attempts: 3 }));

  const config: StartTransactionConfig = { settings, isolationLevel: 'serializable' };
  const trx = await Person.startTransaction(config);
  await trx.commit();
  await transaction.start(knex, { settings });

  // @ts-expect-error a setting is a string, a number or a boolean
  await Person.transaction(async () => 1, { settings: { 'app.ids': [1, 2] } });
  // @ts-expect-error a transaction you commit yourself still has no attempts
  await Person.startTransaction({ settings, attempts: 2 });
})();
