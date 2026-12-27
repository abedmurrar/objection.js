import { transaction } from '../../../';
import { Person } from '../fixtures/person';

// `await using` ends a transaction without a callback, and a stream.
(async () => {
  await using trx = await Person.startTransaction();
  await using nested = await trx.transaction();
  await using started = await transaction.start(Person);
  await using people = Person.query(nested).stream();

  await started.rollback();
  await people.next();

  await Person.transaction(async (own) => {
    // @ts-expect-error the transaction of a callback ends with the callback
    await using it = own;
  });
})();
