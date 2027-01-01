# TypeScript

The fork's typings are a lot stricter than objection 3.1.5's. Relations are inferred from `relationMappings`, query results only contain the relations the query loaded, and relation expressions, modifier names and `Model.ref()` columns are all checked at compile time. Each check has an opt-out, listed with it below. The [migration guide](../release-notes/migration.md) has before and after examples for existing code.

The typings are tested with `strict` on and off, and with TypeScript 7.

[`examples/fastify-ts`](https://github.com/abedmurrar/objection.js/tree/main/examples/fastify-ts) is a Fastify API that uses these types, with a file of the mistakes they catch. CI type checks it against every change.

## Relations inferred from `relationMappings`

Relation properties no longer need to be declared next to `relationMappings`. Their types are inferred from the mappings:

```ts
import { Model, defineRelations } from 'objection';

class Person extends Model {
  static tableName = 'people';

  id!: number;
  name!: string;

  // Don't annotate the type (like `: RelationMappingsThunk`): that throws away
  // the information the types are inferred from.
  static relationMappings = defineRelations(() => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: { from: 'people.id', to: 'movies.directorId' },
    },
    mentor: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'people.mentorId', to: 'people.id' },
    },
    producedMovies: {
      relation: Model.ManyToManyRelation,
      modelClass: () => Movie,
      join: {
        from: 'people.id',
        through: {
          modelClass: MovieProducer,
          from: 'movie_producers.personId',
          to: 'movie_producers.movieId',
          extra: ['credit'],
        },
        to: 'movies.id',
      },
    },
  }));
}

const person = Person.fromJson({ name: 'Ada Brook' });

// fromJson() doesn't load anything, so every relation can be missing.
person.directedMovies; // Movie[] | undefined
person.mentor; // Person | null | undefined
// The `extra` columns of the join table are added to each related model.
person.producedMovies; // (Movie & { credit: MovieProducer['credit'] })[] | undefined
```

::: details The other models of the examples on this page

```ts
class Movie extends Model {
  static tableName = 'movies';

  id!: number;
  title!: string;
  releaseYear!: number | null;
  directorId!: number | null;

  static relationMappings = defineRelations(() => ({
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movies.directorId', to: 'people.id' },
    },
    reviews: {
      relation: Model.HasManyRelation,
      modelClass: Review,
      join: { from: 'movies.id', to: 'reviews.movieId' },
    },
  }));
}

class Review extends Model {
  static tableName = 'reviews';

  id!: number;
  movieId!: number;
  score!: number;
  body!: string | null;
  createdAt!: Date;
}

class MovieProducer extends Model {
  static tableName = 'movie_producers';

  personId!: number;
  movieId!: number;
  credit!: 'producer' | 'executive producer';
}
```

`Person` also has the columns `mentorId!: number | null`, `contact!: { email: string; phone: string } | null` and `awards!: string[]`, which some examples use.

:::

In the comments on this page, `Movie` stands for the model with its inferred relations, and `ModelRow<Movie>` for a row of it. TypeScript shows these types as `Movie & InferredRelationProps<typeof Movie, Movie>` and `Row<Movie & InferredRelationProps<...>>`. In your own code, `ModelInstance<typeof Movie>` is that type (see below).

The extra columns are also on the results of relation queries:

```ts
// select "movies".*, "movie_producers"."credit" as "credit" from "movies"
// inner join "movie_producers" on "movies"."id" = "movie_producers"."movieId"
// where "movie_producers"."personId" in (1)
const movies = await Person.relatedQuery('producedMovies').for(1);

// `credit` is typed 'producer' | 'executive producer', so a typo in
// 'executive producer' is a compile error.
const executive = movies.filter((movie) => movie.credit === 'executive producer');
executive.map((movie) => movie.title); // string[]
```

- To-many relations (`HasManyRelation`, `ManyToManyRelation`) are arrays. To-one relations (`BelongsToOneRelation`, `HasOneRelation`, `HasOneThroughRelation`) are `Model | null`, because objection sets them to `null` when there's no related model. The relation classes carry their cardinality as `RelationType<'one' | 'many'>`.
- `relationMappings` can be an object or a function. `modelClass` can be a class or a function that returns one. Module paths (strings) and untyped values, like the result of `require()`, can't be inferred, so those relations are typed as `Model`.
- `defineRelations()` is optional. At runtime it returns the mappings unchanged, but it keeps the literal names of `extra` columns. Without it, those names are inferred as `string[]` and the extra columns are left out of the types. Extra columns are typed from `through.modelClass`, or as `unknown` when there isn't one.
- Relation properties declared in the class win over the inferred ones.

Inferred relations are added to the models objection creates: the results of `query()`, `relatedQuery()`, `fromJson()` and `fromDatabaseJson()`. To get them on `new Person()` and on `this` in the model's methods too, add this after the class:

```ts
interface Person extends RelationsOf<typeof Person> {}
```

It also works when relations lead back to the model, like `mentor`, which refers to `Person` itself, and `directedMovies`, which leads to `Movie`, whose `director` refers to `Person`. That's with `relationMappings` written as an object, a function, a getter or with `defineRelations()`, and with `modelClass` written as a class or a function that returns one. Before 4.4.10, models like these got a circularity error, like `Type of property 'mentor' circularly references itself in mapped type` or `Type 'Person' recursively references itself as a base type`.

`ModelInstance<typeof Person>` is the instance type with the inferred relations:

```ts
import { ModelInstance } from 'objection';

type PersonModel = ModelInstance<typeof Person>;

// `new Person()` is a Person without the inferred relations. Annotate it to get them.
const person: PersonModel = new Person();
person.directedMovies; // Movie[] | undefined
```

### Checked relation names in `relatedQuery()`

`relatedQuery()` and `$relatedQuery()` only accept known relation names. If a name can't be checked, pass the related model type: `relatedQuery<Movie>(name)`.

`$relatedQuery()` of a to-one relation resolves to `Model | undefined`, because that's what it returns when there's no related model. Add `throwIfNotFound()` if you expect one.

```ts
// The movies of directors 1 and 2. `where()` checks the columns of Movie.
// select "movies".* from "movies" where "movies"."directorId" in (1, 2) and "releaseYear" = 2024
const recent = await Person.relatedQuery('directedMovies').for([1, 2]).where('releaseYear', 2024);
recent; // ModelRow<Movie>[]

Person.relatedQuery('directedMovie'); // Error: ... not assignable to parameter of type 'UnknownRelationName'

const person = await Person.query().findById(1).throwIfNotFound();

const mentor = await person.$relatedQuery('mentor'); // ModelRow<Person> | undefined
// Rejects with a NotFoundError when the person has no mentor.
const surelyMentor = await person.$relatedQuery('mentor').throwIfNotFound(); // ModelRow<Person>

// A relation name only known at runtime: give the related model yourself.
const related = await person.$relatedQuery<Movie>(relationName); // ModelRow<Movie>[]
```

## Results only contain the relations the query loaded

`await Person.query()` is `ModelRow<Person>[]`, which is the model without its relation properties. Reading a relation the query didn't load is a compile error:

```ts
const person = await Person.query().findById(1).throwIfNotFound();
person.directedMovies; // Error: Property 'directedMovies' does not exist on type 'Row<Person & ...>'
```

Rows can still be used anywhere a `Person` is expected:

```ts
function greet(person: Person) {
  return `Hello, ${person.name}`;
}

greet(person); // OK: a row is a Person without the relation properties
```

### Graph methods add what they load

`withGraphFetched()`, `withGraphJoined()`, `fetchGraph()` and `$fetchGraph()` add the relations they load to the result type. This includes nested relations, aliases (`'directedMovies as films'`, `$relation`) and repeated calls:

::: code-group

```ts [String]
const withMovies = await Person.query()
  .withGraphFetched('[directedMovies.director, mentor]')
  .findById(1)
  .throwIfNotFound();

withMovies.directedMovies[0].director; // ModelRow<Person> | null
withMovies.mentor; // ModelRow<Person> | null
withMovies.producedMovies; // Error: not loaded

// $fetchGraph() can't change the type of `person`, so use the returned value.
const fetched = await person.$fetchGraph('directedMovies');
fetched.directedMovies; // ModelRow<Movie>[]
```

```ts [Object]
const withMovies = await Person.query()
  .withGraphFetched({ directedMovies: { director: true }, mentor: true })
  .findById(1)
  .throwIfNotFound();

withMovies.directedMovies[0].director; // ModelRow<Person> | null
withMovies.mentor; // ModelRow<Person> | null
withMovies.producedMovies; // Error: not loaded

// $fetchGraph() can't change the type of `person`, so use the returned value.
const fetched = await person.$fetchGraph({ directedMovies: true });
fetched.directedMovies; // ModelRow<Movie>[]
```

:::

To-many relations are arrays. To-one relations are `| null`, or `| undefined` for relations declared as optional without `| null` (`mentor?: Person`).

`modifyGraph()` keeps the loaded relations, and `withGraphJoined()` adds them the same way as `withGraphFetched()`:

::: code-group

```ts [String]
const directors = await Person.query()
  .withGraphFetched('directedMovies.reviews')
  // `query` is a query builder of Movie, so 'releaseYear' and 'title' are checked.
  .modifyGraph('directedMovies', (query) => query.where('releaseYear', 2024).orderBy('title'))
  // objection still selects reviews.movieId, which it needs to match reviews to movies.
  .modifyGraph('directedMovies.reviews', (query) => query.select('id', 'score'));

directors[0].directedMovies[0].reviews; // ModelRow<Review>[]

// One query with a join. Only the people who directed a movie of 2024 are
// returned, and `directedMovies` only contains those movies.
const recentDirectors = await Person.query()
  .withGraphJoined('directedMovies')
  .where('directedMovies.releaseYear', 2024)
  .orderBy('people.id');

recentDirectors[0].directedMovies; // ModelRow<Movie>[]
```

```ts [Object]
const directors = await Person.query()
  .withGraphFetched({ directedMovies: { reviews: true } })
  // `query` is a query builder of Movie, so 'releaseYear' and 'title' are checked.
  .modifyGraph({ directedMovies: true }, (query) => query.where('releaseYear', 2024).orderBy('title'))
  // objection still selects reviews.movieId, which it needs to match reviews to movies.
  .modifyGraph({ directedMovies: { reviews: true } }, (query) => query.select('id', 'score'));

directors[0].directedMovies[0].reviews; // ModelRow<Review>[]

// One query with a join. Only the people who directed a movie of 2024 are
// returned, and `directedMovies` only contains those movies.
const recentDirectors = await Person.query()
  .withGraphJoined({ directedMovies: true })
  .where('directedMovies.releaseYear', 2024)
  .orderBy('people.id');

recentDirectors[0].directedMovies; // ModelRow<Movie>[]
```

:::

### `Loaded<M, E>`

`Loaded<M, E>` is the type of a model with the relations of expression `E` loaded, which is handy in annotations. For models with inferred relations, pass `ModelInstance<typeof Person>` as `M`. `Person` itself has no relation properties, so `Loaded<Person, 'directedMovies'>` would type `directedMovies` as `unknown`.

::: code-group

```ts [String]
import { Loaded, ModelInstance } from 'objection';

type PersonModel = ModelInstance<typeof Person>;

async function findWithMovies(
  id: number,
): Promise<Loaded<PersonModel, 'directedMovies.reviews'> | undefined> {
  return Person.query().findById(id).withGraphFetched('directedMovies.reviews');
}

const found = await findWithMovies(1);
found?.directedMovies[0].reviews; // ModelRow<Review>[] | undefined
```

```ts [Object]
import { Loaded, ModelInstance } from 'objection';

type PersonModel = ModelInstance<typeof Person>;

async function findWithMovies(
  id: number,
): Promise<Loaded<PersonModel, 'directedMovies.reviews'> | undefined> {
  return Person.query().findById(id).withGraphFetched({
    directedMovies: { reviews: true },
  });
}

const found = await findWithMovies(1);
found?.directedMovies[0].reviews; // ModelRow<Review>[] | undefined
```

:::

Functions that need some relations can say so in their parameter types. Callers then have to load them:

::: code-group

```ts [String]
// A person with the movies they directed, the reviews of the movies, and
// their mentor.
type PersonWithCareer = Loaded<PersonModel, '[directedMovies.reviews, mentor]'>;

function reviewScores(person: PersonWithCareer): number[] {
  // No `?.` or `!` needed: the type says that the movies and the reviews were loaded.
  return person.directedMovies.flatMap((movie) => movie.reviews.map((review) => review.score));
}

const people = await Person.query().withGraphFetched('[directedMovies.reviews, mentor]');
people.map(reviewScores); // number[][]

const withMoviesOnly = await Person.query().withGraphFetched('directedMovies');
withMoviesOnly.map(reviewScores);
// Error: ... Property 'mentor' is missing in type 'Row<Person & ...> & { directedMovies: Row<Movie & ...>[]; }'
```

```ts [Object]
// A person with the movies they directed, the reviews of the movies, and
// their mentor.
type PersonWithCareer = Loaded<PersonModel, '[directedMovies.reviews, mentor]'>;

function reviewScores(person: PersonWithCareer): number[] {
  // No `?.` or `!` needed: the type says that the movies and the reviews were loaded.
  return person.directedMovies.flatMap((movie) => movie.reviews.map((review) => review.score));
}

const people = await Person.query().withGraphFetched({
  directedMovies: { reviews: true },
  mentor: true,
});
people.map(reviewScores); // number[][]

const withMoviesOnly = await Person.query().withGraphFetched({ directedMovies: true });
withMoviesOnly.map(reviewScores);
// Error: ... Property 'mentor' is missing in type 'Row<Person & ...> & { directedMovies: Row<Movie & ...>[]; }'
```

:::

### When all relations are optional again

The types can't see everything that loads relations. In these cases, the result has all of the model's relations as optional properties, as in objection 3:

- After modifiers that don't return the query builder, and after named modifiers. To keep a modifier's relations in the types, return the query builder from it: `(query) => query.withGraphFetched('directedMovies')`.
- With relation expressions that aren't known at compile time, like a `string` variable.
- After `insertGraph()`, `upsertGraph()` and `castTo(Model)`.
- On query builders whose type is written out explicitly: `const query: QueryBuilder<Person> = ...`.
- On models with `private` or `protected` members, and models that declare a relation as required (`directedMovies!: Movie[]`). Rows of these models couldn't be used where the model is expected otherwise.

Query builders change in place, but their types don't. A call like `query.withGraphFetched('directedMovies')` whose return value isn't used doesn't change the type of `query`. Chain the calls instead, or give `query` an explicit type. An explicit type is what you want when a relation is only loaded sometimes:

::: code-group

```ts [String]
// With the explicit type, the result has all relations as optional properties.
const query: QueryBuilder<PersonModel> = Person.query();

if (includeMovies) {
  query.withGraphFetched('directedMovies');
}

const people = await query;
people[0].directedMovies; // Movie[] | undefined

// Without it, `query` keeps the type of Person.query(), which loads nothing,
// and `people[0].directedMovies` is a compile error even when includeMovies is true.
```

```ts [Object]
// With the explicit type, the result has all relations as optional properties.
const query: QueryBuilder<PersonModel> = Person.query();

if (includeMovies) {
  query.withGraphFetched({ directedMovies: true });
}

const people = await query;
people[0].directedMovies; // Movie[] | undefined

// Without it, `query` keeps the type of Person.query(), which loads nothing,
// and `people[0].directedMovies` is a compile error even when includeMovies is true.
```

:::

## Relation expressions are checked

A type-level parser follows the runtime grammar of relation expressions, in string and object notation. `withGraphFetched()`, `withGraphJoined()`, `fetchGraph()`, `$fetchGraph()`, `modifyGraph()`, `allowGraph()` and `joinRelated()` (and its variants) reject unknown relations and syntax errors. The error shows the message as `'~error'`:

```ts
Person.query().withGraphFetched('directedMovie');
// Error: ... Type 'string' is not assignable to type '{ '~error': "Unknown relation \"directedMovie\""; }'

Person.query().withGraphFetched('[directedMovies, mentor.directedMovies.reviewz]');
// Error: ... '~error': "Unknown relation \"reviewz\" at \"mentor.directedMovies\""

Person.query().withGraphFetched('[directedMovies, mentor');
// Error: ... '~error': "Missing \"]\" in relation expression"

Person.query().withGraphFetched({ directedMovies: { reviewz: true } });
// Error: ... '~error': "Unknown relation \"reviewz\" at \"directedMovies\""
```

In object notation, the keys and values are checked too, like at runtime, where the same mistakes throw a `ValidationError`:

```ts
Person.query().withGraphFetched({ directedMovies: { $modfy: 'onlyRecent' } });
// Error: ... '~error': "Unknown key \"$modfy\" at \"directedMovies\". The keys of a node are $relation, $modify, $recursive and $allRecursive"

Person.query().withGraphFetched({ mentor: { $recursive: 'yes' } });
// Error: ... '~error': "$recursive at \"mentor\" must be true, false or a depth"

Person.query().withGraphFetched({ directedMovies: { reviews: 1 } });
// Error: ... '~error': "The value of \"directedMovies.reviews\" must be true, false or an object"
```

The functions of `$modify` get the query builder of the related model, without a type annotation, also under an alias. A function written for another model is an error:

```ts
await Person.query().withGraphFetched({
  directedMovies: {
    // query: QueryBuilder<Movie>
    $modify: (query) => query.orderBy('releaseYear', 'desc').limit(3),
    // query: QueryBuilder<Review>
    reviews: { $modify: (query) => query.where('score', '>=', 4) },
  },
  // An alias: query is the query builder of producedMovies, with its `credit`.
  films: { $relation: 'producedMovies', $modify: (query) => query.where('credit', 'producer') },
});
```

A function defined outside the expression, to name it or reuse it, takes the type of its parameter from an annotation. Its model is checked against the relation where it's used, so one for `QueryBuilder<Movie, Movie[] | Movie>` works too:

```ts
const latestFirst = (query: QueryBuilder<Movie>) => query.orderBy('releaseYear', 'desc');
const goodReviews = (query: QueryBuilder<Review>) => query.where('score', '>=', 7);

await Person.query().withGraphFetched({
  directedMovies: { $modify: latestFirst, reviews: { $modify: goodReviews } },
});

Person.query().withGraphFetched({ directedMovies: { $modify: goodReviews } });
// Error: ... '~error': "The $modify function of \"directedMovies\" takes the query builder of another model"
```

A relation whose value is `false` or `undefined` isn't loaded, so relations can be loaded on a condition. With a `boolean`, the loaded relation is optional in the result type:

```ts
const people = await Person.query().withGraphFetched({ directedMovies: { reviews: withReviews } });
// people[0].directedMovies[0].reviews: Review[] | undefined
```

The callback of `modifyGraph()` gets the query builder of the related model, including for aliases. You can still pass the model explicitly: `modifyGraph<Movie>(expr, modifier)`.

**Opt out:** pass the expression type for a single call, as in `withGraphFetched<string>(expression)`. Expressions typed as `string`, `object` or `RelationExpression<M>` aren't checked. Neither is anything after `castTo(Model)`. For relations that exist at runtime but not in the types, declare a property (`memberships?: Membership[]`) or use inferred `relationMappings`.

## Named modifiers are checked

The fork can know a model's modifiers when the static `modifiers` is an object without a type annotation, or a getter. In that case, modifier names are checked in `modify('name', ...args)`, in lists of modifiers, and in relation expressions (`'directedMovies(onlyRecent)'`, `$modify: 'onlyRecent'`). The arguments are typed by the modifier:

::: code-group

```ts [String]
class Person extends Model {
  static tableName = 'people';

  id!: number;
  name!: string;
  birthDate!: string | null;
  mentorId!: number | null;

  static relationMappings = defineRelations(() => ({
    mentees: {
      relation: Model.HasManyRelation,
      modelClass: Person,
      join: { from: 'people.id', to: 'people.mentorId' },
    },
  }));

  // No type annotation here, so the names and the parameters are known.
  static modifiers = {
    orderByBirthDate(query: QueryBuilder<Person>, direction: 'asc' | 'desc') {
      query.orderBy(Person.ref('birthDate'), direction);
    },
    // Modifiers in relation expressions are called without arguments.
    orderByName(query: QueryBuilder<Person>) {
      query.orderBy('name');
    },
  };
}

Person.query().modify('orderByBirthDate', 'desc');
Person.query().modify('orderByBirthDate', 'x'); // Error: 'x' isn't 'asc' | 'desc'
Person.query().modify('orderByBirthDat'); // Error: Unknown modifier "orderByBirthDat"
Person.query().withGraphFetched('mentees(orderByBirthDat)'); // Error

// The mentees are loaded, but the types can't see what a named modifier
// does, so each mentee has all of its relations as optional properties.
const people = await Person.query().withGraphFetched('mentees(orderByName)');
people[0].mentees; // Person[]
```

```ts [Object]
class Person extends Model {
  static tableName = 'people';

  id!: number;
  name!: string;
  birthDate!: string | null;
  mentorId!: number | null;

  static relationMappings = defineRelations(() => ({
    mentees: {
      relation: Model.HasManyRelation,
      modelClass: Person,
      join: { from: 'people.id', to: 'people.mentorId' },
    },
  }));

  // No type annotation here, so the names and the parameters are known.
  static modifiers = {
    orderByBirthDate(query: QueryBuilder<Person>, direction: 'asc' | 'desc') {
      query.orderBy(Person.ref('birthDate'), direction);
    },
    // Modifiers in relation expressions are called without arguments.
    orderByName(query: QueryBuilder<Person>) {
      query.orderBy('name');
    },
  };
}

Person.query().modify('orderByBirthDate', 'desc');
Person.query().modify('orderByBirthDate', 'x'); // Error: 'x' isn't 'asc' | 'desc'
Person.query().modify('orderByBirthDat'); // Error: Unknown modifier "orderByBirthDat"
Person.query().withGraphFetched({ mentees: { $modify: 'orderByBirthDat' } }); // Error

// The mentees are loaded, but the types can't see what a named modifier
// does, so each mentee has all of its relations as optional properties.
const people = await Person.query().withGraphFetched({
  mentees: { $modify: 'orderByName' },
});
people[0].mentees; // Person[]
```

:::

A modifier that returns its query and calls the model's own static methods, like `return query.select(Person.ref('name'))`, needs a return type, or TypeScript reports `'orderByName' implicitly has return type 'any'` (TS7023): the type of `Person` then depends on itself. Write `orderByName(query: QueryBuilder<Person>): QueryBuilder<Person>`, or don't return the query. Its name is checked either way.

**Opt out:** annotate the property, as in `static modifiers: Modifiers = { ... }`. Names added with `modifiers()`, or by a modifier the types can't see, aren't known, so names aren't checked after them.

Modifier _functions_ passed to `modify()` are always checked. Only the model type of their query builder parameter has to match, so `(query: QueryBuilder<Person>) => void` works on `findById()` and `patch()` queries too. The rest of `modify()`'s arguments are checked against the modifier's parameters. Modifiers typed for a subtype of the query's model are accepted.

## `Model.ref()` checks columns

`Model.ref()` only accepts:

- columns of the model, optionally qualified with a table or an alias (`'p.name'`)
- `'*'`
- fields of JSON columns (`'contact:email'`). The first key is checked when the column type has known keys.

Relations and methods aren't columns.

```ts
Person.ref('name'); // ReferenceBuilder<string>
Person.ref('nickname'); // Error: not a column
Person.ref('contact:fax'); // Error: unknown key of `contact`
Person.ref('contact:phone').castInt(); // ReferenceBuilder<number | null>
```

`ReferenceBuilder<T>` carries the type of the referenced value, and the casts change it. The [expression methods](./expressions.md) use it to check values: `Movie.ref('releaseYear').eq('2024')` is an error when `releaseYear` is a number.

`Model.ref()` adds the table name, so the columns stay unambiguous when the query joins other tables:

```ts
// `contact` is typed { email: string; phone: string } | null, so 'contact:email'
// is accepted and 'contact:fax' isn't.
await Person.query()
  .select('id', Person.ref('contact:email').castText().as('email'))
  .where(Person.ref('contact:email').castText(), 'ada@example.com')
  .orderBy(Person.ref('name'));
```

```sql
-- postgres
select "id", CAST("people"."contact"#>>'{email}' AS text) as "email"
from "people"
where CAST("people"."contact"#>>'{email}' AS text) = 'ada@example.com'
order by "people"."name" asc
```

**Opt out:** pass the expression as a type argument, as in `Person.ref<'legacy_column'>('legacy_column')`. Use `<string>` in generic code that works with any model class. Models that declare no columns accept any string.

## JSON field expressions in patches

`patch()`, `update()`, the `*AndFetch()` variants and `onConflict().merge()` accept field expression keys of JSON columns:

```ts
// Only changes `email`. The other keys of `contact` are kept.
await Person.query().patch({ 'contact:email': 'ada@example.com' });
// `awards` is a JSON array column: set its first item.
await Person.query().findById(1).patch({ 'awards:[0]': 'Best Director' });
await Person.query().patch({ 'name:a': 1 }); // Error: not a JSON column
await Person.query().insert({ 'contact:email': 'x' }); // Error: insert doesn't support them
```

## Typed `fn` and `ref`

`FunctionBuilder<T>` carries the result type of the function. The [expression methods](./expressions.md) use it to check the values a function is compared with. The [MySQL helpers](./mysql.md#fn-helpers-for-mysql-functions) also check their argument counts and keywords:

```ts
fn.dateFormat(Review.ref('createdAt'), '%Y-%m'); // FunctionBuilder<string | null>
fn.timestampDiff('day', Review.ref('createdAt'), fn.now()); // FunctionBuilder<number | null>
fn.timestampDiff('days', ref('a'), ref('b')); // Error: invalid unit
fn.rowNumber().as('rn'); // Error: window functions need over()
fn.coalesce(ref('a')).filter(ref('b')); // Error: filter() is only on aggregates

// TIMESTAMPDIFF() returns a number, so it can't be compared with a string.
fn.timestampDiff('day', Review.ref('createdAt'), fn.now()).gt(30);
fn.timestampDiff('day', Review.ref('createdAt'), fn.now()).gt('30'); // Error
```

`fn.case()` results are the union of their branches. Without `else()`, `null` is part of the union:

```ts
fn.case().when(Movie.ref('id').in(ids), 'featured').else('regular'); // FunctionBuilder<'featured' | 'regular'>
fn.case().when(Movie.ref('id').in(ids), 'featured'); // CaseBuilder<'featured'>, a FunctionBuilder<'featured' | null>
```

`select()` doesn't add selected expressions to the result type: `await Review.query().select(fn.dateFormat(...).as('month'))` is still `ModelRow<Review>[]`. Use [`castTo<T>()`](#runafter-and-castto-t-set-the-result-type) to type rows with computed columns.

## Custom query builders need one declaration

Custom query builders used to redeclare five `*QueryBuilderType` properties. Now they declare `'~rebind'` once, and they keep their type through every method, including `throwIfNotFound()`, `castTo()`, `castTo(ModelClass)` and `runAfter()`:

```ts
import {
  Model,
  QueryBuilder,
  QueryBuilderState,
  DefaultQueryBuilderState,
} from 'objection';

class MyQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  // Tells the types how to make a MyQueryBuilder for another model, result
  // or state, which methods like findById() and first() need.
  declare '~rebind': MyQueryBuilder<this['~M'], this['~R'], this['~S']>;

  active(): this {
    return this.whereNull('deletedAt');
  }

  softDelete() {
    // The model type isn't known in generic code, so pass the patch type.
    return this.patch<{ deletedAt: Date }>({ deletedAt: new Date() });
  }
}

class BaseModel extends Model {
  // `static QueryBuilder` is used at runtime, `QueryBuilderType` by the types.
  static QueryBuilder = MyQueryBuilder;
  declare QueryBuilderType: MyQueryBuilder<this>;
}

class Person extends BaseModel {
  static tableName = 'people';

  id!: number;
  name!: string;
  deletedAt!: Date | null;
}

// active() is still available after findById(), which changed the result kind.
const person = await Person.query().active().findById(1).active(); // ModelRow<Person> | undefined
// patch() resolves to the number of updated rows.
const numDeleted = await Person.query().where('id', 1).softDelete(); // number
```

- The type of the static `query()` comes from `static QueryBuilder`, since that's the class used at runtime. Before, a model that only declared `QueryBuilderType` type-checked custom methods that didn't exist.
- `first()`, `findById()` and the other result-kind changes resolve inside custom methods too, where `this` is generic.
- `patch()`, `update()` and `insert()` take an explicit type argument in generic code where the model type isn't known.

### Builder methods that load relations

Inside a builder method `this` is generic: the types don't know that the builder belongs to `Movie`, so they can't check relation names on their own. Give the model as a type argument, as `modifyGraph<RM>()` already took. To also say which relations the method loads, give the expression as a second type argument and use the `WithGraphQueryBuilder` type:

```ts
import { type ModelInstance, type WithGraphQueryBuilder } from 'objection';

type MovieModel = ModelInstance<typeof Movie>;
type PersonModel = ModelInstance<typeof Person>;

class MovieQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  declare '~rebind': MovieQueryBuilder<this['~M'], this['~R'], this['~S']>;

  // The model only: the query builder stays `this`.
  forBasic(): this {
    return this.withGraphFetched<MovieModel>('[director, producers]')
      .modifyGraph<PersonModel>('director', (director) => director.forBasic())
      .modifyGraph<PersonModel>('producers', (producers) => producers.forBasic());
  }

  // The model and the expression: the expression is checked against the
  // model, and the rows of `Movie.query().withDirector()` have `director`.
  withDirector(): WithGraphQueryBuilder<this, 'director'> {
    return this.withGraphFetched<MovieModel, 'director'>('director').modifyGraph<PersonModel>(
      'director',
      (director) => director.forBasic(),
    );
  }
}

const movies = await Movie.query().withDirector();
movies[0].director; // Person | null
```

In a builder method, `modifyGraph()` takes the related model as a type argument too, since the types can't look it up from a generic `this`. `withGraphJoined()` and `allowGraph()` take the same type arguments as `withGraphFetched()`. Since 5.24.0, the expression can also be an object in the call, like `withGraphFetched<MovieModel>({ director: { $modify: (director) => director.forBasic() } })`, and `joinRelated<MovieModel>('director')` and its variants take the model. Outside builder methods, where the model is known, call them without type arguments, and relation names are checked as before.

### A `runAfter()` that returns its input keeps `this`

A `runAfter()` callback that returns the rows it got, or a promise of them, keeps the type of the query builder, so a builder method can return it:

```ts
forList(): this {
  return this.select('id').runAfter(async (rows) => {
    await audit(rows);
    return rows;
  });
}
```

A callback that returns something else changes the result type, as before, and then the method can't return `this`.

### Builders in their own files

A builder in its own file usually imports its model, for `Movie.ref()`, while the model imports the builder. When the builder's file is loaded first, the model's class body runs before the builder's module has finished loading, and `static QueryBuilder = MovieQueryBuilder` is `undefined`. A getter is read only when a query is built, so it works in either order:

```ts
class Movie extends BaseModel {
  static get QueryBuilder() {
    return MovieQueryBuilder;
  }

  declare QueryBuilderType: MovieQueryBuilder<this>;
}
```

`Movie.query()` is typed as a `MovieQueryBuilder` with the getter too.

`select()` doesn't narrow the row type in builder methods either: a method that selects a few columns still returns rows typed with all of them, and the columns it didn't select are `undefined` at runtime. Use [`castTo<T>()`](#runafter-and-castto-t-set-the-result-type) to type rows with only some columns. In development, [`warnAboutUnloadedProperties`](../api/model/static-properties.md#static-warnaboutunloadedproperties) warns when code reads one that wasn't selected.

### A query builder class for each model

When many models have a class of their own, `tsc` compares each of them with the class it extends. Write `any` in the base classes, and it has less to compare:

```ts
abstract class BaseQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  abstract '~rebind': any;

  active(): this {
    return this.whereNull('deletedAt');
  }
}

abstract class BaseModel extends Model {
  abstract QueryBuilderType: any;
}

class ReviewQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends BaseQueryBuilder<M, R, S> {
  declare '~rebind': ReviewQueryBuilder<this['~M'], this['~R'], this['~S']>;

  good(): this {
    return this.where('score', '>=', 4);
  }
}

class Review extends BaseModel {
  static tableName = 'reviews';
  static QueryBuilder = ReviewQueryBuilder;
  declare QueryBuilderType: ReviewQueryBuilder<this>;

  id!: number;
  score!: number;
}

const review = await Review.query().active().good().first(); // ModelRow<Review> | undefined
```

The queries are typed as before. Each model then needs a class of its own: `abstract` makes TypeScript report a class that forgets its `'~rebind'` or `QueryBuilderType`, which would be `any`.

For a generated app of 100 models that each have a class, `tsc` needs this much memory on a GitHub runner:

| TypeScript | Base classes as [above](#custom-query-builders-need-one-declaration) | Base classes with `any` |
| ---------- | -----: | -----: |
| 7.0        | 3.1 GB | 1.8 GB |
| 7.1        | 0.6 GB | 0.3 GB |

## `runAfter()` and `castTo<T>()` set the result type

```ts
// string[]
const names = await Person.query().runAfter((people) =>
  people.map((it) => it.name),
);

// Row | undefined
const row = await Person.query().castTo<Row[]>().first();
```

A `runAfter()` callback that returns nothing makes the result `undefined`, which is what happens at runtime. The methods that change the result kind (`first()`, `throwIfNotFound()`, ...) start from the type that `castTo<T>()` set. Union result types like `Person[] | Person | number` are preserved.

`castTo<T>()` is how to type queries that select computed columns, like reports. It only changes the type: the rows are still `Movie` instances at runtime, with the selected columns as properties.

```ts
// postgres returns count(*) as a string (it's a bigint). SQLite and MySQL return a number.
type DirectorCount = { directorId: number | null; count: number | string };

// select "directorId", count(*) as "count" from "movies" group by "directorId" order by "count" desc
const counts = await Movie.query()
  .select('directorId')
  .count('* as count')
  .groupBy('directorId')
  .orderBy('count', 'desc')
  .castTo<DirectorCount[]>();

counts; // DirectorCount[], like [{ directorId: 1, count: 2 }, { directorId: 6, count: 1 }]

// first() after castTo() starts from DirectorCount[].
const busiest = await Movie.query()
  .select('directorId')
  .count('* as count')
  .groupBy('directorId')
  .orderBy('count', 'desc')
  .castTo<DirectorCount[]>()
  .first(); // DirectorCount | undefined
```

## `AnyQueryBuilder<M>`

`AnyQueryBuilder<M>` is a query builder for model `M` of any result kind. Use it for functions that take query builders:

```ts
import { AnyQueryBuilder } from 'objection';

// Works on Person.query(), findById(), patch(), ... queries.
export function byName(query: AnyQueryBuilder<Person>, name: string) {
  query.where('name', name);
}

await Person.query().findById(1).modify(byName, 'Ada Brook');
await Person.query().modify(byName, 1); // Error: name must be a string

// Generic over the query builder, so the caller gets its own type back.
function paginate<QB extends AnyQueryBuilder>(query: QB, page: number): QB {
  return query.limit(10).offset(page * 10);
}

// select "people".* from "people" order by "id" asc limit 10 offset 20
const third = await paginate(Person.query().orderBy('id'), 2); // ModelRow<Person>[]
```

## `ModelProps` and `ModelRelations` recognize more relation types

`ModelProps<M>` and `ModelRelations<M>` now count these properties as relations:

- properties typed `Model | null`
- properties typed as a union of a model and an array of models, like `movie?: Movie | Movie[]`

They also skip `QueryBuilderType` and the `~` keys.

## Join callbacks are typed as `JoinBuilder`

Join callbacks get objection's `JoinBuilder` instead of knex's `JoinClause`, so `ref()`, `Model.ref()` and expressions can be used for every column. See [Joins and model classes](./joins.md).

## Abstract base model classes

The static methods of a model class, like `query()`, `relatedQuery()`, `fromJson()` and `fetchGraph()`, also work on an abstract base class and in its static methods:

```ts
abstract class BaseModel extends Model {
  createdAt?: string;

  static latest() {
    return this.query().orderBy('createdAt', 'desc').first();
  }
}
```

## Model classes as mixin bases

Model classes can be the base class of mixins, and plugins written as mixins keep the model's types and its queries:

```ts
type Constructor<T> = new (...args: any[]) => T;

function TimeStamps() {
  return function <T extends Constructor<Model>>(Base: T) {
    return class extends Base {
      createdAt?: Date;

      $beforeInsert() {
        this.createdAt = new Date();
      }
    };
  };
}

class Person extends TimeStamps()(Model) {
  static tableName = 'people';

  name!: string;
}

// Person.query() is still a query builder of Person.
const row = await Person.query().where('name', 'Ada Brook').first();
row?.name; // string | undefined
row?.createdAt; // Date | undefined (the column added by the mixin)
```

Set custom query builders in a shared base class rather than in a mixin. TypeScript intersects a mixin's query builder with the base class's query builder, and it can't type-check that intersection efficiently. See the [plugins recipe](../recipes/plugins.md).

## How long the type check takes

The types do more than those of objection.js 3.1.5, and before 5.24.0 `tsc` needed much more time and memory for them. The check of a generated app with 200 models and 400 services, which use 20 kinds of queries, on a GitHub runner:

| TypeScript | 5.23.0        | 5.24.0        | objection.js 3.1.5 |
| ---------- | ------------: | ------------: | -----------------: |
| 5.4        | 8.3 s, 1.7 GB | 3.9 s, 0.8 GB |      2.7 s, 0.6 GB |
| 5.9        | 8.1 s, 1.7 GB | 4.2 s, 0.9 GB |      2.8 s, 0.7 GB |
| 6.0        | 8.4 s, 1.7 GB | 4.3 s, 0.9 GB |      2.8 s, 0.6 GB |
| 7.0        | 8.0 s, 3.5 GB | 2.2 s, 1.0 GB |      1.7 s, 0.8 GB |
| 7.1        | 1.8 s, 0.5 GB | 0.7 s, 0.3 GB |      0.7 s, 0.3 GB |

The same app when all models use a [custom query builder class](#custom-query-builders-need-one-declaration) of a base model:

| TypeScript | 5.23.0        | 5.24.0        | objection.js 3.1.5 |
| ---------- | ------------: | ------------: | -----------------: |
| 5.4        | 8.9 s, 2.1 GB | 5.6 s, 1.4 GB |      4.9 s, 0.8 GB |
| 5.9        | 8.7 s, 2.1 GB | 5.7 s, 1.4 GB |      5.1 s, 1.0 GB |
| 6.0        | 9.1 s, 2.1 GB | 5.7 s, 1.4 GB |      5.1 s, 0.9 GB |
| 7.0        | 9.1 s, 4.3 GB | 3.9 s, 2.1 GB |      3.6 s, 1.4 GB |
| 7.1        | 1.7 s, 0.6 GB | 0.8 s, 0.3 GB |      1.4 s, 0.5 GB |

If the type check of an app is slow, update TypeScript first: 7.1 needs a third of the time and memory of 7.0, or less.

The types work with TypeScript 5.4 and newer. Older versions don't have `NoInfer`, which the types use.

TypeScript also accepts a query of a model as a query of its base class since then, like it accepts a `Dog[]` as an `Animal[]`:

```ts
class Animal extends Model {
  name!: string;
}

class Dog extends Animal {
  breed!: string;
}

function animalsByName(query: QueryBuilder<Animal>, name: string) {
  return query.where('name', name);
}

const dogs = await animalsByName(Dog.query(), 'Rex'); // Animal[]
```
