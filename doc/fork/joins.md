# Joins and model classes

## Model classes in place of table names

Model classes can be used wherever a table name goes: `join()` and every join variant (`innerJoin`, `leftJoin`, `leftOuterJoin`, `rightJoin`, `rightOuterJoin`, `fullOuterJoin`, `crossJoin`), `from()`, `table()`, `into()`, and subqueries. An object maps an alias to a model class. With these, queries don't need `Model.tableName`.

```js
const people = await Person.query()
  // A model class instead of 'movies'.
  .innerJoin(Movie, Movie.ref('directorId'), Person.ref('id'))
  .leftJoin(Review, (join) => {
    join
      .on(Review.ref('movieId'), Movie.ref('id'))
      // andOnVal() compares with a value instead of a column.
      .andOnVal(Review.ref('score'), '>', 7);
  })
  // { alias: ModelClass } joins the people table again, as "mentor".
  .innerJoin({ mentor: Person }, 'mentor.id', Person.ref('mentorId'));
```

```sql
select "people".*
from "people"
inner join "movies" on "movies"."directorId" = "people"."id"
left join "reviews" on "reviews"."movieId" = "movies"."id" and "reviews"."score" > 7
inner join "people" as "mentor" on "mentor"."id" = "people"."mentorId"
```

```js
// An alias for the root model.
await Person.query().from({ p: Person }).where(Person.ref('id'), 1);
// select "p".* from "people" as "p" where "p"."id" = 1
```

`Model.ref()` refers to the model's table. For the root model, it refers to the alias set with `alias()` or `from({ alias: Model })` instead. To refer to the columns of an aliased join, use `ref('mentor.id')`.

```js
// Each person with the name of their mentor. The root model is "mentee", so
// Person.ref('mentorId') is "mentee"."mentorId".
await Person.query()
  .alias('mentee')
  .select('mentee.name', 'mentor.name as mentorName')
  .leftJoin({ mentor: Person }, 'mentor.id', Person.ref('mentorId'));
```

```sql
select "mentee"."name", "mentor"."name" as "mentorName"
from "people" as "mentee"
left join "people" as "mentor" on "mentor"."id" = "mentee"."mentorId"
```

A left join with `whereNull()` finds the rows that have no match, here the people who haven't directed a movie:

```js
await Person.query()
  .select(Person.ref('*'))
  .leftJoin(Movie, Movie.ref('directorId'), Person.ref('id'))
  .whereNull(Movie.ref('id'));
```

```sql
select "people".* from "people"
left join "movies" on "movies"."directorId" = "people"."id"
where "movies"."id" is null
```

A report with a join and aggregates. The condition on the release year is in the join, not in `where()`, so studios without recent movies are still listed, with a count of 0 and a total of `NULL`:

```js
await Studio.query()
  .select(
    Studio.ref('id'),
    Studio.ref('name'),
    fn.count(Movie.ref('id')).as('movieCount'),
    fn.sum(Movie.ref('runtimeMinutes')).as('totalMinutes'),
  )
  .leftJoin(Movie, (join) =>
    join
      .on(Movie.ref('studioId'), Studio.ref('id'))
      .andOn(Movie.ref('releaseYear').gte(2022)),
  )
  // Pass the columns as an array. knex only uses the first argument of
  // groupBy() when it is a reference or raw SQL.
  .groupBy([Studio.ref('id'), Studio.ref('name')])
  .orderBy('totalMinutes', 'desc');
```

```sql
select "studios"."id", "studios"."name",
  COUNT("movies"."id") as "movieCount", SUM("movies"."runtimeMinutes") as "totalMinutes"
from "studios"
left join "movies" on "movies"."studioId" = "studios"."id" and ("movies"."releaseYear" >= 2022)
group by "studios"."id", "studios"."name"
order by "totalMinutes" desc
```

On SQLite, a studio without recent movies comes back as `{ id: 2, name: 'Harbor Films', movieCount: 0, totalMinutes: null }`.

Subqueries can be joined too. `as()` names the subquery, and its columns are referred to with that name:

```js
await Studio.query()
  .select(Studio.ref('name'), 'totals.totalMinutes')
  .innerJoin(
    Movie.query()
      .select('studioId')
      .sum({ totalMinutes: 'runtimeMinutes' })
      .groupBy('studioId')
      .as('totals'),
    'totals.studioId',
    Studio.ref('id'),
  );
```

```sql
select "studios"."name", "totals"."totalMinutes"
from "studios"
inner join (select "studioId", sum("runtimeMinutes") as "totalMinutes" from "movies" group by "studioId") as "totals"
  on "totals"."studioId" = "studios"."id"
```

## `Model.ref()` in join callbacks

