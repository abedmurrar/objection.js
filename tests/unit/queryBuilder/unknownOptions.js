const expect = require('expect.js');
const Knex = require('knex');
const {
  Model,
  fn,
  knexSnakeCaseMappers,
  ref,
  snakeCaseMappers,
  transaction,
} = require('../../../');

// Options with a typing mistake were left out without an error.
describe('unknown options', () => {
  const knex = Knex({ client: 'mysql2' });

  class Pet extends Model {
    static tableName = 'pets';
  }

  class Person extends Model {
    static tableName = 'persons';

    static relationMappings = {
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Pet,
        join: { from: 'persons.id', to: 'pets.ownerId' },
      },
    };
  }

  const query = () => Person.query(knex);
  const person = Person.fromJson({ id: 1 });

  after(() => knex.destroy());

  for (const [name, call, option] of [
    ['withGraphFetched()', (opt) => query().withGraphFetched('pets', opt), { maxBatchSzie: 1 }],
    ['withGraphFetched()', (opt) => query().withGraphFetched('pets(f)', opt), { f: () => {} }],
    ['withGraphJoined()', (opt) => query().withGraphJoined('pets', opt), { joinType: 'innerJoin' }],
    ['fetchGraph()', (opt) => Person.fetchGraph(person, 'pets', opt), { trx: knex }],
    ['fetchGraph()', (opt) => person.$fetchGraph('pets', opt), { trx: knex }],
    ['joinRelated()', (opt) => query().joinRelated('pets', opt), { as: 'p' }],
    ['timeout()', (opt = {}) => query().timeout(100, opt), { canel: true }],
    ['fn.groupConcat()', (opt) => fn.groupConcat('name', opt), { seperator: ';' }],
    ['fn.trim()', (opt) => fn.trim(ref('name'), opt), { sides: 'leading' }],
    ['fn.char()', (opt) => fn.char(65, opt), { charset: 'utf8mb4' }],
    ['fn.match()', (opt) => fn.match(ref('name'), 'a', opt), { modus: 'boolean' }],
    ['fn.jsonValue()', (opt) => fn.jsonValue(ref('a'), '$.b', opt), { type: 'signed' }],
    ['snakeCaseMappers()', (opt) => snakeCaseMappers(opt), { uppercase: true }],
    ['knexSnakeCaseMappers()', (opt) => knexSnakeCaseMappers(opt), { uppercase: true }],
  ]) {
    const [key] = Object.keys(option);

    it(`${name} throws for ${key}`, () => {
      expect(() => call(option)).to.throwException((err) => {
        expect(err.message).to.contain(`${name}: unknown option "${key}". The known options: `);
      });
      call(undefined);
      call({});
    });
  }

  it('updateMany() and patchMany() reject for batchsize', async () => {
    for (const method of ['updateMany', 'patchMany']) {
      const err = await query()
        [method]([{ id: 1, name: 'a' }], { batchsize: 1 })
        .then(
          () => null,
          (err) => err,
        );

      expect(err).to.be.an(Error);
      expect(err.message).to.contain(
        `${method}(): unknown option "batchsize". The known options: batchSize.`,
      );
    }
  });

  it('every way to start a transaction rejects', async () => {
    const config = { isolation: 'serializable' };

    for (const start of [
      () => Person.bindKnex(knex).transaction(() => {}, config),
      () => Person.transaction(knex, () => {}, config),
      () => transaction(knex, () => {}, config),
      () => transaction(Person.bindKnex(knex), () => {}, config),
      () => transaction.start(knex, config),
      () => Person.startTransaction(knex, config),
    ]) {
      const err = await start().then(
        () => null,
        (err) => err,
      );

      expect(err).to.be.an(Error);
      expect(err.message).to.contain(
        'unknown option "isolation". The known options: isolationLevel',
      );
    }
  });

  it('the known options still work', () => {
    query().withGraphFetched('pets', { maxBatchSize: 10, skipFetched: true });
    query().withGraphJoined('pets', {
      joinOperation: 'innerJoin',
      minimize: true,
      separator: '_',
      aliases: { pets: 'p' },
    });
    query().joinRelated('pets', { alias: 'p', aliases: { pets: 'p' }, on: {} });
    query().timeout(100, { cancel: true });
    snakeCaseMappers({ upperCase: true, preserveJsonKeys: false });
    // One object for both.
    knexSnakeCaseMappers({ upperCase: true, preserveJsonKeys: false });
  });
});
