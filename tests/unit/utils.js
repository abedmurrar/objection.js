const { setTimeout: sleep } = require('node:timers/promises');
const expect = require('expect.js');

const { snakeCase, camelCase, snakeCaseMappers } = require('../../lib/utils/identifierMapping');

const { compose, mixin } = require('../../lib/utils/mixin');
const { map } = require('../../lib/utils/promiseUtils');
const { jsonEquals, uniqBy, union } = require('../../lib/utils/objectUtils');

const range = (n) => Array.from({ length: n }, (v, i) => i);

describe('utils', () => {
  describe('mixin', () => {
    it('should mixin rest of the arguments to the first argument', () => {
      class X {}

      const m1 = (C) =>
        class extends C {
          f() {
            return 1;
          }
        };

      const m2 = (C) =>
        class extends C {
          f() {
            return super.f() + 1;
          }
        };

      const Y = mixin(X, m1, m2);
      const y = new Y();

      expect(y.f()).to.equal(2);

      if (process.version >= 'v8.0.0') {
        expect(Y.name).to.equal('X');
      }

      const Z = mixin(X, [m1, m2]);
      const z = new Z();

      expect(z.f()).to.equal(2);

      if (process.version >= 'v8.0.0') {
        expect(Z.name).to.equal('X');
      }
    });
  });

  describe('compose', () => {
    it('should compose multiple functions', () => {
      class X {}

      const m1 = (C) =>
        class extends C {
          f() {
            return 1;
          }
        };

      const m2 = (C) =>
        class extends C {
          f() {
            return super.f() + 1;
          }
        };

      const m3 = compose(m1, m2);
      const m4 = compose([m1, m2]);

      const Y = m3(X);
      const y = new Y();

      expect(y.f()).to.equal(2);

      if (process.version >= 'v8.0.0') {
        expect(Y.name).to.equal('X');
      }

      const Z = m4(X);
      const z = new Z();

      expect(z.f()).to.equal(2);

      if (process.version >= 'v8.0.0') {
        expect(Z.name).to.equal('X');
      }
    });
  });

  describe('snakeCase module', () => {
    describe('snakeCase and camelCase functions', () => {
      test('*', '*');

      test('foo', 'foo');
      test('fooBar', 'foo_bar');
      test('foo1Bar2', 'foo1_bar2');
      test('fooBAR', 'foo_bar', 'fooBar');
      test('fooBaR', 'foo_ba_r');

      test('föö', 'föö');
      test('fööBär', 'föö_bär');
      test('föö1Bär2', 'föö1_bär2');
      test('fööBÄR', 'föö_bär', 'fööBär');
      test('fööBäR', 'föö_bä_r');

      test('foo1bar2', 'foo1bar2');
      test('Foo', 'foo', 'foo');
      test('FooBar', 'foo_bar', 'fooBar');
      test('märkäLänttiÄäliö', 'märkä_läntti_ääliö');

      test('fooBar:spamBaz:troloLolo', 'foo_bar:spam_baz:trolo_lolo');
      test('fooBar.spamBaz.troloLolo', 'foo_bar.spam_baz.trolo_lolo');

      testUnderscoreBeforeNumbers('*', '*');

      testUnderscoreBeforeNumbers('foo', 'foo');
      testUnderscoreBeforeNumbers('fooBar', 'foo_bar');
      testUnderscoreBeforeNumbers('foo1Bar2', 'foo_1_bar_2');
      testUnderscoreBeforeNumbers('fooBAR', 'foo_bar', 'fooBar');
      testUnderscoreBeforeNumbers('fooBaR', 'foo_ba_r');

      testUnderscoreBeforeNumbers('föö', 'föö');
      testUnderscoreBeforeNumbers('fööBär', 'föö_bär');
      testUnderscoreBeforeNumbers('föö1Bär2', 'föö_1_bär_2');
      testUnderscoreBeforeNumbers('föö12Bär21', 'föö_12_bär_21');
      testUnderscoreBeforeNumbers('föö09Bär90', 'föö_09_bär_90');
      testUnderscoreBeforeNumbers('fööBÄR', 'föö_bär', 'fööBär');
      testUnderscoreBeforeNumbers('fööBäR', 'föö_bä_r');

      testUnderscoreBeforeNumbers('foo1bar2', 'foo_1bar_2');
      testUnderscoreBeforeNumbers('Foo', 'foo', 'foo');
      testUnderscoreBeforeNumbers('FooBar', 'foo_bar', 'fooBar');
      testUnderscoreBeforeNumbers('märkäLänttiÄäliö', 'märkä_läntti_ääliö');

      testUnderscoreBeforeNumbers('fooBar:spamBaz:troloLolo', 'foo_bar:spam_baz:trolo_lolo');
      testUnderscoreBeforeNumbers('fooBar.spamBaz.troloLolo', 'foo_bar.spam_baz.trolo_lolo');

      testUnderscoreBetweenUppercaseLetters('*', '*');

      testUnderscoreBetweenUppercaseLetters('foo', 'foo');
      testUnderscoreBetweenUppercaseLetters('fooBar', 'foo_bar');
      testUnderscoreBetweenUppercaseLetters('foo1Bar2', 'foo1_bar2');
      testUnderscoreBetweenUppercaseLetters('fooBAR', 'foo_b_a_r');
      testUnderscoreBetweenUppercaseLetters('fooBaR', 'foo_ba_r');

      testUnderscoreBetweenUppercaseLetters('föö', 'föö');
      testUnderscoreBetweenUppercaseLetters('fööBär', 'föö_bär');
      testUnderscoreBetweenUppercaseLetters('föö1Bär2', 'föö1_bär2');
      testUnderscoreBetweenUppercaseLetters('föö09Bär90', 'föö09_bär90');
      testUnderscoreBetweenUppercaseLetters('fööBÄR', 'föö_b_ä_r');
      testUnderscoreBetweenUppercaseLetters('fööBäR', 'föö_bä_r');

      testUnderscoreBetweenUppercaseLetters('foo1bar2', 'foo1bar2');
      testUnderscoreBetweenUppercaseLetters('Foo', 'foo', 'foo');
      testUnderscoreBetweenUppercaseLetters('FooBar', 'foo_bar', 'fooBar');
      testUnderscoreBetweenUppercaseLetters('märkäLänttiÄäliö', 'märkä_läntti_ääliö');

      testUnderscoreBetweenUppercaseLetters(
        'fooBar:spamBaz:troloLolo',
        'foo_bar:spam_baz:trolo_lolo',
      );
      testUnderscoreBetweenUppercaseLetters(
        'fooBar.spamBaz.troloLolo',
        'foo_bar.spam_baz.trolo_lolo',
      );

      // #2805, from ditojs/objection 3fded6bf and 35adc13a.
      testNoDoubleUnderscores('foo_1', 'foo_1');
      testNoDoubleUnderscores('address_line_2', 'address_line_2');
      testNoDoubleUnderscores('foo_Bar', 'foo_bar');
      testNoDoubleUnderscores('foo1Bar', 'foo_1_bar');
      testNoDoubleUnderscores('line2', 'line_2');
      testNoDoubleUnderscores('fooBar', 'foo_bar');

      it('should double the underscores without noDoubleUnderscores, as before', () => {
        expect(snakeCase('foo_1', { underscoreBeforeDigits: true })).to.equal('foo__1');
        expect(snakeCase('foo_Bar')).to.equal('foo__bar');
      });

      function test(camel, snake, backToCamel) {
        backToCamel = backToCamel || camel;

        it(`${camel} --> ${snake} --> ${backToCamel}`, () => {
          expect(snakeCase(camel)).to.equal(snake);
          // Every part of a key, also after a `:`, as the old `snakeCaseKeys()`.
          const { format, parse } = snakeCaseMappers({ preserveJsonKeys: false });
          expect(format({ [camel]: 'foo' })).to.eql({ [snake]: 'foo' });

          expect(camelCase(snakeCase(camel))).to.equal(backToCamel);
          expect(parse(format({ [camel]: 'foo' }))).to.eql({ [backToCamel]: 'foo' });
        });
      }

      function testUnderscoreBeforeNumbers(camel, snake, backToCamel) {
        backToCamel = backToCamel || camel;
        const opt = { underscoreBeforeDigits: true };

        it(`${camel} --> ${snake} --> ${backToCamel}`, () => {
          expect(snakeCase(camel, opt)).to.equal(snake);
          expect(camelCase(snakeCase(camel, opt), opt)).to.equal(backToCamel);
        });
      }

      function testNoDoubleUnderscores(input, snake) {
        const opt = { underscoreBeforeDigits: true, noDoubleUnderscores: true };

        it(`${input} --> ${snake} with noDoubleUnderscores`, () => {
          expect(snakeCase(input, opt)).to.equal(snake);
          expect(snakeCaseMappers(opt).format({ [input]: 1 })).to.eql({ [snake]: 1 });
        });
      }

      function testUnderscoreBetweenUppercaseLetters(camel, snake, backToCamel) {
        backToCamel = backToCamel || camel;
        const opt = { underscoreBetweenUppercaseLetters: true };

        it(`${camel} --> ${snake} --> ${backToCamel}`, () => {
          expect(snakeCase(camel, opt)).to.equal(snake);
          expect(camelCase(snakeCase(camel, opt), opt)).to.equal(backToCamel);
        });
      }
    });
  });

  describe('promiseUtils', () => {
    describe('map', () => {
      it('should work like Promise.all if concurrency is not given', () => {
        const numItems = 20;
        let running = 0;
        let maxRunning = 0;
        const startOrder = [];

        return map(range(numItems), (item, index) => {
          startOrder.push(item);
          running++;
          maxRunning = Math.max(maxRunning, running);

          return sleep(Math.round(Math.random() * 10))
            .then(() => 2 * item)
            .then((result) => {
              --running;
              return result;
            });
        }).then((result) => {
          expect(maxRunning).to.equal(numItems);
          expect(result).to.eql(range(numItems).map((it) => it * 2));
          expect(startOrder).to.eql(range(numItems));
        });
      });

      it('should not start new operations after an error has been thrown', (done) => {
        const numItems = 20;

        let errorThrown = false;
        let callbackCalledAfterError = false;

        map(range(numItems), (item, index) => {
          if (errorThrown) {
            callbackCalledAfterError = true;
          }

          return sleep(Math.round(Math.random() * 10)).then(() => {
            if (index === 10) {
              errorThrown = true;
              throw new Error('fail');
            } else {
              return item;
            }
          });
        })
          .then(() => {
            done(new Error('should not get here'));
          })
          .catch((err) => {
            expect(err.message).to.equal('fail');
            expect(callbackCalledAfterError).to.equal(false);
            done();
          })
          .catch(done);
      });

      it('should wait for started operations before rejecting', async () => {
        const finished = [];

        const err = await map(range(4), async (item) => {
          if (item === 0) {
            throw new Error('fail');
          }
          await new Promise((resolve) => setTimeout(resolve, 10 * item));
          finished.push(item);
        }).catch((err) => err);

        expect(err.message).to.equal('fail');
        expect(finished).to.eql([1, 2, 3]);
      });

      it('should only run opt.concurrency operations at a time', () => {
        const concurrency = 4;
        const numItems = 20;

        let running = 0;
        const startOrder = [];

        return map(
          range(numItems),
          (item, index) => {
            startOrder.push(item);
            running++;
            expect(running).to.be.lessThan(concurrency + 1);

            return sleep(Math.round(Math.random() * 10))
              .then(() => 2 * item)
              .then((result) => {
                --running;
                return result;
              });
          },
          { concurrency },
        ).then((result) => {
          expect(result).to.eql(range(numItems).map((it) => it * 2));
          expect(startOrder).to.eql(range(numItems));
        });
      });

      it('should work with synchronous callbacks', () => {
        const concurrency = 4;
        const numItems = 20;
        const startOrder = [];

        return map(
          range(numItems),
          (item, index) => {
            startOrder.push(item);
            return 2 * item;
          },
          { concurrency },
        ).then((result) => {
          expect(result).to.eql(range(numItems).map((it) => it * 2));
          expect(startOrder).to.eql(range(numItems));
        });
      });
    });
  });

  describe('jsonEquals', () => {
    it('should work with primitives', () => {
      expect(jsonEquals(1, 1)).to.equal(true);
      expect(jsonEquals('foo', 'foo')).to.equal(true);
      expect(jsonEquals(false, false)).to.equal(true);
      expect(jsonEquals(true, true)).to.equal(true);
      const date = new Date();
      expect(jsonEquals(date, date)).to.equal(true);
      expect(jsonEquals(date, new Date(date))).to.equal(true);
      expect(jsonEquals(new Date(date), date)).to.equal(true);

      expect(jsonEquals(1, 2)).to.equal(false);
      expect(jsonEquals('foo', 'bar')).to.equal(false);
      expect(jsonEquals(true, false)).to.equal(false);
      expect(jsonEquals(0, false)).to.equal(false);
      expect(jsonEquals(false, 0)).to.equal(false);
      expect(jsonEquals('1', 1)).to.equal(false);
      expect(jsonEquals(1, '1')).to.equal(false);
      expect(jsonEquals(true, false)).to.equal(false);
      expect(jsonEquals('true', true)).to.equal(false);
      expect(jsonEquals(true, 'true')).to.equal(false);
      expect(jsonEquals(new Date(), new Date(Date.now() + 1))).to.equal(false);
    });

    it('should work with arrays', () => {
      expect(jsonEquals([], [])).to.equal(true);
      expect(jsonEquals([1], [1])).to.equal(true);
      expect(jsonEquals([1, 2], [1, 2])).to.equal(true);
      expect(jsonEquals(['foo', 'bar'], ['foo', 'bar'])).to.equal(true);

      expect(jsonEquals(['1', 2], [1, '2'])).to.equal(false);
      expect(jsonEquals([1], 1)).to.equal(false);
      expect(jsonEquals(2, [2])).to.equal(false);
      expect(jsonEquals([0], [])).to.equal(false);
      expect(jsonEquals([], [0])).to.equal(false);
      expect(jsonEquals([1], [2])).to.equal(false);
      expect(jsonEquals([1, 2], [2, 1])).to.equal(false);
      expect(jsonEquals([1, 2], [1, 2, 3])).to.equal(false);
      expect(jsonEquals([1, 2, 3], [1, 2])).to.equal(false);
      expect(jsonEquals(['2', 2], [1, '2'])).to.equal(false);
    });

    it('should work with objects', () => {
      expect(jsonEquals({}, {})).to.equal(true);
      expect(jsonEquals({ a: 1, b: 2 }, { b: 2, a: 1 })).to.equal(true);
      expect(jsonEquals({ a: 1, b: 2 }, { b: 2, a: 2 })).to.equal(false);
      expect(jsonEquals({ a: 1, b: 2 }, { a: 1, b: 2, c: 3 })).to.equal(false);
      expect(jsonEquals({ a: 1, b: 2, c: 3 }, { a: 1, b: 2 })).to.equal(false);
    });

    it('should compare the value of an object that has no keys', () => {
      class OtherDate extends Date {}
      const self = { toJSON: () => self };
      const url = 'https://example.com/a';

      expect(jsonEquals(new Date(1), new OtherDate(1))).to.equal(true);
      expect(jsonEquals(new Date(1), new OtherDate(2))).to.equal(false);
      expect(jsonEquals(new OtherDate(1), new OtherDate(2))).to.equal(false);
      expect(jsonEquals(new Date(1), {})).to.equal(false);
      expect(jsonEquals(Buffer.from('a'), Buffer.from('a'))).to.equal(true);
      expect(jsonEquals(Buffer.from('a'), Buffer.from('b'))).to.equal(false);
      expect(jsonEquals(Buffer.alloc(0), {})).to.equal(false);
      expect(jsonEquals(new URL(url), new URL(url))).to.equal(true);
      expect(jsonEquals(new URL(url), new URL('https://example.com/b'))).to.equal(false);
      expect(jsonEquals({}, new URL(url))).to.equal(false);
      expect(jsonEquals({ a: 1 }, { toJSON: () => ({ a: 1 }) })).to.equal(true);
      expect(jsonEquals(self, self)).to.equal(true);
      expect(jsonEquals(self, { toJSON: () => self })).to.equal(true);
      expect(jsonEquals(self, { a: 1 })).to.equal(false);
    });

    it('should work with nested stuff', () => {
      expect(
        jsonEquals(
          {
            a: [1, { b: 'foo' }, false],
          },
          {
            a: [1, { b: 'foo' }, false],
          },
        ),
      ).to.equal(true);

      expect(
        jsonEquals(
          {
            a: [1, { b: 'foo' }, false],
          },
          {
            a: [1, { b: 'bar' }, false],
          },
        ),
      ).to.equal(false);

      expect(
        jsonEquals(
          {
            a: [1, { b: 'foo' }, false],
          },
          {
            a: [1, { b: 'foo' }, true],
          },
        ),
      ).to.equal(false);

      expect(
        jsonEquals(
          [
            {
              a: [1, { b: 'foo' }, false],
            },
            1,
          ],
          [
            {
              a: [1, { b: 'foo' }, false],
            },
            1,
          ],
        ),
      ).to.equal(true);

      expect(
        jsonEquals(
          [
            {
              a: [1, { b: 'foo' }, false],
            },
            1,
          ],
          [
            {
              a: ['1', { b: 'foo' }, false],
            },
            1,
          ],
        ),
      ).to.equal(false);
    });
  });
  describe('uniqBy', () => {
    const items = [
      [Buffer.from('00000000000000000000000000007AAD', 'hex')],
      [Buffer.from('00000000000000000000000000007AAE', 'hex')],
      [Buffer.from('00000000000000000000000000007AAC', 'hex')],
    ];
    it('should work with Buffer items', () => {
      const itemsForTest = items.map(([value]) => value);
      expect(uniqBy(itemsForTest)).to.eql(itemsForTest);
    });
    it('should work with Buffer[] items', () => {
      expect(uniqBy(items)).to.eql(items);
    });
    it('should work with Buffer[] items with custom keyGetter function', () => {
      expect(
        uniqBy(items, (item) =>
          item.map((x) => (Buffer.isBuffer(x) ? x.toString('hex') : x)).join(','),
        ),
      ).to.eql(items);
    });
  });
  describe('union', () => {
    // The same results as lodash's `_.union`: the unique values of both arrays,
    // in the order they are first seen. Arrays of 10 or more items take another
    // code path, so each case is checked with short and long arrays.
    const long = range(12).map((i) => `x${i}`);

    it('should remove duplicates of the first array', () => {
      expect(union(['m', 'm'], ['n'])).to.eql(['m', 'n']);
      expect(union(['m', 'm'], long)).to.eql(['m', ...long]);
    });

    it('should remove duplicates of the second array', () => {
      expect(union(['m'], ['n', 'n'])).to.eql(['m', 'n']);
      expect(union(long, ['n', 'n'])).to.eql([...long, 'n']);
    });

    it('should remove values of the second array that are in the first one', () => {
      expect(union(['a', 'b'], ['b', 'c'])).to.eql(['a', 'b', 'c']);
      expect(union([...long, 'b'], ['b', 'c'])).to.eql([...long, 'b', 'c']);
    });

    it('should keep the order in which values are first seen', () => {
      expect(union(['b', 'a', 'b'], ['c', 'a'])).to.eql(['b', 'a', 'c']);
    });

    it('should treat NaN like any other value', () => {
      // `eql` treats NaN as unequal to NaN, so compare as strings.
      expect(union([NaN, NaN], [NaN]).map(String)).to.eql(['NaN']);
      expect(union([NaN, ...long], [NaN]).map(String)).to.eql(['NaN', ...long]);
    });

    it('should not modify its arguments', () => {
      const arr1 = ['m', 'm'];
      const arr2 = ['n'];
      union(arr1, arr2);
      expect(arr1).to.eql(['m', 'm']);
      expect(arr2).to.eql(['n']);
    });
  });
});

