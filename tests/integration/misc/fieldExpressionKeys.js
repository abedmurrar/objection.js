const { expect } = require('chai');
const { Model, val } = require('../../../');

module.exports = (session) => {
  // Field expression patches write into json columns.
  if (!session.isPostgres() && !session.isMySql()) {
    return;
  }

  describe('field expressions in patch() and merge() built more than once (#53)', () => {
    const knex = session.knex;

    class Item extends Model {
      static get tableName() {
        return 'field_expression_keys';
      }

      static get jsonAttributes() {
        return ['meta'];
      }
    }

    before(() => {
      return knex.schema
        .dropTableIfExists('field_expression_keys')
        .createTable('field_expression_keys', (table) => {
          table.integer('id').primary();
          table.jsonb('meta');
        });
    });

    after(() => {
      return knex.schema.dropTableIfExists('field_expression_keys');
    });

    beforeEach(async () => {
      await knex('field_expression_keys').delete();
      await knex('field_expression_keys').insert({ id: 1, meta: JSON.stringify({ size: 1 }) });
    });

    it('patch() should write the json path when the query was built before', async () => {
      const query = Item.query(knex).patch({ 'meta:color': 'red' }).where('id', 1);
      query.toKnexQuery();
      query.clone().toKnexQuery();
      expect(await query).to.equal(1);
      const item = await Item.query(knex).findById(1);
      expect(item.meta).to.eql({ size: 1, color: 'red' });
    });

    it('merge() should write the json path when the query was built before', async () => {
      const query = Item.query(knex)
        .insert({ id: 1 })
        .onConflict('id')
        .merge({ 'meta:color': 'red' });
      query.toKnexQuery();
      await query;
      const item = await Item.query(knex).findById(1);
      expect(item.meta).to.eql({ size: 1, color: 'red' });
    });

    // MySQL has no alias of the table in an insert.
    const itPostgres = session.isPostgres() ? it : it.skip;

    itPostgres('merge() should write the json path of an aliased table', async () => {
      await Item.query(knex)
        .alias('item')
        .insert({ id: 1 })
        .onConflict('id')
        .merge({ 'meta:color': 'red', 'meta:size': 2 });
      const item = await Item.query(knex).findById(1);
      expect(item.meta).to.eql({ size: 2, color: 'red' });
    });

    it('patch() should write the items of an array by their index, and a field after the one it is in', async () => {
      await knex('field_expression_keys').where('id', 1).update({ meta: null });
      await Item.query(knex)
        .findById(1)
        .patch({ 'meta:[0]': val('a').castJson(), 'meta:[1]': 'b', 'meta:[2]': 'c' });
      expect((await Item.query(knex).findById(1)).meta).to.eql(['a', 'b', 'c']);

      await Item.query(knex)
        .findById(1)
        .patch({ 'meta:[0]': val({ size: 1 }).castJson(), 'meta:[0].color': 'red' });
      expect((await Item.query(knex).findById(1)).meta).to.eql([
        { size: 1, color: 'red' },
        'b',
        'c',
      ]);
    });

    it('patchAndFetchById() should not return the field expression keys', async () => {
      const item = await Item.query(knex).patchAndFetchById(1, { 'meta:color': 'red' });
      expect(item).not.to.have.property('meta:color');
      expect(item.meta).to.eql({ size: 1, color: 'red' });
    });

    it('$query().patch() should not set the field expression keys on the instance', async () => {
      const item = await Item.query(knex).findById(1);
      await item.$query(knex).patch({ 'meta:color': 'red' });
      expect(item).not.to.have.property('meta:color');
    });

    // From the tests of ditojs/objection 4de76639 (dito #204).
    describe('with pickJsonSchemaProperties', () => {
      class PickItem extends Item {
        static get pickJsonSchemaProperties() {
          return true;
        }

        static get jsonSchema() {
          return {
            type: 'object',
            properties: { id: { type: 'integer' }, meta: { type: 'object' } },
          };
        }
      }

      it('patch() should pick a field expression by its json column', async () => {
        expect(await PickItem.query(knex).patch({ 'meta:color': 'red' }).where('id', 1)).to.equal(
          1,
        );
        await PickItem.query(knex).patch({ 'meta:size': 2, 'other:a': 1 }).where('id', 1);
        const item = await Item.query(knex).findById(1);
        expect(item.meta).to.eql({ size: 2, color: 'red' });
      });

      it('upsertGraph() should write a field expression to the json path', async () => {
        await PickItem.query(knex).upsertGraph({ id: 1, 'meta:color': 'red' });
        const item = await Item.query(knex).findById(1);
        expect(item.meta).to.eql({ size: 1, color: 'red' });
      });
    });

    it('upsertGraph() should write a field expression to the json path', async () => {
      await Item.query(knex).upsertGraph({ id: 1, 'meta:color': 'red' });
      const item = await Item.query(knex).findById(1);
      expect(item.meta).to.eql({ size: 1, color: 'red' });
    });
  });
};
