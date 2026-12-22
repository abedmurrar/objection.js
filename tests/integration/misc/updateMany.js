const expect = require('expect.js');
const { Model, ValidationError, raw, ref } = require('../../../');

module.exports = (session) => {
  describe('updateMany() and patchMany()', () => {
    const knex = session.knex;
    let hookCalls = [];

    class Movie extends Model {
      static tableName = 'updateManyMovies';

      static jsonSchema = {
        type: 'object',
        required: ['title'],
        properties: {
          id: { type: 'integer' },
          title: { type: 'string', minLength: 1 },
          releaseYear: { type: ['integer', 'null'] },
          runtimeMinutes: { type: ['integer', 'null'] },
          editedBy: { type: ['string', 'null'] },
          metadata: { type: ['object', 'null'] },
        },
      };

      static relationMappings = () => ({
        cast: {
          relation: Model.HasManyRelation,
          modelClass: Cast,
          join: { from: 'updateManyMovies.id', to: 'updateManyCast.movieId' },
        },
      });

      $beforeUpdate(opt, context) {
        hookCalls.push(['$beforeUpdate', this.id, opt.patch === true]);

        if (context.user) {
          this.editedBy = context.user;
        }
      }

      $afterUpdate(opt) {
        hookCalls.push(['$afterUpdate', this.id, opt.patch === true]);
      }
    }

    class Cast extends Model {
      static tableName = 'updateManyCast';
      static idColumn = ['movieId', 'personId'];
    }

    const movies = [
      { id: 1, title: 'The Long Night', releaseYear: 2024, runtimeMinutes: 128 },
      { id: 2, title: 'Northern Lights', releaseYear: 2019, runtimeMinutes: 102 },
      { id: 3, title: 'Paper Moons', releaseYear: 2021, runtimeMinutes: 95 },
      { id: 4, title: 'Glass Harbor', releaseYear: 2015, runtimeMinutes: 110 },
    ];

    // The statements that knex sends while `run()` runs.
    async function record(run) {
      const statements = [];
      const listener = (query) => statements.push(query);
      knex.on('query', listener);

      try {
        return { result: await run(), statements };
      } finally {
        knex.removeListener('query', listener);
      }
    }

    async function rows() {
      return knex('updateManyMovies')
        .select('id', 'title', 'releaseYear', 'runtimeMinutes', 'editedBy')
        .orderBy('id');
    }

    async function rejection(promise) {
      try {
        await promise;
      } catch (err) {
        return err;
      }

      throw new Error('should have thrown');
    }

    before(async () => {
      await knex.schema.dropTableIfExists('updateManyCast');
      await knex.schema.dropTableIfExists('updateManyMovies');
      await knex.schema.createTable('updateManyMovies', (table) => {
        table.integer('id').primary();
        table.string('title').notNullable();
        table.integer('releaseYear');
        table.integer('runtimeMinutes');
        table.string('editedBy');
        table.jsonb('metadata');
      });
      await knex.schema.createTable('updateManyCast', (table) => {
        table.integer('movieId').notNullable();
        table.integer('personId').notNullable();
        table.string('characterName');
        table.integer('billingOrder');
        table.primary(['movieId', 'personId']);
      });
    });

    beforeEach(async () => {
      hookCalls = [];
      await knex('updateManyCast').delete();
      await knex('updateManyMovies').delete();
      await knex('updateManyMovies').insert(movies);
      await knex('updateManyCast').insert([
        { movieId: 1, personId: 1, characterName: 'Mara', billingOrder: 1 },
        { movieId: 1, personId: 2, characterName: 'Jonas', billingOrder: 2 },
        { movieId: 2, personId: 1, characterName: 'Elin', billingOrder: 1 },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('updateManyCast');
      await knex.schema.dropTableIfExists('updateManyMovies');
    });

    it('patchMany() sets each row its own values with one statement', async () => {
      const { result, statements } = await record(() =>
        Movie.query(knex).patchMany([
          { id: 1, runtimeMinutes: 131 },
          { id: 2, title: 'Northern Lights (restored)', runtimeMinutes: 104 },
          { id: 3, releaseYear: 2022 },
        ]),
      );

      expect(result).to.equal(3);
      expect(statements).to.have.length(1);
      expect(statements[0].sql.toLowerCase()).to.match(/^update .* set .*case .* else .* end/);
      expect(await rows()).to.eql([
        { id: 1, title: 'The Long Night', releaseYear: 2024, runtimeMinutes: 131, editedBy: null },
        {
          id: 2,
          title: 'Northern Lights (restored)',
          releaseYear: 2019,
          runtimeMinutes: 104,
          editedBy: null,
        },
        { id: 3, title: 'Paper Moons', releaseYear: 2022, runtimeMinutes: 95, editedBy: null },
        { id: 4, title: 'Glass Harbor', releaseYear: 2015, runtimeMinutes: 110, editedBy: null },
      ]);
    });

    it('binds every value, and stores SQL in strings as text', async () => {
      const titles = [
        "x'; drop table updateManyMovies; --",
        'y"); delete from updateManyMovies where (1 = 1 or "a" = "a',
        "\\'; update updateManyMovies set title = 'hacked' where '1' = '1",
        'case when 1 = 1 then 0 else 1 end',
      ];
      const query = Movie.query(knex).patchMany(
        titles.map((title, i) => ({ id: i + 1, title, editedBy: '?' })),
      );
      const { sql, bindings } = query.toKnexQuery().toSQL();

      for (const title of titles) {
        expect(sql).not.to.contain(title);
        expect(bindings).to.contain(title);
      }

      expect(await query).to.equal(4);
      expect((await rows()).map((it) => [it.title, it.editedBy])).to.eql(
        titles.map((title) => [title, '?']),
      );
    });

    it('keeps the value of a column that a row leaves out', async () => {
      await Movie.query(knex).patchMany([
        { id: 1, releaseYear: null },
        { id: 2, runtimeMinutes: 99 },
      ]);

      const [first, second] = await rows();
      expect(first).to.eql({
        id: 1,
        title: 'The Long Night',
        releaseYear: null,
        runtimeMinutes: 128,
        editedBy: null,
      });
      expect(second.releaseYear).to.equal(2019);
      expect(second.runtimeMinutes).to.equal(99);
    });

    it('takes raw SQL and references as values', async () => {
      await Movie.query(knex).patchMany([
        { id: 1, runtimeMinutes: raw('?? + ?', ['runtimeMinutes', 10]) },
        { id: 2, runtimeMinutes: ref('releaseYear') },
      ]);

      const [first, second] = await rows();
      expect(first.runtimeMinutes).to.equal(138);
      expect(second.runtimeMinutes).to.equal(2019);
    });

    it('returns the number of rows found, also those whose values were already stored', async () => {
      const count = await Movie.query(knex).patchMany([
        { id: 1, runtimeMinutes: 128 },
        { id: 2, runtimeMinutes: 103 },
        { id: 99, runtimeMinutes: 1 },
      ]);

      expect(count).to.equal(2);
    });

    it('validates each row like patch(), without the required properties', async () => {
      await Movie.query(knex).patchMany([{ id: 1, releaseYear: 2000 }]);

      const err = await rejection(
        Movie.query(knex).patchMany([
          { id: 1, releaseYear: 2001 },
          { id: 2, releaseYear: 'soon' },
        ]),
      );

      expect(err).to.be.a(ValidationError);
      expect(err.type).to.equal('ModelValidation');
      expect(err.data.releaseYear).to.be.ok();
      expect((await rows())[0].releaseYear).to.equal(2000);
    });

    it('updateMany() validates each row like update(), with the required properties', async () => {
      const err = await rejection(
        Movie.query(knex).updateMany([
          { id: 1, title: 'The Long Night', releaseYear: 2001 },
          { id: 2, releaseYear: 2002 },
        ]),
      );

      expect(err).to.be.a(ValidationError);
      expect(err.data.title).to.be.ok();
      expect((await rows())[0].releaseYear).to.equal(2024);

      const count = await Movie.query(knex).updateMany([
        { id: 1, title: 'The Long Night', releaseYear: 2001 },
        { id: 2, title: 'Northern Lights', releaseYear: 2002 },
      ]);

      expect(count).to.equal(2);
      expect((await rows()).map((it) => it.releaseYear)).to.eql([2001, 2002, 2021, 2015]);
    });

    it('calls $beforeUpdate() and $afterUpdate() of each row, and writes what they set', async () => {
      await Movie.query(knex)
        .context({ user: 'ada' })
        .patchMany([
          { id: 1, runtimeMinutes: 130 },
          { id: 3, runtimeMinutes: 96 },
        ]);

      expect(hookCalls).to.eql([
        ['$beforeUpdate', 1, true],
        ['$beforeUpdate', 3, true],
        ['$afterUpdate', 1, true],
        ['$afterUpdate', 3, true],
      ]);
      expect((await rows()).map((it) => it.editedBy)).to.eql(['ada', null, 'ada', null]);

      hookCalls = [];
      await Movie.query(knex).updateMany([{ id: 2, title: 'Northern Lights' }]);
      expect(hookCalls).to.eql([
        ['$beforeUpdate', 2, false],
        ['$afterUpdate', 2, false],
      ]);
    });

    it('gives the static hooks the rows and a find query of them', async () => {
      const seen = {};

      class HookedMovie extends Movie {
        static async beforeUpdate({ inputItems, asFindQuery }) {
          seen.inputItems = inputItems.map((it) => it.id);
          seen.found = (await asFindQuery().select('id').orderBy('id')).map((it) => it.id);
        }

        static async afterUpdate({ result }) {
          seen.result = result;
        }
      }

      await HookedMovie.query(knex)
        .where('releaseYear', '>', 2020)
        .patchMany([
          { id: 1, runtimeMinutes: 1 },
          { id: 2, runtimeMinutes: 2 },
          { id: 3, runtimeMinutes: 3 },
        ]);

      expect(seen).to.eql({ inputItems: [1, 2, 3], found: [1, 3], result: [2] });
    });

    it('only updates the rows that the where clauses find, also with orWhere()', async () => {
      const count = await Movie.query(knex)
        .where('title', 'The Long Night')
        .orWhere('title', 'Northern Lights')
        .patchMany([
          { id: 2, runtimeMinutes: 1 },
          { id: 3, runtimeMinutes: 1 },
        ]);

      expect(count).to.equal(1);
      expect((await rows()).map((it) => it.runtimeMinutes)).to.eql([128, 1, 95, 110]);
    });

    it('writes json columns', async () => {
      await Movie.query(knex).patchMany([
        { id: 1, metadata: { genres: ['drama'], budget: 40 } },
        { id: 2, metadata: { genres: [] } },
        { id: 3, metadata: null },
      ]);

      const found = await Movie.query(knex).select('id', 'metadata').orderBy('id');
      expect(found.map((it) => it.metadata)).to.eql([
        { genres: ['drama'], budget: 40 },
        { genres: [] },
        null,
        null,
      ]);
    });

    if (session.isPostgres() || session.isMySql()) {
      it('sets fields of json columns with field expressions', async () => {
        await Movie.query(knex).patchMany([
          { id: 1, metadata: { budget: 40, genres: ['drama'] } },
          { id: 2, metadata: { budget: 12 } },
        ]);
        await Movie.query(knex).patchMany([
          { id: 1, 'metadata:budget': 41 },
          { id: 2, 'metadata:boxOffice': 30 },
          { id: 3, 'metadata:budget': 7 },
        ]);

        const found = await Movie.query(knex).select('id', 'metadata').orderBy('id');
        expect(found.map((it) => it.metadata)).to.eql([
          { budget: 41, genres: ['drama'] },
          { budget: 12, boxOffice: 30 },
          { budget: 7 },
          null,
        ]);
      });
    }

    it('updates rows with a composite id', async () => {
      const count = await Cast.query(knex).patchMany([
        { movieId: 1, personId: 2, billingOrder: 3 },
        { movieId: 2, personId: 1, characterName: 'Elin Vik' },
        { movieId: 2, personId: 2, characterName: 'nobody' },
      ]);

      expect(count).to.equal(2);
      expect(
        await knex('updateManyCast')
          .select('movieId', 'personId', 'characterName', 'billingOrder')
          .orderBy(['movieId', 'personId']),
      ).to.eql([
        { movieId: 1, personId: 1, characterName: 'Mara', billingOrder: 1 },
        { movieId: 1, personId: 2, characterName: 'Jonas', billingOrder: 3 },
        { movieId: 2, personId: 1, characterName: 'Elin Vik', billingOrder: 1 },
      ]);
    });

    it('splits a long list into statements of batchSize rows', async () => {
      const { result, statements } = await record(() =>
        Movie.query(knex).patchMany(
          movies.map((it) => ({ id: it.id, runtimeMinutes: it.runtimeMinutes + 1 })),
          { batchSize: 3 },
        ),
      );

      expect(result).to.equal(4);
      expect(statements).to.have.length(2);
      expect((await rows()).map((it) => it.runtimeMinutes)).to.eql([129, 103, 96, 111]);
    });

    it('runs its batches in the transaction of the query', async () => {
      const err = await rejection(
        Movie.transaction(knex, async (trx) => {
          await Movie.query(trx).patchMany(
            movies.map((it) => ({ id: it.id, runtimeMinutes: 1 })),
            { batchSize: 2 },
          );

          expect((await Movie.query(trx).where('runtimeMinutes', 1)).length).to.equal(4);
          throw new Error('roll back');
        }),
      );

      expect(err.message).to.equal('roll back');
      expect((await rows()).map((it) => it.runtimeMinutes)).to.eql([128, 102, 95, 110]);
    });

    it('resolves to 0 without a statement for an empty list or rows with only ids', async () => {
      for (const list of [[], [{ id: 1 }, { id: 2 }]]) {
        const { result, statements } = await record(() => Movie.query(knex).patchMany(list));

        expect(result).to.equal(0);
        expect(statements).to.have.length(0);
      }
    });

    it('rejects rows without an id, and two rows with the same id', async () => {
      let err = await rejection(
        Movie.query(knex).patchMany([{ id: 1, runtimeMinutes: 1 }, { runtimeMinutes: 2 }]),
      );

      expect(err).to.be.a(ValidationError);
      expect(err.message).to.contain('the row at index 1 has none');

      err = await rejection(
        Movie.query(knex).patchMany([
          { id: 1, runtimeMinutes: 1 },
          { id: 2, runtimeMinutes: 2 },
          { id: 1, runtimeMinutes: 3 },
        ]),
      );

      expect(err).to.be.a(ValidationError);
      expect(err.message).to.contain('the rows at index 0 and 2 have the same id');

      err = await rejection(
        Cast.query(knex).patchMany([
          { movieId: 1, personId: 1, billingOrder: 2 },
          { movieId: 1, billingOrder: 3 },
        ]),
      );

      expect(err.message).to.contain('personId');
      expect(hookCalls).to.eql([]);
      expect((await rows()).map((it) => it.runtimeMinutes)).to.eql([128, 102, 95, 110]);
    });

    it('rejects what it can not do', async () => {
      const movie = await Movie.query(knex).findById(1);
      const cases = [
        [Movie.query(knex).patchMany({ id: 1, runtimeMinutes: 1 }), 'takes an array of rows'],
        [Movie.query(knex).patchMany([], { batchSize: 0 }), 'to be a positive integer'],
        [movie.$query(knex).patchMany([{ id: 1 }]), 'only works on a query of the table'],
        [movie.$relatedQuery('cast', knex).patchMany([]), 'only works on a query of the table'],
        [
          Movie.query(knex)
            .joinRelated('cast')
            .patchMany([{ id: 1, runtimeMinutes: 1 }]),
          "can't have joins",
        ],
        [
          Movie.query(knex)
            .limit(1)
            .patchMany([{ id: 1, runtimeMinutes: 1 }]),
          "can't have joins, limit() or offset()",
        ],
      ];

      for (const [query, message] of cases) {
        expect((await rejection(query)).message).to.contain(message);
      }

      expect((await rows()).map((it) => it.runtimeMinutes)).to.eql([128, 102, 95, 110]);
    });
  });
};
