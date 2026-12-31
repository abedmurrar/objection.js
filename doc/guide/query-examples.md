---
sidebarDepth: 3
---

# Query examples

The `Person`, `Movie` and `Review` models used in the examples are defined in [the example schema](/guide/example-schema).

All queries are started with one of the [Model](/api/model/) methods [query](/api/model/static-methods.html#static-query), [\$query](/api/model/instance-methods.html#query), [relatedQuery](/api/model/static-methods.html#static-relatedquery) or [\$relatedQuery](/api/model/instance-methods.html#relatedquery). All these methods return a [QueryBuilder](/api/query-builder/) instance that can be used just like a [knex QueryBuilder](https://knexjs.org/guide/query-builder.html) but they also have a bunch of methods added by objection.

Note that you can chain [debug()](/api/query-builder/other-methods.html#debug) to any query to get the executed SQL printed to console.

## Basic queries

### Find queries

Find queries can be created by calling [Model.query()](/api/model/static-methods.html#static-query) and chaining query builder methods for the returned
[QueryBuilder](/api/query-builder/) instance.

In addition to the examples here, you can find more examples behind these links.

- [subqueries](/recipes/subqueries.html)
- [raw queries](/recipes/raw-queries.html)
- [precedence and parentheses](/recipes/precedence-and-parentheses.html)

There's also a large amount of examples in the [API documentation](/api/query-builder/).

##### Examples

Fetch an item by id:

```js
const person = await Person.query().findById(1);

console.log(person.name);
console.log(person instanceof Person); // --> true
```

```sql
select "people".* from "people" where "people"."id" = 1
```

Fetch all people from the database:

```js
const people = await Person.query();

console.log(people[0] instanceof Person); // --> true
console.log('there are', people.length, 'People in total');
```

```sql
select "people".* from "people"
```

The return value of the [query](/api/model/static-methods.html#static-query) method is an instance of [QueryBuilder](/api/query-builder/) that has all the methods a [knex QueryBuilder](https://knexjs.org/guide/query-builder.html) has and a lot more. Here is a simple example that uses some of them:

```js
const latestAdaMovies = await Movie.query()
  .select('releaseYear', 'runtimeMinutes', 'title')
  .where('releaseYear', '>', 2015)
  .where('releaseYear', '<', 2020)
  .where('directorId', 1)
  .orderBy('title');

console.log('The title of the first movie Ada Brook directed in 2016-2019 is');
console.log(latestAdaMovies[0].title);
```

```sql
select "releaseYear", "runtimeMinutes", "title"
from "movies"
where "releaseYear" > 2015
and "releaseYear" < 2020
and "directorId" = 1
order by "title" asc
```

The next example shows how easy it is to build complex queries:

```js
const movies = await Movie.query()
  .select('movies.*', 'director.name as directorName')
  .innerJoin('people as director', 'movies.directorId', 'director.id')
  .where('movies.runtimeMinutes', '<', Movie.query().avg('movies.runtimeMinutes'))
  .whereExists(
    Review.query()
      .select(1)
      .whereColumn('movies.id', 'reviews.movieId')
  )
  .orderBy('movies.title');

console.log(movies[0].directorName);
```

```sql
select "movies".*, "director"."name" as "directorName"
from "movies"
inner join "people"
  as "director"
  on "movies"."directorId" = "director"."id"
where "movies"."runtimeMinutes" < (
  select avg("movies"."runtimeMinutes")
  from "movies"
)
and exists (
  select 1
  from "reviews"
  where "movies"."id" = "reviews"."movieId"
)
order by "movies"."title" asc
```

Model classes can be used in place of table names in joins, `from` and the other methods that take a table. Use `Model.ref()` to refer to their columns, also inside join callbacks. An object maps an alias to a model class:

```js
const people = await Person.query()
  .innerJoin(Movie, Movie.ref('directorId'), Person.ref('id'))
  .leftJoin(Review, (join) => {
    join.on(Review.ref('movieId'), Movie.ref('id')).andOnVal(Review.ref('score'), '>', 7);
  })
  .innerJoin({ mentor: Person }, 'mentor.id', Person.ref('mentorId'));
```

```sql
select "people".*
from "people"
inner join "movies" on "movies"."directorId" = "people"."id"
left join "reviews" on "reviews"."movieId" = "movies"."id" and "reviews"."score" > 7
inner join "people" as "mentor" on "mentor"."id" = "people"."mentorId"
```

`Model.ref()` refers to the table of the model, or to the alias set with [alias](/api/query-builder/find-methods.html#alias) or `from({ alias: Model })` for the root model. Refer to the columns of an aliased join with `ref('mentor.id')`.

In addition to knex methods, the [QueryBuilder](/api/query-builder/) has a lot of helpers for dealing with relations like the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method:

::: code-group

```js [String]
const people = await Person.query()
  .select('mentor:mentor.name as grandMentorName')
  .joinRelated('mentor.mentor');

console.log(people[0].grandMentorName);
```

```js [Object]
const people = await Person.query()
  .select('mentor:mentor.name as grandMentorName')
  .joinRelated({ mentor: { mentor: true } });

console.log(people[0].grandMentorName);
```

:::

```sql
select "mentor:mentor"."name" as "grandMentorName"
from "people"
inner join "people"
  as "mentor"
  on "mentor"."id" = "people"."mentorId"
inner join "people"
  as "mentor:mentor"
  on "mentor:mentor"."id" = "mentor"."mentorId"
```

Objection allows a bit more modern syntax with groupings and subqueries. Where knex requires you to use an old fashioned `function` an `this`, with objection you can use arrow functions:

```js
const otherAdaMovies = await Movie.query()
  .where(builder => builder.where('releaseYear', '<', 2016).orWhere('releaseYear', '>', 2019))
  .where('directorId', 1)
  .orderBy('title');

console.log('The title of the first movie Ada Brook directed before 2016 or after 2019 is');
console.log(otherAdaMovies[0].title);
```

```sql
select "movies".* from "movies"
where ("releaseYear" < 2016 or "releaseYear" > 2019)
and "directorId" = 1
order by "title" asc
```

### Insert queries

Insert queries are created by chaining the [insert](/api/query-builder/mutate-methods.html#insert) method to the query. See the [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) method for inserting object graphs.

In addition to the examples here, you can find more examples behind these links.

- [insert API reference](/api/query-builder/mutate-methods.html#insert)
- [graph inserts](/guide/query-examples.html#graph-inserts)

##### Examples

```js
const iris = await Person.query().insert({
  name: 'Iris Vale',
  birthDate: '1988-04-14'
});

console.log(iris instanceof Person); // --> true
console.log(iris.name); // --> 'Iris Vale'
```

```sql
insert into "people" ("birthDate", "name") values ('1988-04-14', 'Iris Vale') returning "id"
```

Just like with any query, you can mix in `raw` statements, subqueries, `knex.raw` instances etc.

```js
const movie = await Movie.query().insert({
  title: 'Average Length',
  runtimeMinutes: Movie.query().avg('runtimeMinutes')
});
```

### Update queries

Update queries are created by chaining the [update](/api/query-builder/mutate-methods.html#update) or [patch](/api/query-builder/mutate-methods.html#patch) method to the query. [patch](/api/query-builder/mutate-methods.html#patch) and [update](/api/query-builder/mutate-methods.html#update) return the number of updated rows. If you want the freshly updated item as a result you can use the helper method [patchAndFetchById](/api/query-builder/mutate-methods.html#patchandfetchbyid) and [updateAndFetchById](/api/query-builder/mutate-methods.html#updateandfetchbyid). On postgresql you can simply chain [.returning('\*')](/api/query-builder/find-methods.html#returning) or take a look at [this recipe](/recipes/returning-tricks.html) for more ideas. See [update](/api/query-builder/mutate-methods.html#update) and [patch](/api/query-builder/mutate-methods.html#patch) API documentation for discussion about their differences.

In addition to the examples here, you can find more examples behind these links.

- [patch API reference](/api/query-builder/mutate-methods.html#patch)
- [raw queries](/recipes/raw-queries.html)

##### Examples

Update an item by id:

```js
const numUpdated = await Movie.query()
  .findById(1)
  .patch({
    title: 'The Longest Night'
  });
```

```sql
update "movies" set "title" = 'The Longest Night' where "movies"."id" = 1
```

Update multiple items:

```js
const numUpdated = await Movie.query()
  .patch({ studioId: 2 })
  .where('releaseYear', '<', 2020);

console.log('all movies released before 2020 now belong to Harbor Films');
console.log(numUpdated, 'movies were updated');
```

```sql
update "movies" set "studioId" = 2 where "releaseYear" < 2020
```

Update and fetch an item:

```js
const updatedPerson = await Person.query().patchAndFetchById(3, {
  name: 'Lia Reed'
});

console.log(updatedPerson.name); // --> Lia Reed.
```

```sql
update "people" set "name" = 'Lia Reed' where "people"."id" = 3;
select "people".* from "people" where "people"."id" = 3
```

### Delete queries

Delete queries are created by chaining the [delete](/api/query-builder/mutate-methods.html#delete) method to the query.

NOTE: The return value of the query will be the number of deleted rows. _If you're using Postgres take a look at [this recipe](/recipes/returning-tricks.html) if you'd like the deleted rows to be returned as Model instances_.

##### Examples

Delete an item by id:

```js
const numDeleted = await Person.query().deleteById(1);
```

```sql
delete from "people" where "people"."id" = 1
```

Delete multiple items:

```js
const numDeleted = await Person.query()
  .delete()
  .where(raw('lower("name")'), 'like', '%park%');

console.log(numDeleted, 'people were deleted');
```

```sql
delete from "people" where lower("name") like '%park%'
```

You can always use [subqueries](/recipes/subqueries.html), [raw](/api/objection/#raw), [ref](/api/objection/#ref), [val](/api/objection/#val) and all query building methods with [delete](/api/query-builder/mutate-methods.html#delete) queries, just like with every query in objection. With some databases, you cannot use joins with deletes (db restriction, not objection). You can replace joins with subqueries like this:

::: code-group

```js [String]
// This query deletes all people that directed a movie titled "Paper Moons".
await Person.query()
  .delete()
  .whereIn(
    'id',
    Person.query()
      .select('people.id')
      .joinRelated('directedMovies')
      .where('directedMovies.title', 'Paper Moons')
  );
```

```js [Object]
// This query deletes all people that directed a movie titled "Paper Moons".
await Person.query()
  .delete()
  .whereIn(
    'id',
    Person.query()
      .select('people.id')
      .joinRelated({ directedMovies: true })
      .where('directedMovies.title', 'Paper Moons')
  );
```

:::

```sql
delete from "people"
where "id" in (
  select "people"."id"
  from "people"
  inner join "movies" as "directedMovies" on "directedMovies"."directorId" = "people"."id"
  where "directedMovies"."title" = 'Paper Moons'
)
```

```js
// This is another way to implement the previous query.
await Person.query()
  .delete()
  .whereExists(Person.relatedQuery('directedMovies').where('directedMovies.title', 'Paper Moons'));
```

```sql
delete from "people"
where exists (
  select "directedMovies".*
  from "movies" as "directedMovies"
  where "directedMovies"."directorId" = "people"."id"
  and "directedMovies"."title" = 'Paper Moons'
)
```

## Relation queries

While the static [query](/api/model/static-methods.html#static-query) method can be used to create a query to a whole table [relatedQuery](/api/model/static-methods.html#static-relatedquery) and its instance method counterpart [\$relatedQuery](/api/model/instance-methods.html#relatedquery) can be used to query items related to another item. Both of these methods return an instance of [QueryBuilder](/api/query-builder/) just like the [query](/api/model/static-methods.html#static-query) method.

The conditions you add to a relation query are put in parentheses when needed, so an `orWhere()` can't match the rows of other owners. See [Breaking changes](/fork/breaking-changes#orwhere-no-longer-escapes-the-conditions-objection-adds). `for()` only works on queries made with the static `relatedQuery()`, and it has to be called before write methods like `delete()`. Otherwise the query is rejected. See [`for()` is checked](/fork/breaking-changes#for-is-checked).

### Relation find queries

Simply call [\$relatedQuery('relationName')](/api/model/instance-methods.html#relatedquery) for a model _instance_ to fetch a relation for it. The relation name is given as the only argument. The return value is a [QueryBuilder](/api/query-builder/) so you once again have all the query methods at your disposal. In many cases it's more convenient to use [eager loading](/guide/query-examples.html#eager-loading) to fetch relations. [\$relatedQuery](/api/model/instance-methods.html#relatedquery) is better when you only need one relation and you need to filter the query extensively.

The static method [relatedQuery](/api/model/static-methods.html#static-relatedquery) can be used to create related queries for multiple items using identifiers, model instances or even subqueries. This allows you to build complex queries by composing simple pieces.

In addition to the examples here, you can find more examples behind these links.

- [relation subqueries](/recipes/relation-subqueries.html)
- [relatedQuery](/api/model/static-methods.html#static-relatedquery)

##### Examples

This example fetches the movies the person directed. `'directedMovies'` is the name of a relation defined in [relationMappings](/api/model/static-properties.html#static-relationmappings).

```js
const person = await Person.query().findById(1);
```

```sql
select "people".* from "people" where "people"."id" = 1
```

```js
const longMovies = await person
  .$relatedQuery('directedMovies')
  .where('runtimeMinutes', '>', 100)
  .orderBy('title');
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (1)
and "runtimeMinutes" > 100
order by "title" asc
```

The above example needed two queries to find the movies of a person. You can do this with one single query using the static [relatedQuery](/api/model/static-methods.html#static-relatedquery) method:

```js
const longMovies = await Person.relatedQuery('directedMovies')
  .for(1)
  .where('runtimeMinutes', '>', 100)
  .orderBy('title');
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (1)
and "runtimeMinutes" > 100
order by "title" asc
```

With `HasManyRelation`s and `BelongsToOneRelation`s the `relatedQuery` helper may just seem like unnecessary bloat. You can of course simply write the SQL directly. The following code should be clear to anyone even without any objection experience:

```js
const longMovies = await Movie.query()
  .where('runtimeMinutes', '>', 100)
  .where('directorId', 1)
  .orderBy('title')
```

```sql
select "movies".* from "movies"
where "runtimeMinutes" > 100
and "directorId" = 1
order by "title" asc
```

The `relatedQuery` helper comes in handy with `ManyToManyRelation` where the needed SQL is more complex. it also provides a unified API for all kinds of relations. You can write the same code regardless of the relation type. Or you may simply prefer the `relatedQuery` style. Now back to the examples :)

If you want to fetch long movies for multiple people in one query, you can pass an array of identifiers to the `for` method like this:

```js
const longMovies = await Person.relatedQuery('directedMovies')
  .for([1, 6])
  .where('runtimeMinutes', '>', 100)
  .orderBy('title');
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (1, 6)
and "runtimeMinutes" > 100
order by "title" asc
```

You can even give it a subquery! The following example fetches all long movies of all people named Ada Brook using one single query:

```js
// Note that there is no `await` here. This query does not get executed.
// adasSubQuery is of type QueryBuilder<Person>.
const adasSubQuery = Person.query().where('name', 'Ada Brook');

// This is the only executed query in this example.
const longMovies = await Person.relatedQuery('directedMovies')
  .for(adasSubQuery)
  .where('runtimeMinutes', '>', 100)
  .orderBy('title');
```

```sql
select "movies".* from "movies"
where "movies"."directorId" in (
  select "people"."id"
  from "people"
  where "name" = 'Ada Brook'
)
and "runtimeMinutes" > 100
order by "title" asc
```

### Relation insert queries

Chain the [insert](/api/query-builder/mutate-methods.html#insert) method to a [relatedQuery](/api/model/static-methods.html#static-relatedquery) or [\$relatedQuery](/api/model/instance-methods.html#relatedquery) call to insert a related object for an item. The query inserts a new object to the related table and updates the needed tables to create the relationship. In case of many-to-many relation a row is inserted to the join table etc. Also check out [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) method for an alternative way to insert related models.


##### Examples

Add a movie for a director:

```js
const person = await Person.query().findById(1);
```

```sql
select "people".* from "people" where "people"."id" = 1
```

```js
const quietHarbor = await person.$relatedQuery('directedMovies').insert({ title: 'Quiet Harbor' });
```

```sql
insert into "movies" ("directorId", "title") values (1, 'Quiet Harbor') returning "id"
```

Just like with [relation find queries](#relation-find-queries), you can save a query and add a movie for a director using one single query by utilizing the static `relatedQuery` method:

```js
const quietHarbor = await Person.relatedQuery('directedMovies')
  .for(1)
  .insert({ title: 'Quiet Harbor' });
```

```sql
insert into "movies" ("directorId", "title") values (1, 'Quiet Harbor') returning "id"
```

If you want to write columns to the join table of a many-to-many relation you first need to specify the columns in the `extra` array of the `through` object in [relationMappings](/api/model/static-properties.html#static-relationmappings) (see the examples behind the link). For example, the `actedIn` relation of `Person` specifies an array `extra: ['characterName', 'billingOrder']` in its [relationMappings](/api/model/static-properties.html#static-relationmappings), so `characterName` and `billingOrder` are written to the join table in the following example:

```js
const movie = await Person.relatedQuery('actedIn')
  .for(3)
  .insert({ title: 'Quiet Harbor', characterName: 'Nora', billingOrder: 1 });

console.log('Lia Park got a new role');
```

```sql
insert into "movies" ("title")
values ('Quiet Harbor')
returning "id";

insert into "movie_actors" ("billingOrder", "characterName", "movieId", "personId")
values (1, 'Nora', 4, 3)
returning "movieId"
```

See [this recipe](/recipes/extra-properties.html) for more information about `extra` properties.

### Relation relate queries

Relating means attaching a existing item to another item through a relationship defined in the [relationMappings](/api/model/static-properties.html#static-relationmappings).

In addition to the examples here, you can find more examples behind these links.

- [relate method](/api/query-builder/mutate-methods.html#relate)

##### Examples

In the following example we relate an actor to a movie. In this example the relation between `Person` and `Movie` is a many-to-many relation but `relate` also works for all other relation types.

```js
const actor = await Person.query().findById(5);
```

```sql
select "people".* from "people" where "people"."id" = 5
```

```js
const movie = await Movie.query().findById(2);
```

```sql
select "movies".* from "movies" where "movies"."id" = 2
```

```js
await actor.$relatedQuery('actedIn').relate(movie);
```

```sql
insert into "movie_actors" ("movieId", "personId") values (2, 5) returning "movieId"
```

You can also pass the id `2` directly to `relate` instead of passing a model instance. A more objectiony way of doing this would be to once again utilize the static [relatedQuery](/api/model/static-methods.html#static-relatedquery) method:

```js
await Person.relatedQuery('actedIn')
  .for(5)
  .relate(2);
```

```sql
insert into "movie_actors" ("movieId", "personId") values (2, 5) returning "movieId"
```

Actually in this case, the cleanest way of all would be to just insert a row to the `movie_actors` table. Note that you can create models for pivot (join) tables too. There's nothing wrong with that.

Here's one more example that relates two movies to the first person whose name is Nina Cole. Note that this query only works on Postgres because on other databases it would require multiple queries.

```js
await Person.relatedQuery('actedIn')
  .for(
    Person.query()
      .where('name', 'Nina Cole')
      .limit(1)
  )
  .relate([1, 2]);
```

### Relation unrelate queries

Unrelating is the inverse of [relating](#relation-relate-queries). For example if an actor is related to a movie through an `actedIn` relation, unrelating them means removing this association, but neither the movie nor the actor get deleted from the database.

##### Examples

The first example `unrelates` all movies whose title starts with the string 'The ' from an actor.

```js
const actor = await Person.query().findById(2);
```

```sql
select "people".* from "people" where "people"."id" = 2
```

```js
await actor
  .$relatedQuery('actedIn')
  .unrelate()
  .where('title', 'like', 'The %');
```

```sql
delete from "movie_actors"
where "movie_actors"."personId" in (2)
and exists (
  select 1
  from "movies"
  where "movies"."id" = "movie_actors"."movieId"
  and "title" like 'The %'
)
```

The same using the static [relatedQuery](/api/model/static-methods.html#static-relatedquery) method:

```js
await Person.relatedQuery('actedIn')
  .for(2)
  .unrelate()
  .where('title', 'like', 'The %');
```

```sql
delete from "movie_actors"
where "movie_actors"."personId" in (2)
and exists (
  select 1
  from "movies"
  where "movies"."id" = "movie_actors"."movieId"
  and "title" like 'The %'
)
```

The next query removes all movies whose title starts with 'The ' from Sam Reed:

```js
// Once again, note that we don't await this query. This query
// is not executed. It's a placeholder that will be used to build
// a subquery when the `relatedQuery` gets executed.
const sam = Person.query().findOne({
  name: 'Sam Reed'
});

await Person.relatedQuery('actedIn')
  .for(sam)
  .unrelate()
  .where('title', 'like', 'The %');
```

```sql
delete from "movie_actors"
where "movie_actors"."personId" in (
  select "people"."id"
  from "people"
  where "name" = 'Sam Reed'
)
and exists (
  select 1
  from "movies"
  where "movies"."id" = "movie_actors"."movieId"
  and "title" like 'The %'
)
```

### Relation update queries

Relation update queries work just like the normal update queries, but the query is automatically filtered so that only the related items are affected.

See the [API documentation](/api/query-builder/mutate-methods.html#update) of `update` method.

##### Examples

```js
await Person.relatedQuery('directedMovies')
  .for([1, 6])
  .patch({ title: raw(`concat(title, ' (restored)')`) })
  .where('releaseYear', '<', 2020);
```

```sql
update "movies"
set "title" = concat(title, ' (restored)')
where "movies"."directorId" in (1, 6)
and "releaseYear" < 2020
```

### Relation delete queries

Relation delete queries work just like the normal delete queries, but the query is automatically filtered so that only the related items are affected.

See the [API documentation](/api/query-builder/mutate-methods.html#delete) of `delete` method.

##### Examples

```js
await Person.relatedQuery('directedMovies')
  .for([1, 6])
  .delete()
  .where('releaseYear', '<', 2020);
```

```sql
delete from "movies"
where "movies"."directorId" in (1, 6)
and "releaseYear" < 2020
```

## Eager loading

You can fetch an arbitrary graph of relations for the results of any query by chaining the [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) or [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) method. Both methods take a [relation expression](/api/types/#type-relationexpression) as the first argument. In addition to making your life easier, eager loading avoids the "N+1 selects" problem and provide a great performance.

A relation expression is a string like `'[directedMovies, mentees.directedMovies]'`, or the same relations as an object, like `{ directedMovies: true, mentees: { directedMovies: true } }`. Both are supported everywhere a relation expression is taken, and load the same relations; the examples below show both. The [object notation](/api/types/#relationexpression-object-notation) has `$relation` for aliases, `$modify` for modifiers (names, functions, or an array of both), `$recursive` (`true` or a depth) and `$allRecursive`, and a relation's value is `true` to load it or `false` to skip it. Only the object notation takes modifier functions, so it's handy when a modifier is used once; a string is handy when the expression comes from outside the code. `*` and `$allRecursive` load every relation recursively, which never ends on relations that lead back to themselves, like people and their movies' people: use them only on relations that form a tree.

Because the relation expressions can be strings, they can be easily passed, for example, as a query parameter of an HTTP request. However, allowing the client to execute expressions like this without any limitations is not very secure. Therefore the [QueryBuilder](/api/query-builder/) has the [allowGraph](/api/query-builder/eager-methods.html#allowgraph) method. [allowGraph](/api/query-builder/eager-methods.html#allowgraph) can be used to limit the allowed relation expression to a certain subset. Pass what comes from a request as a text, like `String(req.query.eager)`: [the object notation can also filter the related rows](/api/query-builder/eager-methods.md#allowgraph).

In TypeScript, the result types only contain the relations the query loaded, and relation expressions are checked at compile time. See [Loaded relations](/guide/relations.html#loaded-relations).

By giving the expression `[directedMovies, mentees.directedMovies]` for [allowGraph](/api/query-builder/eager-methods.html#allowgraph) the value passed to [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) is allowed to be one of:

- `'directedMovies'`
- `'mentees'`
- `'mentees.directedMovies'`
- `'[directedMovies, mentees]'`
- `'[directedMovies, mentees.directedMovies]'`

Examples of expressions that would cause an error:

- `'actedIn'`
- `'mentees.mentees'`
- `'[directedMovies, mentees.mentees]'`
- `'notEvenAnExistingRelation'`

In addition to the [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) and [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) methods, relations can be fetched using the [fetchGraph](/api/model/static-methods.html#static-fetchgraph) and
[\$fetchGraph](/api/model/instance-methods.html#fetchgraph) methods.

[withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) uses multiple queries to load the related items. Note that [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched) used to be called `eager`. [withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) uses joins and only performs one single query to fetch the whole relation graph. This doesn't mean that `withGraphJoined` is faster though. See the performance discussion [here](/api/query-builder/eager-methods.html#withgraphfetched). You should only use `withGraphJoined` if you actually need the joins to be able to reference the nested tables. When in doubt use [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched).

##### Examples

Fetch the `directedMovies` relation for all results of a query:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched('directedMovies');

// Each person has the `directedMovies` property populated with Movie objects
// related through the `directedMovies` relation.
console.log(people[0].directedMovies[0].title);
console.log(people[0].directedMovies[0] instanceof Movie); // --> true
```

```js [Object]
const people = await Person.query().withGraphFetched({ directedMovies: true });

// Each person has the `directedMovies` property populated with Movie objects
// related through the `directedMovies` relation.
console.log(people[0].directedMovies[0].title);
console.log(people[0].directedMovies[0] instanceof Movie); // --> true
```

:::

Fetch multiple relations on multiple levels:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched(
  '[directedMovies, mentees.[directedMovies, mentees]]'
);

// Each person has the `directedMovies` property populated with Movie objects
// related through the `directedMovies` relation. The `mentees` property
// contains the people the person mentors. Each mentee also has the
// `directedMovies` and `mentees` relations eagerly fetched.
console.log(people[0].directedMovies[0].title);
console.log(people[0].mentees[0].name);
console.log(people[0].mentees[0].mentees[0].name);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  directedMovies: true,
  mentees: { directedMovies: true, mentees: true },
});

// Each person has the `directedMovies` property populated with Movie objects
// related through the `directedMovies` relation. The `mentees` property
// contains the people the person mentors. Each mentee also has the
// `directedMovies` and `mentees` relations eagerly fetched.
console.log(people[0].directedMovies[0].title);
console.log(people[0].mentees[0].name);
console.log(people[0].mentees[0].mentees[0].name);
```

:::

Fetch one relation recursively:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched('[directedMovies, mentees.^]');

// The mentees relation is from Person to Person. If we want to fetch the whole
// tree of the people a person mentors, their mentees and so on, we can just say
// "fetch this relation recursively" using the `.^` notation.
console.log(
  people[0].mentees[0].mentees[0].name
);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  directedMovies: true,
  mentees: { $recursive: true },
});

// The mentees relation is from Person to Person. If we want to fetch the whole
// tree of the people a person mentors, their mentees and so on, we can just say
// "fetch this relation recursively" using `$recursive: true`.
console.log(
  people[0].mentees[0].mentees[0].name
);
```

:::

Fetch another relation on each level of the recursion:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched('mentees.^.actedIn');

console.log(people[0].mentees[0].mentees[0].actedIn[0].title);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  mentees: { $recursive: true, actedIn: true },
});

console.log(people[0].mentees[0].mentees[0].actedIn[0].title);
```

:::

Limit recursion to 3 levels:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched('[directedMovies, mentees.^3]');

console.log(people[0].mentees[0].mentees[0].name);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  directedMovies: true,
  mentees: { $recursive: 3 },
});

console.log(people[0].mentees[0].mentees[0].name);
```

:::

Relations can be modified using the [modifyGraph](/api/query-builder/eager-methods.html#modifygraph) method:

::: code-group

```js [String]
const people = await Person.query()
  .withGraphFetched('[mentees.[directedMovies, actedIn], actedIn]')
  .modifyGraph('mentees.directedMovies', builder => {
    // Only select movies longer than 100 minutes for mentees
    // and only return their titles.
    builder.where('runtimeMinutes', '>', 100).select('title');
  });
```

```js [Object]
// The same with the function in `$modify`.
const people = await Person.query().withGraphFetched({
  mentees: {
    directedMovies: {
      // Only select movies longer than 100 minutes for mentees
      // and only return their titles.
      $modify: (builder) => builder.where('runtimeMinutes', '>', 100).select('title'),
    },
    actedIn: true,
  },
  actedIn: true,
});
```

:::

Relations can also be modified using modifiers like this:

::: code-group

```js [String]
const people = await Person.query()
  .withGraphFetched(
    '[directedMovies(selectTitle, onlyLong), mentees(orderByBirthDate).[actedIn, mentees]]'
  )
  .modifiers({
    selectTitle: builder => {
      builder.select('title');
    },

    orderByBirthDate: builder => {
      builder.orderBy('birthDate');
    },

    onlyLong: builder => {
      builder.where('runtimeMinutes', '>', 100);
    }
  });

console.log(people[0].directedMovies[0].title);
console.log(people[0].mentees[0].actedIn[0].id);
```

```js [Object]
const people = await Person.query()
  .withGraphFetched({
    directedMovies: { $modify: ['selectTitle', 'onlyLong'] },
    mentees: { $modify: 'orderByBirthDate', actedIn: true, mentees: true },
  })
  .modifiers({
    selectTitle: builder => {
      builder.select('title');
    },

    orderByBirthDate: builder => {
      builder.orderBy('birthDate');
    },

    onlyLong: builder => {
      builder.where('runtimeMinutes', '>', 100);
    }
  });

console.log(people[0].directedMovies[0].title);
console.log(people[0].mentees[0].actedIn[0].id);
```

```js [Functions]
const selectTitle = (builder) => builder.select('title');
const longerThan100Minutes = (builder) => builder.where('runtimeMinutes', '>', 100);
const orderByBirthDate = (builder) => builder.orderBy('birthDate');

const people = await Person.query().withGraphFetched({
  directedMovies: { $modify: [selectTitle, longerThan100Minutes] },
  mentees: { $modify: orderByBirthDate, actedIn: true, mentees: true },
});

console.log(people[0].directedMovies[0].title);
console.log(people[0].mentees[0].actedIn[0].id);
```

:::

A `limit()` in a modifier limits the rows of all the parents together. [limitPerParent](/api/query-builder/find-methods.html#limitperparent) loads the first rows of each parent instead, in one query:

::: code-group

```js [String]
// The three youngest mentees of each person.
const people = await Person.query()
  .withGraphFetched('mentees(youngest)')
  .modifiers({
    youngest: builder => {
      builder.orderBy('birthDate', 'desc').limitPerParent(3);
    }
  });
```

```js [Object]
// The three youngest mentees of each person.
const people = await Person.query()
  .withGraphFetched({ mentees: { $modify: 'youngest' } })
  .modifiers({
    youngest: builder => {
      builder.orderBy('birthDate', 'desc').limitPerParent(3);
    }
  });
```

```js [Function]
// The three youngest mentees of each person.
const youngestThree = (builder) => builder.orderBy('birthDate', 'desc').limitPerParent(3);

const people = await Person.query().withGraphFetched({
  mentees: { $modify: youngestThree },
});
```

:::

Reusable modifiers can be defined for models using [modifiers](/api/model/static-properties.html#static-modifiers)

::: code-group

```js [String]
// Person.js

class Person extends Model {
  static get modifiers() {
    return {
      defaultSelects(builder) {
        builder.select('id', 'name');
      },

      orderByBirthDate(builder) {
        builder.orderBy('birthDate');
      }
    };
  }
}

// Movie.js

class Movie extends Model {
  static get modifiers() {
    return {
      orderByTitle(builder) {
        builder.orderBy('title');
      },

      // Note that this modifier takes an argument.
      releasedAfter(builder, year) {
        builder.where('releaseYear', '>', year);
      }
    };
  }
}

// somewhereElse.js

const people = await Person.query().modifiers({
  // This way you can bind arguments to modifiers.
  recent: query => query.modify('releasedAfter', 2020)
}).withGraphFetched(`[
    mentees(defaultSelects, orderByBirthDate).[
      actedIn(recent, orderByTitle),
      directedMovies
    ]
  ]`);

console.log(people[0].mentees[0].name);
console.log(people[0].mentees[0].actedIn[0].title);
```

```js [Object]
// Person.js

class Person extends Model {
  static get modifiers() {
    return {
      defaultSelects(builder) {
        builder.select('id', 'name');
      },

      orderByBirthDate(builder) {
        builder.orderBy('birthDate');
      }
    };
  }
}

// Movie.js

class Movie extends Model {
  static get modifiers() {
    return {
      orderByTitle(builder) {
        builder.orderBy('title');
      },

      // Note that this modifier takes an argument.
      releasedAfter(builder, year) {
        builder.where('releaseYear', '>', year);
      }
    };
  }
}

// somewhereElse.js

const people = await Person.query().modifiers({
  // This way you can bind arguments to modifiers.
  recent: query => query.modify('releasedAfter', 2020)
}).withGraphFetched({
  mentees: {
    $modify: ['defaultSelects', 'orderByBirthDate'],
    actedIn: { $modify: ['recent', 'orderByTitle'] },
    directedMovies: true,
  },
});

console.log(people[0].mentees[0].name);
console.log(people[0].mentees[0].actedIn[0].title);
```

```js [Functions]
// somewhereElse.js

// Names and functions can be mixed in `$modify`, and a function can pass the
// arguments of a model modifier, so `modifiers()` isn't needed.
const releasedAfter2020 = (query) => query.modify('releasedAfter', 2020);

const people = await Person.query().withGraphFetched({
  mentees: {
    $modify: ['defaultSelects', 'orderByBirthDate'],
    actedIn: { $modify: [releasedAfter2020, 'orderByTitle'] },
    directedMovies: true,
  },
});

console.log(people[0].mentees[0].name);
console.log(people[0].mentees[0].actedIn[0].title);
```

:::

Relations can be aliased using `as` keyword:

::: code-group

```js [String]
const people = await Person.query().withGraphFetched(`[
    mentees(orderByBirthDate) as students .[
      actedIn(onlyDramas) as dramas,
      actedIn(onlyComedies) as comedies,
      directedMovies.[
        actors
      ]
    ]
  ]`);

console.log(people[0].students[0].dramas[0].title);
console.log(people[0].students[0].comedies[0].title);
```

```js [Object]
const people = await Person.query().withGraphFetched({
  students: {
    $relation: 'mentees',
    $modify: 'orderByBirthDate',
    dramas: { $relation: 'actedIn', $modify: 'onlyDramas' },
    comedies: { $relation: 'actedIn', $modify: 'onlyComedies' },
    directedMovies: { actors: true },
  },
});

console.log(people[0].students[0].dramas[0].title);
console.log(people[0].students[0].comedies[0].title);
```

:::

Example usage for [allowGraph](/api/query-builder/eager-methods.html#allowgraph) in an express route:

::: code-group

```js [String]
expressApp.get('/people', async (req, res) => {
  const people = await Person.query()
    .allowGraph('[directedMovies, mentees.directedMovies]')
    .withGraphFetched(String(req.query.eager));

  res.send(people);
});
```

```js [Object]
expressApp.get('/people', async (req, res) => {
  const people = await Person.query()
    .allowGraph({ directedMovies: true, mentees: { directedMovies: true } })
    .withGraphFetched(String(req.query.eager));

  res.send(people);
});
```

:::

[withGraphJoined](/api/query-builder/eager-methods.html#withgraphjoined) can be used just like [withGraphFetched](/api/query-builder/eager-methods.html#withgraphfetched). In addition you can refer to the related items from the root query because they are all joined:

::: code-group

```js [String]
const people = await Person.query()
  .withGraphJoined('[directedMovies, mentees.directedMovies]')
  .where('directedMovies.releaseYear', '>', 2020)
  .where('mentees:directedMovies.releaseYear', '>', 2020);
```

```js [Object]
const people = await Person.query()
  .withGraphJoined({ directedMovies: true, mentees: { directedMovies: true } })
  .where('directedMovies.releaseYear', '>', 2020)
  .where('mentees:directedMovies.releaseYear', '>', 2020);
```

:::

## Graph inserts

Arbitrary relation graphs can be inserted using the [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) method. This is best explained using examples, so check them out.

See the [allowGraph](/api/query-builder/eager-methods.html#allowgraph) method if you need to limit which relations can be inserted using [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) method to avoid security issues. The rows below can name relations that lead back up, and reach other rows through them, see [graphs from user input](/recipes/syncing-a-relation.html#graphs-from-user-input).

On postgres and MySQL, the new rows of a table are inserted together, up to 100 in one query. On SQLite the rows are inserted one at a time. Without a transaction, up to 4 queries run at the same time, see [concurrency](/api/model/static-properties.html#static-concurrency).

[insertGraph](/api/query-builder/mutate-methods.html#insertgraph) operation is **not** atomic by default! You need to start a transaction and pass it to the query using any of the supported ways. See the section about [transactions](/guide/transactions.html) for more information.

You can read more about graph inserts from [this blog post](https://www.vincit.fi/en/blog/nested-eager-loading-and-inserts-with-objection-js/).

##### Examples

```js
// The return value of `insertGraph` is the input graph converted into
// model instances. Inserted objects have ids added to them and related
// rows have foreign keys set, but no other columns get fetched from
// the database. You can use `insertGraphAndFetch` for that.
const graph = await Person.query().insertGraph({
  name: 'Iris Vale',

  mentees: [
    {
      name: 'Max Ford',

      directedMovies: [
        {
          title: 'Quiet Harbor',
          releaseYear: 2025
        }
      ]
    }
  ]
});
```

The query above will insert 'Iris Vale', 'Max Ford' and 'Quiet Harbor' into db and create relationships between them as defined in the [relationMappings](/api/model/static-properties.html#static-relationmappings) of the models. Technically [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) builds a dependency graph from the object graph and inserts the models that don't depend on any other models until the whole graph is inserted.

If you need to refer to the same model in multiple places you can use the special properties `#id` and `#ref` like this:

```js
await Person.query().insertGraph(
  [
    {
      name: 'Iris Vale',

      actedIn: [
        {
          '#id': 'quietHarbor',
          title: 'Quiet Harbor',
          runtimeMinutes: 104
        }
      ]
    },
    {
      name: 'Max Ford',

      actedIn: [
        {
          '#ref': 'quietHarbor'
        }
      ]
    }
  ],
  { allowRefs: true }
);
```

Note that you need to also set the `allowRefs` option to `true` for this to work.

The query above will insert only one movie (the 'Quiet Harbor') but both 'Iris' and 'Max' will have the movie related to them through the many-to-many relation `actedIn`. The `#id` can be any string. There are no format or length requirements for them. It is quite easy to create circular dependencies using `#id` and `#ref`. Luckily [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) detects them and rejects the query with a clear error message.

You can refer to the properties of other models anywhere in the graph using expressions of format `#ref{<id>.<property>}` as long as the reference doesn't create a circular dependency. For example:

```js
await Person
  .query()
  .insertGraph([
    {
      "#id": 'iris',
      name: 'Iris Vale',

      directedMovies: [{
        title: "A movie by #ref{iris.name} whose id is #ref{iris.id}",
        releaseYear: 2025
      }]
    }
  ], { allowRefs: true });
```

Again, make sure you set the `allowRefs` option to `true`. Without it, a reference to a model of the graph throws, and a text like `#ref{a.b}` that refers to none is stored as it is: it can be what someone typed. Don't set `allowRefs` for a graph that comes from a request, unless its texts may be references.

The query above will insert a movie titled `A movie by Iris Vale whose id is 7` for Iris. If `#ref{}` is used within a string, the references are replaced with the referred values inside the string. If the reference string contains nothing but the reference, the referred value is copied to its place preserving its type.

Existing rows can be related to newly inserted rows by using the `relate` option. `relate` can be `true` in which case all models in the graph that have an identifier get related. `relate` can also be an array of relation paths like `['mentees', 'mentees.actedIn.actors']` in which case only objects in those paths get related even if they have an identifier.

```js
await Person.query().insertGraph(
  [
    {
      name: 'Iris Vale',

      actedIn: [
        {
          id: 2
        }
      ]
    }
  ],
  {
    relate: true
  }
);
```

The query above would create a new person `Iris Vale` and add an existing movie (id = 2) to their `actedIn` relation. The next query would do the same:

```js
await Person.query().insertGraph(
  [
    {
      name: 'Iris Vale',

      actedIn: [
        {
          id: 2
        }
      ]
    }
  ],
  {
    relate: ['actedIn']
  }
);
```

The `relate` option can also contain nested relations:

```js
await Person.query().insertGraph(
  [
    {
      name: 'Iris Vale',

      actedIn: [
        {
          title: 'Quiet Harbor',
          runtimeMinutes: 104,

          actors: [
            {
              id: 3
            }
          ]
        }
      ]
    }
  ],
  {
    relate: ['actedIn.actors']
  }
);
```

`insertGraph` doesn't insert, update or relate anything below the related models, and new models below them throw a `ValidationError` of type `InvalidGraph`, which names the data path of the first one. Before 5.0, they were dropped with a warning. Models with ids below related models are taken as fetched models with their relations loaded, and are left alone. New models below models that aren't related because of the `noRelate` option are dropped. Use [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) to modify the relations of related models.

If you need to mix inserts and relates inside a single relation, you can use the special property `#dbRef`

```js
await Person.query().insertGraph([
  {
    name: 'Iris Vale',

    actedIn: [
      {
        '#dbRef': 2
      },
      {
        // This will be inserted with an id.
        id: 100,
        title: 'New movie'
      }
    ]
  }
]);
```

## Graph upserts

Arbitrary relation graphs can be upserted (insert + update + delete) using the [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) method. This is best explained using examples, so check them out.

By default [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) method updates the objects that have an id, inserts objects that don't have an id and deletes all objects that are not present. This functionality can be modified in many ways by providing [UpsertGraphOptions](/api/types/#type-upsertgraphoptions) object as the second argument.

An update only writes the columns that change, and a row without changes gets no update. A number counts as the same as its text, since the drivers read some numbers as strings, like a `DECIMAL`. A `Date` counts as the same as its JSON, so the unchanged dates of a graph that went to a client and came back aren't written either. A date that the client changed is written as it is, and MySQL and MariaDB reject a text like `2026-01-02T00:00:00.000Z`: make it a `Date` first, see [timestamps](/recipes/timestamps.html). In a JSON column, values of two types are never the same.

An id can be written in another way than the stored one, when the database takes the two as equal, like a UUID in upper case, as iOS writes them, for a `uuid` column on PostgreSQL or a text id on MySQL, or one without its dashes for a `uuid` column on PostgreSQL and MariaDB. The model updates that row, and gets the id as it's stored. The same goes for a date in a composite id, like the day of `{ userId: 1, day: '2026-01-02', hours: 5 }`, which the drivers return as a `Date`: the text finds the row, and so does the JSON of the `Date`, `2026-01-02T00:00:00.000Z` in UTC. [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) asks the database with one more query when an id of the graph could be a stored one written in another way.

The [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) method works a little different than the other update and patch methods. When using [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) any `where` or `having` methods are ignored. The models are updated based on the id properties in the graph. This is also clarified in the examples.

[upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) uses [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) under the hood for inserts. That means that you can insert object graphs for relations and use all [insertGraph](/api/query-builder/mutate-methods.html#insertgraph) features like `#ref` references.

With `relate: true`, a related model that has relations of its own is upserted with them by a separate [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) call, after the rest of the graph. The graphs of two such models can refer to each other with `#ref` and `#ref{}`: the one that refers to the other is upserted after it. The rest of the graph can't refer to a model inside them, since it's written first: that is rejected with a `ValidationError` before anything is written.

[upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) operation is **not** atomic by default! You need to start a transaction and pass it to the query using any of the supported ways. See the section about [transactions](/guide/transactions.html) for more information.

See the [allowGraph](/api/query-builder/eager-methods.html#allowgraph) method if you need to limit which relations can be modified using [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) method to avoid security issues. The rows below can name relations that lead back up, and reach other rows through them, see [graphs from user input](/recipes/syncing-a-relation.html#graphs-from-user-input).

::: warning
WARNING!

Before you start using `upsertGraph` beware that it's not the silver bullet it seems to be. If you start using it because it seems to provide a "mongodb API" for a relational database, you are using it for a wrong reason!

Our suggestion is to first try to write any code without it and only use `upsertGraph` if it saves you **a lot** of code and makes things simpler. Over time you'll learn where `upsertGraph` helps and where it makes things more complicated. Don't use it by default for everything. You can search through the objection issues to see what kind of problems `upsertGraph` can cause if used too much.

For simple things `upsertGraph` calls are easy to understand and remain readable. When you start passing it a bunch of options it becomes increasingly difficult for other developers (and even yourself) to understand.

It's also really easy to create a server that doesn't work well with multiple users by overusing `upsertGraph`. That's because you can easily get into a situation where you override other user's changes if you always upsert large graphs at a time. Always try to update the minimum amount of rows and columns and you'll save yourself a lot of trouble in the long run.
:::

#### The order of the writes

[upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) decides what to do with each model before the first write, and writes in this order:

1. Relate the rows that move to existing owners of a `HasManyRelation` or `HasOneRelation`, by patching their foreign keys. Rows with `#ref{}` values wait for step 4, as the inserts resolve them.
2. Delete or unrelate the removed rows that reference their owners: the rows of `HasManyRelation`s and `HasOneRelation`s, and the join rows of many-to-many relations.
3. Patch or update the changed rows whose keys other writes read: the key that related rows or join rows store, or that a `#ref{}` copies. A row waits for step 5 instead if its own patch reads a row that the graph inserts, or changes a foreign key to another row.
4. Insert the new rows, and the join rows of many-to-many inserts and relates.
5. Patch or update the other changed rows, relate the remaining rows, and point the owners of `BelongsToOneRelation`s to their new related rows or to `null`.
6. Delete the removed rows of `BelongsToOneRelation`s.
7. Upsert the relations of related models, in nested `upsertGraph` calls.

So when a relation joins on a column other than the id, like movies that store the `code` of their studio, a studio whose `code` the graph changes gets it before the movies that the graph inserts with that `code` as their foreign key. A relate in step 1 to such an owner waits for step 5.

A `BelongsToOneRelation` row that the graph replaces or removes is deleted after its owner stops referencing it, which works with every foreign key: `ON DELETE CASCADE` doesn't delete the owner too. With `noInsert` or `noRelate`, a replacement that the graph skips doesn't replace the current row either, and the row is kept. Removing the row sets the owner's foreign key to `null` first, like [unrelate](/api/query-builder/mutate-methods.html#unrelate): if the owner's [jsonSchema](/api/model/static-properties.html#static-jsonschema) doesn't allow `null`, the validation fails and nothing is deleted, and a `NOT NULL` column makes the patch fail.

A row that the graph leaves out in one place but relates or patches in another, like a movie that moves from one director to another, is moved there, not deleted. Rows that move to another parent are moved before their old parent is deleted, so they survive `ON DELETE CASCADE` and foreign keys without `ON DELETE` action. New and changed rows can take the unique keys of the rows they replace, and a relate into a `HasOneRelation` waits for the removal of the current related model, so it can take its unique foreign key too.

A row related from another owner can't take the unique key of a row that the graph removes in its new place, as the relate runs before the delete. With `unique(directorId, title)` on the movies, relating person 6's movie `'Paper Moons'` to person 1 while dropping person 1's own `'Paper Moons'` fails with a `UniqueViolationError`. Delete the conflicting row with a separate query first:

```js
await Person.transaction(async (trx) => {
  await Movie.query(trx).delete().where({ directorId: 1, title: 'Paper Moons' });
  await Person.query(trx).upsertGraph({ id: 1, directedMovies: [{ id: 1 }, { id: 3 }] }, { relate: true });
});
```

A relation whose key is in a json column, like `join: { from: 'people.id', to: 'movies.metadata:directorId' }`, is related and unrelated by writing that key only, so the other values of the column are kept. The key is written as a [field expression](/api/types/#type-fieldexpression) when the graph gives the column nothing else; if the graph or a `$beforeUpdate()` hook gives the column other values, the column is written whole.

##### Examples

For the following examples, assume this is the content of the database:

```js
[{
  id: 2,
  name: 'Sam Reed',

  // This is a BelongsToOneRelation
  mentor: {
    id: 1,
    name: 'Ada Brook'
  },

  // This is a HasManyRelation
  mentees: [{
    id: 5,
    name: 'Nina Cole'
  }],

  // This is a ManyToManyRelation
  actedIn: [{
    id: 1,
    title: 'The Long Night',

    reviews: [{
      id: 1,
      score: 9,
      body: 'Gripping.'
    }, {
      id: 2,
      score: 7,
      body: 'Slow start.'
    }]
  }, {
    id: 3,
    title: 'Paper Moons',

    reviews: [{
      id: 4,
      score: 4,
      body: 'Not funny.'
    }]
  }]
}]
```

By default [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) method updates the objects that have an id, inserts objects that don't have an id and deletes all objects that are not present. Of course the delete only applies to relations and not the root. Here's a basic example:

```js
// The return value of `upsertGraph` is the input graph converted into
// model instances. Inserted objects have ids added to them related
// rows have foreign keys set but no other columns get fetched from
// the database. You can use `upsertGraphAndFetch` for that.
const graph = await Person.query().upsertGraph({
  // This updates the `Sam Reed` person since the id property is present.
  id: 2,
  name: 'Samuel Reed',

  mentor: {
    // This also gets updated since the id property is present. If no id was given
    // here, Ada Brook would get deleted, a new person Ada Brooks would
    // get inserted and related to Sam.
    id: 1,
    name: 'Ada Brooks'
  },

  // Notice that Nina Cole is not listed in `mentees`. She will get deleted.
  mentees: [
    {
      // Sam just got a new mentee. Insert her and relate her to Sam. Notice
      // that there is no id!
      name: 'Iris Vale',
      birthDate: '1988-04-14'
    }
  ],

  // Notice that The Long Night is missing from the list. It will get deleted.
  // It is also worth mentioning that objection doesn't recursively delete
  // The Long Night's `reviews` or any other relations. Here the database
  // deletes them, since the tables reference movies with `ON DELETE CASCADE`.
  actedIn: [
    {
      id: 3,

      // Upsert graphs can be arbitrarily deep. This modifies the
      // reviews of "Paper Moons".
      reviews: [
        {
          // Update a review.
          id: 4,
          score: 5,
          body: 'Funnier the second time.'
        },
        {
          // And insert another one.
          score: 9,
          body: 'Best movie ever'
        },
        {
          // And insert a third one.
          score: 8,
          body: 'Would see again'
        }
      ]
    }
  ]
});
```

By giving `relate: true` and/or `unrelate: true` options as the second argument, you can change the behaviour so that instead of inserting and deleting rows, they are related and/or unrelated. Rows with no id still get inserted, but rows that have an id and are not currently related, get related.

An id without a row can't be related. In a has-many relation, `upsertGraph` throws a [NotFoundError](/api/types/#class-notfounderror) for it: the rows before it may be written already, so use a transaction. In the other relations the id is written as the foreign key or into the join table, and a foreign key constraint refuses it. Add `insertMissing: true` to insert the missing rows instead.

```js
const options = {
  relate: true,
  unrelate: true
};

await Person.query().upsertGraph(
  {
    // This updates the `Sam Reed` person since the id property is present.
    id: 2,
    name: 'Samuel Reed',

    // Unrelate the mentor. This doesn't delete her.
    mentor: null,

    // Notice that Nina Cole is not listed in `mentees`. She will get unrelated.
    mentees: [
      {
        // Sam just got a new mentee. Insert her and relate her to Sam. Notice
        // that there is no id!
        name: 'Iris Vale',
        birthDate: '1988-04-14'
      }
    ],

    // Notice that The Long Night is missing from the list. It will get unrelated.
    actedIn: [
      {
        id: 3,

        // Upsert graphs can be arbitrarily deep. This modifies the
        // reviews of "Paper Moons".
        reviews: [
          {
            // Update a review.
            id: 4,
            score: 5,
            body: 'Funnier the second time.'
          },
          {
            // And insert another one.
            score: 9,
            body: 'Best movie ever'
          }
        ]
      },
      {
        // This is some existing movie that Sam doesn't act in yet.
        // It will get related.
        id: 2
      }
    ]
  },
  options
);
```

`relate` and `unrelate` (and all other [options](/api/types/#type-upsertgraphoptions) can also be lists of relation paths. In that case the option is only applied for the listed relations.

```js
const options = {
  // Only enable `unrelate` functionality for these two paths.
  unrelate: ['mentees', 'actedIn.reviews'],
  // Only enable `relate` functionality for 'actedIn' relation.
  relate: ['actedIn'],
  // Disable deleting for actedIn.
  noDelete: ['actedIn']
};

await Person.query().upsertGraph(
  {
    id: 2,

    // This gets deleted since `unrelate` list doesn't have 'mentor' in it
    // and deleting is the default behaviour.
    mentor: null,

    // Notice that Nina Cole is not listed in `mentees`. She will get unrelated.
    mentees: [],

    // Notice that The Long Night is missing from the list. It will NOT get unrelated
    // or deleted since `unrelate` list doesn't contain `actedIn` and `noDelete`
    // list does.
    actedIn: [
      {
        id: 3,

        // Upsert graphs can be arbitrarily deep. This modifies the
        // reviews of "Paper Moons".
        reviews: [
          {
            // Update a review.
            id: 4,
            score: 5,
            body: 'Funnier the second time.'
          },
          {
            // And insert another one.
            score: 9,
            body: 'Best movie ever'
          }
        ]
      },
      {
        // This is some existing movie that Sam doesn't act in yet.
        // It will get related.
        id: 2
      }
    ]
  },
  options
);
```

The models below a model that gets related are upserted against the current relations of that model, with the options of their own relation paths. If movie 2 above had `reviews`, they would be upserted as the reviews of that movie: reviews with an id need to be related to it already, unless the `relate` option covers them, and its current reviews that are missing from the list get deleted, or unrelated with the `unrelate` option.

You can disable updates, inserts, deletes etc. for the whole [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) operation or for individual relations by using the `noUpdate`, `noInsert`, `noDelete` etc. options. See [UpsertGraphOptions](/api/types/#type-upsertgraphoptions) docs for more info.

#### Deleting or unrelating one row

The options say what happens to all the rows of a relation that a graph leaves out. To say it for one row, list the row with its id and `'#delete': true` or `'#unrelate': true`. The marker wins over the options, for that row only:

```js
await Person.query().upsertGraph(
  {
    id: 2,
    actedIn: [
      // Deleted, though noDelete is set.
      { id: 1, '#delete': true },
      // Unrelated, though noUnrelate is set.
      { id: 3, '#unrelate': true },
    ],
    mentees: [
      // Kept, and patched as usual.
      { id: 5, birthDate: '1999-05-21' },
    ],
  },
  { noDelete: true, noUnrelate: true },
);
```

With these options, the movies that the list leaves out stay where they are, so a list of only the rows to change is enough: `actedIn: [{ id: 1, '#delete': true }]` deletes movie 1 and nothing else. Without them, the rows left out are deleted as usual.

How the markers work:

- They work in every kind of relation: in a `BelongsToOneRelation`, `#unrelate` sets the owner's foreign key to null, and in a `ManyToManyRelation` it deletes the join row.
- A marker only acts on a row that the relation holds. A marked row that isn't there does nothing, so retrying the same graph is safe, and a marker never deletes a row of another owner, whatever its id.
- The marked models leave the returned graph, like the rows they removed. Their other properties and relations are not written.
- `false` is the same as no marker.
- A `ValidationError` of type `InvalidGraph` is thrown, before anything is written, for a marked root model, a model marked both ways, a marked model without an id or with `#id`, `#ref` or `#dbRef`, a row marked `#delete` that another place of the graph keeps, and a marker in [insertGraph](/api/query-builder/mutate-methods.html#insertgraph). A row marked `#unrelate` here can still be related in another place: that moves it.

## Strict graph writes

[insertGraph](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) throw a `ValidationError` of type `InvalidGraph`, before anything is written, for the parts of a graph that the options don't write, like a new model below `noInsert` or a model to relate below `noRelate`. A misspelled option throws an `Error`, as it's a mistake in the code rather than in the graph. This is strict mode, the default since 5.0. In 4.x it took `strict: true`, and the graph methods skipped those parts without a word.

```js
await Person.query().upsertGraph(
  { id: 1, directedMovies: [{ id: 2 }, { title: 'Quiet Harbor' }] },
  { noInsert: true },
);
// ValidationError: the model at directedMovies.1 isn't written in strict mode:
// noInsert turns off its insert
```

In strict mode, these throw:

- a model that no option inserts, relates or patches;
- an option that the method doesn't take, like `relat: true`, or `unrelate` passed to `insertGraph()`;
- a relation path in an option that names a relation the model doesn't have, like `noInsert: ['mentess']`;
- in `insertGraph()`, new models below a related model, which it doesn't insert. These throw with `strict: false` too.

A relation path of `''` names the root models, like `insertMissing: ['']`.

With `strict: false`, the graph methods skip these parts as 4.x did:

```js
// Skips the insert of 'Quiet Harbor', keeps movie 2 as it is, and
// deletes movie 1, which the list leaves out.
await Person.query().upsertGraph(
  { id: 1, directedMovies: [{ id: 2 }, { title: 'Quiet Harbor' }] },
  { noInsert: true, strict: false },
);
```
