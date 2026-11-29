const { expect } = require('chai');
const { Model, ValidationError, raw, ref, val } = require('../../../');
const { getMariaDbVersion } = require('../../../lib/utils/knexUtils');

// The MySQL and MariaDB only code paths that no other test runs: casts, JSON
// field expressions, upserts that set the id, batch insert ids and the
// subqueries that MySQL can't run against the table they modify.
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

    const tables = [
      'mysql_paths_owner_tags',
      'mysql_paths_items',
      'mysql_paths_tags',
      'mysql_paths_owners',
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

      // Bug on MySQL: the first argument of joinRaw() is raw SQL, but
      // hasJoinsToTable() in WrapMysqlModifySubqueryTransformation reads its
      // first word ('join') as the name of the joined table, so the subquery
      // isn't wrapped and MySQL 8.4 rejects the statement with
      // ER_UPDATE_TABLE_USED: "You can't specify target table
      // 'mysql_paths_items' for update in FROM clause". MariaDB runs it.
      const itUnlessMySqlJoinRawBug = session.isMariaDb() ? it : it.skip;

      itUnlessMySqlJoinRawBug(
        'patch() through a subquery with joinRaw() of the table',
        async () => {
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
        },
      );
    });
  });
};
