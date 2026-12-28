const fc = require('fast-check');

// Random filters of a query, as data, for tests with fast-check: what the user
// writes on the query, and which rows it keeps, worked out here and not by a
// database. The rows must have a value in every column of the filter.

// A list of conditions joined with `where` or `orWhere`, without a group around
// them. A condition compares a column, or is an `and`, an `or` or a `not` of
// conditions. `columns` has an arbitrary for the values of each column.
function randomFilter(columns, { minLength = 0 } = {}) {
  const comparisons = Object.entries(columns).map(([column, value]) =>
    fc.record({
      kind: fc.constant('compare'),
      column: fc.constant(column),
      op: fc.constantFrom('=', '<', '>', '<>'),
      value,
    }),
  );

  const { node } = fc.letrec((tie) => ({
    node: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      tie('compare'),
      tie('and'),
      tie('or'),
      tie('not'),
    ),
    compare: fc.oneof(...comparisons),
    and: fc.record({
      kind: fc.constant('and'),
      children: fc.array(tie('node'), { minLength: 1, maxLength: 3 }),
    }),
    or: fc.record({
      kind: fc.constant('or'),
      children: fc.array(tie('node'), { minLength: 1, maxLength: 3 }),
    }),
    not: fc.record({ kind: fc.constant('not'), child: tie('node') }),
  }));

  return fc.array(fc.record({ method: fc.constantFrom('where', 'orWhere'), condition: node }), {
    minLength,
    maxLength: 4,
  });
}

// Writes the filter on a query. `nameOf` gives the name of a column in the query.
function applyFilter(query, filter, nameOf) {
  for (const { method, condition } of filter) {
    applyCondition(query, method, condition, nameOf);
  }

  return query;
}

function applyCondition(query, method, node, nameOf) {
  if (node.kind === 'compare') {
    query[method](nameOf(node.column), node.op, node.value);
  } else if (node.kind === 'and') {
    query[method]((sub) => {
      for (const child of node.children) {
        applyCondition(sub, 'where', child, nameOf);
      }
    });
  } else if (node.kind === 'or') {
    query[method]((sub) => {
      for (const child of node.children) {
        applyCondition(sub, 'orWhere', child, nameOf);
      }
    });
  } else {
    query[method === 'where' ? 'whereNot' : 'orWhereNot']((sub) => {
      applyCondition(sub, 'where', node.child, nameOf);
    });
  }
}

// Whether the filter keeps the row, with SQL's precedence: `a or b and c` is
// `a or (b and c)`.
function keepsRow(filter, row) {
  if (filter.length === 0) {
    return true;
  }

  const groups = [[]];

  for (const { method, condition } of filter) {
    if (method === 'orWhere' && groups.at(-1).length > 0) {
      groups.push([]);
    }

    groups.at(-1).push(condition);
  }

  return groups.some((group) => group.every((it) => isTrue(row, it)));
}

function isTrue(row, node) {
  if (node.kind === 'compare') {
    const value = row[node.column];
    return {
      '=': value === node.value,
      '<>': value !== node.value,
      '<': value < node.value,
      '>': value > node.value,
    }[node.op];
  } else if (node.kind === 'and') {
    return node.children.every((it) => isTrue(row, it));
  } else if (node.kind === 'or') {
    return node.children.some((it) => isTrue(row, it));
  } else {
    return !isTrue(row, node.child);
  }
}

module.exports = { randomFilter, applyFilter, keepsRow };
