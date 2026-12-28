# Join Methods

## joinRelated()

```js
queryBuilder = queryBuilder.joinRelated(relationExpression, opt);
```

Joins a set of relations described by `relationExpression`. See the examples for more info.

##### Arguments

| Argument           | Type                                                      | Description                                       |
| ------------------ | --------------------------------------------------------- | ------------------------------------------------- |
| relationExpression | [RelationExpression](/api/types/#type-relationexpression) | An expression describing which relations to join. |
| opt                | object                                                    | Optional options. See below and the examples.     |

##### Options

| Option  | Type                                 | Description                                                                                                                                                       |
| ------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| alias   | string \| boolean                    | The alias of the table of a single relation. `false` uses the table's name.                                                                                       |
| aliases | object                               | Aliases by relation name, for the relations of the expression.                                                                                                    |
| on      | object of `(join) => void` functions | Conditions to add to the `ON` clause of a joined table, by the table's alias, like `mentees` or `mentor:mentees`. See [Conditions on the join](#conditions-on-the-join). |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

##### Examples

Join one relation:

::: code-group

```js [String]
await Person.query()
  .joinRelated('directedMovies')
  .where('directedMovies.releaseYear', 2024);
```

```js [Object]
await Person.query()
  .joinRelated({ directedMovies: true })
  .where('directedMovies.releaseYear', 2024);
```

:::

Give an alias for a single relation:

::: code-group

```js [String]
await Person.query()
  .joinRelated('directedMovies', { alias: 'm' })
  .where('m.releaseYear', 2024);
```

```js [Object]
await Person.query()
  .joinRelated({ directedMovies: true }, { alias: 'm' })
  .where('m.releaseYear', 2024);
```

:::

Join two relations:

::: code-group

```js [String]
await Person.query()
  .joinRelated('[directedMovies, mentor]')
  .where('directedMovies.releaseYear', 2024)
  .where('mentor.name', 'Ada Brook');
```

```js [Object]
await Person.query()
  .joinRelated({ directedMovies: true, mentor: true })
  .where('directedMovies.releaseYear', 2024)
  .where('mentor.name', 'Ada Brook');
```

:::

You can also use the [object notation](/api/types/#relationexpression-object-notation)

```js
await Person.query()
  .joinRelated({
    directedMovies: true,
    mentor: true
  })
  .where('directedMovies.releaseYear', 2024)
  .where('mentor.name', 'Ada Brook');
```

Join multiple nested relations. Note that when referring to nested relations `:` must be used as a separator instead of `.`. This limitation comes from the way knex parses table references.

::: code-group

```js [String]
await Person.query()
  .select('people.id', 'mentor:mentor.name as grandMentorName')
  .joinRelated('[directedMovies, mentor.[directedMovies, mentor]]')
  .where('mentor:directedMovies.releaseYear', 2024);
```

```js [Object]
await Person.query()
  .select('people.id', 'mentor:mentor.name as grandMentorName')
  .joinRelated({ directedMovies: true, mentor: { directedMovies: true, mentor: true } })
  .where('mentor:directedMovies.releaseYear', 2024);
```

:::

Give aliases for a bunch of relations:

::: code-group

```js [String]
await Person.query()
  .select('people.id', 'mr:mr.name as grandMentorName')
  .joinRelated('[directedMovies, mentor.[directedMovies, mentor]]', {
    aliases: {
      mentor: 'mr',
      directedMovies: 'dm'
    }
  })
  .where('mr:dm.releaseYear', 2024);
```

```js [Object]
await Person.query()
  .select('people.id', 'mr:mr.name as grandMentorName')
  .joinRelated({ directedMovies: true, mentor: { directedMovies: true, mentor: true } }, {
    aliases: {
      mentor: 'mr',
      directedMovies: 'dm'
    }
  })
  .where('mr:dm.releaseYear', 2024);
```

:::

You can also give aliases using the relation expression:

::: code-group

```js [String]
await Person.query()
  .select('people.id', 'mr:mr.name as grandMentorName')
  .joinRelated('[directedMovies as dm, mentor as mr.[directedMovies as dm, mentor as mr]]')
  .where('mr:dm.releaseYear', 2024);
```

```js [Object]
await Person.query()
  .select('people.id', 'mr:mr.name as grandMentorName')
  .joinRelated({
    dm: { $relation: 'directedMovies' },
    mr: {
      $relation: 'mentor',
      dm: { $relation: 'directedMovies' },
      mr: { $relation: 'mentor' },
    },
  })
  .where('mr:dm.releaseYear', 2024);
```

:::

##### Conditions on the join

A `where()` on a left-joined table drops the people who have no matching mentee. The `on` option adds the conditions to the join instead, so every person stays, with `null` mentee columns when no mentee matches. The conditions can compare the related table with its owner, which a [modifier](/api/types/#type-relationexpression) of the relation expression can't: a modifier filters the related table in a subquery of its own.

::: code-group

```js [String]
// Every person, with their mentees that are younger than they are.
await Person.query()
  .select('people.id', 'mentees.name as menteeName')
  .leftJoinRelated('mentees', {
    on: {
      mentees: (join) => join.on('mentees.birthDate', '>', 'people.birthDate'),
    },
  });
```

```js [Object]
// Every person, with their mentees that are younger than they are.
await Person.query()
  .select('people.id', 'mentees.name as menteeName')
  .leftJoinRelated({ mentees: true }, {
    on: {
      mentees: (join) => join.on('mentees.birthDate', '>', 'people.birthDate'),
    },
  });
```

:::

```sql
select "people"."id", "mentees"."name" as "menteeName"
from "people"
left join "people" as "mentees"
  on "mentees"."mentorId" = "people"."id"
  and ("mentees"."birthDate" > "people"."birthDate")
```

The keys of `on` are the aliases of the joined tables, as the conditions refer to them: `mentees`, `mentor:mentees` for a nested relation, or the alias given by `alias`, `aliases` or the expression. The function gets the [JoinBuilder](/api/query-builder/join-methods.html#join) of the join, after the keys of the relation, and its conditions go in parentheses of their own, so that an `orOn()` can't join the mentees of other people. `on()` compares two columns. To compare a column with a value, use `onVal()`, which binds the value. For a many-to-many relation the conditions go on the join of the related table, after the join table. A key that names no joined table throws, and so does a value that isn't a function. The conditions of several calls on the same table all apply.

## innerJoinRelated()

Alias for [joinRelated](/api/query-builder/join-methods.html#joinrelated).

## outerJoinRelated()

Outer join version of the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method.

It builds a bare `outer join`, which postgres, MySQL and SQLite reject. Use [leftOuterJoinRelated](/api/query-builder/join-methods.html#leftouterjoinrelated), or [fullOuterJoinRelated](/api/query-builder/join-methods.html#fullouterjoinrelated) on postgres and SQLite.

## leftJoinRelated()

Left join version of the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method.

## leftOuterJoinRelated()

Left outer join version of the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method.

## rightJoinRelated()

Right join version of the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method.

## rightOuterJoinRelated()

Right outer join version of the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method.

## fullOuterJoinRelated()

Full outer join version of the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method. MySQL and MariaDB have no full outer joins, so since 5.14 it throws there when the query is built, like [fullOuterJoin()](/api/query-builder/join-methods.html#fullouterjoin), instead of failing with a syntax error when it runs. See there for a union that does the same.

## join()

See [knex documentation](https://knexjs.org/guide/query-builder.html#join)

The table can be a table name, a model class, an object like `{ mentor: Person }` that gives the table an alias, or a subquery named with `as()`. See [Joins and model classes](/fork/joins.md#model-classes-in-place-of-table-names).

```js
await Person.query()
  .innerJoin(Movie, Movie.ref('directorId'), Person.ref('id'))
  .leftJoin({ mentor: Person }, 'mentor.id', Person.ref('mentorId'));
```

A join callback gets a join builder with knex's `on*` methods: `on()`, `andOn()`, `orOn()`, `onIn()`, `onNull()`, `onExists()`, `onBetween()`, their `and`, `or` and `not` variants, `onVal()`, `andOnVal()`, `orOnVal()`, `onJsonPathEquals()`, `andOnJsonPathEquals()`, `orOnJsonPathEquals()`, `using()` and `type()`. `ref()`, `Model.ref()` and the [expressions](/fork/expressions.md) work in them, and `join.on(a, b).or.on(c, d)` is the same as `join.on(a, b).orOn(c, d)`.

```js
await Person.query().join(Movie, (join) =>
  join
    .on(Movie.ref('directorId'), Person.ref('id'))
    .andOnVal(Movie.ref('releaseYear'), 2024),
);
// select "people".* from "people"
// inner join "movies" on "movies"."directorId" = "people"."id" and "movies"."releaseYear" = 2024
```

Conditions that turn out empty, like `{}` or a callback that adds none, throw when the query is built, in `join()` and its variants. knex writes such a join without an `on`, which MySQL, MariaDB and SQLite run as a cross join of every row with every row. Use [crossJoin()](#crossjoin) for that.

See [`Model.ref()` in join callbacks](/fork/joins.md#model-ref-in-join-callbacks) and [`onJsonPathEquals()` in join callbacks](/fork/joins.md#onjsonpathequals-in-join-callbacks).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## joinRaw()

See [knex documentation](https://knexjs.org/guide/query-builder.html#joinraw)

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## innerJoin()

See [knex documentation](https://knexjs.org/guide/query-builder.html#innerjoin)

Takes the same arguments as [join](/api/query-builder/join-methods.html#join).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## leftJoin()

See [knex documentation](https://knexjs.org/guide/query-builder.html#leftjoin)

Takes the same arguments as [join](/api/query-builder/join-methods.html#join).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## leftOuterJoin()

See [knex documentation](https://knexjs.org/guide/query-builder.html#leftouterjoin)

Takes the same arguments as [join](/api/query-builder/join-methods.html#join).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## rightJoin()

See [knex documentation](https://knexjs.org/guide/query-builder.html#rightjoin)

Takes the same arguments as [join](/api/query-builder/join-methods.html#join).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## rightOuterJoin()

See [knex documentation](https://knexjs.org/guide/query-builder.html#rightouterjoin)

Takes the same arguments as [join](/api/query-builder/join-methods.html#join).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## outerJoin()

Takes the same arguments as [join](/api/query-builder/join-methods.html#join).

knex builds a bare `outer join`, which postgres, MySQL and SQLite reject. Use [leftOuterJoin](/api/query-builder/join-methods.html#leftouterjoin), or [fullOuterJoin](/api/query-builder/join-methods.html#fullouterjoin) on postgres and SQLite.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## fullOuterJoin()

See [knex documentation](https://knexjs.org/guide/query-builder.html#fullouterjoin)

Takes the same arguments as [join](/api/query-builder/join-methods.html#join). PostgreSQL and SQLite 3.39+ have full outer joins. MySQL and MariaDB don't, so since 5.14 it throws there when the query is built, instead of failing with a syntax error when it runs. A union of a left join and a right join gives the same rows, when the right join keeps only the rows that have no match on the left:

```js
const select = (query) => query.select('persons.name as person', 'pets.name as pet');

const rows = await select(Person.query().leftJoin('pets', 'pets.ownerId', 'persons.id')).union(
  select(
    Person.query().rightJoin('pets', 'pets.ownerId', 'persons.id').whereNull('persons.id'),
  ),
);
```

`union()` leaves out duplicate rows. Use `unionAll()` when the rows of the left join can repeat, like two people with the same name and no pets.

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## crossJoin()

See [knex documentation](https://knexjs.org/guide/query-builder.html#crossjoin)

Takes the same arguments as [join](/api/query-builder/join-methods.html#join).

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |

## joinLateral()

```js
queryBuilder = queryBuilder.joinLateral(subquery, on);
queryBuilder = queryBuilder.leftJoinLateral(subquery, on);
```

Joins a subquery that reads the columns of the rows before it, with `LATERAL`, like the two best reviews of each movie. `leftJoinLateral()` keeps the rows the subquery has no rows for, with nulls. The subquery needs an alias. Without `on`, the join is `on true`. Works on MySQL 8.0.14+ and PostgreSQL. MariaDB and SQLite have no `LATERAL`, so it throws there. A `patch()` or a `delete()` changes the rows of the join.

```js
const best = Review.query()
  .select('stars')
  .whereColumn('reviews.movieId', 'movies.id')
  .orderBy('stars', 'desc')
  .limit(2)
  .as('best');

// select `movies`.`title`, `best`.`stars` from `movies`
//   inner join lateral (select `stars` from `reviews` where `reviews`.`movieId` = `movies`.`id`
//   order by `stars` desc limit ?) as `best` on true
const rows = await Movie.query().select('movies.title', 'best.stars').joinLateral(best);

// With a condition: `on best.stars > ?`.
await Movie.query().leftJoinLateral(best, (join) => join.on('best.stars', '>', raw('?', [3])));
```

To load the first related rows of each owner as models, [limitPerParent()](/api/query-builder/find-methods.md#limitperparent) in `withGraphFetched()` works on every database.

##### Arguments

| Argument | Type                                                           | Description                                       |
| -------- | -------------------------------------------------------------- | ------------------------------------------------- |
| subquery | [QueryBuilder](/api/query-builder/) or a knex query, with `as()` | The subquery. It can read the outer query's columns. |
| on       | function(JoinBuilder)                                          | The conditions of `on`. Optional: `on true`.       |

##### Return value

| Type                                | Description                        |
| ----------------------------------- | ---------------------------------- |
| [QueryBuilder](/api/query-builder/) | `this` query builder for chaining. |
