# Precedence and parentheses

You can add parentheses to queries by passing a function to any of the [where\*](/api/query-builder/find-methods.html#where) methods.

```js
await Movie.query()
  .where('studioId', 2)
  .where(builder => {
    builder.where('releaseYear', '<', 2000).orWhere('runtimeMinutes', '>', 120);
  });
```

The generated SQL:

```sql
select "movies".* from "movies" where "studioId" = 2 and ("releaseYear" < 2000 or "runtimeMinutes" > 120)
```
