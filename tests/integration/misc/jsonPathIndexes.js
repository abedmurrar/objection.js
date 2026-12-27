const expect = require('expect.js');
const { Model, ref } = require('../../../');

// A functional index and a multi-valued index on a JSON path match the SQL of
// `ref()` and the `whereJson*` methods on MySQL 8, sent as text and as a
// prepared statement. MySQL matches an index on an expression only to the same
// expression with the same literal path: a path bound as `?`, or written as
// `'$."year"'`, scanned the whole table.
module.exports = (session) => {
  describe('JSON paths that match an index on MySQL', () => {
    const knex = session.knex;
    let isMySql = false;

    class Movie extends Model {
      static tableName = 'json_index_movie';
    }

    before(async () => {
      if (session.isMySql()) {
        const [rows] = await knex.raw('select version() as version');
        isMySql = !/mariadb/i.test(rows[0].version);
      }

      if (!isMySql) {
        return;
      }

      await knex.schema.dropTableIfExists('json_index_movie');
      await knex.raw(`create table json_index_movie (
        id int primary key,
        metadata json,
        index json_index_movie_year ((cast(metadata->>'$.year' as signed))),
        index json_index_movie_tags ((cast(metadata->'$.tagIds' as unsigned array)))
      )`);
      const rows = [];
      for (let id = 1; id <= 200; ++id) {
        rows.push({ id, metadata: JSON.stringify({ year: 1900 + id, tagIds: [id, id + 1000] }) });
      }
      await knex('json_index_movie').insert(rows);
      await knex.raw('analyze table json_index_movie');
    });

    beforeEach(function () {
      if (!isMySql) {
        // MariaDB has no index on an expression, and other databases write
        // JSON paths another way.
        this.skip();
      }
    });

    after(async () => {
      if (isMySql) {
        await knex.schema.dropTableIfExists('json_index_movie');
      }
    });

    // The indexes that MySQL can use for the query, as text and as a prepared
    // statement.
    async function possibleKeys(builder) {
      const { sql, bindings } = builder.toKnexQuery().toSQL().toNative();
      const [text] = await knex.raw(`explain format=traditional ${sql}`, bindings);

      const connection = await knex.client.acquireConnection();
      try {
        const prepared = await new Promise((resolve, reject) => {
          connection.execute(`explain format=traditional ${sql}`, bindings, (err, rows) =>
            err ? reject(err) : resolve(rows),
          );
        });

        return { text: text[0].possible_keys, prepared: prepared[0].possible_keys };
      } finally {
        await knex.client.releaseConnection(connection);
      }
    }

    it('ref() with a cast uses the functional index', async () => {
      const query = Movie.query(knex).where(ref('metadata:year').castInt(), 1979);

      expect(await possibleKeys(query)).to.eql({
        text: 'json_index_movie_year',
        prepared: 'json_index_movie_year',
      });
      expect((await query).map((it) => it.id)).to.eql([79]);
    });

    it('whereJsonSupersetOf() uses the multi-valued index', async () => {
      const query = Movie.query(knex).whereJsonSupersetOf('metadata:tagIds', [1005]);

      expect(await possibleKeys(query)).to.eql({
        text: 'json_index_movie_tags',
        prepared: 'json_index_movie_tags',
      });
      expect((await query).map((it) => it.id)).to.eql([5]);
    });

    it('a key that is no plain identifier is still bound', async () => {
      const { sql, bindings } = Movie.query(knex)
        .where(ref("metadata:['a b']").castText(), 'x')
        .toKnexQuery()
        .toSQL()
        .toNative();

      expect(sql).to.contain('JSON_EXTRACT(`metadata`, ?)');
      expect(bindings).to.eql(['$."a b"', 'x']);
    });
  });

  // The same on SQLite, which also matches an index on an expression only to
  // the same expression, and can't match a bound path.
  describe('JSON paths that match an index on SQLite', () => {
    const knex = session.knex;

    class Movie extends Model {
      static tableName = 'json_index_movie_sqlite';
    }

    before(async function () {
      if (!session.isSqlite()) {
        this.skip();
      }

      await knex.schema.dropTableIfExists('json_index_movie_sqlite');
      await knex.schema.createTable('json_index_movie_sqlite', (table) => {
        table.integer('id').primary();
        table.json('metadata');
      });
      await knex.raw(
        "create index json_index_movie_sqlite_year on json_index_movie_sqlite (json_extract(metadata, '$.year'))",
      );
      const rows = [];
      for (let id = 1; id <= 200; ++id) {
        rows.push({ id, metadata: JSON.stringify({ year: 1900 + id }) });
      }
      for (let i = 0; i < rows.length; i += 100) {
        await knex('json_index_movie_sqlite').insert(rows.slice(i, i + 100));
      }
    });

    after(async () => {
      if (session.isSqlite()) {
        await knex.schema.dropTableIfExists('json_index_movie_sqlite');
      }
    });

    it('ref() uses the index on the expression', async () => {
      const query = Movie.query(knex).where(ref('metadata:year'), 1979);
      const { sql, bindings } = query.toKnexQuery().toSQL().toNative();
      const plan = await knex.raw(`explain query plan ${sql}`, bindings);

      expect(plan.map((it) => it.detail).join('\n')).to.contain(
        'USING INDEX json_index_movie_sqlite_year',
      );
      expect((await query).map((it) => it.id)).to.eql([79]);
    });
  });
};
