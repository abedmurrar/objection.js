// A named import: `import * as` of a JavaScript module wraps it in an object
// of getters (tsc's __importStar), which is slow to call through.
import { parse as parseRelationExpression } from './parsers/relationExpressionParser';
import {
  isFunction,
  isObject,
  isNumber,
  isPlainObject,
  isString,
  union,
} from '../utils/objectUtils';
import { getModel } from '../model/getModel';
import { RelationDoesNotExistError } from '../model/RelationDoesNotExistError';
import { BoundedCache } from '../utils/boundedCache';
import { isInternalProp } from '../utils/internalPropUtils';

// A node of a relation expression. The properties that don't start with `$` are
// the child nodes. `$childNames` is only null while `mergeNodes()` builds a node.
interface RelationNode<ChildNames extends string[] | null = string[]> {
  $name: string | null;
  $relation: string | null;
  // The names of the modifiers.
  $modify: string[];
  $recursive: boolean | number;
  $allRecursive: boolean;
  $childNames: ChildNames;
  [childName: string]: unknown;
}

// What `normalizeNode()` takes: a node, the result of the parser, or a pojo like
// `{ a: { b: true }, c: true }`.
interface RelationNodeInput {
  $name?: string | null;
  $relation?: string | null;
  $modify?: string | string[];
  $recursive?: boolean | number;
  $allRecursive?: boolean;
  $childNames?: string[] | null;
  [childName: string]: unknown;
}

// What `merge()` and the other methods take: a string, a pojo or another
// RelationExpression instance.
type RelationExpressionInput = string | RelationExpression | RelationNodeInput | null | undefined;

// The parts of a model class that `forEachChildExpression()` uses. `R` is the
// type of its relations.
interface ModelClassWithRelations<R> {
  getRelationNames(): string[];
  getRelationUnsafe(relationName: string | null): R | null;
}

// A model of the graph `fromModelGraph()` takes.
interface GraphModel {
  constructor: Function;
  [property: string]: unknown;
}

// The part of a `GraphModel`'s class that `modelToNode()` uses.
interface GraphModelClass extends Function {
  getRelationNames(): string[];
}

// An error of the parser.
interface ParserError {
  message: string;
  duplicateRelationName?: string;
}

class RelationExpressionParseError extends Error {}
class DuplicateRelationError extends RelationExpressionParseError {
  declare relationName: string;

  constructor(relationName: string) {
    super();
    this.relationName = relationName;
  }
}

class RelationExpression {
  declare node: RelationNode;
  declare recursionDepth: number;
  declare readonly isObjectionRelationExpression: true;

  constructor(node: RelationNode = newNode(), recursionDepth = 0) {
    this.node = node;
    this.recursionDepth = recursionDepth;
  }

  // Create a relation expression from a string, a pojo or another
  // RelationExpression instance.
  static create(expr?: unknown): RelationExpression {
    if (isObject(expr)) {
      // The method too: the JSON of a request can hold the marker, and its nodes
      // would then be used without the checks of `checkObjectNode()`.
      if (
        (expr as RelationExpression).isObjectionRelationExpression &&
        isFunction((expr as RelationExpression).toPojo)
      ) {
        return expr as RelationExpression;
      } else {
        checkObjectNode(expr as Record<string, unknown>, '');
        return new RelationExpression(normalizeNode(expr as RelationNodeInput));
      }
    } else if (isString(expr)) {
      if (expr.trim().length === 0) {
        return new RelationExpression();
      } else {
        try {
          return new RelationExpression(parse(expr));
        } catch (err) {
          if ((err as ParserError).duplicateRelationName) {
            throw new DuplicateRelationError((err as ParserError).duplicateRelationName!);
          } else {
            throw new RelationExpressionParseError((err as ParserError).message);
          }
        }
      }
    } else {
      return new RelationExpression();
    }
  }

  // Create a relation expression from a model graph.
  static fromModelGraph(graph: GraphModel | GraphModel[] | null | undefined): RelationExpression {
    if (!graph) {
      return new RelationExpression();
    } else {
      return new RelationExpression(modelGraphToNode(graph, newNode()));
    }
  }

  get maxRecursionDepth() {
    if (isNumber(this.node.$recursive)) {
      return this.node.$recursive;
    } else {
      return this.node.$recursive ? Number.MAX_SAFE_INTEGER : 0;
    }
  }

