import { databaseName, tableMetadata } from '../../model/modelTableMetadata';
import { JoinEagerOperation } from '../operations/eager/JoinEagerOperation';
import { SelectOperation } from '../operations/select/SelectOperation';
import type { QueryBuilder } from '../operations/types';

// A name in a compiled query with the names before it: `movies`.`id`, "movies".*
const NAME = '(?:`[^`]+`|"[^"]+")(?:\\.(?:`[^`]+`|"[^"]+"|\\*))*';

// The parts of a query that finds rows with plain conditions. A table or an alias
// comes with the word before it. A limit, a group or a function isn't one of them.
const PLAIN_SQL = new RegExp(
  `\\b(from|join|as)\\s+${NAME}|${NAME}|` +
    '\\b(?:select|from|where|and|or|not|in|is|null|between|like|ilike|exists|as|' +
    'inner|left|outer|join|on|true|false|collate\\s+\\w+)\\b|\\$?\\b\\d+\\b|[\\s(),=<>!?*]',
  'gi',
);

// The query that `resultSize()` counts the distinct root models of, without the joins of
// `withGraphJoined()` when it doesn't need them.
//
// A left join never removes a root row. So when nothing else in the query names a
// joined table, the root models are the same without the joins, and the database
// doesn't have to read the related rows of each of them.
//
// `query` has been cloned and its `onBuild()` hooks have run. `toSql` compiles a query.
function countedGraph(query: QueryBuilder, toSql: (query: QueryBuilder) => string): QueryBuilder {
  const graph = query.findOperation(JoinEagerOperation) as JoinEagerOperation;
  const hasOtherJoins = graph.childOperations.some(
    (op) =>
      !(op instanceof SelectOperation) && op.name !== 'leftJoin' && op.name !== 'leftOuterJoin',
  );

  if (hasOtherJoins) {
    return query;
  }

  const rootQuery = query.clone();
  rootQuery.removeOperation(rootQuery.findOperation(JoinEagerOperation)!);
  rootQuery.clearSelect();

  return needsGraph(toSql(rootQuery), query, graph) ? query : rootQuery;
}

// Whether `sql`, the query without the joins of `graph`, could name one of its tables.
// Also when that isn't clear.
function needsGraph(sql: string, query: QueryBuilder, graph: JoinEagerOperation): boolean {
  const knex = query.knex() as unknown as Parameters<typeof databaseName>[0];
  const modelClass = query.modelClass();
  const metadata = tableMetadata(modelClass, { table: query.tableNameFor(modelClass) });
  const rootColumns = new Set(metadata?.columns.map((column) => databaseName(knex, column)));
  const joinedTables = new Set<string>();

  for (const node of graph.joiner!.tableTree!.nodes) {
    if (node.parentNode !== null) {
      for (const alias of [node.alias, node.getJoinTableAlias(query)]) {
        if (alias !== undefined) {
          joinedTables.add(databaseName(knex, alias));
        }
      }
    }
  }

  let isNamed = false;

  const rest = sql.replace(PLAIN_SQL, (part: string, wordBefore: string | undefined) => {
    if (wordBefore === undefined && /^[`"]/.test(part)) {
      const names = part.slice(1).split(/[`"]\.[`"]?|[`"]$/);
      const isColumnOnly = names.length === 2 && names[1] === '';

      // A column without its table is one of the root table when that has it. If a
      // joined table had it too, the database would reject the query with the joins.
      isNamed ||= isColumnOnly
        ? !rootColumns.has(names[0])
        : names.some((name) => joinedTables.has(name));
    }

    return '';
  });

  return isNamed || rest !== '';
}

export { countedGraph };
