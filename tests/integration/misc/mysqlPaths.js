const { expect } = require('chai');
const { Model, ValidationError, raw, ref, val } = require('../../../');
const { getMariaDbVersion } = require('../../../lib/utils/knexUtils');

// The MySQL and MariaDB only code paths that no other test runs: casts, JSON
// field expressions, upserts that set the id, batch insert ids, inserts of
// composite ids that the database generates and the subqueries that MySQL
// can't run against the table they modify.
module.exports = (session) => {
  if (!session.isMySql()) {
    return;
  }

  describe('MySQL and MariaDB only paths', () => {
    const knex = session.knex;

    class Owner extends Model {
      static get tableName() {
        return 'mysql_paths_owners';
      }

      static get relationMappings() {
        return {
          items: {
            relation: Model.HasManyRelation,
            modelClass: Item,
            join: { from: 'mysql_paths_owners.id', to: 'mysql_paths_items.ownerId' },
          },
          tags: {
            relation: Model.ManyToManyRelation,
            modelClass: Tag,
            join: {
              from: 'mysql_paths_owners.id',
              through: {
                from: 'mysql_paths_owner_tags.ownerId',
                to: 'mysql_paths_owner_tags.tagId',
              },
              to: 'mysql_paths_tags.id',
            },
          },
        };
      }
    }

    class Item extends Model {
      static get tableName() {
        return 'mysql_paths_items';
      }

      static get jsonAttributes() {
        return ['meta', 'arr'];
      }

      static get relationMappings() {
        return {
          owner: {
            relation: Model.BelongsToOneRelation,
            modelClass: Owner,
            join: { from: 'mysql_paths_items.ownerId', to: 'mysql_paths_owners.id' },
          },
        };
      }
    }

    class Tag extends Model {
      static get tableName() {
        return 'mysql_paths_tags';
      }
    }

    // A model of the join table itself, to write it with a subquery that
    // joins it through the relation.
    class OwnerTag extends Model {
      static get tableName() {
        return 'mysql_paths_owner_tags';
      }

      static get idColumn() {
        return ['ownerId', 'tagId'];
      }
    }

    // A composite id whose `id` the database generates: InnoDB needs the
    // `AUTO_INCREMENT` column first in an index, so the primary key is
    // (id, tenant).
    class TenantOwner extends Model {
      static get tableName() {
        return 'mysql_paths_tenant_owners';
      }

      static get idColumn() {
        return ['tenant', 'id'];
      }

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: TenantPet,
            join: {
              from: ['mysql_paths_tenant_owners.tenant', 'mysql_paths_tenant_owners.id'],
              to: ['mysql_paths_tenant_pets.ownerTenant', 'mysql_paths_tenant_pets.ownerId'],
            },
          },
        };
      }
    }

    class TenantPet extends Model {
      static get tableName() {
        return 'mysql_paths_tenant_pets';
      }
    }

    // A MyISAM table whose `AUTO_INCREMENT` column is the second column of the
    // primary key: MyISAM numbers the rows of each tenant from 1.
    class TenantMyIsam extends Model {
      static get tableName() {
        return 'mysql_paths_tenant_myisam';
      }

      static get idColumn() {
        return ['tenant', 'id'];
      }

      static get relationMappings() {
        return {
          pets: {
            relation: Model.HasManyRelation,
            modelClass: TenantPet,
            join: {
              from: ['mysql_paths_tenant_myisam.tenant', 'mysql_paths_tenant_myisam.id'],
              to: ['mysql_paths_tenant_pets.ownerTenant', 'mysql_paths_tenant_pets.ownerId'],
            },
          },
        };
      }
    }

    // A composite id whose missing part has a default, in a table with an
    // `AUTO_INCREMENT` column that isn't part of the id.
    class TenantCode extends Model {
      static get tableName() {
        return 'mysql_paths_tenant_codes';
      }

      static get idColumn() {
        return ['tenant', 'code'];
      }
    }

    const tables = [
      'mysql_paths_owner_tags',
      'mysql_paths_items',
      'mysql_paths_tags',
      'mysql_paths_owners',
      'mysql_paths_tenant_pets',
      'mysql_paths_tenant_owners',
      'mysql_paths_tenant_codes',
      'mysql_paths_tenant_myisam',
    ];

    before(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('mysql_paths_owners', (table) => {
        table.increments('id').primary();
        table.string('name');
      });

      await knex.schema.createTable('mysql_paths_tags', (table) => {
        table.increments('id').primary();
        table.string('name');
      });

      await knex.schema.createTable('mysql_paths_items', (table) => {
        table.increments('id').primary();
        table.string('uniq').unique();
        table.string('name');
        table.integer('ownerId');
        table.integer('num');
        table.string('numText');
        table.json('meta');
        table.json('arr');
        table.text('metaText');
      });

      await knex.schema.createTable('mysql_paths_owner_tags', (table) => {
        table.integer('ownerId');
        table.integer('tagId');
        table.string('note');
        table.primary(['ownerId', 'tagId']);
      });

      await knex.raw(
        'create table mysql_paths_tenant_owners (id int unsigned not null auto_increment, tenant int not null, name varchar(255), primary key (id, tenant))',
      );

      await knex.schema.createTable('mysql_paths_tenant_pets', (table) => {
        table.increments('id').primary();
        table.string('name');
        table.integer('ownerTenant');
        table.integer('ownerId').unsigned();
      });

      await knex.raw(
        'create table mysql_paths_tenant_myisam (tenant int not null, id int unsigned not null auto_increment, name varchar(255), primary key (tenant, id)) engine=MyISAM',
      );

      await knex.raw(
        "create table mysql_paths_tenant_codes (seq int unsigned not null auto_increment unique, tenant int not null, code varchar(255) not null default 'none', name varchar(255), primary key (tenant, code))",
      );
    });

    after(async () => {
      for (const table of tables) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    beforeEach(async () => {
      for (const table of tables) {
        await knex(table).delete();
      }

      await knex('mysql_paths_owners').insert([
        { id: 1, name: 'o1' },
        { id: 2, name: 'o2' },
      ]);

      await knex('mysql_paths_tags').insert([
        { id: 1, name: 't1' },
        { id: 2, name: 't2' },
        { id: 3, name: 't3' },
      ]);

      await knex('mysql_paths_owner_tags').insert([
        { ownerId: 1, tagId: 1, note: 'a' },
        { ownerId: 1, tagId: 2, note: 'a' },
        { ownerId: 2, tagId: 3, note: 'a' },
      ]);

      await knex('mysql_paths_items').insert([
        {
          id: 1,
          uniq: 'a',
          name: 'i1',
          ownerId: 1,
          num: 9,
          numText: '9',
          meta: JSON.stringify({ n: '9', b: true, o: { x: 1 }, s: 'abc' }),
          metaText: '{"a": 1}',
        },
        {
          id: 2,
          uniq: 'b',
          name: 'i2',
          ownerId: 1,
          num: 10,
          numText: '10',
          meta: JSON.stringify({ n: '10', b: 1 }),
          arr: JSON.stringify([]),
          metaText: '{"a": 2}',
        },
        {
          id: 3,
          uniq: 'c',
          name: 'i3',
          ownerId: 2,
          num: 11,
          numText: '11',
          meta: JSON.stringify({ n: '11', b: false }),
          metaText: '{"a": 1}',
        },
        { id: 4, uniq: 'd', name: 'i4', ownerId: 2, num: 0, numText: '0', meta: null },
      ]);
    });

    const ids = (rows) => rows.map((it) => it.id);

    // Whether the inserts whose ids can't be had from the insert id read their
    // rows back with a `returning` clause: knex's mariadb client, whose test
    // sessions run MariaDB 10.6 and 11.4.
    const returnsRows = knex.client.driverName === 'mariadb';

    // The SQL of the inserts into `table` that `run()` sends through `db`.
    async function insertsInto(table, run, db = knex) {
      const sqls = [];
      const onQuery = (query) => {
        if (
          query.sql.startsWith(`insert into \`${table}\``) ||
          query.sql.startsWith(`insert ignore into \`${table}\``)
        ) {
          sqls.push(query.sql);
        }
      };

      db.on('query', onQuery);
      try {
        return { result: await run(), sqls };
      } finally {
        db.removeListener('query', onQuery);
      }
    }

    // The mariadb driver returns JSON as text, mysql2 parses it.
    const json = (value) => (typeof value === 'string' ? JSON.parse(value) : value);

    describe('casts', () => {
      // Sorting by the cast tells a numeric cast from a text one: as text, '10'
      // and '11' come before '9'.
      const numericCasts = [
        ['castInt()', (it) => it.castInt()],
        ['castBigInt()', (it) => it.castBigInt()],
        ['castFloat()', (it) => it.castFloat()],
        ['castReal()', (it) => it.castReal()],
        ['castDecimal()', (it) => it.castDecimal()],
        ["castTo('integer')", (it) => it.castTo('integer')],
        ["castTo('smallint')", (it) => it.castTo('smallint')],
        ["castTo('double precision')", (it) => it.castTo('double precision')],
        ["castTo('numeric')", (it) => it.castTo('numeric')],
      ];

      for (const [name, cast] of numericCasts) {
        it(`ref() of a text column with ${name} should sort as numbers`, async () => {
          const items = await Item.query(knex)
            .select('id', cast(ref('numText')).as('value'))
            .whereIn('id', [1, 2, 3])
            .orderBy(cast(ref('numText')));

          expect(ids(items)).to.eql([1, 2, 3]);
          expect(items.map((it) => Number(it.value))).to.eql([9, 10, 11]);
        });

        it(`ref() of a JSON field with ${name} should sort as numbers`, async () => {
          const items = await Item.query(knex)
            .select('id')
            .whereIn('id', [1, 2, 3])
            .orderBy(cast(ref('meta:n')));

          expect(ids(items)).to.eql([1, 2, 3]);
        });

        it(`val() with ${name} should cast the value`, async () => {
          const [item] = await Item.query(knex)
            .select(cast(val('7.5')).as('value'))
            .where('id', 1);

          // A cast of the string to an integer type keeps the integer part.
          const expected = /Int|integer|smallint/.test(name) ? 7 : 7.5;
          expect(Number(item.value)).to.equal(expected);
        });
      }

      const textCasts = [
        ['castText()', (it) => it.castText()],
        ["castTo('varchar')", (it) => it.castTo('varchar')],
      ];

      for (const [name, cast] of textCasts) {
        it(`ref() of a number column with ${name} should sort as text`, async () => {
          const items = await Item.query(knex)
            .select('id', cast(ref('num')).as('value'))
            .whereIn('id', [1, 2, 3])
            .orderBy(cast(ref('num')));

          expect(ids(items)).to.eql([2, 3, 1]);
          expect(items.map((it) => it.value)).to.eql(['10', '11', '9']);
        });
      }

      it('castText() of a JSON field should compare case sensitively', async () => {
        // Like `->>`, which returns the text with a binary collation. A cast
        // to CHAR would compare with the collation of the connection. MariaDB
        // 10.6's JSON_UNQUOTE() itself returns utf8mb3_general_ci, so there the
        // comparison ignores the case.
        const version = getMariaDbVersion(knex);
        const ignoresCase = version !== null && version[0] < 11;
        const exact = await Item.query(knex).where(ref('meta:s').castText(), 'abc');
        const otherCase = await Item.query(knex).where(ref('meta:s').castText(), 'ABC');

        expect(ids(exact)).to.eql([1]);
        expect(ids(otherCase)).to.eql(ignoresCase ? [1] : []);
      });

      it('castBool() of a number column should be the number <> 0', async () => {
        const items = await Item.query(knex)
          .select('id', ref('num').castBool().as('value'))
          .orderBy('id');

        expect(items.map((it) => Number(it.value))).to.eql([1, 1, 1, 0]);
      });

      it('val().castBool() should be the value <> 0', async () => {
        const items = await Item.query(knex)
          .where(ref('num').castBool(), val(1).castBool())
          .orderBy('id');

        expect(ids(items)).to.eql([1, 2, 3]);
      });

      it('castBool() of a JSON field should count true and 1 as true', async () => {
        const truthy = await Item.query(knex).where(ref('meta:b').castBool(), true).orderBy('id');
        const falsy = await Item.query(knex).where(ref('meta:b').castBool(), false).orderBy('id');

        expect(ids(truthy)).to.eql([1, 2]);
        expect(ids(falsy)).to.eql([3]);
      });

      it('castJson() of a text column should compare as JSON', async () => {
        // The column has a space after the colon, the value has none.
        const items = await Item.query(knex)
          .where(ref('metaText').castJson(), val({ a: 1 }))
          .orderBy('id');

        expect(ids(items)).to.eql([1, 3]);
      });

      it('castJson() and castTo("json") of a JSON field should select the JSON value', async () => {
        const [item] = await Item.query(knex)
          .select(ref('meta:o').castJson().as('a'), ref('meta:o').castTo('json').as('b'))
          .where('id', 1);

        expect(json(item.a)).to.eql({ x: 1 });
        expect(json(item.b)).to.eql({ x: 1 });
      });
    });

    describe('JSON fields', () => {
      it('whereJsonHasAny() with no keys should find no rows', async () => {
        const items = await Item.query(knex).whereJsonHasAny('meta', []);
        expect(items).to.eql([]);
      });

      it('whereJsonHasAll() with no keys should find every row with a value', async () => {
        const items = await Item.query(knex).whereJsonHasAll('meta', []).orderBy('id');
        expect(ids(items)).to.eql([1, 2, 3]);
      });

      it('a patch of array indexes should start a NULL column as an array', async () => {
        await Item.query(knex).patch({ 'arr:[0]': 'x', 'arr:[1]': 'y' }).whereIn('id', [1, 2]);

        const rows = await knex('mysql_paths_items').select('id', 'arr').orderBy('id');
        expect(rows.map((it) => json(it.arr))).to.eql([['x', 'y'], ['x', 'y'], null, null]);
      });

      it('a patch of a json column and a field expression into it should throw', async () => {
        let error = null;

        try {
          await Item.query(knex)
            .patch({ meta: { a: 1 }, 'meta:b': 2 })
            .where('id', 1);
        } catch (err) {
          error = err;
        }

        expect(error).to.be.an.instanceOf(ValidationError);
        const row = await knex('mysql_paths_items').where('id', 1).first();
        expect(json(row.meta)).to.eql({ n: '9', b: true, o: { x: 1 }, s: 'abc' });
      });
    });

    describe('upserts', () => {
      it('merge() that sets the id should write that id', async () => {
        const item = await Item.query(knex)
          .insert({ uniq: 'a', name: 'y' })
          .onConflict('uniq')
          .merge({ id: 50, name: 'y' });

        const rows = await knex('mysql_paths_items').select('id', 'name').where('uniq', 'a');
        expect(rows).to.eql([{ id: 50, name: 'y' }]);
        expect(item.id).to.equal(50);
      });
    });

    describe('batch inserts', () => {
      if (session.isMariaDb()) {
        it('should compute the ids when the driver returns them as BigInts', async () => {
          // The test sessions make the driver return numbers.
          const bigIntKnex = require('knex')({
            ...session.opt.knexConfig,
            connection: {
              ...session.opt.knexConfig.connection,
              insertIdAsNumber: false,
              bigIntAsNumber: false,
            },
            pool: { min: 0, max: 1 },
          });

          try {
            const items = await Item.query(bigIntKnex).insert([
              { uniq: 'x', name: 'x' },
              { uniq: 'y', name: 'y' },
            ]);

            expect(typeof items[0].id).to.equal('bigint');
            expect(items[1].id).to.equal(items[0].id + 1n);

            const rows = await knex('mysql_paths_items')
              .select('id', 'uniq')
              .whereIn('uniq', ['x', 'y'])
              .orderBy('id');

            expect(rows.map((it) => [String(it.id), it.uniq])).to.eql(
              items.map((it) => [String(it.id), it.uniq]),
            );
          } finally {
            await bigIntKnex.destroy();
          }
        });
      }

      const itemRows = (uniqs) =>
        knex('mysql_paths_items').select('id', 'uniq').whereIn('uniq', uniqs).orderBy('uniq');

      if (returnsRows) {
        // The test sessions add NO_AUTO_VALUE_ON_ZERO to the sql_mode, in which
        // the DEFAULT that knex writes for the missing id of a row, when other
        // rows of the insert have one, is 0 and not the next id. So the batches
        // that mix them use connections with the sql_mode of the server.
        let plainKnex;

        before(() => {
          plainKnex = require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 2 } });
        });

        after(() => plainKnex.destroy());

        it('should return the ids of a batch in which only some rows have an id', async () => {
          const { result: items, sqls } = await insertsInto(
            'mysql_paths_items',
            () =>
              Item.query(plainKnex).insert([
                { id: 1000, uniq: 'x' },
                { uniq: 'y' },
                { id: 2000, uniq: 'z' },
                { uniq: 'zz' },
              ]),
            plainKnex,
          );

          expect(sqls).to.have.length(1);
          expect(sqls[0]).to.match(/ returning `id`$/);
          expect(ids(items)).to.eql([1000, 1001, 2000, 2001]);
          expect(await itemRows(['x', 'y', 'z', 'zz'])).to.eql([
            { id: 1000, uniq: 'x' },
            { id: 1001, uniq: 'y' },
            { id: 2000, uniq: 'z' },
            { id: 2001, uniq: 'zz' },
          ]);
        });

        it('should return the ids of such a batch in a transaction', async () => {
          const items = await Item.transaction(plainKnex, (trx) =>
            Item.query(trx).insert([{ id: 3000, uniq: 'x' }, { uniq: 'y' }]),
          );

          expect(ids(items)).to.eql([3000, 3001]);
        });

        it('should return the id 0 of a row without one in the NO_AUTO_VALUE_ON_ZERO sql_mode', async () => {
          const items = await Item.query(knex).insert([{ id: 7000, uniq: 'x' }, { uniq: 'y' }]);

          expect(ids(items)).to.eql([7000, 0]);
          expect(await itemRows(['x', 'y'])).to.eql([
            { id: 7000, uniq: 'x' },
            { id: 0, uniq: 'y' },
          ]);
        });

        it('should not add a returning clause to a batch whose ids can be computed', async () => {
          const { result: items, sqls } = await insertsInto('mysql_paths_items', () =>
            Item.query(knex).insert([{ uniq: 'x' }, { uniq: 'y' }]),
          );

          expect(sqls).to.have.length(1);
          expect(sqls[0]).to.not.contain('returning');
          expect(await itemRows(['x', 'y'])).to.eql([
            { id: items[0].id, uniq: 'x' },
            { id: items[1].id, uniq: 'y' },
          ]);
        });

        it('should return the ids of the rows that onConflict().ignore() inserts', async () => {
          const { result: items, sqls } = await insertsInto('mysql_paths_items', () =>
            Item.query(knex)
              .insert([{ uniq: 'x' }, { uniq: 'a' }, { uniq: 'y' }])
              .onConflict('uniq')
              .ignore(),
          );

          expect(sqls).to.have.length(1);
          expect(sqls[0]).to.match(/ returning `id`, `uniq`$/);

          const rows = await itemRows(['x', 'y']);
          expect(rows).to.have.length(2);
          // The row with `uniq` 'a' exists, and is ignored.
          expect(ids(items)).to.eql([rows[0].id, undefined, rows[1].id]);
        });

        it('should return the ids of onConflict().ignore() without columns when no row is ignored', async () => {
          const items = await Item.query(knex)
            .insert([{ uniq: 'x' }, { uniq: 'y' }])
            .onConflict()
            .ignore();

          expect(ids(items)).to.eql(ids(await itemRows(['x', 'y'])));
        });

        it('should set no ids when the rows of onConflict().ignore() without columns cannot be matched', async () => {
          const items = await Item.query(knex)
            .insert([{ uniq: 'a' }, { uniq: 'x' }])
            .onConflict()
            .ignore();

          expect(ids(items)).to.eql([undefined, undefined]);
          expect(await itemRows(['x'])).to.have.length(1);
        });

        it('should return the ids of the rows that onConflict().merge() inserts and updates', async () => {
          const items = await Item.query(knex)
            .insert([
              { uniq: 'a', name: 'merged' },
              { uniq: 'x', name: 'new' },
            ])
            .onConflict('uniq')
            .merge();

          const rows = await knex('mysql_paths_items')
            .select('id', 'name')
            .whereIn('uniq', ['a', 'x'])
            .orderBy('uniq');

          expect(rows.map((it) => it.name)).to.eql(['merged', 'new']);
          expect(rows[0].id).to.equal(1);
          expect(ids(items)).to.eql(ids(rows));
        });

        it('insertGraph() should insert the parents with an id apart from the ones without', async () => {
          const { result: graph, sqls } = await insertsInto('mysql_paths_owners', () =>
            Owner.query(knex).insertGraph([
              { id: 500, name: 'g1', items: [{ uniq: 'x' }] },
              { name: 'g2', items: [{ uniq: 'y' }] },
            ]),
          );

          // Also in the NO_AUTO_VALUE_ON_ZERO sql_mode of the test sessions.
          expect(sqls).to.have.length(2);
          expect(sqls.join()).to.not.contain('returning');
          expect(ids(graph)).to.eql([500, 501]);
          expect(
            await knex('mysql_paths_items')
              .select('uniq', 'ownerId')
              .whereIn('uniq', ['x', 'y'])
              .orderBy('uniq'),
          ).to.eql([
            { uniq: 'x', ownerId: 500 },
            { uniq: 'y', ownerId: 501 },
          ]);
        });

        describe('the server version', () => {
          const knexWith = (config) =>
            require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 1 }, ...config });

          it('should not add a returning clause before MariaDB 10.5', async () => {
            const oldKnex = knexWith({ version: '10.4.0-MariaDB' });

            try {
              const error = await Item.query(oldKnex)
                .insert([{ id: 4000, uniq: 'x' }, { uniq: 'y' }])
                .then(
                  () => null,
                  (err) => err,
                );

              expect(error.message).to.contain('Set the id on all rows or none');
              expect(await itemRows(['x', 'y'])).to.eql([]);
            } finally {
              await oldKnex.destroy();
            }
          });

          it('should be learned from the server without a version in the knex config', async () => {
            const learningKnex = knexWith({ version: undefined });
            const insert = (db, id, uniqs) =>
              Item.query(db).insert([{ id, uniq: uniqs[0] }, { uniq: uniqs[1] }]);

            try {
              // Reading the id column connects, before the SQL of the insert is built.
              expect(ids(await insert(learningKnex, 8000, ['x', 'y']))).to.eql([8000, 8001]);
              // The client of a transaction doesn't know the server.
              const items = await Item.transaction(learningKnex, (trx) =>
                insert(trx, 9000, ['z', 'zz']),
              );
              expect(ids(items)).to.eql([9000, 9001]);
            } finally {
              await learningKnex.destroy();
            }
          });
        });
      } else {
        it('should reject a batch in which only some rows have an id', async () => {
          const error = await Item.query(knex)
            .insert([{ id: 1000, uniq: 'x' }, { uniq: 'y' }])
            .then(
              () => null,
              (err) => err,
            );

          expect(error.message).to.contain('Set the id on all rows or none');
          expect(await itemRows(['x', 'y'])).to.eql([]);
        });

        it('should set no ids on a batch with onConflict()', async () => {
          const items = await Item.query(knex)
            .insert([{ uniq: 'x' }, { uniq: 'a' }, { uniq: 'y' }])
            .onConflict('uniq')
            .ignore();

          expect(ids(items)).to.eql([undefined, undefined, undefined]);
          expect(await itemRows(['x', 'y'])).to.have.length(2);
        });
      }
    });

    describe('composite ids that the database generates', () => {
      // The insert statements of the tenant tables that `run()` sends.
      async function inserts(run) {
        const sqls = [];
        const onQuery = (query) => {
          if (/^insert into `mysql_paths_tenant_/.test(query.sql)) {
            sqls.push(query.sql);
          }
        };

        knex.on('query', onQuery);
        try {
          return { result: await run(), sqls };
        } finally {
          knex.removeListener('query', onQuery);
        }
      }

      const ownerRows = () =>
        knex('mysql_paths_tenant_owners').select('id', 'tenant', 'name').orderBy('id');

      const petRows = () =>
        knex('mysql_paths_tenant_pets').select('name', 'ownerTenant', 'ownerId').orderBy('name');

      it('a batch insert without ids should write every row in one insert', async () => {
        const { sqls } = await inserts(() =>
          TenantOwner.query(knex).insert([
            { tenant: 1, name: 'a' },
            { tenant: 2, name: 'b' },
          ]),
        );

        expect(sqls).to.have.length(1);
        const rows = await ownerRows();
        expect(rows.map((it) => [it.tenant, it.name])).to.eql([
          [1, 'a'],
          [2, 'b'],
        ]);
        expect(rows[1].id).to.equal(rows[0].id + 1);
      });

      // MySQL returns the `id` of the first row only. The others are computed
      // from it, as for a single id column.
      it('a batch insert without ids should return the ids of the rows', async () => {
        const owners = await TenantOwner.query(knex).insert([
          { tenant: 1, name: 'a' },
          { tenant: 2, name: 'b' },
        ]);

        const rows = await ownerRows();
        expect(owners.map((it) => it.$id())).to.eql(rows.map((it) => [it.tenant, it.id]));
      });

      // Like the `humps` package, which starts every name with a lower case letter.
      it('a batch insert should return the ids when the knex config renames all columns', async () => {
        const rename = (value) => {
          if (Array.isArray(value)) {
            return value.map(rename);
          }

          if (value === null || typeof value !== 'object') {
            return value;
          }

          return Object.fromEntries(
            Object.entries(value).map(([key, it]) => [key[0].toLowerCase() + key.slice(1), it]),
          );
        };
        const ownKnex = require('knex')({
          ...session.opt.knexConfig,
          pool: { min: 0, max: 1 },
          postProcessResponse: rename,
        });

        try {
          const owners = await TenantOwner.query(ownKnex).insert([
            { tenant: 1, name: 'a' },
            { tenant: 2, name: 'b' },
          ]);

          const rows = await ownerRows();
          expect(owners.map((it) => it.$id())).to.eql(rows.map((it) => [it.tenant, it.id]));
        } finally {
          await ownKnex.destroy();
        }
      });

      it('an insert of one row without an id should return the id of the row', async () => {
        const owner = await TenantOwner.query(knex).insert({ tenant: 1, name: 'a' });

        const [row] = await ownerRows();
        expect(owner.$id()).to.eql([1, row.id]);
      });

      describe('on a MyISAM table that numbers the rows of each tenant', () => {
        const myisamRows = () =>
          knex('mysql_paths_tenant_myisam')
            .select('tenant', 'id', 'name')
            .orderBy(['tenant', 'id']);

        it('an insert of one row should return the id of the row', async () => {
          const first = await TenantMyIsam.query(knex).insert({ tenant: 1, name: 'a' });
          const second = await TenantMyIsam.query(knex).insert({ tenant: 1, name: 'b' });
          const other = await TenantMyIsam.query(knex).insert({ tenant: 2, name: 'c' });

          expect([first.$id(), second.$id(), other.$id()]).to.eql([
            [1, 1],
            [1, 2],
            [2, 1],
          ]);
        });

        // The ids of a multi-row insert aren't consecutive, so they can't be
        // computed from the first one. They are set when the insert returns its
        // rows, and none are set otherwise.
        it('a batch insert should set the ids only when it returns its rows', async () => {
          const owners = await TenantMyIsam.query(knex).insert([
            { tenant: 1, name: 'a' },
            { tenant: 2, name: 'b' },
          ]);

          expect(owners.map((it) => it.id)).to.eql(returnsRows ? [1, 1] : [undefined, undefined]);
          expect(await myisamRows()).to.eql([
            { tenant: 1, id: 1, name: 'a' },
            { tenant: 2, id: 1, name: 'b' },
          ]);
        });

        it('a graph insert should relate the pets to their owners', async () => {
          const { result: graph, sqls } = await inserts(() =>
            TenantMyIsam.query(knex).insertGraph([
              { tenant: 1, name: 'g1', pets: [{ name: 'p1' }] },
              { tenant: 2, name: 'g2', pets: [{ name: 'p2' }] },
            ]),
          );

          // One insert for each owner when the ids of a batch can't be computed,
          // and one for all of them when the insert returns its rows.
          expect(sqls.filter((it) => it.includes('tenant_myisam'))).to.have.length(
            returnsRows ? 1 : 2,
          );

          expect(graph.map((it) => it.$id())).to.eql([
            [1, 1],
            [2, 1],
          ]);
          expect(await petRows()).to.eql([
            { name: 'p1', ownerTenant: 1, ownerId: 1 },
            { name: 'p2', ownerTenant: 2, ownerId: 1 },
          ]);
        });
      });

      it("an insert should not set the id from an AUTO_INCREMENT column that isn't part of it", async () => {
        await knex.raw('alter table mysql_paths_tenant_codes auto_increment = 7');

        const one = await TenantCode.query(knex).insert({ tenant: 1, name: 'a' });
        const many = await TenantCode.query(knex).insert([
          { tenant: 2, name: 'b' },
          { tenant: 3, name: 'c' },
        ]);

        // MySQL returns the value of `seq` as the insert id, which isn't the code.
        // An insert that returns its rows reads the code that the database set.
        const code = returnsRows ? 'none' : undefined;
        expect(one.code).to.equal(code);
        expect(many.map((it) => it.code)).to.eql([code, code]);
        expect(
          await knex('mysql_paths_tenant_codes').select('seq', 'tenant', 'code').orderBy('seq'),
        ).to.eql([
          { seq: 7, tenant: 1, code: 'none' },
          { seq: 8, tenant: 2, code: 'none' },
          { seq: 9, tenant: 3, code: 'none' },
        ]);
      });

      it('a graph insert without ids should insert the owners in one insert', async () => {
        const { sqls } = await inserts(() =>
          TenantOwner.query(knex).insertGraph([
            { tenant: 1, name: 'g1', pets: [{ name: 'p1' }] },
            { tenant: 2, name: 'g2', pets: [{ name: 'p2' }, { name: 'p3' }] },
          ]),
        );

        // One insert for all the owners, and one for all the pets.
        expect(sqls.filter((it) => it.includes('tenant_owners'))).to.have.length(1);
        expect(sqls.filter((it) => it.includes('tenant_pets'))).to.have.length(1);

        const rows = await ownerRows();
        expect(rows.map((it) => [it.tenant, it.name])).to.eql([
          [1, 'g1'],
          [2, 'g2'],
        ]);
        expect((await petRows()).map((it) => [it.name, it.ownerTenant])).to.eql([
          ['p1', 1],
          ['p2', 2],
          ['p3', 2],
        ]);
      });

      // Each owner gets the `id` that MySQL generated, so the pets are written
      // with the ids of their owners.
      it('a graph insert without ids should relate the pets to their owners', async () => {
        const graph = await TenantOwner.query(knex).insertGraph([
          { tenant: 1, name: 'g1', pets: [{ name: 'p1' }] },
          { tenant: 2, name: 'g2', pets: [{ name: 'p2' }] },
        ]);

        const rows = await ownerRows();
        expect(graph.map((it) => it.$id())).to.eql(rows.map((it) => [it.tenant, it.id]));
        expect(await petRows()).to.eql([
          { name: 'p1', ownerTenant: 1, ownerId: rows[0].id },
          { name: 'p2', ownerTenant: 2, ownerId: rows[1].id },
        ]);
      });

      it('a graph insert should batch owners of the same tenant and of other tenants', async () => {
        const { result: graph, sqls } = await inserts(() =>
          TenantOwner.query(knex).insertGraph([
            { tenant: 1, name: 'g1', pets: [{ name: 'p1' }, { name: 'p2' }] },
            { tenant: 1, name: 'g2', pets: [{ name: 'p3' }] },
            { tenant: 2, name: 'g3', pets: [{ name: 'p4' }] },
            { tenant: 3, name: 'g4' },
          ]),
        );

        expect(sqls.filter((it) => it.includes('tenant_owners'))).to.have.length(1);
        expect(sqls.filter((it) => it.includes('tenant_pets'))).to.have.length(1);

        const rows = await ownerRows();
        expect(rows.map((it) => [it.tenant, it.name])).to.eql([
          [1, 'g1'],
          [1, 'g2'],
          [2, 'g3'],
          [3, 'g4'],
        ]);
        expect(graph.map((it) => it.$id())).to.eql(rows.map((it) => [it.tenant, it.id]));
        expect(await petRows()).to.eql([
          { name: 'p1', ownerTenant: 1, ownerId: rows[0].id },
          { name: 'p2', ownerTenant: 1, ownerId: rows[0].id },
          { name: 'p3', ownerTenant: 1, ownerId: rows[1].id },
          { name: 'p4', ownerTenant: 2, ownerId: rows[2].id },
        ]);
      });

      it('upsertGraph() should batch the new owners and relate their pets', async () => {
        const { result: graph, sqls } = await inserts(() =>
          TenantOwner.query(knex).upsertGraph([
            { tenant: 1, name: 'u1', pets: [{ name: 'p1' }] },
            { tenant: 2, name: 'u2', pets: [{ name: 'p2' }] },
          ]),
        );

        expect(sqls.filter((it) => it.includes('tenant_owners'))).to.have.length(1);

        const rows = await ownerRows();
        expect(graph.map((it) => it.$id())).to.eql(rows.map((it) => [it.tenant, it.id]));
        expect(await petRows()).to.eql([
          { name: 'p1', ownerTenant: 1, ownerId: rows[0].id },
          { name: 'p2', ownerTenant: 2, ownerId: rows[1].id },
        ]);
      });

      it("a graph insert should insert rows one at a time when the missing id part isn't AUTO_INCREMENT", async () => {
        const { sqls } = await inserts(() =>
          TenantCode.query(knex).insertGraph([
            { tenant: 1, name: 'a' },
            { tenant: 2, name: 'b' },
          ]),
        );

        expect(sqls.filter((it) => it.includes('tenant_codes'))).to.have.length(
          returnsRows ? 1 : 2,
        );
        expect(
          await knex('mysql_paths_tenant_codes').select('tenant', 'code', 'name').orderBy('tenant'),
        ).to.eql([
          { tenant: 1, code: 'none', name: 'a' },
          { tenant: 2, code: 'none', name: 'b' },
        ]);
      });

      it('a graph insert of ids that $beforeInsert() sets should insert them together', async () => {
        let nextId = 100;

        class HookOwner extends TenantOwner {
          $beforeInsert(context) {
            super.$beforeInsert(context);
            this.id = nextId++;
          }
        }

        const { result: graph, sqls } = await inserts(() =>
          HookOwner.query(knex).insertGraph([
            { tenant: 1, name: 'g1', pets: [{ name: 'p1' }] },
            { tenant: 2, name: 'g2', pets: [{ name: 'p2' }] },
          ]),
        );

        expect(sqls.filter((it) => it.includes('tenant_owners'))).to.have.length(1);
        expect(graph.map((it) => it.$id())).to.eql([
          [1, 100],
          [2, 101],
        ]);
        expect(await ownerRows()).to.eql([
          { id: 100, tenant: 1, name: 'g1' },
          { id: 101, tenant: 2, name: 'g2' },
        ]);
        expect(await petRows()).to.eql([
          { name: 'p1', ownerTenant: 1, ownerId: 100 },
          { name: 'p2', ownerTenant: 2, ownerId: 101 },
        ]);
      });
    });

    describe('returning() on updates and deletes', () => {
      // knex's `mariadb` client adds `returning` to deletes on MariaDB 10.5 and
      // newer, and to updates on MariaDB 13 and newer. Without it (MySQL, the
      // mysql2 client, updates before MariaDB 13, deletes with a join) knex
      // leaves `returning` out with a warning, and the query returns the count.
      const version = getMariaDbVersion(knex);
      const deletesReturn = returnsRows;
      const updatesReturn = returnsRows && version !== null && version[0] >= 13;
      const warnings = [];
      let warnKnex;

      before(() => {
        warnKnex = require('knex')({
          ...session.opt.knexConfig,
          log: { warn: (msg) => warnings.push(msg) },
        });
      });

      beforeEach(() => {
        warnings.length = 0;
      });

      after(() => warnKnex.destroy());

      const owners = () => knex('mysql_paths_owners').select('id', 'name').orderBy('id');

      // The rows a query returns, or its count, and whether knex warned.
      const expectReturned = (result, returns, rows) => {
        if (returns) {
          const models = Array.isArray(result) ? result : [result];
          expect(models.every((it) => it instanceof Owner)).to.equal(true);
          expect(models.map((it) => ({ ...it }))).to.eql(rows);
          expect(warnings).to.eql([]);
        } else {
          expect(result).to.equal(rows.length);
          expect(warnings).to.have.length(1);
          expect(warnings[0]).to.contain('.returning() is not supported');
        }
      };

      it('delete() should return the deleted rows', async () => {
        const result = await Owner.query(warnKnex).delete().where('id', 1).returning('*');

        expectReturned(result, deletesReturn, [{ id: 1, name: 'o1' }]);
        expect(await owners()).to.eql([{ id: 2, name: 'o2' }]);
      });

      it('deleteById() should return the deleted row', async () => {
        const result = await Owner.query(warnKnex).deleteById(2).returning(['id', 'name']);

        expectReturned(result, deletesReturn, [{ id: 2, name: 'o2' }]);
        expect(await owners()).to.eql([{ id: 1, name: 'o1' }]);
      });

      it('$query().delete() should return the deleted row', async () => {
        const owner = await Owner.query(knex).findById(1);
        const result = await owner.$query(warnKnex).delete().returning('*');

        expectReturned(result, deletesReturn, [{ id: 1, name: 'o1' }]);
      });

      it('a delete with a join should return the count', async () => {
        const result = await Owner.query(warnKnex)
          .delete()
          .joinRaw('join mysql_paths_owners as other on other.id = mysql_paths_owners.id')
          .where('mysql_paths_owners.id', 1)
          .returning('*');

        expectReturned(result, false, [{ id: 1, name: 'o1' }]);
        expect(await owners()).to.eql([{ id: 2, name: 'o2' }]);
      });

      it('patch() should return the patched rows with their new values', async () => {
        const result = await Owner.query(warnKnex)
          .patch({ name: 'patched' })
          .whereIn('id', [1, 2])
          .orderBy('id')
          .returning('*');

        expectReturned(result, updatesReturn, [
          { id: 1, name: 'patched' },
          { id: 2, name: 'patched' },
        ]);
        expect(await owners()).to.eql([
          { id: 1, name: 'patched' },
          { id: 2, name: 'patched' },
        ]);
      });

      it('patch().first() should return the patched row', async () => {
        const result = await Owner.query(warnKnex)
          .patch({ name: 'first' })
          .where('id', 2)
          .returning('*')
          .first();

        expectReturned(result, updatesReturn, [{ id: 2, name: 'first' }]);
      });

      it('$query().update() should return the updated row', async () => {
        const owner = await Owner.query(knex).findById(1);
        const result = await owner.$query(warnKnex).update({ name: 'updated' }).returning('*');

        expectReturned(result, updatesReturn, [{ id: 1, name: 'updated' }]);
        expect(await owners()).to.eql([
          { id: 1, name: 'updated' },
          { id: 2, name: 'o2' },
        ]);
      });
    });

    describe('writes with a subquery that reads the written table', () => {
      // MySQL rejects these unless the subquery is wrapped in a derived table.
      // MariaDB runs them as they are.
      const patched = async () => {
        const rows = await knex('mysql_paths_items').select('id').where('name', 'patched');
        return ids(rows).sort();
      };

      it('patch() through a subquery joined to a subquery of the table', async () => {
        const count = await Item.query(knex)
          .patch({ name: 'patched' })
          .whereIn(
            'id',
            Owner.query()
              .join(
                Item.query().select('id', 'ownerId').as('i2'),
                'i2.ownerId',
                'mysql_paths_owners.id',
              )
              .where('mysql_paths_owners.id', 1)
              .select('i2.id'),
          );

        expect(count).to.equal(2);
        expect(await patched()).to.eql([1, 2]);
      });

      it('patch() through a subquery joined to the model class', async () => {
        const count = await Item.query(knex)
          .patch({ name: 'patched' })
          .whereIn(
            'id',
            Owner.query()
              .join(Item, 'mysql_paths_items.ownerId', 'mysql_paths_owners.id')
              .where('mysql_paths_owners.id', 2)
              .select('mysql_paths_items.id'),
          );

        expect(count).to.equal(2);
        expect(await patched()).to.eql([3, 4]);
      });

      it('patch() through a subquery joined to raw() SQL', async () => {
        const count = await Item.query(knex)
          .patch({ name: 'patched' })
          .whereIn(
            'id',
            Owner.query()
              .join(raw('mysql_paths_items as i2'), 'i2.ownerId', 'mysql_paths_owners.id')
              .where('mysql_paths_owners.id', 1)
              .select('i2.id'),
          );

        expect(count).to.equal(2);
        expect(await patched()).to.eql([1, 2]);
      });

      it('patch() of a join table through joinRelated() of the relation', async () => {
        const count = await OwnerTag.query(knex)
          .patch({ note: 'patched' })
          .whereIn(
            'tagId',
            Owner.query().joinRelated('tags').where('tags.name', 't2').select('tags.id'),
          );

        expect(count).to.equal(1);
        const rows = await knex('mysql_paths_owner_tags').where('note', 'patched');
        expect(rows.map((it) => it.tagId)).to.eql([2]);
      });

      it('delete() through a nested joinRelated() that reaches the table', async () => {
        const count = await Tag.query(knex)
          .delete()
          .whereIn(
            'id',
            Item.query()
              .joinRelated('owner.tags')
              .where('mysql_paths_items.id', 3)
              .select('owner:tags.id'),
          );

        expect(count).to.equal(1);
        const rows = await knex('mysql_paths_tags').orderBy('id');
        expect(ids(rows)).to.eql([1, 2]);
      });

      // The first argument of joinRaw() is raw SQL. Its first word ('join')
      // was read as the name of the joined table, so the subquery wasn't
      // wrapped, and MySQL 8.4 rejected the statement with
      // ER_UPDATE_TABLE_USED: "You can't specify target table
      // 'mysql_paths_items' for update in FROM clause".
      it('patch() through a subquery with joinRaw() of the table', async () => {
        const count = await Item.query(knex)
          .patch({ name: 'patched' })
          .whereIn(
            'id',
            Owner.query()
              .joinRaw('join mysql_paths_items as i2 on i2.ownerId = mysql_paths_owners.id')
              .where('mysql_paths_owners.id', 1)
              .select('i2.id'),
          );

        expect(count).to.equal(2);
        expect(await patched()).to.eql([1, 2]);
      });
    });
  });
};