  get numChildren() {
    return this.node.$childNames.length;
  }

  get isEmpty() {
    return this.numChildren === 0;
  }

  // Merges this relation expression with another. `expr` can be a string,
  // a pojo, or a RelationExpression instance.
  merge(expr: RelationExpressionInput): RelationExpression {
    expr = RelationExpression.create(expr);

    if (this.isEmpty) {
      // Nothing to merge.
      return expr;
    }

    return new RelationExpression(mergeNodes(this.node, expr.node));
  }

  // Returns true if `expr` is contained by this expression. For example
  // `a.b` is contained by `a.[b, c]`.
  isSubExpression(expr: RelationExpressionInput): boolean {
    expr = RelationExpression.create(expr);

    if (this.node.$allRecursive) {
      // `a.*` contains every relation below `a`, but not `b as a`, which is
      // another relation with the same name.
      return (
        this.node.$relation === null ||
        this.recursionDepth > 0 ||
        this.node.$relation === expr.node.$relation
      );
    }

    if (expr.node.$allRecursive) {
      return false;
    }

    if (this.node.$relation !== expr.node.$relation) {
      return false;
    }

    let own: RelationExpression = this;

    if (expr.maxRecursionDepth > 0 && this.maxRecursionDepth === 0) {
      // `a.[a.^, b]` contains `a.^`, which is `a.a.^`.
      expr = new RelationExpression(splitFirstLevel(expr.node));
    } else if (expr.maxRecursionDepth > 0) {
      const levels = remainingLevels(expr);

      if (remainingLevels(this) < levels) {
        return false;
      }

      // Each level loads the relations inside the node, so the last one must be
      // allowed to: it has the fewest levels left.
      own = new RelationExpression(this.node, this.recursionDepth + levels - 1);
    }

    for (const childName of expr.node.$childNames) {
      const ownSubExpression = own.childExpression(childName);
      const subExpression = expr.childExpression(childName);

      // `$name` is the property that gets the related models. The object of a request can
      // have one that isn't the key of its node.
      if (
        !ownSubExpression ||
        ownSubExpression.node.$name !== subExpression!.node.$name ||
        !ownSubExpression.isSubExpression(subExpression)
      ) {
        return false;
      }
    }

    return true;
  }

  // Returns a RelationExpression for a child node or null if there
  // is no child with the given name `childName`.
  childExpression(childName: string): RelationExpression | null {
    if (
      this.node.$allRecursive ||
      (childName === this.node.$name && this.recursionDepth < this.maxRecursionDepth - 1)
    ) {
      return new RelationExpression(this.node, this.recursionDepth + 1);
    }

    const child = this.node[childName] as RelationNode | undefined;

    if (child) {
      return new RelationExpression(child);
    } else {
      return null;
    }
  }

  // Loops through all first level children. A recursive node has itself, as long
  // as it has levels left, and the relations inside it.
  forEachChildExpression<R>(
    modelClass: ModelClassWithRelations<R>,
    cb: (childExpr: RelationExpression, relation: R | null) => void,
  ): void {
    const maxRecursionDepth = this.maxRecursionDepth;

    if (this.node.$allRecursive) {
      for (const relationName of modelClass.getRelationNames()) {
        const node = newNode(relationName, true);
        const relation = modelClass.getRelationUnsafe(relationName);
        const childExpr = new RelationExpression(node);

        cb(childExpr, relation);
      }
    } else {
      if (this.recursionDepth < maxRecursionDepth - 1) {
        const relation = modelClass.getRelationUnsafe(this.node.$relation) || null;
        const childExpr = new RelationExpression(this.node, this.recursionDepth + 1);

        cb(childExpr, relation);
      }

      for (const childName of this.node.$childNames) {
        const node = this.node[childName] as RelationNode;
        const relation = modelClass.getRelationUnsafe(node.$relation);

        if (!relation) {
          throw new RelationDoesNotExistError(node.$relation);
        }

        const childExpr = new RelationExpression(node);

        cb(childExpr, relation);
      }
    }
  }

  expressionsAtPath(path: unknown): RelationExpression[] {
    return findExpressionsAtPath(this, RelationExpression.create(path), []);
  }

  clone() {
    return new RelationExpression(cloneNode(this.node), this.recursionDepth);
  }

  // `null` for an empty expression.
  toString(): string | null {
    return toString(this.node);
  }

