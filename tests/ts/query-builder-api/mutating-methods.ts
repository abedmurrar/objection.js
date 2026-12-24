import { raw, ref } from '../../../';
import { Movie } from '../fixtures/movie';
import { Person } from '../fixtures/person';
import { type Equal, type Expect, expectType } from '../_utils/expect';

(async () => {
  await Person.query().insert({ firstName: 'Jennifer', lastName: 'Lawrence' });

  await Movie.relatedQuery('actors')
    .for(1)
    .insert([
      { firstName: 'Jennifer', lastName: 'Lawrence' },
      { firstName: 'Bradley', lastName: 'Cooper' },
    ]);

  await Person.query().insert({
    age: Person.query().avg('age'),
    firstName: raw("'Jenni' || 'fer'"),
  });

  await Person.query()
    .insert({
      age: Person.query().avg('age'),
      firstName: raw("'Jenni' || 'fer'"),
    })
    .returning('*');

  await Movie.relatedQuery('actors').for(1).insert({
    firstName: 'Jennifer',
    lastName: 'Lawrence',
    someExtra: "I'll be written to the join table",
  });

  await Person.query().insertAndFetch({ firstName: 'Jennifer', lastName: 'Lawrence' });

  await Movie.relatedQuery('actors')
    .for(1)
    .insertAndFetch([
      { firstName: 'Jennifer', lastName: 'Lawrence' },
      { firstName: 'Bradley', lastName: 'Cooper' },
    ]);

  await Person.query().insertAndFetch({
    age: Person.query().avg('age'),
    firstName: raw("'Jenni' || 'fer'"),
  });

  await Movie.relatedQuery('actors').for(1).insertAndFetch({
    firstName: 'Jennifer',
    lastName: 'Lawrence',
    someExtra: "I'll be written to the join table",
  });

  await Person.query().insertGraphAndFetch({ firstName: 'Jennifer', lastName: 'Lawrence' });

  await Person.query().patch({ age: 24 }).findById(1);

  await Person.query().patch({ age: 20 }).where('age', '<', 50);

  await Person.query()
    .patch({ age: raw('age + 1') })
    .where('age', '<', 50);

  await Person.query().patch({
    age: Person.query().avg('age'),
    firstName: raw("'Jenni' || 'fer'"),
    oldLastName: ref('lastName'),
    // Unable to support with TypeScript as of Sep 26, 2019 and typescript 3.5.3
    // 'detailsJsonColumn:address.street': 'Elm street'
  });

  await Person.query().patchAndFetchById(134, { age: 24 });

  expectType<number>()(
    await Person.query().patchMany([
      { id: 1, age: 24 },
      { id: 2, firstName: 'Jennifer', age: raw('age + 1') },
    ]),
  );
  expectType<number>()(
    await Person.query().updateMany([{ id: 1, firstName: 'Jennifer', lastName: 'Lawrence' }], {
      batchSize: 100,
    }),
  );
  expectType<number>()(
    await Person.query().patchMany([
      { id: 1, 'detailsJsonColumn:address.street': 'Elm street' },
      { id: 2, 'detailsJsonColumn:address.street': 'Oak street' },
    ]),
  );
  await Person.query().where('age', '>', 20).patchMany([]);
  // @ts-expect-error: not a property of Person
  await Person.query().patchMany([{ id: 1, notAColumn: 1 }]);
  // @ts-expect-error: the rows are an array
  await Person.query().patchMany({ id: 1, age: 24 });
  // @ts-expect-error: batchSize is a number
  await Person.query().patchMany([{ id: 1, age: 24 }], { batchSize: '100' });

  // The rows of a query, in one statement.
  expectType<number>()(
    await Person.query().insertSelect(
      ['firstName', 'lastName'],
      Person.query()
        .select('firstName', raw('upper(??)', ['lastName']))
        .where('age', '>', 20),
    ),
  );
  expectType<number>()(
    await Person.query().insertSelect(['firstName'], raw('select ? as ??', ['Ada', 'firstName'])),
  );
  expectType<number>()(
    await Person.query()
      .insertSelect(['firstName'], Person.knex().select('firstName').from('persons'))
      .throwIfNotFound(),
  );
  // @ts-expect-error: the columns are an array
  await Person.query().insertSelect('firstName', Person.query().select('firstName'));
  // @ts-expect-error: a query, not rows
  await Person.query().insertSelect(['firstName'], [{ firstName: 'Ada' }]);

  let jennifer = await Person.query().findOne({ firstName: 'Jennifer' });
  let updatedJennifer = await jennifer!.$query().patchAndFetch({ age: 24 });

  await Person.query()
    .update({ firstName: 'Jennifer', lastName: 'Lawrence', age: 24 })
    .where('id', 134);

  await Person.query().update({
    firstName: raw("'Jenni' || 'fer'"),
    lastName: 'Lawrence',
    age: Person.query().avg('age'),
    oldLastName: ref('lastName'), // same as knex.raw('??', ['lastName'])
  });

  await Person.query().update({
    lastName: ref('someJsonColumn:mother.lastName').castText(),
    // Unable to support with TypeScript as of Sep 26, 2019 and typescript 3.5.3
    // 'detailsJsonColumn:address.street': 'Elm street'
  });

  await Person.query().updateAndFetchById(134, {
    firstName: 'Christine',
  });

  jennifer = await Person.query().findOne({ firstName: 'Jennifer' });
  updatedJennifer = await jennifer!.$query().updateAndFetch({ age: 24 });

  await Person.query().delete().where('age', '>', 100);

  await Person.query()
    .delete()
    .whereIn(
      'id',
      Person.query().select('persons.id').joinRelated('pets').where('pets.name', 'Fluffy'),
    );

  await Person.query()
    .delete()
    .whereExists(Person.relatedQuery('pets').where('pets.name', 'Fluffy'));

  let person = await Person.query().findById(1);

  await person!.$relatedQuery('pets').delete().whereNotIn('species', ['cat', 'dog']);

  await person!.$relatedQuery('pets').delete();

  await Person.query().deleteById(1);
  await Person.query().deleteById([10, '20', 46]);

  let actor = await Person.query().findById(100);
  const movie = await Movie.query().findById(200);
  await actor!.$relatedQuery('movies').relate(movie!);

  await Person.relatedQuery('movies').for(100).relate(200);

  await Person.relatedQuery('movies')
    .for(Person.query().where('firstName', 'Arnold').limit(1))
    .relate([100, 200, 300, 400]);

  await Person.relatedQuery('movies').for(123).relate(50);

  await Person.relatedQuery('movies').for(123).relate([50, 60, 70]);

  await Person.relatedQuery('movies').for(123).relate({ foo: 50, bar: 20, baz: 10 });

  await Movie.relatedQuery('actors').for(1).relate({
    id: 50,
    someExtra: "I'll be written to the join table",
  });

  actor = await Person.query().findById(100);
  await actor!.$relatedQuery('movies').unrelate().where('name', 'like', 'Terminator%');

  await Person.relatedQuery('movies').for(100).unrelate().where('name', 'like', 'Terminator%');

  const arnold = Person.query().findOne({
    firstName: 'Arnold',
    lastName: 'Schwarzenegger',
  });

  await Person.relatedQuery('movies').for(arnold).unrelate().where('name', 'like', 'Terminator%');

  person = await Person.query().findById(123);

  const numUnrelatedRows = await person!.$relatedQuery('movies').unrelate().where('id', 50);

  await Person.query().increment('age', 1);
  await Person.query().decrement('age', 1);
  await Person.query().increment('age');
  await Person.query().decrement('age');
  await Person.query().increment({ age: 1, numPets: 2 });
  await Person.query().decrement({ age: 1 });
  // @ts-expect-error the amounts of the object are numbers
  await Person.query().increment({ age: 'one' });

  // The columns to return can come second, as in knex, with the type of
  // `returning()`.
  const inserted = await Person.query().insert({ firstName: 'Jennifer' }, '*');
  const insertedReturning = await Person.query().insert({ firstName: 'Jennifer' }).returning('*');
  type _inserted = Expect<Equal<typeof inserted, typeof insertedReturning>>;
  const insertedMany = await Person.query().insert(
    [{ firstName: 'Jennifer' }],
    ['id', 'firstName'],
  );
  const insertedManyReturning = await Person.query()
    .insert([{ firstName: 'Jennifer' }])
    .returning(['id', 'firstName']);
  type _insertedMany = Expect<Equal<typeof insertedMany, typeof insertedManyReturning>>;
  const patched = await Person.query().patch({ age: 30 }, '*').where('id', 1);
  const patchedReturning = await Person.query().patch({ age: 30 }).returning('*').where('id', 1);
  type _patched = Expect<Equal<typeof patched, typeof patchedReturning>>;
  const updated = await Person.query().update({ lastName: 'Lawrence', age: 30 }, ['id'], {
    includeTriggerModifications: true,
  });
  const updatedReturning = await Person.query()
    .update({ lastName: 'Lawrence', age: 30 })
    .returning(['id'], { includeTriggerModifications: true });
  type _updated = Expect<Equal<typeof updated, typeof updatedReturning>>;
  expectType<number>()(await Person.query().patch({ age: 30 }));
  // @ts-expect-error the columns to return are names or raw()
  await Person.query().patch({ age: 30 }, 30);

  await Person.query().truncate();
})();
