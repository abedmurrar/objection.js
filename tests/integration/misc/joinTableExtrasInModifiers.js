const expect = require('expect.js');
const { Model } = require('../../../');

// A modifier of a many-to-many relation that picks the columns can pick the
// extra columns of the join table by name, in `withGraphFetched()` and
// `withGraphJoined()`. Without them, the related models have only the picked
// columns, as before.
module.exports = (session) => {
  describe('extra columns of a join table selected by a modifier', () => {
    const knex = session.knex;

    class Actor extends Model {
      static get tableName() {
        return 'jte_actors';
      }

      static get modifiers() {
        return {
          name: (query) => query.select('jte_actors.id', 'jte_actors.name'),
          nameAndRole: (query) => query.select('jte_actors.id', 'jte_actors.name', 'role'),
          nameAndQualifiedRole: (query) =>
            query.select('jte_actors.id', 'jte_actors.name', 'jte_casts.role'),
          renamed: (query) => query.select('jte_actors.id', 'jte_casts.billing as creditOrder'),
        };
      }
    }

    class Film extends Model {
      static get tableName() {
        return 'jte_films';
      }

      static get relationMappings() {
        return {
          actors: {
            relation: Model.ManyToManyRelation,
            modelClass: Actor,
            join: {
              from: 'jte_films.id',
              through: {
                from: 'jte_casts.filmId',
                to: 'jte_casts.actorId',
                extra: { role: 'role', creditOrder: 'billing' },
              },
              to: 'jte_actors.id',
            },
          },
        };
      }
    }

    before(async () => {
      for (const table of ['jte_casts', 'jte_actors', 'jte_films']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('jte_films', (table) => {
        table.integer('id').primary();
        table.string('title');
      });
      await knex.schema.createTable('jte_actors', (table) => {
        table.integer('id').primary();
        table.string('name');
        table.integer('age');
      });
      await knex.schema.createTable('jte_casts', (table) => {
        table.integer('filmId');
        table.integer('actorId');
        table.string('role');
        table.integer('billing');
      });

      await knex('jte_films').insert([{ id: 1, title: 'Film' }]);
      await knex('jte_actors').insert([
        { id: 1, name: 'Ada', age: 30 },
        { id: 2, name: "Bo'; drop table jte_films; --", age: 40 },
      ]);
      await knex('jte_casts').insert([
        { filmId: 1, actorId: 1, role: 'Lead', billing: 1 },
        { filmId: 1, actorId: 2, role: 'Friend', billing: 2 },
      ]);
    });

    after(async () => {
      for (const table of ['jte_casts', 'jte_actors', 'jte_films']) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    for (const method of ['withGraphFetched', 'withGraphJoined']) {
      const load = (modifier) =>
        Film.query(knex)
          .findById(1)
          [method](`actors(${modifier})`)
          .then((film) => film.actors.map((actor) => actor.toJSON()).sort((a, b) => a.id - b.id));

      describe(method, () => {
        it('a modifier that picks columns should get only them', async () => {
          expect(await load('name')).to.eql([
            { id: 1, name: 'Ada' },
            { id: 2, name: "Bo'; drop table jte_films; --" },
          ]);
        });

        it('a modifier should select an extra column by its name', async () => {
          expect(await load('nameAndRole')).to.eql([
            { id: 1, name: 'Ada', role: 'Lead' },
            { id: 2, name: "Bo'; drop table jte_films; --", role: 'Friend' },
          ]);
        });

        it('a modifier should select an extra column with the join table', async () => {
          expect(await load('nameAndQualifiedRole')).to.eql([
            { id: 1, name: 'Ada', role: 'Lead' },
            { id: 2, name: "Bo'; drop table jte_films; --", role: 'Friend' },
          ]);
        });

        it('a modifier should select a renamed extra column under its property', async () => {
          expect(await load('renamed')).to.eql([
            { id: 1, creditOrder: 1 },
            { id: 2, creditOrder: 2 },
          ]);
        });

        it('without a modifier, the models should have every column and extra', async () => {
          expect(await load('')).to.eql([
            { id: 1, name: 'Ada', age: 30, role: 'Lead', creditOrder: 1 },
            {
              id: 2,
              name: "Bo'; drop table jte_films; --",
              age: 40,
              role: 'Friend',
              creditOrder: 2,
            },
          ]);
        });
      });
    }
  });
};