  toPojo() {
    return cloneNode(this.node);
  }

  toJSON() {
    return this.toPojo();
  }
}

// Whether an expression loads no relations. `isEmpty` isn't enough to know it:
// `*`, and a recursive node at the root, have no children and load relations.
function loadsNothing(expr: RelationExpression): boolean {
  return (
    expr.isEmpty && !expr.node.$allRecursive && expr.recursionDepth >= expr.maxRecursionDepth - 1
  );
}

// How many levels a recursive node still loads, its own included. In `a.a.^3`,
// the second `a` of an allowed `a.^3` has two levels left, not three.
function remainingLevels(expr: RelationExpression): number {
  return expr.node.$recursive === true
    ? Number.MAX_SAFE_INTEGER
    : expr.maxRecursionDepth - expr.recursionDepth;
}

// Relation expressions can come from a query string, so the cache is bounded.
const parseCache = new BoundedCache<RelationNode>();
function parse(str: string): RelationNode {
  const cachedNode = parseCache.get(str);

  if (cachedNode) {
    return cloneNode(cachedNode);
  } else {
    // Normalized like the object form, which removes duplicate modifiers and
    // relations.
    const node = normalizeNode(parseRelationExpression(str));
    parseCache.set(str, cloneNode(node));
    return node;
  }
}

// All enumerable properties of a node that don't start with `$` are child
// nodes, except those that are `false` or `undefined`, like the relations of
// `{ actors: true, reviews: withReviews }` when `withReviews` is false.
function getChildNames(node: RelationNodeInput | null): string[] {
  if (!node) {
    return [];
  }

  const childNames: string[] = [];

  for (const key of Object.keys(node)) {
    if (key[0] !== '$') {
      const child = node[key];

      if (child !== false && child !== undefined) {
        childNames.push(key);
      }
    }
  }

  return childNames;
}

// The `$` keys of a node in object notation. `$name` and `$childNames` are in
// the nodes of `toPojo()`, which can be passed back in.
const nodeKeys = new Set([
  '$relation',
  '$modify',
  '$recursive',
  '$allRecursive',
  '$name',
  '$childNames',
]);

// Checks an expression in object notation, so that a misspelled key or a value
// that can't be a node throws, instead of being ignored or failing later with a
// TypeError. `path` is the path of the node, like `actors.agency`.
function checkObjectNode(node: Record<string, unknown>, path: string): void {
  for (const key of Object.keys(node)) {
    const value = node[key];

    if (key[0] === '$') {
      if (!nodeKeys.has(key)) {
        throw new RelationExpressionParseError(
          `unknown key "${key}"${atPath(path)}. The keys of a node are $relation, $modify, $recursive and $allRecursive`,
        );
      }

      checkNodeKey(key, value, path);
    } else {
      const childPath = path ? `${path}.${key}` : key;

      if (isObject(value) && !Array.isArray(value)) {
        checkObjectNode(value as Record<string, unknown>, childPath);
      } else if (value !== true && value !== false && value !== undefined) {
        throw new RelationExpressionParseError(
          `the value of "${childPath}" must be true, false or an object, not ${describe(value)}`,
        );
      }
    }
  }
}

function checkNodeKey(key: string, value: unknown, path: string): void {
  let valid: boolean;

  if (key === '$relation' || key === '$name') {
    valid = value == null || isString(value);
  } else if (key === '$modify') {
    valid = value == null || (Array.isArray(value) ? value.every(isModifier) : isModifier(value));
  } else if (key === '$recursive') {
    valid =
      value == null ||
      typeof value === 'boolean' ||
      (Number.isInteger(value) && (value as number) >= 0);
  } else if (key === '$allRecursive') {
    valid = value == null || typeof value === 'boolean';
  } else {
    valid = value == null || (Array.isArray(value) && value.every(isString));
  }

  if (!valid) {
    const expected =
      key === '$modify'
        ? 'a modifier name, a function, an object or an array of them'
        : key === '$recursive'
          ? 'true, false or a depth'
          : key === '$allRecursive'
            ? 'true or false'
            : key === '$childNames'
              ? 'an array of names'
              : 'a string';

    throw new RelationExpressionParseError(
      `${key}${atPath(path)} must be ${expected}, not ${describe(value)}`,
    );
  }
}

