import { transaction, type Transaction, type TransactionWithHooks } from '../../../';
import { Person } from '../fixtures/person';
import type { Knex } from 'knex';

const sendWelcomeEmail = async (_person: Person) => {};
const deleteUploadedFile = (_path: string) => {};

(async () => {
  const person = await Person.transaction(async (trx) => {
    const person = await Person.query(trx).insert({ firstName: 'Jennifer' });

    trx.afterCommit(() => sendWelcomeEmail(person));
    trx.afterRollback(() => deleteUploadedFile('/uploads/jennifer.png'));

    // Nested transactions run in a savepoint and have the methods too.
    await trx.transaction(async (inner) => {
      inner.afterCommit(() => {});
    });

    const inner: TransactionWithHooks = await trx.transaction();
    inner.afterRollback(() => {});
    await inner.commit();

    await trx.savepoint(async (savepoint: TransactionWithHooks) => {
      savepoint.afterCommit(() => {});
    });

    return person;
  });

  const p: Person = person;

  await transaction(Person.knex(), async (trx) => {
    trx.afterCommit(() => {});
  });

  await transaction(Person, async (BoundPerson, trx) => {
    trx!.afterCommit(() => {});
  });

  await person.$transaction(async (trx) => {
    trx.afterRollback(async () => {});
  });

  const trx = await Person.startTransaction();
  trx.afterCommit(() => {});
  await trx.commit();

  const trx2 = await transaction.start(Person.knex());
  trx2.afterRollback(() => {});
  await trx2.rollback();

  // An objection transaction is still a knex transaction.
  const asKnex: Knex.Transaction = trx;
  const asObjection: Transaction = trx;

  // For code that may or may not run in a transaction, and for transactions
  // of knex itself.
  async function createPerson(trxOrKnex?: Transaction | Knex) {
    const person = await Person.query(trxOrKnex).insert({ firstName: 'Jennifer' });
    const done: Promise<void> = transaction.afterCommit(trxOrKnex, () => sendWelcomeEmail(person));
    await done;
    await transaction.afterRollback(trxOrKnex, () => {});
    return person;
  }

  await createPerson();
  await createPerson(Person.knex());
  await createPerson(await Person.knex().transaction());

  // A knex transaction doesn't have the methods.
  const knexTrx = await Person.knex().transaction();
  // @ts-expect-error
  knexTrx.afterCommit(() => {});

  // @ts-expect-error
  trx.afterCommit('not a function');
})();
