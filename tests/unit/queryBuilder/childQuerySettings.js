const Knex = require('knex');
const expect = require('expect.js');
const mockKnex = require('../../../testUtils/mockKnex');
const { Model } = require('../../../');

// The queries that a query starts get its settings, like the schema, the context
// and the connection. A setting that one of them changes, e.g. in the modifier of a
// relation, is its own: the other relations and the query that started it keep
// theirs.
describe('settings of the queries that a query starts', () => {
  const SETTINGS = {
    'withSchema()': (query) => query.withSchema('s2'),
    'alias()': (query) => query.alias('x'),
    'from()': (query) => query.from('others'),
    'table()': (query) => query.table('others'),
    'context()': (query) => query.context({ tenant: 2 }),
    'clearContext()': (query) => query.clearContext(),
    'sqlTags()': (query) => query.sqlTags({ job: 'b' }),
    'timeout()': (query) => query.timeout(200),
    'transacting()': (query, { other }) => query.transacting(other),
    'knex()': (query, { other }) => query.knex(other),
  };

  for (const client of ['mysql2', 'pg', 'sqlite3']) {
    describe(client, () => {
      let queries;

      const createKnex = (name) =>
        mockKnex(Knex({ client, useNullAsDefault: client === 'sqlite3' }), function (_, __, args) {
          const { sql, bindings, timeout } = this.toSQL();
          queries.push({ connection: name, sql, bindings, timeout: timeout || null });
          const rows = [{ id: 1, parentId: 1, tenant: null }];
          return Promise.resolve(rows).then(...args);
        });

      const knex = createKnex('own');
      const other = createKnex('other');

      class Base extends Model {
        static tableMetadata = () => ({ columns: ['id', 'parentId'] });

        // What the hooks of the query see.
        $afterFind({ tenant }) {
          this.tenant = tenant ?? null;
        }
      }

      class Toy extends Base {
        static tableName = 'toys';
      }

      class Person extends Base {
        static tableName = 'people';
        static relationMappings = () => ({
          toys: hasMany(Toy, 'toys'),
          otherToys: hasMany(Toy, 'toys'),
          kids: hasMany(Person, 'people'),
          games: {
            relation: Model.ManyToManyRelation,
            modelClass: Toy,
            join: {
              from: 'people.id',
              through: { from: 'plays.personId', to: 'plays.toyId' },
              to: 'toys.id',
            },
          },
        });
      }

      const hasMany = (modelClass, table) => ({
        relation: Model.HasManyRelation,
        modelClass,
        join: { from: 'people.id', to: `${table}.parentId` },
      });

      // The queries that `run` runs, and what it returns.
      const queriesOf = async (run) => {
        queries = [];
        const result = JSON.parse(JSON.stringify(await run()));
        return { queries, result };
      };

      const start = () =>
        Person.query(knex)
          .context({ tenant: 1 })
          .sqlTags({ route: '/a' })
          .modifiers({ change: (query) => change(query, { other }) });

      let change;

      for (const [name, set] of Object.entries(SETTINGS)) {
        for (const own of ['', ' of a query with a schema']) {
          const query = () => (own ? start().withSchema('s1') : start());

          it(`should keep ${name} to its relation${own}`, async () => {
            change = set;

            for (const graph of [
              '[toys(change), otherToys, kids]',
              '[otherToys, kids, toys(change)]',
            ]) {
              const all = await queriesOf(() => query().withGraphFetched(graph));
              const alone = await queriesOf(() => query().withGraphFetched('toys(change)'));
              const others = await queriesOf(() => query().withGraphFetched('[otherToys, kids]'));
              const [root, changed] = alone.queries;
              const [, ...rest] = others.queries;

              expect(all.queries).to.eql(
                graph.startsWith('[toys') ? [root, changed, ...rest] : [root, ...rest, changed],
              );
              expect(all.result).to.eql([{ ...others.result[0], toys: alone.result[0].toys }]);
            }
          });

          it(`should keep ${name} to a query that a hook starts${own}`, async () => {
            const run = (change) =>
              queriesOf(() =>
                query().runAfter(async (people, builder) => {
                  await change(Toy.query().childQueryOf(builder), { other });
                  await Toy.query().childQueryOf(builder);
                  return { people, tenant: builder.context().tenant };
                }),
              );

            const plain = await run((query) => query);
            const changed = await run(set);

            expect(changed.queries[2]).to.eql(plain.queries[2]);
            expect(changed.result).to.eql(plain.result);
          });
        }
      }

      describe('of a joined relation', () => {
        const sqlOf = (query) => query.toKnexQuery().toSQL().sql.replace(/[`"]/g, '');
        const joinOf = (sql, alias) =>
          sql.match(
            new RegExp(`join (?:(?! join ).)*\\b${alias} on .*?(?= (?:left|inner) join|$)`),
          )[0];
        const toys = '(select toys.* from s2.toys) as toys on toys.parentId = people.id';

        for (const [name, start] of Object.entries({
          'withGraphJoined()': (graph) => Person.query(knex).withGraphJoined(graph),
          'joinRelated()': (graph) => Person.query(knex).joinRelated(graph),
        })) {
          it(`should use the table of the relation: ${name}`, () => {
            for (const from of ['from()', 'table()']) {
              for (const relations of ['toys(change), otherToys', 'otherToys, toys(change)']) {
                const query = start(`[${relations}]`).modifiers({ change: SETTINGS[from] });

                expect(joinOf(sqlOf(query), 'toys')).to.contain('join others as toys on ');
                expect(joinOf(sqlOf(query), 'otherToys')).to.contain('join toys as otherToys on ');
              }
            }
          });

          it(`should use the schema of the relation: ${name}`, () => {
            const query = start('[toys(change), otherToys]').modifiers({
              change: SETTINGS['withSchema()'],
            });

            expect(joinOf(sqlOf(query), 'toys')).to.contain(toys);
            expect(joinOf(sqlOf(query), 'otherToys')).to.contain('join toys as otherToys on ');
            expect(sqlOf(query)).to.contain('from people');

            query.withSchema('s1');
            expect(joinOf(sqlOf(query), 'toys')).to.contain(toys);
            expect(joinOf(sqlOf(query), 'otherToys')).to.contain('join s1.toys as otherToys on ');

            // The same schema needs no subquery.
            query.withSchema('s2');
            expect(joinOf(sqlOf(query), 'toys')).to.contain('join s2.toys on ');
          });

          it(`should use the table and the schema of a many-to-many relation: ${name}`, () => {
            const { 'from()': from, 'withSchema()': withSchema } = SETTINGS;
            const sqlWith = (change) => sqlOf(start('[games(change), toys]').modifiers({ change }));

            expect(joinOf(sqlWith(from), 'games')).to.contain('join others as games on ');
            expect(joinOf(sqlWith(withSchema), 'games')).to.contain(
              'join (select toys.* from s2.toys) as games on ',
            );

            for (const change of [from, withSchema]) {
              expect(joinOf(sqlWith(change), 'games_join')).to.contain(
                'join plays as games_join on ',
              );
              expect(joinOf(sqlWith(change), 'toys')).to.contain('join toys on ');
            }
          });
        }
      });

      it('should keep what only the running query reads', () => {
        const parent = start();
        const child = Toy.query().childQueryOf(parent);
        const { signal } = new AbortController();

        child.signal(signal).usePrimary().debug();
        expect(child.internalContext()).to.have.property('signal', signal);
        expect(child.internalContext()).to.have.property('primary', true);
        expect(child.internalOptions()).to.have.property('debug', true);
        expect(parent.internalContext().signal).to.not.equal(signal);
        expect(parent.internalContext().primary).to.not.equal(true);
        expect(parent.internalOptions()).to.have.property('debug', false);
        expect(parent.internalContext().onBuild).to.eql([]);
      });

      it('should share the object of the context', async () => {
        const { result } = await queriesOf(() =>
          Person.query(knex)
            .context({ tenant: 1 })
            .runBefore((_, builder) => {
              builder.context().tenant = 3;
            })
            .withGraphFetched('[toys, kids.toys]'),
        );

        expect(result[0].tenant).to.equal(3);
        expect(result[0].toys[0].tenant).to.equal(3);
        expect(result[0].kids[0].toys[0].tenant).to.equal(3);
      });

      it('should give the hooks the connection of their query', async () => {
        const seen = [];
        const names = new Map([
          [knex, 'own'],
          [other, 'other'],
        ]);

        class Hooked extends Toy {
          static afterFind({ context }) {
            seen.push(names.get(context.transaction));
          }
        }

        const query = Hooked.query(knex).context({ tenant: 1 });
        await queriesOf(() => query.clone().transacting(other));
        await queriesOf(() => query);
        await queriesOf(() =>
          start().runAfter(async (_, builder) => {
            await Hooked.query().childQueryOf(builder).transacting(other);
            return Hooked.query().childQueryOf(builder);
          }),
        );

        expect(seen).to.eql(['other', 'own', 'other', 'own']);
      });

      it('should use the last schema', async () => {
        const last = await queriesOf(() => start().withSchema('s2').withGraphFetched('toys'));

        for (const query of [
          () => start().withSchema('s1').withSchema('s2').withGraphFetched('toys'),
          () => start().withSchema('s1').clone().withSchema('s2').withGraphFetched('toys'),
        ]) {
          expect(await queriesOf(query)).to.eql(last);
        }

        expect(last.queries[1].sql).to.contain('s2');
      });

      it('should use the schema of the relation', async () => {
        change = SETTINGS['withSchema()'];
        const { queries } = await queriesOf(() =>
          start().withSchema('s1').withGraphFetched('[kids(change).toys, otherToys]'),
        );
        const schemas = queries.map(({ sql }) => sql.match(/from .(s\d)/)[1]);

        // The toys of the kids are loaded by the query of the kids.
        expect(schemas.sort()).to.eql(['s1', 's1', 's2', 's2']);
      });
    });
  }
});
