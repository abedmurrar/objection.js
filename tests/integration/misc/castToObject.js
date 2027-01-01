const vm = require('node:vm');
const expect = require('expect.js');
const { Model } = require('../../../');

const mapKeys = (obj, map) =>
  Object.fromEntries(Object.entries(obj).map(([key, value]) => [map(key), value]));

// `castTo(Object)` returns the rows of a query as they are, without making models.
module.exports = (session) => {
  const { knex } = session;

  class Person extends Model {
    static tableName = 'castPeople';
  }

  class Movie extends Model {
    static tableName = 'castMovies';
    static relationMappings = {
      director: {
        relation: Model.BelongsToOneRelation,
        modelClass: Person,
        join: { from: 'castMovies.directorId', to: 'castPeople.id' },
      },
      sequels: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: { from: 'castMovies.id', to: 'castMovies.sequelOf' },
      },
      actors: {
        relation: Model.ManyToManyRelation,
        modelClass: Person,
        join: {
          from: 'castMovies.id',
          through: { from: 'castRoles.movieId', to: 'castRoles.personId' },
          to: 'castPeople.id',
        },
      },
    };
  }

  // Its properties have other names than its columns.
  class MappedMovie extends Movie {
    static columnNameMappers = {
      parse: (row) => mapKeys(row, (key) => `${key}Mapped`),
      format: (json) => mapKeys(json, (key) => key.replace(/Mapped$/, '')),
    };
    static relationMappings = {
      ...Movie.relationMappings,
      sequels: { ...Movie.relationMappings.sequels, modelClass: MappedMovie },
    };
  }

  const TABLES = ['castRoles', 'castMovies', 'castPeople'];

  async function dropTables() {
    for (const table of TABLES) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  const isRow = (row) => !(row instanceof Model);
  const names = (rows) => rows.map((row) => row.name);

  describe('castTo(Object)', () => {
    before(async () => {
      await dropTables();
      await knex.schema
        .createTable('castPeople', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('castMovies', (table) => {
          table.integer('id').primary();
          table.string('name');
          table.integer('directorId');
          table.integer('sequelOf');
        })
        .createTable('castRoles', (table) => {
          table.integer('movieId');
          table.integer('personId');
        });

      await Person.query(knex).insertGraph([
        { id: 1, name: 'Ann' },
        { id: 2, name: 'Bo' },
      ]);
      await Movie.query(knex).insertGraph([
        { id: 1, name: 'One', directorId: 1, sequelOf: null },
        { id: 2, name: 'Two', directorId: 1, sequelOf: 1 },
        { id: 3, name: 'Three', directorId: 2, sequelOf: 1 },
      ]);
      await knex('castRoles').insert({ movieId: 1, personId: 1 });
      await knex('castRoles').insert({ movieId: 1, personId: 2 });
    });

    after(dropTables);

    it('should return the rows of a query', async () => {
      const rows = await Movie.query(knex).orderBy('id').castTo(Object);
      const [one] = await Movie.query(knex).where('id', 1).castTo(Object);
      const first = await Movie.query(knex).findById(1).castTo(Object);

      expect(rows.every(isRow)).to.equal(true);
      expect(names(rows)).to.eql(['One', 'Two', 'Three']);

      for (const row of [one, first]) {
        expect(isRow(row)).to.equal(true);
        expect({ ...row }).to.eql({ id: 1, name: 'One', directorId: 1, sequelOf: null });
      }
    });

    for (const [relation, expected] of [
      ['director', ['Ann']],
      ['sequels', ['Two', 'Three']],
      ['actors', ['Ann', 'Bo']],
    ]) {
      it(`should return the related rows of ${relation}`, async () => {
        const movie = await Movie.query(knex).findById(1);

        for (const query of [
          movie.$relatedQuery(relation, knex),
          Movie.relatedQuery(relation, knex).for(1),
          Movie.relatedQuery(relation, knex).for([movie]),
        ]) {
          const rows = [await query.orderBy('id').castTo(Object)].flat();

          expect(rows.every(isRow)).to.equal(true);
          expect(names(rows)).to.eql(expected);
        }
      });

      it(`should return the rows of ${relation} in a graph`, async () => {
        const movie = await Movie.query(knex)
          .findById(1)
          .withGraphFetched(`${relation}(asRows)`)
          .modifiers({ asRows: (query) => query.orderBy('id').castTo(Object) });
        const rows = [movie[relation]].flat();

        expect(rows.every(isRow)).to.equal(true);
        expect(names(rows)).to.eql(expected);
      });
    }

    it('should omit the join columns that only the graph needs', async () => {
      const movie = await Movie.query(knex)
        .findById(1)
        .withGraphFetched('[director(onlyName), sequels(onlyName), actors(onlyName)]')
        .modifiers({ onlyName: (query) => query.select('name').orderBy('name').castTo(Object) });

      expect({ ...movie.director }).to.eql({ name: 'Ann' });
      expect(movie.sequels.map((row) => ({ ...row }))).to.eql([{ name: 'Three' }, { name: 'Two' }]);
      expect(movie.actors.map((row) => ({ ...row }))).to.eql([{ name: 'Ann' }, { name: 'Bo' }]);
    });

    it('should load relations for rows', async () => {
      const rows = await Movie.query(knex)
        .select('name')
        .orderBy('castMovies.id')
        .withGraphFetched('[director, sequels(asRows).director, actors]')
        .modifiers({ asRows: (query) => query.orderBy('id').castTo(Object) })
        .castTo(Object);
      const [one, two] = rows;

      expect(rows.every(isRow)).to.equal(true);
      expect(Object.keys(one).sort()).to.eql(['actors', 'director', 'name', 'sequels']);
      expect(one.director.name).to.equal('Ann');
      expect(names(one.actors).sort()).to.eql(['Ann', 'Bo']);
      expect(names(one.sequels)).to.eql(['Two', 'Three']);
      expect(one.sequels.every(isRow)).to.equal(true);
      expect(one.sequels.map((row) => row.director.name)).to.eql(['Ann', 'Bo']);
      expect(two.director.name).to.equal('Ann');
      expect(two.sequels).to.eql([]);
      expect(two.actors).to.eql([]);
    });

    it('should return pages of rows', async () => {
      for (const modelClass of [Movie, MappedMovie]) {
        const query = () =>
          modelClass.query(knex).orderBy('directorId', 'desc').castTo(Object).select('*');
        const first = await query().cursorPage(2);
        const second = await query().cursorPage(2, first.next);

        // The ids go in the direction of the sort column.
        expect(names(first.results)).to.eql(['Three', 'Two']);
        expect(names(second.results)).to.eql(['One']);
        expect(second.next).to.equal(null);
        expect([...first.results, ...second.results].every(isRow)).to.equal(true);
        expect(Object.keys(second.results[0]).sort()).to.eql([
          'directorId',
          'id',
          'name',
          'sequelOf',
        ]);
      }
    });

    it('should reject relations by a property that the rows have by another name', async () => {
      const asRows = (query) => query.castTo(Object);
      const errorOf = (query) =>
        query.then(
          () => null,
          (error) => error,
        );

      const owners = await errorOf(
        MappedMovie.query(knex).withGraphFetched('director').castTo(Object),
      );
      const related = await errorOf(
        MappedMovie.query(knex)
          .findById(1)
          .withGraphFetched('sequels(asRows)')
          .modifiers({ asRows }),
      );

      expect(owners.message).to.contain('missing the join property "castMovies.directorId"');
      expect(related.message).to.contain('the related rows have no "castMovies.sequelOf"');

      for (const error of [owners, related]) {
        expect(error.message).to.contain('The rows of castTo(Object) have the columns');
      }
    });

    it('should keep rows that have an Object of another context, as in Jest', async () => {
      const toForeign = vm.runInNewContext('(json) => JSON.parse(json)');
      const query = (count) => Movie.query(knex).orderBy('id').limit(count).castTo(Object);
      const { postProcessResponse } = knex.client.config;

      knex.client.config.postProcessResponse = (rows) =>
        Array.isArray(rows) ? toForeign(JSON.stringify(rows)) : rows;

      try {
        for (const count of [1, 3]) {
          const rows = [...(await query(count))];

          expect(rows[0] instanceof Object).to.equal(false);
          expect(names(rows)).to.eql(['One', 'Two', 'Three'].slice(0, count));
        }
      } finally {
        knex.client.config.postProcessResponse = postProcessResponse;
      }
    });
  });
};