Before, `Model.ref()` inside a join callback put the source code of the model class into the SQL as the table name. That's fixed: model classes are now converted to table names in every builder.

In TypeScript, join callbacks get objection's `JoinBuilder` instead of knex's `JoinClause`. That means `ref()` and `Model.ref()` work for every column, and so do the [expression methods](./expressions.md):

```js
// Each director, joined with the newest movie they directed.
await Person.query().join(Movie, (join) =>
  join
    .on(Movie.ref('directorId'), Person.ref('id'))
    // An expression as a join condition: the release year equals the result
    // of a subquery. The subquery uses its own alias, so it doesn't clash
    // with "movies".
    .andOn(
      Movie.ref('releaseYear').eq(
        Movie.query()
          .alias('m2')
          .max('releaseYear')
          .where('m2.directorId', Person.ref('id')),
      ),
    ),
);
```

```sql
select "people".* from "people"
inner join "movies" on "movies"."directorId" = "people"."id"
  and ("movies"."releaseYear" = (select max("releaseYear") from "movies" as "m2" where "m2"."directorId" = "people"."id"))
```

## `onJsonPathEquals()` in join callbacks

Join callbacks now have `onJsonPathEquals()` and `orOnJsonPathEquals()`, alongside the existing `andOnJsonPathEquals()`. They pass `(columnFirst, jsonPathFirst, columnSecond, jsonPathSecond)` straight to the knex method of the same name.

```js
// Each movie, joined with the movies whose first genre is the same.
await Movie.query().join({ other: Movie }, (join) =>
  join.onJsonPathEquals('movies.metadata', '$.genres[0]', 'other.metadata', '$.genres[0]'),
);
```

```sql
-- postgres
select "movies".* from "movies"
inner join "movies" as "other" on jsonb_path_query_first("movies"."metadata", '$.genres[0]') = jsonb_path_query_first("other"."metadata", '$.genres[0]')

-- MySQL
select `movies`.* from `movies`
inner join `movies` as `other` on json_extract(`movies`.`metadata`, '$.genres[0]') = json_extract(`other`.`metadata`, '$.genres[0]')
```

## Conditions on the join of `joinRelated()`

The `on` option of `joinRelated()` and its variants adds conditions to the `ON` clause of a joined table, by the table's alias. A left join then filters the related rows without dropping the owners, and the conditions can compare the related table with its owner, which a modifier in the relation expression can't, since it filters the related table in a subquery of its own.

::: code-group

```js [String]
// Every person, with their mentees who are older than they are, or named Nina Cole.
await Person.query()
  .select('people.id', 'mentees.name as menteeName')
  .leftJoinRelated('mentees', {
    on: {
      mentees: (join) =>
        join.on('mentees.birthDate', '<', 'people.birthDate').orOnVal('mentees.name', 'Nina Cole'),
    },
  });
```

```js [Object]
// Every person, with their mentees who are older than they are, or named Nina Cole.
await Person.query()
  .select('people.id', 'mentees.name as menteeName')
  .leftJoinRelated({ mentees: true }, {
    on: {
      mentees: (join) =>
        join.on('mentees.birthDate', '<', 'people.birthDate').orOnVal('mentees.name', 'Nina Cole'),
    },
  });
```

:::

```sql
select `people`.`id`, `mentees`.`name` as `menteeName` from `people`
left join `people` as `mentees` on `mentees`.`mentorId` = `people`.`id`
and (`mentees`.`birthDate` < `people`.`birthDate` or `mentees`.`name` = ?)
```

The conditions go in parentheses of their own after the keys of the relation, so the `orOnVal()` can't join a Nina Cole whom someone else mentors. A key that names no joined table throws. See [joinRelated()](/api/query-builder/join-methods.html#conditions-on-the-join).

## Subqueries in join callbacks

On MySQL, subqueries in join callbacks used to throw `parentQuery.isUpdate is not a function`. They work now:

```js
await Movie.query().join(Review, (join) =>
  join.on(Review.ref('score'), Review.query().alias('r2').max('score')),
);
// select `movies`.* from `movies`
// inner join `reviews` on `reviews`.`score` = (select max(`score`) from `reviews` as `r2`)
```

## Raw columns in `whereIn()`

`whereIn()`, `whereNotIn()` and the `onIn()`/`onNotIn()` family of join callbacks with a raw column that has bindings used to produce queries with the wrong bindings. knex compiles the values before the column, so the column got the values' bindings. These queries are now built as raw SQL with the bindings in order:

```js
// Case-insensitive match against a list of names.
await Person.query().whereIn(fn.lower(ref('name')), names);
// With names = ['ada brook', 'lia park']:
// select "people".* from "people" where LOWER("name") in ('ada brook', 'lia park')
```

Other `whereIn()` queries are unchanged.