// From ditojs/objection 0fabf86e (#1089).
describe('snakeCaseMappers and field expressions', () => {
  const { snakeCaseMappers } = require('../../lib/utils/identifierMapping');

  it('only maps the column part of field expressions by default, since 5.0', () => {
    expect(
      snakeCaseMappers().format({
        'jsonCol:[0][innerKey]': 1,
        'jsonCol:someKey.otherKey': 2,
        fooBar: 3,
      }),
    ).to.eql({
      'json_col:[0][innerKey]': 1,
      'json_col:someKey.otherKey': 2,
      foo_bar: 3,
    });
  });

  it('maps the JSON keys of field expressions too with preserveJsonKeys: false', () => {
    const mappers = snakeCaseMappers({ preserveJsonKeys: false });

    expect(
      mappers.format({
        'jsonCol:[0][innerKey]': 1,
        'jsonCol:someKey.otherKey': 2,
        fooBar: 3,
      }),
    ).to.eql({
      'json_col:[0][inner_key]': 1,
      'json_col:some_key.other_key': 2,
      foo_bar: 3,
    });
  });

  it('only maps the column part of field expressions with preserveJsonKeys', () => {
    const mappers = snakeCaseMappers({ preserveJsonKeys: true });

    expect(
      mappers.format({
        'jsonCol:[0][innerKey]': 1,
        'jsonCol:someKey.otherKey': 2,
        'jsonCol:[a:bC]': 3,
        'json_col:someKey': 4,
        fooBar: 5,
      }),
    ).to.eql({
      'json_col:[0][innerKey]': 1,
      'json_col:someKey.otherKey': 2,
      'json_col:[a:bC]': 3,
      'json_col:someKey': 4,
      foo_bar: 5,
    });
  });

  it('combines preserveJsonKeys with the other options', () => {
    const mappers = snakeCaseMappers({ preserveJsonKeys: true, upperCase: true });

    expect(mappers.format({ 'jsonCol:someKey': 1, fooBar: 2 })).to.eql({
      'JSON_COL:someKey': 1,
      FOO_BAR: 2,
    });
  });

  it("doesn't change parse", () => {
    const mappers = snakeCaseMappers({ preserveJsonKeys: true });

    expect(mappers.parse({ foo_bar: 1, 'rel:some_prop': 2 })).to.eql(
      snakeCaseMappers().parse({ foo_bar: 1, 'rel:some_prop': 2 }),
    );
  });
});
