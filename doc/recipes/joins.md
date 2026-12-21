# Joins

Again, [do as you would with a knex query builder](https://knexjs.org/guide/query-builder.html#join):

```js
const movies = await Movie.query()
  .select('movies.*', 'director.name as directorName')
  .join('people as director', 'movies.directorId', 'director.id');

console.log(movies[0].directorName);
```

Objection also has helpers like the [joinRelated](/api/query-builder/join-methods.html#joinrelated) method family:

::: code-group

```js [String]
const people = await Person.query()
  .select('people.name', 'mentor:mentor.name as mentorOfMentor')
  .joinRelated('mentor.mentor');

console.log(people[0].mentorOfMentor);
```

```js [Object]
const people = await Person.query()
  .select('people.name', 'mentor:mentor.name as mentorOfMentor')
  .joinRelated({ mentor: { mentor: true } });

console.log(people[0].mentorOfMentor);
```

:::
