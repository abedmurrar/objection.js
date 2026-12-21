# Timestamps

You can implement the [\$beforeInsert](/api/model/instance-methods.html#beforeinsert) and [\$beforeUpdate](/api/model/instance-methods.html#beforeupdate) methods to set the timestamps. If you want to do this for all your models, you can simply create common base class that implements these methods.

```js
class Review extends Model {
  static tableName = 'reviews';

  $beforeInsert() {
    this.createdAt = this.updatedAt = new Date();
  }

  $beforeUpdate() {
    this.updatedAt = new Date();
  }
}

// insert into `reviews` (`body`, `createdAt`, `movieId`, `score`, `updatedAt`)
// values ('Gripping.', '2026-12-21 12:00:00.000', 1, 9, '2026-12-21 12:00:00.000')
const review = await Review.query().insert({ movieId: 1, score: 9, body: 'Gripping.' });

// update `reviews` set `score` = 8, `updatedAt` = '2026-12-22 09:30:00.000' where `id` = 1
await review.$query().patch({ score: 8 });
```

`$beforeUpdate` runs for `patch()` and `update()`, and the timestamp lands in the query because the hook sets it on the model that is written. Use a `Date`, which every database takes: MySQL rejects an ISO string like `new Date().toISOString()` for a `timestamp` column with `Incorrect datetime value`.
