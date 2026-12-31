const chai = require('chai');
chai.use(require('chai-subset'));
const expect = require('expect.js');
const { RelationExpression } = require('../../../');
const { DuplicateRelationError } = require('../../../lib/queryBuilder/RelationExpression');

describe('RelationExpression', () => {
  describe('parse', () => {
    it('empty expression', () => {
      testParse('', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,
      });

      testParse(
        {},
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      );
    });

    it('non-string', () => {
      const expectedResult = {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,
      };

      testParse(null, expectedResult);
      testParse(false, expectedResult);
      testParse(true, expectedResult);
      testParse(1, expectedResult);
      testParse({}, expectedResult);
      testParse([], expectedResult);
    });

    describe('single relation', () => {
      it('single relation', () => {
        testParse('a', {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        });

        testParse(
          {
            a: {},
          },
          {
            $name: null,
            $relation: null,
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            a: {
              $name: 'a',
              $relation: 'a',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
          },
        );
      });

      it('list with one value', () => {
        testParse('[a]', {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        });
      });

      it('weird characters', () => {
        testParse('_-%§$?+1Aa!€^', {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          '_-%§$?+1Aa!€^': {
            $name: '_-%§$?+1Aa!€^',
            $relation: '_-%§$?+1Aa!€^',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        });
      });
    });

    describe('nested relations', () => {
      it('one level', () => {
        testParse('a.b', {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            b: {
              $name: 'b',
              $relation: 'b',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
          },
        });
      });

      it('two levels', () => {
        testParse('a.b.c', {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            b: {
              $name: 'b',
              $relation: 'b',
              $modify: [],
              $recursive: false,
              $allRecursive: false,

              c: {
                $name: 'c',
                $relation: 'c',
                $modify: [],
                $recursive: false,
                $allRecursive: false,
              },
            },
          },
        });

        testParse(
          {
            a: {
              b: {
                c: {},
              },
            },
          },
          {
            $name: null,
            $relation: null,
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            a: {
              $name: 'a',
              $relation: 'a',
              $modify: [],
              $recursive: false,
              $allRecursive: false,

              b: {
                $name: 'b',
                $relation: 'b',
                $modify: [],
                $recursive: false,
                $allRecursive: false,

                c: {
                  $name: 'c',
                  $relation: 'c',
                  $modify: [],
                  $recursive: false,
                  $allRecursive: false,
                },
              },
            },
          },
        );
      });
    });

    it('multiple relations', () => {
      testParse('[a, b, c]', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        a: {
          $name: 'a',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },

        b: {
          $name: 'b',
          $relation: 'b',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },

        c: {
          $name: 'c',
          $relation: 'c',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      });

      testParse(
        {
          a: true,
          b: {},
          c: true,
        },
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },

          c: {
            $name: 'c',
            $relation: 'c',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        },
      );
    });

    it('multiple nested relations', () => {
      testParse('[a.b, c.d.e, f]', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        a: {
          $name: 'a',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        },

        c: {
          $name: 'c',
          $relation: 'c',
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          d: {
            $name: 'd',
            $relation: 'd',
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            e: {
              $name: 'e',
              $relation: 'e',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
          },
        },

        f: {
          $name: 'f',
          $relation: 'f',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      });

      testParse(
        {
          a: {
            b: true,
          },

          c: {
            d: {
              e: {},
            },
          },

          f: {},
        },
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            b: {
              $name: 'b',
              $relation: 'b',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
          },

          c: {
            $name: 'c',
            $relation: 'c',
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            d: {
              $name: 'd',
              $relation: 'd',
              $modify: [],
              $recursive: false,
              $allRecursive: false,

              e: {
                $name: 'e',
                $relation: 'e',
                $modify: [],
                $recursive: false,
                $allRecursive: false,
              },
            },
          },

          f: {
            $name: 'f',
            $relation: 'f',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        },
      );
    });

    it('deep nesting and nested lists', () => {
      testParse('[a.[b, c.[d, e.f]], g]', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        a: {
          $name: 'a',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },

          c: {
            $name: 'c',
            $relation: 'c',
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            d: {
              $name: 'd',
              $relation: 'd',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
            e: {
              $name: 'e',
              $relation: 'e',
              $modify: [],
              $recursive: false,
              $allRecursive: false,

              f: {
                $name: 'f',
                $relation: 'f',
                $modify: [],
                $recursive: false,
                $allRecursive: false,
              },
            },
          },
        },

        g: {
          $name: 'g',
          $relation: 'g',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      });
    });

    it('arguments', () => {
      testParse('[a(arg1,arg2,arg3), b(arg4) . [c(), d(arg5 arg6), e]]', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        a: {
          $name: 'a',
          $relation: 'a',
          $modify: ['arg1', 'arg2', 'arg3'],
          $recursive: false,
          $allRecursive: false,
        },

        b: {
          $name: 'b',
          $relation: 'b',
          $modify: ['arg4'],
          $recursive: false,
          $allRecursive: false,

          c: {
            $name: 'c',
            $relation: 'c',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },

          d: {
            $name: 'd',
            $relation: 'd',
            $modify: ['arg5', 'arg6'],
            $recursive: false,
            $allRecursive: false,
          },

          e: {
            $name: 'e',
            $relation: 'e',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        },
      });

      testParse(
        {
          a: {
            $modify: ['arg1', 'arg2', 'arg3'],
          },

          b: {
            $modify: ['arg4'],

            c: true,

            d: {
              $modify: ['arg5', 'arg6'],
            },

            e: {},
          },
        },
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: ['arg1', 'arg2', 'arg3'],
            $recursive: false,
            $allRecursive: false,
          },

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: ['arg4'],
            $recursive: false,
            $allRecursive: false,

            c: {
              $name: 'c',
              $relation: 'c',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },

            d: {
              $name: 'd',
              $relation: 'd',
              $modify: ['arg5', 'arg6'],
              $recursive: false,
              $allRecursive: false,
            },

            e: {
              $name: 'e',
              $relation: 'e',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
          },
        },
      );

      testParse('a(f1).b(^f2, ^f3)', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        a: {
          $name: 'a',
          $relation: 'a',
          $modify: ['f1'],
          $recursive: false,
          $allRecursive: false,

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: ['^f2', '^f3'],
            $recursive: false,
            $allRecursive: false,
          },
        },
      });
    });

    it('alias', () => {
      testParse('a as b', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        b: {
          $name: 'b',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      });

      testParse(
        {
          b: {
            $relation: 'a',
          },
        },
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          b: {
            $name: 'b',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        },
      );

      testParse('aasb', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        aasb: {
          $name: 'aasb',
          $relation: 'aasb',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      });

      testParse('[  as , b]', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        as: {
          $name: 'as',
          $relation: 'as',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },

        b: {
          $name: 'b',
          $relation: 'b',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      });

      testParse(
        `a as aa.[
        b as bb,
        c as cc
      ]`,
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          aa: {
            $name: 'aa',
            $relation: 'a',
            $modify: [],
            $recursive: false,
            $allRecursive: false,

            bb: {
              $name: 'bb',
              $relation: 'b',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },

            cc: {
              $name: 'cc',
              $relation: 'c',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
          },
        },
      );

      testParse(
        `a(f1, f2) as aa . [
        c(f3, f4) as cc,
        b as bb .[
          e,
          f as ff
        ]
      ]`,
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          aa: {
            $name: 'aa',
            $relation: 'a',
            $modify: ['f1', 'f2'],
            $recursive: false,
            $allRecursive: false,

            cc: {
              $name: 'cc',
              $relation: 'c',
              $modify: ['f3', 'f4'],
              $recursive: false,
              $allRecursive: false,
            },

            bb: {
              $name: 'bb',
              $relation: 'b',
              $modify: [],
              $recursive: false,
              $allRecursive: false,

              e: {
                $name: 'e',
                $relation: 'e',
                $modify: [],
                $recursive: false,
                $allRecursive: false,
              },

              ff: {
                $name: 'ff',
                $relation: 'f',
                $modify: [],
                $recursive: false,
                $allRecursive: false,
              },
            },
          },
        },
      );
    });

    it('should ignore whitespace', () => {
      testParse(
        '\n\r\t  [ a (\narg1\n  arg2,arg3), \n \n b\n(arg4) . [c(), \td (arg5 arg6), e] \r] ',
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: ['arg1', 'arg2', 'arg3'],
            $recursive: false,
            $allRecursive: false,
          },

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: ['arg4'],
            $recursive: false,
            $allRecursive: false,

            c: {
              $name: 'c',
              $relation: 'c',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },

            d: {
              $name: 'd',
              $relation: 'd',
              $modify: ['arg5', 'arg6'],
              $recursive: false,
              $allRecursive: false,
            },

            e: {
              $name: 'e',
              $relation: 'e',
              $modify: [],
              $recursive: false,
              $allRecursive: false,
            },
          },
        },
      );
    });

    it('should ignore whitespace around an expression that is not a list', () => {
      const parsed = {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        a: {
          $name: 'a',
          $relation: 'a',
          $modify: ['x'],
          $recursive: false,
          $allRecursive: false,

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },

          c: {
            $name: 'c',
            $relation: 'c',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        },
      };

      // Like a relation expression in a template string that starts on the
      // next line.
      testParse('\n  a(x).[\n    b,\n    c\n  ]\n', parsed);
      testParse(' a(x).[b, c]', parsed);
      testParse('a(x).[b, c] ', parsed);
      testParse('\t\r\na(x) . [b, c]\n', parsed);
    });

    it('should ignore whitespace around a single relation', () => {
      testParse(' a ', {
        $name: null,
        $relation: null,
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        a: {
          $name: 'a',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      });
    });

    it('should throw with invalid input', () => {
      testParseFail('.');
      testParseFail('a b');
      testParseFail(' a b ');
      testParseFail('..');
      testParseFail('a.');
      testParseFail('.a');
      testParseFail('[');
      testParseFail(']');
      testParseFail('[[]]');
      testParseFail('[a');
      testParseFail('a]');
      testParseFail('[a.]');
      testParseFail('a.[b]]');
      testParseFail('a.[.]');
      testParseFail('a.[.b]');
      testParseFail('[a,,b]');
      // Alias tests
      testParseFail('a asb');
      testParseFail('aas b');
      testParseFail('a asd b');
      // TODO: enable for v2.0.
      // testParseFail('[a.b, a.c]');
      // testParseFail('a.[b.c, b.d]');
    });

    it('should accept single function or modifier name in $modifiers', () => {
      const modifier = () => {};

      testParse(
        {
          a: {
            $modify: modifier,
          },
        },
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: [modifier],
            $recursive: false,
            $allRecursive: false,
          },
        },
      );

      testParse(
        {
          a: {
            $modify: 'someModifier',
          },
        },
        {
          $name: null,
          $relation: null,
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          a: {
            $name: 'a',
            $relation: 'a',
            $modify: ['someModifier'],
            $recursive: false,
            $allRecursive: false,
          },
        },
      );
    });
  });

  it('clone', () => {
    testClone('[aaa as a . bbb as b.^, c(f)]', {
      $name: null,
      $relation: null,
      $modify: [],
      $recursive: false,
      $allRecursive: false,

      a: {
        $name: 'a',
        $relation: 'aaa',
        $modify: [],
        $recursive: false,
        $allRecursive: false,

        b: {
          $name: 'b',
          $relation: 'bbb',
          $modify: [],
          $recursive: true,
          $allRecursive: false,
        },
      },

      c: {
        $name: 'c',
        $relation: 'c',
        $modify: ['f'],
        $recursive: false,
        $allRecursive: false,
      },
    });
  });

  describe('#expressionsAtPath', () => {
    it('a from a', () => {
      testPath('a', 'a', [
        {
          $name: 'a',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      ]);
    });

    it('a from a.a', () => {
      testPath('a.b', 'a', [
        {
          $name: 'a',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          b: {
            $name: 'b',
            $relation: 'b',
            $modify: [],
            $recursive: false,
            $allRecursive: false,
          },
        },
      ]);
    });

    it('a.b from a', () => {
      testPath('a', 'a.b', []);
    });

    it('a.b from a.b', () => {
      testPath('a.b', 'a.b', [
        {
          $name: 'b',
          $relation: 'b',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      ]);
    });

    it('a.b from a.[b, c]', () => {
      testPath('a.[b, c]', 'a.b', [
        {
          $name: 'b',
          $relation: 'b',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      ]);
    });

    it('a.[b, c] from a.[b, c]', () => {
      testPath('a.[b, c]', 'a.[b, c]', [
        {
          $name: 'b',
          $relation: 'b',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
        {
          $name: 'c',
          $relation: 'c',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      ]);
    });

    it('a.[b, d] from a.[b, c]', () => {
      testPath('a.[b, c]', 'a.[b, d]', [
        {
          $name: 'b',
          $relation: 'b',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      ]);
    });

    it('[a, b.c.d.[e, f]] from [a, b.[g, c.[d.[e, f], i], h]]', () => {
      testPath('[a, b.[g, c.[d.[e, f], i], h]]', '[a, b.c.d.[e, f]]', [
        {
          $name: 'a',
          $relation: 'a',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
        {
          $name: 'e',
          $relation: 'e',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
        {
          $name: 'f',
          $relation: 'f',
          $modify: [],
          $recursive: false,
          $allRecursive: false,
        },
      ]);
    });

    it('b.c.d.[e, f] from [a, b.[g, c.[d.[e(a1), f(a2)], i], h]]', () => {
      testPath('[a, b.[g, c.[d.[e(a1), f(a2)], i], h]]', 'b.c.d.[e, f]', [
        {
          $name: 'e',
          $relation: 'e',
          $modify: ['a1'],
          $recursive: false,
          $allRecursive: false,
        },
        {
          $name: 'f',
          $relation: 'f',
          $modify: ['a2'],
          $recursive: false,
          $allRecursive: false,
        },
      ]);
    });

    it('b.c.d from [a, b.[g, c.[d.[e(a1), f(a2)], i], h]]', () => {
      testPath('[a, b.[g, c.[d.[e(a1), f(a2)], i], h]]', 'b.c.d', [
        {
          $name: 'd',
          $relation: 'd',
          $modify: [],
          $recursive: false,
          $allRecursive: false,

          e: {
            $name: 'e',
            $relation: 'e',
            $modify: ['a1'],
            $recursive: false,
            $allRecursive: false,
          },

          f: {
            $name: 'f',
            $relation: 'f',
            $modify: ['a2'],
            $recursive: false,
            $allRecursive: false,
          },
        },
      ]);
    });
  });

  describe('#merge', () => {
    testMerge('a', 'b', '[a, b]');
    testMerge('a.b', 'b', '[a.b, b]');
    testMerge('a', 'b.c', '[a, b.c]');
    testMerge('[a, b]', '[b, c]', '[a, b, c]');
    testMerge('a.b', 'a.c', 'a.[b, c]');
    testMerge('[a.b, d]', 'a.c', '[a.[b, c], d]');
    testMerge('a.[c, d.e, g]', 'a.[c.l, d.[e.m, n], f]', 'a.[c.l, d.[e.m, n], g, f]');
    testMerge('a.^4', 'a.^3', 'a.^4');
    testMerge('a.^', 'a.^6', 'a.^');
    testMerge('a.^6', 'a.^', 'a.^');
    // The same as `a.^`.
    testMerge('a.a', 'a.^', 'a.a.^');
    // Different relations with the same name: the first one, without the other's children.
    testMerge('a as x', 'b as x', 'a as x');
    testMerge('a as x.c', 'b as x.d', 'a as x.c');
    testMerge('a as x', 'b as x.*', 'a as x');
    testMerge('a as x.^2', 'b as x.^3', 'a as x.^2');
    testMerge('[a as x, c.d]', '[b as x.e, c.f]', '[a as x, c.[d, f]]');
    testMerge('a(f)', 'a(g)', 'a(f, g)');
    testMerge('a.b(f)', 'a.b(g)', 'a.b(f, g)');
    testMerge('a(f, f)', 'a(g)', 'a(f, g)');
    testMerge('a(f)', 'a(g, g)', 'a(f, g)');
    testMerge('a(f, g)', 'a(g, f)', 'a(f, g)');
    // With 10 or more modifiers, `union()` takes another code path.
    testMerge(
      'a(f, f)',
      'a(g0, g1, g2, g3, g4, g5, g6, g7, g8, g9)',
      'a(f, g0, g1, g2, g3, g4, g5, g6, g7, g8, g9)',
    );
  });

  describe('duplicate modifiers', () => {
    it('are applied once when the expression is a string', () => {
      expect(RelationExpression.create('a(f, f).b(g, h, g)').toString()).to.equal('a(f).b(g, h)');
    });

    it('are applied once when the expression is an object', () => {
      expect(
        RelationExpression.create({
          a: { $modify: ['f', 'f'], b: { $modify: ['g', 'g'] } },
        }).toString(),
      ).to.equal('a(f).b(g)');
    });

    it('throw for a duplicate relation', () => {
      for (const expr of ['[dup, dup.b]', '[dup.b, dup.c]', 'a.[dup, dup]']) {
        expect(() => RelationExpression.create(expr)).to.throwException((err) => {
          expect(err).to.be.a(DuplicateRelationError);
          expect(err.relationName).to.equal('dup');
        });
      }

      // The same relation under different aliases isn't a duplicate.
      expect(() => RelationExpression.create('[dup as x, dup as y]')).to.not.throwException();
    });

    it('parse right once the cache is full', () => {
      // More distinct expressions than the cache holds, as a client could send.
      for (let i = 0; i < 10050; ++i) {
        RelationExpression.create(`cacheFill${i}.b`);
      }

      expect(RelationExpression.create('cacheFull(f, f).b.c').toString()).to.equal(
        'cacheFull(f).b.c',
      );
      expect(RelationExpression.create('cacheFull(f, f).b.c').toString()).to.equal(
        'cacheFull(f).b.c',
      );
    });

    it('are applied once when the same string is parsed again', () => {
      RelationExpression.create('c(f, f)');
      expect(RelationExpression.create('c(f, f)').toString()).to.equal('c(f)');
    });
  });

  describe('object notation', () => {
    it('skips relations that are false or undefined', () => {
      const withB = false;
      const expr = RelationExpression.create({ a: true, b: withB, c: undefined, d: { e: false } });

      expect(expr.toString()).to.equal('[a, d]');
      expect(expr.node.$childNames).to.eql(['a', 'd']);
      expect(expr.node.d.$childNames).to.eql([]);
    });

    it('takes modifiers as names, functions, objects and arrays of them', () => {
      const byName = (query) => query;
      const expr = RelationExpression.create({
        a: { $modify: byName },
        b: { $modify: ['x', byName, { name: 'y' }] },
        c: { $modify: 'z', $recursive: 2 },
        d: { $relation: 'e', $allRecursive: true },
      });

      expect(expr.node.a.$modify).to.eql([byName]);
      expect(expr.node.b.$modify).to.eql(['x', byName, { name: 'y' }]);
      expect(expr.node.c.$recursive).to.equal(2);
      expect(expr.node.d.$relation).to.equal('e');
    });

    it('takes the nodes of toPojo() back', () => {
      const pojo = RelationExpression.create('[a(x).b.^2, c as d.*]').toPojo();

      expect(RelationExpression.create(pojo).toString()).to.equal('[a(x).b.^2, c as d.*]');
    });

    it('throws for a misspelled key', () => {
      expectParseError({ a: { $modfy: 'x' } }, 'unknown key "$modfy" at "a"');
      expectParseError({ a: { b: { $relaton: 'c' } } }, 'unknown key "$relaton" at "a.b"');
      expectParseError({ $allRecursiv: true }, 'unknown key "$allRecursiv" at the root');
    });

    it('throws for a value that is not a node', () => {
      expectParseError({ a: 1 }, 'the value of "a" must be true, false or an object, not 1');
      expectParseError(
        { a: { b: 'c' } },
        'the value of "a.b" must be true, false or an object, not "c"',
      );
      expectParseError({ a: null }, 'the value of "a" must be true, false or an object, not null');
      expectParseError(
        { a: ['b'] },
        'the value of "a" must be true, false or an object, not an array',
      );
      expectParseError({ a: () => {} }, 'the value of "a" must be true, false or an object');
    });

    it('throws for a value of a $ key of the wrong type', () => {
      expectParseError({ a: { $relation: 1 } }, '$relation at "a" must be a string, not 1');
      expectParseError(
        { a: { $modify: 5 } },
        '$modify at "a" must be a modifier name, a function, an object or an array of them, not 5',
      );
      expectParseError({ a: { $modify: ['x', 5] } }, '$modify at "a" must be');
      expectParseError(
        { a: { $recursive: 'yes' } },
        '$recursive at "a" must be true, false or a depth, not "yes"',
      );
      expectParseError(
        { a: { $recursive: -1 } },
        '$recursive at "a" must be true, false or a depth, not -1',
      );
      expectParseError(
        { a: { $recursive: 1.5 } },
        '$recursive at "a" must be true, false or a depth, not 1.5',
      );
      expectParseError(
        { $allRecursive: 'yes' },
        '$allRecursive at the root must be true or false, not "yes"',
      );
    });

    function expectParseError(expr, message) {
      expect(() => RelationExpression.create(expr)).to.throwException((err) => {
        expect(err.message).to.contain(message);
      });
    }
  });

  describe('relations inside a recursive relation', () => {
    const nodes = { a: { $recursive: 3, b: true, c: { d: true } } };

    it('are the same in both notations', () => {
      const expr = RelationExpression.create('a.^3.[b, c.d]');

      expect(expr.toJSON()).to.eql(RelationExpression.create(nodes).toJSON());
      expect(RelationExpression.create('a(f) as x.^.b').toJSON()).to.eql(
        RelationExpression.create({
          x: { $relation: 'a', $modify: 'f', $recursive: true, b: true },
        }).toJSON(),
      );
    });

    it('throw when one of them has the name of the recursive relation', () => {
      for (const expr of ['a.^.a', 'a.^2.[b, a.c]', { a: { $recursive: true, a: { b: true } } }]) {
        expect(() => RelationExpression.create(expr)).to.throwException(/"a" loads itself/);
      }

      expect(RelationExpression.create('a.^.a as x').toString()).to.equal('a.^.a as x');
    });

    it('throw when something else follows the ^', () => {
      for (const expr of ['a.^(f)', 'a.^.^', 'a.^2.*']) {
        expect(() => RelationExpression.create(expr)).to.throwException(/can only be followed by/);
      }
    });

    testToString('a.^.b');
    testToString('a.^3.[b, c.d]');
    testToString('[a(f) as x.^2.b.^.c, d]');

    testMerge('a.^.b', 'a.^.c', 'a.^.[b, c]');
    testMerge('a.^2.b', 'a.^2', 'a.^2.b');
    // The other expression has `b` or `c` on some of the levels only.
    testMerge('a.^', 'a.b', 'a.[a.^, b]');
    testMerge('a.b', 'a.^3', 'a.[b, a.^2]');
    testMerge('a.^1.b', 'a.^', 'a.[b, a.^]');
    testMerge('a.^2.b', 'a.^3.c', 'a.[b, a.[b, c, a.^1.c], c]');
    testMerge('a.^.b', 'a.*', 'a.*');
    testMerge('a.^', 'a.*', 'a.*');

    testSubExpression('a.^.b', 'a.^.b');
    testSubExpression('a.^.b', 'a.^3.b');
    testSubExpression('a.^.b', 'a.a.a.b');
    testSubExpression('a.^2.[b, c.d]', 'a.[b, a.c]');
    testSubExpression('a.*', 'a.^.b');
    testSubExpression('a.a.^', 'a.^');
    testSubExpression('a.[a.^, b]', 'a.^');
    testSubExpression('a.[a.^2.b, b]', 'a.^3.b');
    testNotSubExpression('a.^', 'a.^.b');
    testNotSubExpression('a.a', 'a.^');
    testNotSubExpression('a.[a.^, b]', 'a.^.b');
    testNotSubExpression('a.[a.^2.b, b]', 'a.^4.b');
    testNotSubExpression('a.^', 'a.b');
    testNotSubExpression('a.^2.b', 'a.^3.b');
    testNotSubExpression('a.^2.b', 'a.a.a.b');
    testNotSubExpression('a.^.b', 'a.^.c');
    testNotSubExpression('a.^.b', 'a.^.b.c');
    testNotSubExpression('a.^3.b', 'a.^2.[b, a as x]');
    // Would load four levels, the last one through the relation inside.
    testNotSubExpression('a.^3', { a: { $name: 'x', $recursive: 3, a: true } });
    // `x` is where the related models are put, which must be allowed too.
    testNotSubExpression('a.^3', { a: { $name: 'x', $recursive: 2 } });
    testNotSubExpression('a', { a: { $name: 'x' } });
    testSubExpression('a as x', { x: { $name: 'x', $relation: 'a' } });
  });

  describe('#toString', () => {
    testToString('a');
    testToString('a.b');
    testToString('a as b.b as c');
    testToString('a as b.[b as c, d as e]');
    testToString('a.[b, c]');
    testToString('a.[b, c.d]');
    testToString('[a, b]');
    testToString('[a.[b, c], d.e.f.[g, h.i]]');
    testToString('a.*');
    testToString('a.^');
    testToString('a.^3');
    testToString('[a.*, b.c.^]');
    // The modifiers and the alias before the recursion marker (#2812), from
    // ditojs/objection 3653b358.
    testToString('a(f1).^');
    testToString('a(f1).^3');
    testToString('a as b.^');
    testToString('a(f1) as b.^');
  });

  describe('#isSubExpression', () => {
    testSubExpression('*', 'a');
    testSubExpression('*', '[a, b]');
    testSubExpression('*', 'a.b');
    testSubExpression('*', 'a.b.[c, d]');
    testSubExpression('*', '[a, b.c, c.d.[e, f.g.[h, i]]]');
    testSubExpression('*', '*');
    testSubExpression('*', 'a.*');
    testSubExpression('*', 'a.^');
    testSubExpression('a.*', 'a');
    testSubExpression('a.*', 'a.b');
    testSubExpression('a.*', 'a.*');
    testSubExpression('a.*', 'a.^');
    testSubExpression('a.*', 'a.b.c');
    testSubExpression('a.*', 'a.[b, c]');
    testSubExpression('a.*', 'a.[b, c.d]');
    testSubExpression('a.[b.*, c]', 'a.b.c.d');
    testSubExpression('a.[b.*, c]', 'a.[b.c.d, c]');
    testSubExpression('a.[b.*, c]', 'a.[b.[c, d], c]');
    testNotSubExpression('a.*', 'b');
    testNotSubExpression('a.*', 'c');
    testNotSubExpression('a.*', '[a, b]');
    testNotSubExpression('a.*', '*');
    testNotSubExpression('a.[b.*, c]', 'a.[b.c.d, c.d]');

    testSubExpression('a.b.*', 'a.b.*');
    testNotSubExpression('a.b.*', '*');
    testNotSubExpression('a.b.*', 'a.*');
    testNotSubExpression('a.b.*', 'a.[b.*, c]');

    testSubExpression('a', 'a');
    testSubExpression('a.b', 'a.b');
    testSubExpression('a.b.[c, d]', 'a.b.[c, d]');
    testSubExpression('[a.b.[c, d], e]', '[a.b.[c, d], e]');

    testSubExpression('a.b', 'a');
    testNotSubExpression('a', 'a.b');

    testSubExpression('a.b.c', 'a');
    testSubExpression('a.b.c', 'a.b');
    testNotSubExpression('a', 'a.b.c');
    testNotSubExpression('a.b', 'a.b.c');

    testSubExpression('a.[b, c]', 'a');
    testSubExpression('a.[b, c]', 'a.b');
    testSubExpression('a.[b, c]', 'a.c');
    testNotSubExpression('a.[b, c]', 'a.c.d');
    testNotSubExpression('a.[b, c]', 'b');
    testNotSubExpression('a.[b, c]', 'c');

    testSubExpression('[a.b.[c, d.e], b]', 'a');
    testSubExpression('[a.b.[c, d.e], b]', 'b');
    testSubExpression('[a.b.[c, d.e], b]', 'a.b');
    testSubExpression('[a.b.[c, d.e], b]', 'a.b.c');
    testSubExpression('[a.b.[c, d.e], b]', 'a.b.d');
    testSubExpression('[a.b.[c, d.e], b]', 'a.b.d.e');
    testSubExpression('[a.b.[c, d.e], b]', '[a.b.[c, d], b]');
    testSubExpression('[a.b.[c, d.e], b]', '[a.b.[c, d.[e]], b]');
    testNotSubExpression('[a.b.[c, d.e], b]', 'c');
    testNotSubExpression('[a.b.[c, d.e], b]', 'b.c');
    testNotSubExpression('[a.b.[c, d.e], b]', '[a, b, c]');
    testNotSubExpression('[a.b.[c, d.e], b]', 'a.b.e');
    testNotSubExpression('[a.b.[c, d.e], b]', '[a.b.e, b]');
    testNotSubExpression('[a.b.[c, d.e], b]', '[a.b.c, c]');
    testNotSubExpression('[a.b.[c, d.e], b]', 'a.b.[c, e]');
    testNotSubExpression('[a.b.[c, d.e], b]', 'a.b.[c, d, e]');
    testNotSubExpression('[a.b.[c, d.e], b]', 'a.b.[c, d.[e, f]]');

    testSubExpression('a.^', 'a.^');
    testSubExpression('a.^', 'a.^100');
    testSubExpression('a.^3', 'a.^3');
    testSubExpression('a.^3', 'a.^2');
    testSubExpression('a.^3', 'a.^1');
    testSubExpression('a.^3', 'a.a.a');
    testSubExpression('*', 'b as a');
    testSubExpression('a.*', 'a.[b as c, c as b.d]');
    testSubExpression('b as a.*', 'b as a.[a, c.d]');
    testSubExpression('a.^3', 'a.a.^2');
    testSubExpression('a.^3', 'a.a.a.^1');
    testSubExpression('a.^', 'a.a.^');
    testSubExpression('a.^', 'a.a.^100');
    testSubExpression('a.^3', 'a.a');
    testSubExpression('a.^3', 'a');
    testSubExpression('a.^', 'a.a');
    testSubExpression('a.^', 'a.a.^');
    testSubExpression('a.^', 'a.a.a');
    testSubExpression('a.^', 'a.a.a.^');
    testSubExpression('[a.^, b.[c.^, d]]', 'a');
    testSubExpression('[a.^, b.[c.^, d]]', 'b.c');
    testSubExpression('[a.^, b.[c.^, d]]', 'b.c.^');
    testSubExpression('[a.^, b.[c.^, d]]', '[a, b]');
    testSubExpression('[a.^, b.[c.^, d]]', '[a.^, b]');
    testSubExpression('[a.^, b.[c.^, d]]', '[a.a, b]');
    testSubExpression('[a.^, b.[c.^, d]]', '[a.a.^, b.c]');
    testSubExpression('[a.^, b.[c.^, d]]', '[a.a.^, b.c.^]');
    testSubExpression('[a.^, b.[c.^, d]]', '[a.a.^, b.c.c]');
    testSubExpression('[a.^, b.[c.^, d]]', '[a.a.^, b.[c.c.c, d]]');
    testNotSubExpression('a.^', 'b');
    testNotSubExpression('a.^', 'a.b');
    testNotSubExpression('a.^', 'a.a.b');
    testNotSubExpression('a.^', 'a.a.b.^');
    testNotSubExpression('[a.^, b.[c.^, d]]', 'a.b');
    testNotSubExpression('[a.^, b.[c.^, d]]', '[c, b]');
    testNotSubExpression('[a.^, b.[c.^, d]]', '[c, b]');
    testNotSubExpression('[a.^, b.[c.^, d]]', 'b.c.d');
    testNotSubExpression('a.^', 'a.[b, ^, c]');
    testNotSubExpression('a.^3', 'a.^');
    testNotSubExpression('a.^3', 'a.^4');
    testNotSubExpression('a.^3', 'a.a.a.a');
    testNotSubExpression('a.*', 'b as a');
    testNotSubExpression('a.*', 'b as a.*');
    testNotSubExpression('a.*', 'b as a.^');
    testNotSubExpression('b as a.*', 'a');
    testNotSubExpression('c.a.*', 'c.b as a');
    testNotSubExpression('a', 'b as a');
    testNotSubExpression('a.^', 'b as a.^');
    testNotSubExpression('a.^3', 'a.a.^3');
    testNotSubExpression('a.^3', 'a.a.a.^2');
    testNotSubExpression('a.^3', 'a.a.a.^3');
    testNotSubExpression('a.^3', 'a.a.^');

    testSubExpression('[a as aa.[c as cc . d as dd], b as bb]', 'a as aa');
    testSubExpression('[a as aa.[c as cc . d as dd], b as bb]', '[a as aa, b as bb]');
    testSubExpression('[a as aa.[c as cc . d as dd], b as bb]', 'a as aa . c as cc');
    testSubExpression('[a as aa.[c as cc . d as dd], b as bb]', 'a as aa . c as cc . d as dd');
  });

  describe('#forEachChildExrpression', () => {
    it('should traverse first level children', () => {
      const expr = RelationExpression.create('[a, b.c, d]');
      const items = [];

      const fakeModel = {
        getRelationNames() {
          return ['a', 'b', 'd'];
        },

        getRelationUnsafe(name) {
          return name + name;
        },
      };

      expr.forEachChildExpression(fakeModel, (expr, relation) => {
        items.push({ exprName: expr.node.$name, relation });
      });

      expect(items).to.eql([
        { exprName: 'a', relation: 'aa' },
        { exprName: 'b', relation: 'bb' },
        { exprName: 'd', relation: 'dd' },
      ]);
    });

    it('should work with recursive expressions', () => {
      const expr = RelationExpression.create('a.^');
      const items = [];

      const fakeModel = {
        getRelationNames() {
          return ['a'];
        },

        getRelationUnsafe(name) {
          return name + name;
        },
      };

      expr.forEachChildExpression(fakeModel, (expr, relation) => {
        items.push({ exprName: expr.node.$name, relation });

        expr.forEachChildExpression(fakeModel, (expr, relation) => {
          items.push({ exprName: expr.node.$name, relation });

          expr.forEachChildExpression(fakeModel, (expr, relation) => {
            items.push({ exprName: expr.node.$name, relation });
          });
        });
      });

      expect(items).to.eql([
        { exprName: 'a', relation: 'aa' },
        { exprName: 'a', relation: 'aa' },
        { exprName: 'a', relation: 'aa' },
      ]);
    });

    it('should work with limited recursive expressions', () => {
      const expr = RelationExpression.create('a.^2');
      const items = [];

      const fakeModel = {
        getRelationNames() {
          return ['a'];
        },

        getRelationUnsafe(name) {
          return name + name;
        },
      };

      expr.forEachChildExpression(fakeModel, (expr, relation) => {
        items.push({ exprName: expr.node.$name, relation });

        expr.forEachChildExpression(fakeModel, (expr, relation) => {
          items.push({ exprName: expr.node.$name, relation });

          expr.forEachChildExpression(fakeModel, (expr, relation) => {
            items.push({ exprName: expr.node.$name, relation });
          });
        });
      });

      expect(items).to.eql([
        { exprName: 'a', relation: 'aa' },
        { exprName: 'a', relation: 'aa' },
      ]);
    });

    it('should work with all recursive expressions', () => {
      const expr = RelationExpression.create('a.*');
      const items = [];

      const fakeModel1 = {
        getRelationNames() {
          return ['a'];
        },

        getRelationUnsafe(name) {
          return name + name;
        },
      };

      const fakeModel2 = {
        getRelationNames() {
          return ['b', 'c', 'd'];
        },

        getRelationUnsafe(name) {
          return name + name;
        },
      };

      expr.forEachChildExpression(fakeModel1, (expr, relation) => {
        items.push({ exprName: expr.node.$name, relation });

        expr.forEachChildExpression(fakeModel2, (expr, relation) => {
          items.push({ exprName: expr.node.$name, relation });
        });
      });

      expect(items).to.eql([
        { exprName: 'a', relation: 'aa' },
        { exprName: 'b', relation: 'bb' },
        { exprName: 'c', relation: 'cc' },
        { exprName: 'd', relation: 'dd' },
      ]);
    });
  });

  function testParse(str, parsed) {
    chai.expect(RelationExpression.create(str).node).to.containSubset(parsed);
  }

  function testClone(expr, cloned) {
    chai.expect(RelationExpression.create(expr).clone().node).to.containSubset(cloned);
  }

  function testMerge(str1, str2, parsed) {
    it(str1 + ' + ' + str2 + ' --> ' + parsed, () => {
      expect(RelationExpression.create(str1).merge(str2).toString()).to.equal(parsed);
      expect(
        RelationExpression.create(str1).merge(RelationExpression.create(str2)).toString(),
      ).to.equal(parsed);
    });
  }

  function testPath(str, path, expected) {
    chai
      .expect(
        RelationExpression.create(str)
          .expressionsAtPath(path)
          .map((it) => it.node),
      )
      .to.containSubset(expected);
  }

  function testToString(str) {
    it(str, () => {
      expect(RelationExpression.create(str).toString()).to.equal(str);
    });
  }

  function testToJSON(str, expectedJson) {
    it(str, () => {
      const json = RelationExpression.create(str).toJSON();
      expect(json).to.eql(expectedJson);
      expect(RelationExpression.create(json).toString()).to.eql(str);
    });
  }

  function testParseFail(str) {
    expect(() => {
      RelationExpression.create(str);
    }).to.throwException();
  }

  function testSubExpression(str, subStr) {
    it('"' + subStr + '" is a sub expression of "' + str + '"', () => {
      expect(RelationExpression.create(str).isSubExpression(subStr)).to.equal(true);
    });
  }

  function testNotSubExpression(str, subStr) {
    it('"' + subStr + '" is not a sub expression of "' + str + '"', () => {
      expect(RelationExpression.create(str).isSubExpression(subStr)).to.equal(false);
    });
  }
});
