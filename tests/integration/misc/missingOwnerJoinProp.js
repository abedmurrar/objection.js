const expect = require('expect.js');
const { Model } = require('../../../');
const { resetDeprecations } = require('../../../lib/utils/deprecate');

// Owner models without the join property of a relation get nothing, which is
// now logged (Vincit #2280).
module.exports = (session) => {
  describe('fetching a relation of owners without the join property (Vincit #2280)', () => {
    const knex = session.knex;
    let warnings;
    let originalWarn;

    class Kind extends Model {
      static tableName = 'owner_join_kind';

      static relationMappings = () => ({
        meals: {
          relation: Model.HasManyRelation,
          modelClass: Meal,
          join: { from: 'owner_join_kind.id', to: 'owner_join_meal.kindId' },
        },
        // The rows have `kindId`.
        misspelledMeals: {
          relation: Model.HasManyRelation,
          modelClass: Meal,
          join: { from: 'owner_join_kind.id', to: 'owner_join_meal.KindId' },
        },
      });
    }

    class Meal extends Model {
      static tableName = 'owner_join_meal';

      static relationMappings = () => ({
        kind: {
          relation: Model.BelongsToOneRelation,
          modelClass: Kind,
          join: { from: 'owner_join_meal.kindId', to: 'owner_join_kind.id' },
        },
        // The owner table has no `KindId` column.
        misspelledKind: {
          relation: Model.BelongsToOneRelation,
          modelClass: Kind,
          join: { from: 'owner_join_meal.KindId', to: 'owner_join_kind.id' },
        },
      });
    }

    before(async () => {
      await knex.schema.dropTableIfExists('owner_join_meal');
      await knex.schema.dropTableIfExists('owner_join_kind');
      await knex.schema.createTable('owner_join_kind', (table) => {
        table.integer('id').primary();
        table.string('name');
      });
      await knex.schema.createTable('owner_join_meal', (table) => {
        table.integer('id').primary();
        table.string('name');
        table.integer('kindId');
      });
      await knex('owner_join_kind').insert({ id: 1, name: 'lunch' });
      await knex('owner_join_meal').insert([
        { id: 1, name: 'soup', kindId: 1 },
        { id: 2, name: 'bread', kindId: null },
      ]);
    });

    after(async () => {
      await knex.schema.dropTableIfExists('owner_join_meal');
      await knex.schema.dropTableIfExists('owner_join_kind');
    });

    beforeEach(() => {
      resetDeprecations();
      warnings = [];
      originalWarn = console.warn;
      console.warn = (message) => warnings.push(message);
    });

    afterEach(() => {
      console.warn = originalWarn;
      resetDeprecations();
    });

    it('should warn when the relation mapping names a column that the owner table lacks', async () => {
      const meals = await Meal.query(knex).withGraphFetched('misspelledKind').orderBy('id');

      expect(meals.map((meal) => meal.misspelledKind)).to.eql([null, null]);
      expect(warnings).to.eql([
        'Fetching relation "misspelledKind" of Meal: some owner models are missing the join ' +
          'property "owner_join_meal.KindId", so nothing is fetched for them. Check that the ' +
          'relation mapping names a column of the owner table, and that the owner models ' +
          'were fetched with it.',
      ]);
    });

    it('should warn when the owner model was fetched without the join column', async () => {
      const meal = await Meal.query(knex).select('id', 'name').findById(1);

      expect(await meal.$relatedQuery('kind', knex)).to.equal(undefined);
      expect(warnings).to.have.length(1);
      expect(warnings[0]).to.contain('missing the join property "owner_join_meal.kindId"');
    });

    it('should not warn for owners whose join property is null', async () => {
      const meals = await Meal.query(knex).withGraphFetched('kind').orderBy('id');

      expect(meals.map((meal) => meal.kind && meal.kind.name)).to.eql(['lunch', null]);
      expect(warnings).to.eql([]);
    });

    // The names of columns have no case in MySQL and SQLite.
    if (!session.isPostgres()) {
      it('should warn when the related rows have the join column in another case', async () => {
        const kinds = await Kind.query(knex).withGraphFetched('[meals, misspelledMeals]');

        expect(kinds[0].meals.map((meal) => meal.id)).to.eql([1]);
        expect(kinds[0].misspelledMeals).to.eql([]);
        expect(warnings).to.eql([
          'Fetching relation "misspelledMeals" of Kind: the related rows have no ' +
            '"owner_join_meal.KindId", so no owner gets them. Check that the relation mapping ' +
            'names the column as the rows have it, also when knex converts the names, like ' +
            'knexSnakeCaseMappers() does.',
        ]);
      });
    }

    it('should not warn when no rows are related', async () => {
      const kinds = await Kind.query(knex)
        .withGraphFetched('meals')
        .modifyGraph('meals', (query) => query.where('name', 'cake'));

      expect(kinds[0].meals).to.eql([]);
      expect(warnings).to.eql([]);
    });
  });
};
