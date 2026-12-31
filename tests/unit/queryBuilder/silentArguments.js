const expect = require('expect.js');
const Knex = require('knex');
const { Model, fn, raw, ref, val } = require('../../../');

// Arguments that were left out, or written as something else, without an error.
describe('arguments that were left out without an error', () => {
  for (const client of ['mysql2', 'pg', 'better-sqlite3']) {
    describe(client, () => {
      const knex = Knex({ client, useNullAsDefault: true });
      const quote = (sql) => (client === 'pg' ? sql.replaceAll('`', '"') : sql);

      class Movie extends Model {
        static tableName = 'movies';
        static jsonAttributes = ['meta'];
      }

      const compile = (query) => {
        const { sql, bindings } = query.toKnexQuery().toSQL();
        return { sql, bindings };
      };
      const expectError = (query, text) => {
        expect(() => query.toKnexQuery()).to.throwException((err) => {
          expect(err.message).to.contain(text);
        });
      };

      after(() => knex.destroy());

      describe('orderBy([...])', () => {
        it('throws for an object without a column', () => {
          const text = "or an object like { column: 'title', order: 'desc' }";

          expectError(Movie.query(knex).orderBy([{ title: 'desc' }]), text);
          expectError(Movie.query(knex).orderBy(['id', { title: 'desc' }]), text);
          expectError(Movie.query(knex).orderBy([{ title: 'desc', nulls: 'last' }]), text);
          expectError(Movie.query(knex).orderBy([{}]), text);
        });

        it('throws for a function, null and true', () => {
          expectError(Movie.query(knex).orderBy([(query) => query.select('id')]), 'orderBy()');
          expectError(Movie.query(knex).orderBy([null]), 'orderBy()');
          expectError(Movie.query(knex).orderBy([true]), 'orderBy()');
        });

        it('still takes columns, numbers, builders and objects with a column', () => {
          const { sql } = compile(
            Movie.query(knex)
              .select('id')
              .orderBy([
                'title',
                2,
                ref('year'),
                knex.raw('rand()'),
                { column: 'score', order: 'desc' },
                { column: raw('lower(??)', ['name']) },
              ]),
          );

          expect(sql).to.equal(
            quote(
              'select `id` from `movies` order by `title` asc, 2 asc, `year` asc, rand() asc, `score` desc, lower(`name`) asc',
            ),
          );
        });
      });

      describe('whereInComposite()', () => {
        it('compiles the builders in the values', () => {
          const { sql, bindings } = compile(
            Movie.query(knex).whereInComposite(
              ['a', 'b'],
              [
                [ref('c'), 1],
                [2, raw('lower(?)', ['X'])],
              ],
            ),
          );

          expect(sql).to.contain(quote('`c`'));
          expect(sql).to.contain('lower(?)');
          expect(bindings).to.eql([1, 2, 'X']);
        });

        it('keeps other objects as they are', () => {
          const date = new Date(0);
          const { bindings } = compile(
            Movie.query(knex).whereInComposite(['a', 'b'], [[date, Buffer.from('x')]]),
          );

          expect(bindings[0]).to.equal(date);
          expect(Buffer.isBuffer(bindings[1])).to.equal(true);
        });
      });

      describe('merge()', () => {
        it('updates one column for a string', () => {
          const upsert = (...args) =>
            compile(
              Movie.query(knex)
                .insert({ id: 1, title: 'a', year: 2000 })
                .onConflict('id')
                .merge(...args),
            );

          expect(upsert('title')).to.eql(upsert(['title']));
          expect(upsert('title')).not.to.eql(upsert());
        });
      });

      describe('expression methods', () => {
        it('take one value', () => {
          for (const name of ['plus', 'minus', 'times', 'div', 'eq', 'ne', 'gt', 'like', 'in']) {
            expect(() => ref('a')[name]([1], [2])).to.throwException((err) => {
              expect(err.message).to.equal(`${name}() takes one value, not 2.`);
            });
          }

          const { bindings } = compile(
            Movie.query(knex).select(
              ref('a').plus(1).and(ref('b').eq(2), ref('c').between(3, 4)).as('v'),
            ),
          );
          expect(bindings).to.eql([1, 2, 3, 4]);
        });
      });

      describe('ref(), raw(), val() and fn() used twice', () => {
        const sqlOf = (...columns) => compile(Movie.query(knex).select(...columns)).sql;

        for (const [name, make] of Object.entries({
          'raw()': () => raw('1'),
          'ref()': () => ref('title'),
          'val()': () => val(1),
          'fn()': () => fn.count('id'),
          'an expression': () => ref('year').plus(1),
        })) {
          it(`as() of ${name} changes only its result`, () => {
            const one = make();

            expect(sqlOf(one.as('a'), one.as('b'), one)).to.equal(
              sqlOf(make().as('a'), make().as('b'), make()),
            );
          });
        }

        it('casts, from(), filter(), over(), when() and else() change only their result', () => {
          for (const [make, change] of [
            [() => ref('title'), (it) => it.castText()],
            [() => ref('title'), (it) => it.castJson()],
            [() => ref('title'), (it) => it.from('m')],
            [() => ref('title'), (it) => it.table('m')],
            [() => ref('title'), (it) => it.model(Movie)],
            [() => val(1), (it) => it.castText()],
            [() => val([1]), (it) => it.castJson()],
            [() => val([1]), (it) => it.asArray()],
            [() => fn.count('id'), (it) => it.filter(ref('year').eq(2000))],
            [() => fn.count('id'), (it) => it.over({ partitionBy: 'year' })],
            [() => fn.case().when(ref('a').eq(1), 2), (it) => it.when(ref('a').eq(3), 4)],
            [() => fn.case().when(ref('a').eq(1), 2), (it) => it.else(5)],
          ]) {
            const one = make();
            const before = sqlOf(one);
            const changed = sqlOf(change(one));

            expect(sqlOf(one)).to.equal(before);
            expect(changed).to.equal(sqlOf(change(make())));
            expect(sqlOf(change(one))).to.equal(changed);
          }
        });
      });

      describe('SQL in a JSON value', () => {
        const text = 'are not run as SQL inside a JSON value';

        for (const [name, make] of Object.entries({
          'raw()': () => raw('now()'),
          'ref()': () => ref('title'),
          'fn()': () => fn.now(),
          'val()': () => val(1),
          'a query': () => Movie.query(knex).count(),
        })) {
          it(`${name} throws in insert(), patch() and val()`, () => {
            expectError(Movie.query(knex).insert({ meta: { at: make() } }), text);
            expectError(Movie.query(knex).insert({ meta: [{ at: [make()] }] }), text);
            expectError(Movie.query(knex).patch({ meta: { at: make() } }), text);
            expectError(Movie.query(knex).patch({ 'meta:a': { at: make() } }), text);
            expectError(Movie.query(knex).select(val({ at: make() }).as('v')), text);
          });

          if (client !== 'better-sqlite3') {
            it(`${name} throws in whereJsonSupersetOf()`, () => {
              expectError(Movie.query(knex).whereJsonSupersetOf('meta', { at: make() }), text);
            });
          }

          it(`${name} can still be logged`, () => {
            expect(JSON.stringify({ at: make() })).to.be.a('string');
          });
        }

        it('values with a toJSON() are written as before', () => {
          const { bindings } = compile(
            Movie.query(knex).insert({ meta: { at: new Date(0), price: { toJSON: () => 5 } } }),
          );

          expect(bindings).to.eql(['{"at":"1970-01-01T00:00:00.000Z","price":5}']);
        });
      });
    });
  }
});
