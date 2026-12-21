# JSON queries

<!-- doc-test: only-page postgres mysql -->

You can use the [ref](/api/objection/#ref) function from the main module to refer to json columns in queries. There is also a bunch of query building methods that have `Json` in their names. Check them out too.

See [FieldExpression](/api/types/#type-fieldexpression) for more information about how to refer to json fields.

JSON queries work on postgres, MySQL 8.0.17 or newer and MariaDB 10.6 or newer. On other databases, JSON field expressions and the `whereJson*` methods throw an error. See [MySQL](/fork/mysql.md#json-field-expressions) for the SQL they generate on MySQL.

```js
const { ref } = require('objection');

await Person.query()
  .select([
    'people.name',
    ref('contact:email')
      .castText()
      .as('email'),
    ref('awards:[0]')
      .castText()
      .as('firstAward')
  ])
  .join('movies', 'movies.directorId', 'people.id')
  .where(ref('movies.metadata:boxOffice').castInt(), '>', ref('movies.metadata:budget').castInt());
```

Individual json fields can be updated like this. The other fields of the column are kept. The objects along the path must exist, since `jsonb_set()` and MySQL's `JSON_SET()` only add the last key of the path. A `NULL` column starts as an empty object, or an empty array when the path starts with an index:

```js
await Movie.query().findById(1).patch({
  'metadata:boxOffice': 98000000,
  'metadata:genres[2]': 'mystery'
});
```

`withGraphJoined` and `joinRelated` methods also use `:` as a separator which can lead to ambiquous queries when combined with json references. For example:

```
actors:contact.email
```

Can mean two things:

1. column `email` of the relation `actors.contact`
2. field `email` of the `contact` object inside the `contact` column of the relation `actors`

When used with `withGraphJoined` and `joinRelated` you can use the `from` method of the `ReferenceBuilder` to specify the table:

::: code-group

```js [String]
await Person.query()
  .withGraphJoined('mentees.mentees')
  .where(ref('contact:email').from('mentees:mentees').castText(), 'nina@example.com');
```

```js [Object]
await Person.query()
  .withGraphJoined({ mentees: { mentees: true } })
  .where(ref('contact:email').from('mentees:mentees').castText(), 'nina@example.com');
```

:::