// What `modify()` takes, as a value of `$modify`.
function isModifier(value: unknown): boolean {
  return isString(value) || isFunction(value) || isPlainObject(value);
}

function atPath(path: string): string {
  return path ? ` at "${path}"` : ' at the root';
}

function describe(value: unknown): string {
  return isString(value)
    ? JSON.stringify(value)
    : Array.isArray(value)
      ? 'an array'
      : String(value);
}

function toString(node: RelationNode): string | null {
  const childNames = node.$childNames;

  let childExpr: (string | null)[] | string | null = childNames
    .map((childName) => node[childName] as RelationNode)
    .map(toString);
  let str = node.$relation;

  // The modifiers and the alias come before the recursion marker, which ends
  // the node in the grammar: `a(f1) as b.^` (#2812).
  if (node.$modify.length) {
    str += `(${node.$modify.join(', ')})`;
  }

  if (node.$name !== node.$relation) {
    str += ` as ${node.$name}`;
  }

  if (node.$recursive) {
    if (isNumber(node.$recursive)) {
      str += '.^' + node.$recursive;
    } else {
      str += '.^';
    }
  } else if (node.$allRecursive) {
    str += '.*';
  }

  if (childExpr.length > 1) {
    childExpr = `[${childExpr.join(', ')}]`;
  } else {
    childExpr = childExpr[0];
  }

  if (childExpr) {
    if (str) {
      return `${str}.${childExpr}`;
    } else {
      return childExpr;
    }
  } else {
    return str;
  }
}

function cloneNode(node: RelationNode): RelationNode {
  return normalizeNode(node);
}

function modelGraphToNode(
  models: GraphModel | GraphModel[] | null | undefined,
  node: RelationNode,
): RelationNode | undefined {
  if (!models) {
    return;
  }

  if (Array.isArray(models)) {
    for (let i = 0, l = models.length; i < l; ++i) {
      modelToNode(models[i], node);
    }
  } else {
    modelToNode(models, node);
  }

  return node;
}

function modelToNode(model: GraphModel, node: RelationNode): void {
  const modelClass = model.constructor as GraphModelClass;
  const relationNames = modelClass.getRelationNames();

  for (let r = 0, lr = relationNames.length; r < lr; ++r) {
    const relName = relationNames[r];

    if (model[relName] !== undefined) {
      let childNode = node[relName] as RelationNode | undefined;

      if (!childNode) {
        childNode = newNode(relName);
        node[relName] = childNode;
        node.$childNames.push(relName);
      }

      modelGraphToNode(model[relName] as GraphModel | GraphModel[] | null, childNode);
    }
  }
}

function newNode(name: string | null = null, allRecusive = false): RelationNode {
  return normalizeNode(null, name, allRecusive);
}

function normalizeNode(
  node: RelationNodeInput | null = null,
  name: string | null = null,
  allRecusive = false,
): RelationNode {
  const normalized: RelationNode = {
    $name: normalizeName(node, name),
    $relation: normalizeRelation(node, name),
    $modify: normalizeModify(node),
    $recursive: normalizeRecursive(node),
    $allRecursive: normalizeAllRecursive(node, allRecusive),
    $childNames: normalizeChildNames(node),
  };

  if (normalized.$name !== normalized.$relation && isPropertyOfModels(normalized.$name)) {
    throw new RelationExpressionParseError(
      `"${normalized.$name}" can't be the alias of a relation, since every model has a property with that name`,
    );
  }

  for (const childName of normalized.$childNames) {
    // `node` isn't null here, since a null node has no child names.
    const childNode = node![childName];

    if (isObject(childNode) || childNode === true) {
      // `true` is a node without any properties, like `{}`.
      normalized[childName] = normalizeNode(childNode as RelationNodeInput, childName);
    }
  }

  // The property of the next level.
  if (normalized.$recursive && normalized.$childNames.includes(normalized.$name!)) {
    throw new RelationExpressionParseError(
      `the recursive relation "${normalized.$name}" loads itself, and can't have a relation with that name inside it. Give it an alias`,
    );
  }

  return normalized;
}

// The related models are assigned to the property with the name of the alias. In the
// place of `toJSON()`, they would turn off the `$formatJson()` that hides columns.
function isPropertyOfModels(name: string | null): boolean {
  return name !== null && (isInternalProp(name) || name in getModel().prototype);
}

