const fc = require('fast-check');
const Knex = require('knex');
const expect = require('expect.js');
const { Model } = require('../../../');
const knexMocker = require('../../../testUtils/mockKnex');

// Random relation expressions of a request against random `allowGraph()`
// expressions: a query never loads a relation that isn't allowed, whatever the
// request sends. What is allowed is computed here, not by objection, and what
// is loaded is read from the queries.
//
// ALLOW_GRAPH_FUZZ_RUNS sets the number of runs (1000 by default), and
// ALLOW_GRAPH_FUZZ_SEED the seed. A failure prints the seed and the smallest
// case.
const SEED = Number(process.env.ALLOW_GRAPH_FUZZ_SEED || 4242);
const RUNS = Number(process.env.ALLOW_GRAPH_FUZZ_RUNS || 1000);

// A row's id is 1 and then a digit for each relation it was loaded through: 1
// is the root, 11 its `a`, 112 the `b` of its `a`. The rows end at this many
// digits, so that `*` and `^` end too.
const DIGITS = { a: 1, b: 2 };
const MAX_DIGITS = 6;

describe('random expressions of requests against allowGraph()', function () {
  this.timeout(60000);

  let queries;
  let Node;

  before(() => {
    const mockKnex = knexMocker(Knex({ client: 'mysql2' }), function (mock, oldImpl, args) {
      // Without the values that a `$modify` of the request adds.
      const ids = this.toSQL().bindings.filter((it) => Number.isInteger(it) && it > 10);
      queries.push(ids);

      const rows = (ids.length === 0 ? [1] : ids)
        .filter((id) => String(id).length <= MAX_DIGITS)
        .map((id) => ({ id, aId: id * 10 + DIGITS.a, bId: id * 10 + DIGITS.b }));
      const promise = Promise.resolve(rows);
      return promise.then.apply(promise, args);
    });

    Node = class Node extends Model {
      static tableName = 'nodes';

      static get relationMappings() {
        const relation = (from) => ({
          relation: Model.BelongsToOneRelation,
          modelClass: Node,
          join: { from: `nodes.${from}`, to: 'nodes.id' },
        });

        return { a: relation('aId'), b: relation('bId') };
      }
    };

    Node.knex(mockKnex);
  });

  // A node is `{ relation, alias, levels, all, children }`: `levels` is the
  // number of levels of `^`, Infinity without a number and 0 without `^`. Each
  // of the levels has the children.
  const nodeName = (node) => node.alias || node.relation;

  // A recursive node can't have a child with its own name.
  const withoutItself = (node) =>
    node.levels === 0
      ? node
      : { ...node, children: node.children.filter((it) => nodeName(it) !== nodeName(node)) };

  const { nodes: nodesArb } = fc.letrec((tie) => ({
    nodes: fc.uniqueArray(tie('node'), { minLength: 1, maxLength: 2, selector: nodeName }),
    node: fc
      .record({
        relation: fc.constantFrom('a', 'b'),
        alias: fc.oneof(
          { arbitrary: fc.constant(null), weight: 4 },
          { arbitrary: fc.constantFrom('x', 'y'), weight: 1 },
        ),
        below: fc.oneof(
          { depthSize: 'small' },
          fc.constant({}),
          fc.constantFrom({ all: true }, { levels: Infinity }),
          fc.integer({ min: 1, max: 3 }).map((levels) => ({ levels })),
          tie('nodes').map((children) => ({ children })),
          fc.record({ levels: fc.constantFrom(1, 2, 3, Infinity), children: tie('nodes') }),
        ),
      })
      .map(({ relation, alias, below }) =>
        withoutItself({ relation, alias, levels: 0, all: false, children: [], ...below }),
      ),
  }));

  function toText(nodes) {
    const texts = nodes.map((node) => {
      let name = node.alias ? `${node.relation} as ${node.alias}` : node.relation;

      if (node.all) return `${name}.*`;
      if (node.levels > 0) name += `.^${node.levels === Infinity ? '' : node.levels}`;
      return node.children.length > 0 ? `${name}.${toText(node.children)}` : name;
    });

    return texts.length === 1 ? texts[0] : `[${texts.join(', ')}]`;
  }

  function toObject(nodes) {
    return Object.fromEntries(
      nodes.map((node) => [
        nodeName(node),
        {
          $relation: node.relation,
          $allRecursive: node.all,
          $recursive: node.levels === Infinity ? true : node.levels,
          ...toObject(node.children),
        },
      ]),
    );
  }

  // Each recursive relation has another `$name`, so that a child with the name of
  // the relation isn't an error, and its last level loads one level more.
  function toRenamedObject(nodes) {
    return Object.fromEntries(
      Object.entries(toObject(nodes)).map(([key, node], i) => {
        const children = toRenamedObject(nodes[i].children);

        return [
          key,
          node.$recursive === 0
            ? { ...node, ...children }
            : { ...node, ...children, $name: 'z', [node.$relation]: true },
        ];
      }),
    );
  }

  // Whether `nodes` allow loading the relations of `path`, one below another.
  function allows(nodes, path) {
    if (path.length === 0) {
      return true;
    }

    return nodes.some((node) => {
      const below = path.slice(1);

      if (node.relation !== path[0]) return false;
      if (node.all) return true;
      if (allows(node.children, below)) return true;
      return node.levels > 1 && allows([{ ...node, levels: node.levels - 1 }], below);
    });
  }

  // The allowed nodes with small changes, most of which ask for more. `choices`
  // are random numbers, one for each node.
  function changed(nodes, choices) {
    return nodes.map((node) => {
      const leaf = { ...node, levels: 0, all: false, children: [] };

      switch (choices.pop()) {
        case 0:
          return leaf;
        case 1:
          // `a.^3` as `a.a.^3`.
          return { ...leaf, children: [node] };
        case 2:
          return { ...leaf, all: true };
        case 3:
          return withoutItself({ ...node, levels: node.levels + 1, all: false });
        case 4:
          return { ...node, relation: node.relation === 'a' ? 'b' : 'a' };
        case 5: {
          // Another relation inside.
          const other = { ...leaf, relation: node.relation === 'a' ? 'b' : 'a', alias: null };
          const children = node.children.filter((it) => nodeName(it) !== other.relation);
          return withoutItself({ ...node, all: false, children: [...children, other] });
        }
        default:
          return { ...node, children: changed(node.children, choices) };
      }
    });
  }

  const formatArb = fc.constantFrom(toText, toObject);

  // JSON with the keys that the object notation, and a parsed expression, have.
  const { json: jsonArb } = fc.letrec((tie) => ({
    json: fc.dictionary(
      fc.constantFrom(
        ...['a', 'b', 'x', '$relation', '$name', '$recursive', '$allRecursive', '$childNames'],
        ...['$modify', 'isObjectionRelationExpression', 'node', 'numChildren', '__proto__'],
      ),
      fc.oneof(
        { depthSize: 'small' },
        fc.constantFrom(true, false, null, 0, 1, 2, 3, 'a', 'b', ''),
        fc.subarray(['a', 'b', 'x']),
        tie('json'),
      ),
      { maxKeys: 4 },
    ),
  }));

  const tokensArb = fc
    .array(fc.constantFrom('a', 'b', '.', '*', '^', '2', '[', ']', ', ', ' as x', ' '), {
      maxLength: 8,
    })
    .map((tokens) => tokens.join(''));

  const caseArb = nodesArb.chain((allowed) =>
    fc.record({
      allowed: fc.constant(allowed),
      // Of a second `allowGraph()`, which adds to the first one.
      // `freq: 1` would always give `null`.
      alsoAllowed: fc.option(nodesArb, { freq: 2 }),
      allowedFormat: formatArb,
      request: fc.oneof(
        {
          weight: 4,
          arbitrary: fc
            .tuple(fc.array(fc.nat({ max: 9 }), { minLength: 20, maxLength: 20 }), formatArb)
            .map(([choices, format]) => format(changed(allowed, [...choices]))),
        },
        {
          weight: 2,
          arbitrary: fc.tuple(nodesArb, formatArb).map(([nodes, format]) => format(nodes)),
        },
        { weight: 1, arbitrary: fc.constant(toRenamedObject(allowed)) },
        { weight: 2, arbitrary: jsonArb },
        { weight: 1, arbitrary: tokensArb },
      ),
    }),
  );

  it('should never load a relation that is not allowed', async () => {
    let loadedCount = 0;
    let rejectedCount = 0;

    await fc.assert(
      fc.asyncProperty(caseArb, async ({ allowed, alsoAllowed, allowedFormat, request }) => {
        queries = [];
        let error = null;

        try {
          const query = Node.query().allowGraph(allowedFormat(allowed));

          if (alsoAllowed !== null) {
            query.allowGraph(allowedFormat(alsoAllowed));
          }

          await query.withGraphFetched(request);
        } catch (err) {
          error = err;
        }

        if (error !== null && error.type === 'UnallowedRelation') {
          ++rejectedCount;
          expect(queries).to.eql([]);
        }

        const loaded = queries.flat().map((id) =>
          String(id)
            .slice(1)
            .split('')
            .map((digit) => (digit === '1' ? 'a' : 'b')),
        );

        for (const path of loaded) {
          if (!allows(allowed, path) && !allows(alsoAllowed ?? [], path)) {
            const texts = [allowed, alsoAllowed ?? []].map(toText);
            throw new Error(`loaded ${path.join('.')}, but only ${texts.join(' and ')} is allowed`);
          }
        }

        if (loaded.length > 0) {
          ++loadedCount;
        }
      }),
      { seed: SEED, numRuns: RUNS },
    );

    // The requests must reach both sides of the check, or the test shows nothing.
    if (RUNS >= 1000) {
      expect(loadedCount).to.be.greaterThan(100);
      expect(rejectedCount).to.be.greaterThan(100);
    }
  });
});
