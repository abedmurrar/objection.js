const expect = require('expect.js');
const { raw, NotFoundError } = require('../../');

// `insertSelect(columns, query)`: `insert into table (columns) select ...`.
module.exports = (session) => {
  const { Model1, Model2 } = session.models;
  const knex = session.knex;

  async function rejection(promise) {
    try {
      await promise;
    } catch (err) {
      return err;
    }

    throw new Error('should have rejected');
  }

  async function model1Rows() {
    const rows = await Model1.query().select('model1Prop1', 'model1Prop2').orderBy('id');
    return rows.map((row) => [row.model1Prop1, row.model1Prop2]);
  }

  describe('insertSelect()', () => {
    beforeEach(() => {
      return session.populate([
        { id: 1, model1Prop1: 'one', model1Prop2: 10 },
        { id: 2, model1Prop1: 'two', model1Prop2: 20 },
        { id: 3, model1Prop1: 'three', model1Prop2: 30 },
      ]);
    });

    it('inserts the rows of a query, and resolves to their number', async () => {
      const count = await Model1.query().insertSelect(
        ['model1Prop1', 'model1Prop2'],
        Model1.query()
          .select(raw('upper(??)', ['model1Prop1']), raw('?? + ?', ['model1Prop2', 1]))
          .where('model1Prop2', '<', 30)
          .orderBy('id'),
      );

      expect(count).to.equal(2);
      expect(await model1Rows()).to.eql([
        ['one', 10],
        ['two', 20],
        ['three', 30],
        ['ONE', 11],
        ['TWO', 21],
      ]);
    });

    it('is one statement, with the columns escaped and the values bound', () => {
      const { sql, bindings } = Model1.query()
        .insertSelect(
          ['model1Prop1', 'model1Prop2'],
          Model1.query()
            .select('model1Prop1', raw('?', [5]))
            .where('model1Prop1', "it's"),
        )
        .toKnexQuery()
        .toSQL();

      const q = session.isMySql() || session.isSqlite() ? '`' : '"';
      expect(sql).to.equal(
        `insert into ${q}Model1${q} (${q}model1Prop1${q}, ${q}model1Prop2${q}) ` +
          `select ${q}model1Prop1${q}, ? from ${q}Model1${q} where ${q}model1Prop1${q} = ?`,
      );
      expect(bindings).to.eql([5, "it's"]);
    });

    it('a column name is an identifier, never SQL', async () => {
      const evil = 'model1Prop1`, "model1Prop2") select 1, 2; --';
      const { sql } = Model1.query()
        .insertSelect([evil], Model1.query().select('model1Prop1'))
        .toKnexQuery()
        .toSQL();

      // The whole name is one quoted identifier.
      const quoted =
        session.isMySql() || session.isSqlite()
          ? '`model1Prop1``, "model1Prop2") select 1, 2; --`'
          : '"model1Prop1`, ""model1Prop2"") select 1, 2; --"';
      expect(sql).to.contain(`(${quoted})`);

      await rejection(Model1.query().insertSelect([evil], Model1.query().select('model1Prop1')));
      expect(await model1Rows()).to.have.length(3);
    });

    it('a query that selects no rows inserts none, and throwIfNotFound() throws', async () => {
      const none = () => Model1.query().select('model1Prop1').where('id', '>', 100);

      expect(await Model1.query().insertSelect(['model1Prop1'], none())).to.equal(0);

      const err = await rejection(
        Model1.query().insertSelect(['model1Prop1'], none()).throwIfNotFound(),
      );
      expect(err).to.be.a(NotFoundError);
      expect(await model1Rows()).to.have.length(3);
    });

    it('into the table of another model, by its column names', async () => {
      // Model2 maps its properties to snake case columns.
      const count = await Model2.query().insertSelect(
        ['model2_prop1', 'model2_prop2', 'model1_id'],
        Model1.query().select('model1Prop1', 'model1Prop2', 'id').where('id', '>', 1),
      );

      expect(count).to.equal(2);
      const rows = await Model2.query().orderBy('model2_prop2');
      expect(rows.map((row) => [row.model2Prop1, row.model2Prop2, row.model1Id])).to.eql([
        ['two', 20, 2],
        ['three', 30, 3],
      ]);
    });

    it('into another table with tableName()', async () => {
      const count = await Model1.query()
        .tableName('model3')
        .insertSelect(['model3Prop1'], Model1.query().select('model1Prop1').where('id', 3));

      expect(count).to.equal(1);
      const rows = await knex('model3').select('model3Prop1');
      expect(rows).to.eql([{ model3Prop1: 'three' }]);
    });

    it('a knex query builder, a raw() or a knex raw as the query', async () => {
      const queries = [
        knex('Model1').select('model1Prop1').where('id', 1),
        raw('select ? as ??', ['from raw', 'model1Prop1']),
        knex.raw('select ? as ??', ['from knex raw', 'model1Prop1']),
      ];

      for (const query of queries) {
        expect(await Model1.query().insertSelect(['model1Prop1'], query)).to.equal(1);
      }

      const rows = await model1Rows();
      expect(rows.slice(3).map((row) => row[0])).to.eql(['one', 'from raw', 'from knex raw']);
    });

    it('in a transaction, rolled back with it', async () => {
      await rejection(
        Model1.transaction(async (trx) => {
          const count = await Model1.query(trx).insertSelect(
            ['model1Prop1'],
            Model1.query().select('model1Prop1'),
          );

          expect(count).to.equal(3);
          expect(await Model1.query(trx).resultSize()).to.equal(6);
          throw new Error('roll back');
        }),
      );

      expect(await model1Rows()).to.have.length(3);
    });

    if (session.isPostgres()) {
      it('with returning(), still resolves to the number of rows', async () => {
        const count = await Model1.query()
          .insertSelect(['model1Prop1'], Model1.query().select('model1Prop1'))
          .returning('id');

        expect(count).to.equal(3);
      });
    }

    it('runs no hooks and no validation', async () => {
      const calls = [];

      class Hooked extends Model1 {
        static get jsonSchema() {
          return { type: 'object', properties: { model1Prop1: { type: 'integer' } } };
        }

        static beforeInsert() {
          calls.push('beforeInsert');
        }

        static afterInsert() {
          calls.push('afterInsert');
        }

        $beforeInsert() {
          calls.push('$beforeInsert');
        }
      }

      const count = await Hooked.query().insertSelect(
        ['model1Prop1'],
        Model1.query().select('model1Prop1').where('id', 1),
      );

      expect(count).to.equal(1);
      expect(calls).to.eql([]);
    });

    describe('wrong uses throw, and insert nothing', () => {
      const query = () => Model1.query().select('model1Prop1');

      for (const [name, columns] of [
        ['a string', 'model1Prop1'],
        ['no columns', []],
        ['an empty name', ['']],
        ['a number', [1]],
        ['a ref()', [{ toKnexRaw() {} }]],
      ]) {
        it(`columns: ${name}`, async () => {
          const err = await rejection(Model1.query().insertSelect(columns, query()));
          expect(err.message).to.match(/takes the columns to insert into as an array/);
        });
      }

      for (const [name, value] of [
        ['an object', { model1Prop1: 'x' }],
        ['an array', [{ model1Prop1: 'x' }]],
        ['a string', 'select 1'],
        ['a function', (builder) => builder.select('model1Prop1')],
        ['nothing', undefined],
      ]) {
        it(`query: ${name}`, async () => {
          const err = await rejection(Model1.query().insertSelect(['model1Prop1'], value));
          expect(err.message).to.match(/takes the query of the rows to insert/);
        });
      }

      for (const method of ['from', 'table', 'into']) {
        it(`with ${method}()`, async () => {
          const err = await rejection(
            Model1.query()[method]('model3').insertSelect(['model1Prop1'], query()),
          );
          expect(err.message).to.match(/can't have from\(\), table\(\) or into\(\)/);
        });
      }

      it('on a relation query or $query()', async () => {
        const model = await Model1.query().findById(1);

        for (const builder of [
          model.$relatedQuery('model1Relation2'),
          Model1.relatedQuery('model1Relation2').for(1),
          model.$query(),
        ]) {
          const err = await rejection(builder.insertSelect(['model2_prop1'], query()));
          expect(err.message).to.match(/only works on a query of the table/);
        }
      });

      it('with another write method', async () => {
        const err = await rejection(
          Model1.query().insert({ model1Prop1: 'x' }).insertSelect(['model1Prop1'], query()),
        );
        expect(err.message).to.match(/Double call to a write method/);
      });

      afterEach(async () => {
        expect(await model1Rows()).to.have.length(3);
      });
    });
  });
};
