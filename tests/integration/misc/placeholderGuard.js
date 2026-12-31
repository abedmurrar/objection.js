const expect = require('expect.js');
const Knex = require('knex');
const MySql2Client = require('knex/lib/dialects/mysql2');
const { Model, raw } = require('../../../');

// knex leaves a `?` of a name inside its quotes (knex #6632). The `mysql`
// driver and mysql2 before 3.17.0 put the values into the SQL with
// `sqlstring`, which doesn't skip quoted names, so the first value of
// `select('name as n?x').where('name', value)` became SQL: with a value from
// a request, it read other tables. objection checks the SQL of each query on
// those drivers before it is sent.
module.exports = (session) => {
  if (!session.isMySql()) {
    return;
  }

  describe('MySQL drivers that put the values into the SQL with sqlstring', () => {
    // `sqlstring`'s placeholders: each run of one or two `?` takes the next
    // value, whatever quotes it is in, and an object is written as SQL.
    function formatLikeSqlstring(sql, values) {
      let index = 0;
      return sql.replace(/\?+/g, (match) => {
        if (match.length > 2 || index >= values.length) {
          return match;
        }

        const value = values[index++];

        if (match.length === 1 && Object.prototype.toString.call(value) === '[object Object]') {
          return Object.entries(value)
            .map(([key, item]) => `\`${key}\` = '${item}'`)
            .join(', ');
        }

        return match.length === 2
          ? `\`${String(value).replace(/`/g, '``')}\``
          : `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
      });
    }

    // The driver says it formats like `sqlstring`. The connections are
    // mysql2's own, which skip quoted names, so nothing can leak here.
    class SqlstringClient extends MySql2Client {
      _driver() {
        return { ...super._driver(), format: formatLikeSqlstring };
      }
    }

    const fromRequest = '` , (select 1) as leaked from pg_item # ';
    let knex;
    let queries;

    class Item extends Model {
      static tableName = 'pg_item';
    }

    before(async () => {
      knex = Knex({ ...session.knex.client.config, client: SqlstringClient });
      queries = [];
      knex.on('query', (query) => queries.push(query.sql));

      await session.knex.schema.dropTableIfExists('pg_item');
      await session.knex.schema.createTable('pg_item', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await session.knex('pg_item').insert({ id: 1, name: 'a' });

      // On MariaDB, the first query of a knex instance asks the server what it
      // supports, once.
      await Item.bindKnex(knex).query().where('id', 1);
    });

    beforeEach(() => {
      queries.length = 0;
    });

    after(async () => {
      await knex.destroy();
      await session.knex.schema.dropTableIfExists('pg_item');
    });

    const expectGuard = async (makeQuery, message = 'has a "?" that isn\'t a value') => {
      let error = null;

      try {
        await makeQuery();
      } catch (err) {
        error = err;
      }

      expect(error).to.be.an(Error);
      expect(error.message).to.contain(message);
      expect(queries).to.eql([]);
    };

    it('throws before the query is sent, for a ? in an alias or a column', async () => {
      await expectGuard(() =>
        Item.bindKnex(knex).query().select('name as n?x').where('name', fromRequest),
      );
      await expectGuard(() => Item.bindKnex(knex).query().select('name?').where('id', 1));
      await expectGuard(() =>
        Item.bindKnex(knex)
          .query()
          .where(raw('??', ['na?me']), 'a')
          .orderBy('id'),
      );
    });

    it('throws for a ? in a string of raw SQL that comes before a value', async () => {
      await expectGuard(() => Item.bindKnex(knex).query().whereRaw("name <> 'x?y'").where('id', 1));
    });

    it('checks first(), count queries, writes and streams too', async () => {
      const Bound = Item.bindKnex(knex);

      await expectGuard(() => Bound.query().select('name as n?').where('id', 1).first());
      await expectGuard(() => Bound.query().where('na?me', 'a').resultSize());
      await expectGuard(() => Bound.query().patch({ 'na?me': 'b' }).where('id', 1));

      let error = null;

      try {
        for await (const _item of Bound.query().select('name as n?').where('id', 1).stream()) {
          // Never reached.
        }
      } catch (err) {
        error = err;
      }

      expect(error).to.be.an(Error);
      expect(error.message).to.contain('has a "?" that isn\'t a value');
    });

    it('checks explain() too', async () => {
      await expectGuard(() =>
        Item.query(knex).select('name as n?x').where('name', fromRequest).explain(),
      );
    });

    it('runs the queries without a ? in a name as before', async () => {
      const Bound = Item.bindKnex(knex);
      const rows = await Bound.query().where('name', 'a?b').orWhere('id', 1);
      const [count] = await Bound.query().count('* as n').whereIn('id', [1, 2, 3]);

      expect(rows.map((it) => it.id)).to.eql([1]);
      expect(Number(count.n)).to.equal(1);
      expect(queries.length).to.equal(2);
    });

    it('runs a ? in a string of raw SQL with no value left to take', async () => {
      const Bound = Item.bindKnex(knex);
      // The driver stops at the last value, so a ? after it stays as it is.
      const after = await Bound.query().where('id', 1).whereRaw("name <> 'x?y'");
      const alone = await Bound.query().whereRaw("name <> 'x?y'");
      // No value at all: `first()` would add one, `limit ?`.
      const [name] = await Bound.query().select('name as n?');

      expect(after.map((it) => it.id)).to.eql([1]);
      expect(alone.map((it) => it.id)).to.eql([1]);
      expect(name['n?']).to.equal('a');
      expect(queries.length).to.equal(3);
    });

    describe('objects as values', () => {
      // The JSON body of a request can have an object where the app expects a
      // string. `sqlstring` would write `` `name` = 1, `id` = 5 ``.
      const fromBody = { name: 1, id: 5 };
      const message = 'A value of the query is an object';

      it('throws before a write is sent', async () => {
        const Bound = Item.bindKnex(knex);

        await expectGuard(() => Bound.query().patch({ name: fromBody }).where('id', 1), message);
        await expectGuard(() => Bound.query().findById(1).patch({ name: fromBody }), message);
        await expectGuard(
          () =>
            Bound.query().patchMany([
              { id: 1, name: 'b' },
              { id: 2, name: fromBody },
            ]),
          message,
        );

        expect(await session.knex('pg_item').select('id', 'name')).to.eql([{ id: 1, name: 'a' }]);
      });

      it('throws for the conditions that knex does not check', async () => {
        const Bound = Item.bindKnex(knex);

        await expectGuard(() => Bound.query().whereBetween('id', [fromBody, 9]), message);
        await expectGuard(() => Bound.query().whereILike('name', fromBody), message);
        await expectGuard(
          () => Bound.query().select('name').groupBy('name').having('name', '=', fromBody),
          message,
        );
        await expectGuard(
          () => Bound.query().where((query) => query.whereBetween('id', [1, fromBody])),
          message,
        );
        await expectGuard(() => Bound.query().whereBetween('id', [1, fromBody]).delete(), message);
        await expectGuard(
          () => Bound.query().whereBetween('id', [1, fromBody]).resultSize(),
          message,
        );
        await expectGuard(() => Bound.query().select(raw('? + ? as x', [1, fromBody])), message);
      });

      it('runs inserts and lists, whose objects knex writes as JSON', async () => {
        const Bound = Item.bindKnex(knex);
        const idsOf = async (query) => (await query).map((it) => it.id);

        await Bound.query().insert({ id: 2, name: fromBody });

        try {
          expect(await session.knex('pg_item').where('id', 2).first('name')).to.eql({
            name: JSON.stringify(fromBody),
          });
          expect(await idsOf(Bound.query().whereIn('name', [fromBody]))).to.eql([2]);
          expect(await idsOf(Bound.query().whereNotIn('name', [fromBody]))).to.eql([1]);
          expect(await idsOf(Bound.query().findByIds([1, fromBody]))).to.eql([1]);
        } finally {
          await session.knex('pg_item').where('id', 2).delete();
        }
      });

      it('throws in a transaction', async () => {
        const error = await Item.transaction(knex, (trx) =>
          Item.query(trx).patch({ name: fromBody }).where('id', 1),
        ).then(
          () => null,
          (err) => err,
        );

        expect(error).to.be.an(Error);
        expect(error.message).to.contain(message);
        expect(queries.filter((sql) => /update/i.test(sql))).to.eql([]);
      });

      it('runs the queries with JSON columns, dates and buffers', async () => {
        class JsonItem extends Item {
          static jsonAttributes = ['name'];
        }

        const Bound = JsonItem.bindKnex(knex);
        await Bound.query()
          .patch({ name: { a: 1 } })
          .where('id', 1);
        const rows = await Bound.query()
          .whereRaw('? is not null and ? is not null', [new Date(0), Buffer.from('a')])
          .where('id', 1);

        expect(rows.map((it) => it.name)).to.eql([{ a: 1 }]);
        await session.knex('pg_item').where('id', 1).update({ name: 'a' });
      });

      it('leaves objects to a driver that writes them as strings', async () => {
        const stringifying = Knex({ ...session.knex.client.config, client: SqlstringClient });
        stringifying.client.connectionSettings.stringifyObjects = true;

        try {
          const query = Item.query(stringifying).patch({ name: fromBody }).where('id', 1);
          expect(await query).to.equal(1);
          // The object as a string, and no other column.
          expect(await session.knex('pg_item').select('id', 'name')).to.eql([
            { id: 1, name: '[object Object]' },
          ]);
        } finally {
          await stringifying.destroy();
          await session.knex('pg_item').where('id', 1).update({ name: 'a' });
        }
      });
    });

    it("doesn't check on a driver that skips quoted names", async () => {
      // The suite's own mysql2 or mariadb driver.
      let error = null;

      try {
        await Item.query(session.knex).select('name as n?x').where('name', fromRequest);
      } catch (err) {
        error = err;
      }

      // The server got the alias as it is, and found no row for the value.
      expect(error).to.equal(null);
    });
  });
};
