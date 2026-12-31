const expect = require('expect.js');
const { Model } = require('../../../');

// `limitPerParent(n)` keeps the first `n` related rows of each owner, where
// `limit(n)` keeps `n` rows of all owners together.
module.exports = (session) => {
  describe('limitPerParent()', () => {
    const knex = session.knex;

    class Owner extends Model {
      static tableName = 'lpp_owner';

      static relationMappings = () => ({
        items: {
          relation: Model.HasManyRelation,
          modelClass: Item,
          join: { from: 'lpp_owner.id', to: 'lpp_item.ownerId' },
        },
        tags: {
          relation: Model.ManyToManyRelation,
          modelClass: Tag,
          join: {
            from: 'lpp_owner.id',
            through: { from: 'lpp_owner_tag.ownerId', to: 'lpp_owner_tag.tagId', extra: ['rank'] },
            to: 'lpp_tag.id',
          },
        },
      });
    }

    class Item extends Model {
      static tableName = 'lpp_item';
    }

    class Tag extends Model {
      static tableName = 'lpp_tag';
    }

    const names = (models) => models.map((model) => model.name);

    before(async () => {
      for (const table of ['lpp_owner_tag', 'lpp_item', 'lpp_tag', 'lpp_owner']) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema
        .createTable('lpp_owner', (table) => {
          table.integer('id').primary();
        })
        .createTable('lpp_item', (table) => {
          table.integer('id').primary();
          table.integer('ownerId');
          table.string('name');
          table.integer('size');
        })
        .createTable('lpp_tag', (table) => {
          table.integer('id').primary();
          table.string('name');
        })
        .createTable('lpp_owner_tag', (table) => {
          table.integer('ownerId');
          table.integer('tagId');
          table.integer('rank');
        });

      await knex('lpp_owner').insert([{ id: 1 }, { id: 2 }, { id: 3 }]);
      await knex('lpp_item').insert([
        { id: 1, ownerId: 1, name: 'a', size: 3 },
        { id: 2, ownerId: 1, name: 'b', size: 1 },
        { id: 3, ownerId: 1, name: 'c', size: 2 },
        { id: 4, ownerId: 2, name: 'd', size: 5 },
        { id: 5, ownerId: 2, name: 'e', size: 4 },
        { id: 6, ownerId: 2, name: 'f', size: 6 },
      ]);
      await knex('lpp_tag').insert([
        { id: 1, name: 'x' },
        { id: 2, name: 'y' },
        { id: 3, name: 'z' },
      ]);
      // Tag x is the first of owner 1 and the last of owner 2.
      await knex('lpp_owner_tag').insert([
        { ownerId: 1, tagId: 1, rank: 1 },
        { ownerId: 1, tagId: 2, rank: 2 },
        { ownerId: 1, tagId: 3, rank: 3 },
        { ownerId: 2, tagId: 3, rank: 1 },
        { ownerId: 2, tagId: 2, rank: 2 },
        { ownerId: 2, tagId: 1, rank: 3 },
      ]);

      for (const modelClass of [Owner, Item, Tag]) {
        modelClass.knex(knex);
      }
    });

    after(async () => {
      for (const table of ['lpp_owner_tag', 'lpp_item', 'lpp_tag', 'lpp_owner']) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    it('should fetch the first rows of each owner in the order of the query', async () => {
      const owners = await Owner.query()
        .orderBy('id')
        .withGraphFetched('items(firstTwo)')
        .modifiers({ firstTwo: (query) => query.orderBy('size', 'desc').limitPerParent(2) });

      expect(owners.map((owner) => names(owner.items))).to.eql([['a', 'c'], ['f', 'd'], []]);
    });

    it('should fetch the first related rows of each owner through a join table', async () => {
      const owners = await Owner.query()
        .orderBy('id')
        .withGraphFetched('tags(firstOne)')
        .modifiers({ firstOne: (query) => query.orderBy('rank').limitPerParent(1) });

      expect(owners.map((owner) => names(owner.tags))).to.eql([['x'], ['z'], []]);
    });

    it('should count only the rows that the where clauses keep', async () => {
      const owners = await Owner.query()
        .orderBy('id')
        .withGraphFetched('items(filtered)')
        .modifiers({
          filtered: (query) =>
            query.where('size', '>', 4).orWhere('name', 'b').orderBy('name').limitPerParent(1),
        });

      expect(owners.map((owner) => names(owner.items))).to.eql([['b'], ['d'], []]);
    });

    it('should keep the first rows of each owner of relatedQuery().for()', async () => {
      const items = await Owner.relatedQuery('items')
        .for([1, 2])
        .orderBy('ownerId')
        .orderBy('name')
        .limitPerParent(1);

      expect(names(items)).to.eql(['a', 'd']);
    });

    it('should keep the first rows of one owner of $relatedQuery()', async () => {
      const owner = await Owner.query().findById(2);
      const items = await owner.$relatedQuery('items').orderBy('size').limitPerParent(2);

      expect(names(items)).to.eql(['e', 'd']);
    });

    it('should keep no rows with a limit of 0', async () => {
      const owners = await Owner.query()
        .orderBy('id')
        .withGraphFetched('items(none)')
        .modifiers({ none: (query) => query.limitPerParent(0) });

      expect(owners.map((owner) => owner.items)).to.eql([[], [], []]);
    });

    it('should group the rows that it keeps', async () => {
      const itemCounts = () =>
        Owner.relatedQuery('items')
          .for([1, 2])
          .select('ownerId')
          .count('* as n')
          .groupBy('ownerId')
          .orderBy('ownerId')
          .limitPerParent(2);
      const tagCounts = Owner.relatedQuery('tags')
        .for([1, 2])
        .select('lpp_owner_tag.ownerId')
        .count('* as n')
        .groupBy('lpp_owner_tag.ownerId')
        .orderBy('lpp_owner_tag.ownerId')
        .limitPerParent(2);
      const counts = (rows) => rows.map(({ ownerId, n }) => [ownerId, Number(n)]);

      expect(counts(await itemCounts())).to.eql([
        [1, 2],
        [2, 2],
      ]);
      expect(counts(await tagCounts)).to.eql([
        [1, 2],
        [2, 2],
      ]);
      expect(await itemCounts().havingRaw('count(*) > 2')).to.eql([]);
      expect(await itemCounts().havingRaw('count(*) = 2')).to.have.length(2);
    });

    it('should keep the rows of a union', async () => {
      const items = await Owner.relatedQuery('items')
        .for([1, 2])
        .select('name')
        .where('size', '>', 2)
        .limitPerParent(1)
        .unionAll(Item.query().select('name').where('name', 'f'))
        .orderBy('name');

      expect(names(items)).to.eql(['a', 'd', 'f']);
    });

    it('should throw outside of a query of a relation', async () => {
      const error = await Item.query()
        .limitPerParent(1)
        .catch((err) => err);

      expect(error.message).to.match(
        /^limitPerParent\(\) can only be used in a find query of a relation/,
      );
      expect(error.message).not.to.contain('withGraphJoined');
    });

    it('should throw in a query with withGraphJoined(), which joins all its relations', async () => {
      const first = (query) => query.limitPerParent(1);

      for (const query of [
        Owner.query().withGraphJoined('items(first)'),
        Owner.query().withGraphJoined('tags').withGraphFetched('items(first)'),
        Owner.query().withGraphFetched('items(first)').withGraphJoined('tags'),
      ]) {
        const error = await query.modifiers({ first }).catch((err) => err);

        expect(error.message).to.match(
          /^limitPerParent\(\) can only be used in a find query of a relation/,
        );
        expect(error.message).to.contain('This query has withGraphJoined()');
      }
    });

    it('should throw for a limit that is not a non-negative integer', () => {
      expect(() => Item.query().limitPerParent(-1)).to.throwException(/non-negative integer/);
      expect(() => Item.query().limitPerParent(1.5)).to.throwException(/non-negative integer/);
    });
  });
};
