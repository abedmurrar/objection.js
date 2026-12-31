import {
  Model,
  fn,
  ref,
  val,
  raw,
  type FunctionBuilder,
  type AggregateFunctionBuilder,
  type CaseBuilder,
} from '../../../';
import { expectType, type Expect, type Equal } from '../_utils/expect';

type SqlBoolean = boolean | 0 | 1 | null;

class Lesson extends Model {
  static tableName = 'lessons';

  id!: number;
  moduleId!: number;
  order!: number;
  body!: string | null;
  type!: 'video' | 'text';
  publishedAt!: Date | null;
}

// Comparisons are checked against the type of the column.
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('order').gt(2));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('type').eq('video'));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('type').in(['video', 'text']));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('body').eq(null));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('order').eq(Lesson.ref('moduleId')));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('body').isDistinctFrom(null));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('type').isDistinctFrom('video'));
expectType<FunctionBuilder<SqlBoolean>>()(
  Lesson.ref('order').isNotDistinctFrom(Lesson.ref('moduleId')),
);
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('publishedAt').gt('2026-01-01'));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('publishedAt').lt(new Date()));
expectType<FunctionBuilder<SqlBoolean>>()(
  Lesson.ref('id').in(Lesson.query().select('id').where('moduleId', 1)),
);
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('order').between(1, 3));
expectType<FunctionBuilder<SqlBoolean>>()(Lesson.ref('body').isNotBlank());
expectType<FunctionBuilder<SqlBoolean>>()(
  Lesson.ref('body').isBlank().or(Lesson.ref('order').lt(0)).not(),
);

// Unknown types accept any value.
Lesson.ref('body').castInt().eq(1);
ref('anything').eq('x').and(ref('other').gt(1));
fn.count().gt(1);
val(1).eq(1);
raw('??', ['a']).eq(1);

// @ts-expect-error a number column isn't compared with a string
Lesson.ref('order').eq('2');
// @ts-expect-error the value isn't one of the literals
Lesson.ref('type').eq('audio');
// @ts-expect-error
Lesson.ref('type').in(['video', 'audio']);

// Arithmetic.
expectType<FunctionBuilder<number | string | null>>()(Lesson.ref('order').plus(1));
Lesson.ref('order')
  .times(100)
  .plus(fn.coalesce(Lesson.ref('moduleId'), 1));

// fn.case()
expectType<FunctionBuilder<'high' | 'low'>>()(
  fn.case().when(Lesson.ref('order').gt(2), 'high').else('low'),
);
// Without else() the result can be NULL.
const caseWithoutElse = fn.case(Lesson.ref('type')).when('video', 1).when('text', 2);
expectType<CaseBuilder<1 | 2>>()(caseWithoutElse);
type _CaseValue = Expect<
  Equal<NonNullable<typeof caseWithoutElse>['~type'], 1 | 2 | null | undefined>
>;
expectType<FunctionBuilder<number>>()(
  fn.case().when(Lesson.ref('order').gt(2), Lesson.ref('order')).else(-1),
);

// fn.exists(), filter(), over()
expectType<FunctionBuilder<SqlBoolean>>()(fn.exists(Lesson.query().where('moduleId', 1)));
expectType<AggregateFunctionBuilder<number | string>>()(
  fn.count().filter(Lesson.ref('body').isNull()),
);
expectType<AggregateFunctionBuilder<number>>()(
  fn.countDistinct(Lesson.ref('moduleId')).filter(Lesson.ref('type').eq('video')),
);
expectType<FunctionBuilder<number>>()(
  fn.rowNumber().over({ partitionBy: 'moduleId', orderBy: ['order', 'desc'] }),
);
fn.sum(Lesson.ref('order')).over({ partitionBy: [Lesson.ref('moduleId')] });
fn.lag(Lesson.ref('order'), 1, 0).over({ orderBy: [['order', 'asc'], 'id'] });
fn.rowNumber().over({ orderBy: [{ column: 'order', order: 'desc' }, { column: 'id' }] });
// @ts-expect-error a direction that doesn't exist
fn.rowNumber().over({ orderBy: { column: 'order', order: 'up' } });

// A table of the items of a JSON array, and collations.
Lesson.query()
  .join(
    fn
      .jsonTable(['a', 'b'], '$[*]', {
        type: { type: 'varchar(20)', path: '$' },
        n: 'for ordinality',
      })
      .as('asked'),
    (join) => join.on(Lesson.ref('type').collate('utf8mb4_bin').eq(ref('asked.type'))),
  )
  .orderBy(Lesson.ref('body').collate('utf8mb4_bin'));
// @ts-expect-error the columns are missing
fn.jsonTable(ref('data'), '$[*]');

// The casts are methods of ref() and val(), and `fn.cast()` is one for the rest.
Lesson.ref('order').castTo('text');
val([1, 2]).asArray().castTo('integer[]');
// @ts-expect-error the results of functions have no cast methods
fn.now().castText();
// @ts-expect-error neither does this method exist
val(1).castType('text');
fn.sum(Lesson.ref('order')).over({ orderBy: 'id', rows: [-2, 0] });
fn.sum(Lesson.ref('order')).over({ partitionBy: 'moduleId', rows: [null, null] });
fn.avg(Lesson.ref('order')).over({ orderBy: 'order', range: [-5, 5] });
// @ts-expect-error: rows or range, not both.
fn.sum(Lesson.ref('order')).over({ rows: [0, 0], range: [0, 0] });
// @ts-expect-error: the bounds are numbers or null.
fn.sum(Lesson.ref('order')).over({ rows: ['2 preceding', 0] });

// @ts-expect-error a window function needs over()
Lesson.query().select(fn.rowNumber().as('rn'));
// @ts-expect-error only aggregates can be filtered
fn.coalesce(ref('a')).filter(ref('b'));

async () => {
  await Lesson.query()
    .select(
      'id',
      Lesson.ref('order').gt(2).as('late'),
      val('lesson').as('kind'),
      fn.count().filter(Lesson.ref('body').isNotBlank()).as('withBody'),
    )
    .where(Lesson.ref('type').eq('video').or(Lesson.ref('order').lte(1)))
    .orderBy(Lesson.ref('moduleId').eq(5), 'desc')
    .groupBy('id')
    .having(fn.count().gt(1));

  await Lesson.query().none();

  await Lesson.query()
    .patch({ order: Lesson.ref('order').plus(1), body: fn.case().when(ref('a'), 'x').else('y') })
    .where('moduleId', 1);

  await Lesson.query()
    .insert({ id: 1, moduleId: 1, order: 1, type: 'text' })
    .onConflict('id')
    .merge({ order: fn.excluded('order'), type: fn.excluded(Lesson.ref('type')) });

  await Lesson.query().join(Lesson, (join) =>
    join
      .on(Lesson.ref('id'), Lesson.ref('moduleId'))
      .andOn(Lesson.ref('order').eq(Lesson.query().max('order'))),
  );
};
