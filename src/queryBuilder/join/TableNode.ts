import type { RelationExpression } from '../RelationExpression';
import type { FlatRow, JoinRelation } from './RelationJoiner';
import type { ModelClass, QueryBuilder } from '../operations/types';
import type { TableTree } from './TableTree';
import { compositePropToStr, propToStr } from '../../model/modelValues';

interface TableNodeArgs {
  tableTree: TableTree;
  modelClass: ModelClass;
  expression: RelationExpression;
  parentNode?: TableNode | null;
  relation?: JoinRelation | null;
}

type IdGetter = (flatRow: FlatRow) => string | null;

class TableNode {
  declare tableTree: TableTree;
  declare modelClass: ModelClass;
  declare parentNode: TableNode | null;
  // Null for the root node only.
  declare relation: JoinRelation | null;
  declare expression: RelationExpression;
  declare childNodes: TableNode[];
  declare alias: string;
  declare idGetter: IdGetter;

  constructor({
    tableTree,
    modelClass,
    expression,
    parentNode = null,
    relation = null,
  }: TableNodeArgs) {
    this.tableTree = tableTree;
    this.modelClass = modelClass;
    this.parentNode = parentNode;
    this.relation = relation;
    this.expression = expression;
    this.childNodes = [];

    this.alias = this._calculateAlias();
    this.idGetter = this._createIdGetter();
  }

  static create(args: TableNodeArgs) {
    const node = new TableNode(args);

    if (node.parentNode) {
      node.parentNode.childNodes.push(node);
    }

    return node;
  }

  get options() {
    return this.tableTree.options;
  }

  // Null for the root node only.
  get relationProperty() {
    return this.expression.node.$name;
  }

  getColumnAliasForColumn(column: string): string {
    if (this.parentNode) {
      return `${this.alias}${this.options.separator}${column}`;
    } else {
      return column;
    }
  }

  getColumnForColumnAlias(columnAlias: string): string {
    const lastSepIndex = columnAlias.lastIndexOf(this.options.separator);

    if (lastSepIndex === -1) {
      return columnAlias;
    } else {
      return columnAlias.slice(lastSepIndex + this.options.separator.length);
    }
  }

  getIdFromFlatRow(flatRow: FlatRow): string | null {
    return this.idGetter(flatRow);
  }

  getJoinTableAlias(builder: QueryBuilder): string | undefined {
    if (this.relation!.isObjectionManyToManyRelation) {
      return (
        builder.aliasFor(this.relation!.joinTableModelClass!) ||
        this.modelClass.joinTableAlias(this.alias)
      );
    } else {
      return undefined;
    }
  }

  _calculateAlias() {
    if (this.parentNode) {
      // A child node always has a name.
      const relationName = this.expression.node.$name!;
      const alias = this.options.aliases[relationName] || relationName;

      if (this.options.minimize) {
        return `_t${this.tableTree.createNextUid()}`;
      } else if (this.parentNode.parentNode) {
        return `${this.parentNode.alias}${this.options.separator}${alias}`;
      } else {
        return alias;
      }
    } else {
      return this.tableTree.rootTableAlias;
    }
  }

  _createIdGetter() {
    const idColumns = this.modelClass.getIdColumnArray();
    const columnAliases = idColumns.map((column) => this.getColumnAliasForColumn(column));

    if (idColumns.length === 1) {
      return createIdGetter(columnAliases);
    } else {
      return createCompositeIdGetter(columnAliases);
    }
  }
}

// The ids of the rows, to merge the rows of one model. Numbers and strings
// are the ids themselves, like before. Buffers are keyed by their bytes and
// dates by their time: `${id}` turned binary ids into strings of their bytes,
// which merged different BINARY(16) uuids, and dates into strings in seconds
// (#222, #223).
function idToStr(id: unknown): string {
  const type = typeof id;
  return type === 'string' ? (id as string) : type === 'number' ? `${id}` : propToStr(id);
}

function createIdGetter(columnAliases: string[]): IdGetter {
  const columnAlias = columnAliases[0];

  return (flatRow) => {
    const id = flatRow[columnAlias];

    if (id === null) {
      return null;
    }

    return idToStr(id);
  };
}

function createCompositeIdGetter(columnAliases: string[]): IdGetter {
  if (columnAliases.length === 2) {
    return createTwoIdGetter(columnAliases);
  } else {
    return createMultiIdGetter(columnAliases);
  }
}

// Composite ids escape the separators in strings, see `compositePropToStr()`.
function createTwoIdGetter(columnAliases: string[]): IdGetter {
  const columnAlias1 = columnAliases[0];
  const columnAlias2 = columnAliases[1];

  return (flatRow) => {
    const id1 = flatRow[columnAlias1];
    const id2 = flatRow[columnAlias2];

    if (id1 === null || id2 === null) {
      return null;
    }

    return compositePropToStr(id1) + ',' + compositePropToStr(id2);
  };
}

function createMultiIdGetter(columnAliases: string[]): IdGetter {
  return (flatRow) => {
    let idStr = '';

    for (let i = 0, l = columnAliases.length; i < l; ++i) {
      const id = flatRow[columnAliases[i]];

      if (id === null) {
        return null;
      }

      idStr += i === 0 ? compositePropToStr(id) : ',' + compositePropToStr(id);
    }

    return idStr;
  };
}

export { TableNode };
