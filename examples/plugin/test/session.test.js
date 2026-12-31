'use strict';

const assert = require('node:assert/strict');
const { after, before, beforeEach, describe, test } = require('node:test');
const Knex = require('knex');
const { Model } = require('objection');
const session = require('..');

// SQLite in memory: nothing to install or start. One connection, since each
// connection to ':memory:' is a database of its own.
const knex = Knex({
  client: 'sqlite3',
  useNullAsDefault: true,
  connection: { filename: ':memory:' },
  pool: { min: 1, max: 1 },
});

class Movie extends session()(Model) {
  static tableName = 'movies';

  static relationMappings = () => ({
    reviews: {
      relation: Model.HasManyRelation,
      modelClass: Review,
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  });
}

class Review extends session()(Model) {
  static tableName = 'reviews';
}

// sqlite3 stores a Date as milliseconds. MySQL, MariaDB and PostgreSQL
// drivers write it to a DATETIME or TIMESTAMP column.
function isRecent(value) {
  return Math.abs(Date.now() - new Date(value).getTime()) < 60_000;
}

before(async () => {
  Model.knex(knex);

  for (const table of ['movies', 'reviews']) {
    await knex.schema.createTable(table, (t) => {
      t.increments('id').primary();
      t.string('title');
      t.integer('movieId');
      t.integer('score');
      t.string('createdBy');
      t.timestamp('createdAt');
      t.string('modifiedBy');
      t.timestamp('modifiedAt');
    });
  }
});

beforeEach(async () => {
  await knex('movies').delete();
  await knex('reviews').delete();
});

after(() => knex.destroy());

describe('session()', () => {
  test('an insert with a session records who created the row, and when', async () => {
    const movie = await Movie.query().session({ userId: 'ada' }).insert({ title: 'Paper Boats' });

    assert.equal(movie.createdBy, 'ada');
    assert.ok(movie.createdAt instanceof Date);

    const row = await knex('movies').where('id', movie.id).first();
    assert.equal(row.createdBy, 'ada');
    assert.ok(isRecent(row.createdAt));
    assert.equal(row.modifiedBy, null);
  });

  test('the session wins over a createdBy that the client sent', async () => {
    const movie = await Movie.query()
      .session({ userId: 'ada' })
      .insert({ title: 'Paper Boats', createdBy: 'mallory' });

    assert.equal(movie.createdBy, 'ada');
    assert.equal((await knex('movies').first()).createdBy, 'ada');
  });

  test('without a session, the plugin writes nothing', async () => {
    await Movie.query().insert({ title: 'Paper Boats' });

    const row = await knex('movies').first();
    assert.equal(row.createdBy, null);
    assert.equal(row.createdAt, null);
  });

  test('a patch records who changed the row, and keeps who created it', async () => {
    const movie = await Movie.query().session({ userId: 'ada' }).insert({ title: 'Paper Boats' });

    const patched = await movie
      .$query()
      .session({ userId: 'ben' })
      .patchAndFetch({ title: 'Paper Boats (2021)' });

    assert.equal(patched.createdBy, 'ada');
    assert.equal(patched.modifiedBy, 'ben');
    assert.ok(isRecent(patched.modifiedAt));
  });

  test('a patch from a client cannot change who created the row', async () => {
    const movie = await Movie.query().session({ userId: 'ada' }).insert({ title: 'Paper Boats' });
    await Movie.query()
      .session({ userId: 'grace' })
      .findById(movie.id)
      .patch({ title: 'Paper Ships', createdBy: 'mallory', createdAt: new Date(0) });

    const row = await knex('movies').first();
    assert.equal(row.title, 'Paper Ships');
    assert.equal(row.createdBy, 'ada');
    assert.ok(isRecent(row.createdAt));
    assert.equal(row.modifiedBy, 'grace');
  });

  test('a patch of many rows records the session in each', async () => {
    await knex('movies').insert([{ title: 'A' }, { title: 'B' }]);

    const count = await Movie.query().session({ userId: 'cora' }).patch({ title: 'C' });

    assert.equal(count, 2);
    assert.deepEqual(
      (await knex('movies').orderBy('id')).map((row) => row.modifiedBy),
      ['cora', 'cora'],
    );
  });

  test('the related rows of a graph insert get the session too', async () => {
    await Movie.query()
      .session({ userId: 'ada' })
      .insertGraph({ title: 'Paper Boats', reviews: [{ score: 8 }, { score: 9 }] });

    assert.deepEqual(
      (await knex('reviews').orderBy('id')).map((row) => row.createdBy),
      ['ada', 'ada'],
    );
  });
});

describe('options', () => {
  test('false leaves a column out, and a string renames it', async () => {
    class Note extends session({ createdAt: false, createdBy: 'title' })(Model) {
      static tableName = 'movies';
    }

    const note = await Note.query().session({ userId: 'ada' }).insert({});

    assert.equal(note.title, 'ada');
    assert.equal(note.createdAt, undefined);
    assert.equal((await knex('movies').first()).createdAt, null);
  });

  test('an unknown option or a bad value is an error when the plugin is applied', () => {
    assert.throws(() => session({ createdOn: false }), /unknown option "createdOn"/);
    assert.throws(() => session({ createdAt: true }), /must be a column name or false/);
    assert.throws(() => session({ createdBy: '' }), /must be a column name or false/);
  });
});

describe('with other plugins', () => {
  // Another plugin that adds a query builder method, written the same way.
  function titled(ModelClass) {
    class TitledQueryBuilder extends ModelClass.QueryBuilder {
      titled(title) {
        return this.where('title', title);
      }
    }

    return class extends ModelClass {
      static QueryBuilder = TitledQueryBuilder;
    };
  }

  for (const [name, mixin] of [
    ['session() inside', (M) => titled(session()(M))],
    ['session() outside', (M) => session()(titled(M))],
  ]) {
    test(`both query builder methods stay, ${name}`, async () => {
      class Both extends mixin(Model) {
        static tableName = 'movies';
      }

      await Both.query().session({ userId: 'ada' }).insert({ title: 'Paper Boats' });
      const found = await Both.query().titled('Paper Boats').session({ userId: 'ben' }).first();

      assert.equal(found.createdBy, 'ada');
      // The class keeps the name it was given.
      assert.equal(Both.name, 'Both');
    });
  }
});