function normalizeName(node: RelationNodeInput | null, name: string | null): string | null {
  return (node && node.$name) || name || null;
}

function normalizeRelation(node: RelationNodeInput | null, name: string | null): string | null {
  return (node && node.$relation) || name || null;
}

function normalizeModify(node: RelationNodeInput | null): string[] {
  if (!node || !node.$modify) {
    return [];
  }

  return Array.isArray(node.$modify) ? union(node.$modify, []) : [node.$modify];
}

function normalizeRecursive(node: RelationNodeInput | null): boolean | number {
  return (node && node.$recursive) || false;
}

function normalizeAllRecursive(node: RelationNodeInput | null, allRecusive: boolean): boolean {
  return (node && node.$allRecursive) || allRecusive || false;
}

function normalizeChildNames(node: RelationNodeInput | null): string[] {
  return (node && node.$childNames && union(node.$childNames, [])) || getChildNames(node);
}

function findExpressionsAtPath(
  target: RelationExpression,
  path: RelationExpression,
  results: RelationExpression[],
): RelationExpression[] {
  if (path.node.$childNames.length == 0) {
    // Path leaf reached, add target node to result set.
    results.push(target);
  } else {
    for (const childName of path.node.$childNames) {
      // Not null, since `childName` is a child of `path`.
      const pathChild = path.childExpression(childName)!;
      const targetChild = target.childExpression(childName);

      if (targetChild) {
        findExpressionsAtPath(targetChild, pathChild, results);
      }
    }
  }

  return results;
}

// The merged node loads what either of the nodes loads, and nothing else: the
// expressions of two `allowGraph()` calls are merged too.
function mergeNodes(node1: RelationNode, node2: RelationNode): RelationNode {
  const hasChildren = node1.$childNames.length > 0 || node2.$childNames.length > 0;

  // `a.^` and `a.b` are `a.[a.^, b]`: the deeper levels have no `b`.
  if (hasChildren && node1.$recursive !== node2.$recursive) {
    node1 = splitFirstLevel(node1);
    node2 = splitFirstLevel(node2);
  }

  const node: RelationNode<string[] | null> = {
    $name: node1.$name,
    $relation: node1.$relation,
    $modify: union(node1.$modify, node2.$modify),
    $recursive: mergeRecursion(node1.$recursive, node2.$recursive),
    $allRecursive: node1.$allRecursive || node2.$allRecursive,
    $childNames: null,
  };

  if (node.$allRecursive) {
    // It has all relations of all levels.
    node.$recursive = false;
    node.$childNames = [];
  } else {
    node.$childNames = union(node1.$childNames, node2.$childNames);

    for (const childName of node.$childNames!) {
      const child1 = node1[childName] as RelationNode | undefined;
      const child2 = node2[childName] as RelationNode | undefined;

      // Two relations with the same name, like `a as x` and `b as x.c`, are the first
      // one: with the children of both, it would allow `c` below `a`.
      if (child1 && child2 && child1.$relation === child2.$relation) {
        node[childName] = mergeNodes(child1, child2);
      } else {
        node[childName] = child1 || child2;
      }
    }
  }

  // `$childNames` was set above.
  return node as RelationNode;
}

// The same relations with a node of its own for the first level: `a.^3.b` as
// `a.[a.^2.b, b]`.
function splitFirstLevel(node: RelationNode): RelationNode {
  if (!node.$recursive || node.$allRecursive) {
    return node;
  }

  const first: RelationNode = { ...node, $recursive: false };

  if (node.$recursive !== 1) {
    const levels = node.$recursive === true || node.$recursive - 1;

    first[node.$name!] = { ...node, $recursive: levels };
    first.$childNames = [...node.$childNames, node.$name!];
  }

  return first;
}

function mergeRecursion(rec1: boolean | number, rec2: boolean | number): boolean | number {
  if (rec1 === true || rec2 === true) {
    return true;
  } else if (isNumber(rec1) && isNumber(rec2)) {
    return Math.max(rec1, rec2);
  } else {
    return rec1 || rec2;
  }
}

Object.defineProperties(RelationExpression.prototype, {
  isObjectionRelationExpression: {
    enumerable: false,
    writable: false,
    value: true,
  },
});

export {
  RelationExpression,
  RelationExpressionParseError,
  DuplicateRelationError,
  loadsNothing,
  type RelationNode,
  type ModelClassWithRelations,
};
