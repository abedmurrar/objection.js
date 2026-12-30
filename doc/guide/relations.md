# Relations

We already went through how to create relationships (aka. relations, associations) in the [models](/guide/models.html) section's examples but here's a list of all the available relation types in a nicely searchable place. See [this](/api/types/#type-relationmapping) API doc section for full documentation of the relation mapping parameters.

Relationships are a very basic concept in relational databases and if you aren't familiar with it, you should spend some time googling it first. Basically there are three ways to create a relationship between two tables `A` and `B`:

1. Table `A` has a column that holds table `B`'s id. This relationship is called a `BelongsToOneRelation` in objection.
   We can say that `A` belongs to one `B`.

2. Table `B` has a column that holds table `A`'s id. This relationship is called a `HasManyRelation` in objection.
   We can say that `A` has many `B`'s.

3. Table `C` has columns for both `A` and `B` tables' identifiers. This relationship is called `ManyToManyRelation` in objection.
   Each row in `C` joins one `A` with one `B`. Therefore an `A` row can be related to multiple `B` rows and a `B` row can be related to
   multiple `A` rows through table `C`.

While relations are usually created between the primary key of one table and a foreign key reference of another table, objection has no such limitations. You can create relationship using any two columns (or any sets of columns). You can even create relation using values nested deep inside json columns.

Objection checks that the tables in `join` belong to the two models, but not that their columns exist. When the owner models of a fetch don't have the join property, because the mapping misspells the column or the models were fetched without it, nothing is fetched for them, and a warning is logged once. The same goes for related rows that don't have theirs, like rows with `ownerId` when the mapping says `pets.owner_id`.

Keys that are text can be written differently and still be equal to the database. The default collations of MySQL and MariaDB ignore the case and accents, so a movie with the `countryCode` `us` has the country `US`, also with a foreign key. Every way to load a relation follows the database here. `withGraphFetched()` asks it with one more query when it finds two such keys. The same goes for a key with a date that a model has as a text, like one that was just inserted with `day: '2026-01-02'`: the drivers return the dates of the related rows as `Date`s. It also works the other way round, for a model with a `Date` when the driver returns texts, as with `dateStrings` of MySQL and MariaDB.

If you've used other ORMs you may notice that objection's [relationMappings](/api/model/static-properties.html#static-relationmappings) are pretty verbose. There are couple of reasons for that:

1. For a new user, this style underlines what is happening, and which columns and tables are involved.

2. You only need to define relations once. Writing a couple of lines more for clarity shouldn't impact your productivity.

## Examples

Vocabulary for the relation descriptions:

- source model: The model for which you are writing the `relationMapping` for.
- related model: The model at the other end of the relation.

The examples are relations of [the example schema](/guide/example-schema).

`BelongsToOneRelation`: Use this relation when the source model has the foreign key

```js
class Movie extends Model {
  static tableName = 'movies';

  static relationMappings = {
    director: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: {
        from: 'movies.directorId',
        to: 'people.id',
      },
    },
  };
}
```

`HasManyRelation`: Use this relation when the related model has the foreign key

```js
class Person extends Model {
  static tableName = 'people';

  static relationMappings = {
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: {
        from: 'people.id',
        to: 'movies.directorId',
      },
    },
  };
}
```

`HasOneRelation`: Just like `HasManyRelation` but for one related row

```js
class Movie extends Model {
  static tableName = 'movies';

  static relationMappings = {
    poster: {
      relation: Model.HasOneRelation,
      modelClass: Poster,
      join: {
        from: 'movies.id',
        to: 'posters.movieId',
      },
    },
  };
}
```

`ManyToManyRelation`: Use this relation when the model is related to a list of other models through a join table

```js
class Movie extends Model {
  static tableName = 'movies';

  static relationMappings = {
    actors: {
      relation: Model.ManyToManyRelation,
      modelClass: Person,
      join: {
        from: 'movies.id',
        through: {
          // movie_actors is the join table.
          from: 'movie_actors.movieId',
          to: 'movie_actors.personId',
          // Columns of the join table that are read and written
          // as properties of the related people.
          extra: ['characterName', 'billingOrder'],
        },
        to: 'people.id',
      },
    },
  };
}
```

`HasOneThroughRelation`: Use this relation when the model is related to a single model through a join table

```js
class Person extends Model {
  static tableName = 'people';

  static relationMappings = {
    agency: {
      relation: Model.HasOneThroughRelation,
      modelClass: Agency,
      join: {
        from: 'people.id',
        through: {
          // representations is the join table.
          from: 'representations.personId',
          to: 'representations.agencyId',
        },
        to: 'agencies.id',
      },
    },
  };
}
```

## TypeScript

The types of the relations are inferred from `relationMappings`. You don't need to declare the relation properties in the model:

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
    actedIn: {
      relation: Model.ManyToManyRelation,
      modelClass: () => Movie,
      join: {
        from: 'people.id',
        through: {
          modelClass: MovieActor,
          from: 'movie_actors.personId',
          to: 'movie_actors.movieId',
          extra: ['characterName'],
        },
        to: 'movies.id',
      },
    },
  }));
}

const person = Person.fromJson({ name: 'Ada Brook' });

person.directedMovies; // Movie[] | undefined
person.mentor; // Person | null | undefined
person.actedIn; // (Movie & { characterName: MovieActor['characterName'] })[] | undefined

await Person.relatedQuery('directedMovies').for(1); // ModelRow<Movie>[]
```

- To-many relations (`HasManyRelation`, `ManyToManyRelation`) are arrays. To-one relations (`BelongsToOneRelation`, `HasOneRelation`, `HasOneThroughRelation`) are `Model | null`, because objection sets them to `null` when there is no related model.
- `modelClass` can be a class or a function that returns one. Module paths (strings) and untyped values (like the result of `require()`) can't be inferred, so those relations are typed as `Model`.
- `defineRelations` is optional, it returns the mappings as is. Without it the names of `extra` columns are inferred as `string[]` and the extra columns are left out of the types. The types of the extra columns come from `through.modelClass`, or are `unknown` without one.
- Relation properties that are declared in the class are used as is.

The relation properties are added to the models objection creates (the results of queries, `fromJson()`, ...). To get them for `new Person()` too, or in a type annotation, use `ModelInstance`, the instance type with the inferred relations:

```ts
import { ModelInstance } from 'objection';

type PersonModel = ModelInstance<typeof Person>;

const person: PersonModel = new Person();
person.directedMovies; // Movie[] | undefined
```

There's also a shortcut that adds the relations to the class itself, so they're there for `new Person()` and for `this` in the model's methods:

```ts
interface Person extends RelationsOf<typeof Person> {}
interface Movie extends RelationsOf<typeof Movie> {}
```

It works when a relation leads back to the model, like `mentor` above, which refers to `Person` itself, and `directedMovies`, which leads to `Movie`, whose director is a `Person`. Before 4.4.10, TypeScript reported a circularity error for models like these. See [TypeScript](/fork/typescript) for more.

### Loaded relations

Query results only have the relations the query loaded. A result is a `ModelRow<Person>`: the model without its relation properties. `withGraphFetched()`, `withGraphJoined()` and `fetchGraph()` add the relations they load:

::: code-group

```ts [String]
const person = await Person.query().findById(1).throwIfNotFound();
person.directedMovies; // Error: the query didn't load `directedMovies`

const director = await Person.query()
  .withGraphFetched('[directedMovies.director, mentor]')
  .findById(1)
  .throwIfNotFound();

director.directedMovies[0].director; // ModelRow<Person> | null
director.mentor; // ModelRow<Person> | null
director.actedIn; // Error: not loaded
```

```ts [Object]
const person = await Person.query().findById(1).throwIfNotFound();
person.directedMovies; // Error: the query didn't load `directedMovies`

const director = await Person.query()
  .withGraphFetched({ directedMovies: { director: true }, mentor: true })
  .findById(1)
  .throwIfNotFound();

director.directedMovies[0].director; // ModelRow<Person> | null
director.mentor; // ModelRow<Person> | null
director.actedIn; // Error: not loaded
```

:::

Relation expressions are checked, in string and in object notation: `withGraphFetched('directedMovies.directr')` is an error `Unknown relation "directr" at "directedMovies"`. Use `Loaded<Person, '[directedMovies, mentor]'>` to annotate the type of a result.

To-one relations are `| null` when the relation is typed with `| null`, like the inferred ones. Relations declared as `mentor?: Person` are `| undefined` instead, so that the rows can still be used where `Person` is expected, but objection sets them to `null`.

The types can't see everything that loads relations. In these cases the result has all relations of the model as optional properties, like in objection 3:

- Modifiers that don't return the query builder, and modifiers given by name. Return the query builder from a modifier to keep its relations in the types: `(query) => query.withGraphFetched('actors')`.
- Relation expressions that aren't known at compile time, like a `string` variable.
- `insertGraph()`, `upsertGraph()` and `castTo(Model)`.
- Query builders whose type is written explicitly, like `const query: QueryBuilder<Person> = ...`.

Query builders change in place, but their types don't. Calls like `query.withGraphFetched('actors')` that don't use the returned query builder aren't in the type of `query`. Give `query` an explicit type, or chain the calls.

Models whose rows couldn't be used where the model is expected keep their relations as optional properties: models with `private` or `protected` members, and models that declare a relation as required (`directedMovies!: Movie[]`).

## Require loops (non ECMAScript modules only)

Require loops (circular dependencies, circular requires) are a very common problem when defining relations. Whenever a module `A` imports module `B` that immediately (synchronously) imports module `A`, you create a require loop that node.js or objection cannot solve automatically. A require loop usually leads to the other imported value to be an empty object which causes all kinds of problems. Objection attempts to detect these situations and mention the words `require loop` in the thrown error. Objection offers multiple solutions to this problem. See the circular dependency solutions examples in this section. In addition to objection's solutions, you can always organize your code so that such loops are not created.

If you are using [ECMAScript modules](https://nodejs.org/api/esm.html), circular imports are not a problem. You can just do:

```js
import Movie from './Movie.js';

class Person extends Model {
  static get tableName() {
    return 'people';
  }

  static get relationMappings() {
    return {
      directedMovies: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: {
          from: 'people.id',
          to: 'movies.directorId',
        },
      },
    };
  }
}
```

However if you are not using ECMAScript modules, solutions to require loops are:

```js
class Person extends Model {
  static get tableName() {
    return 'people';
  }

  static get relationMappings() {
    // Solution 1:
    //
    // relationMappings getter is accessed lazily when you execute
    // your first query that needs it. Therefore if you `require`
    // your models inside the getter, you don't end up with a require loop.
    // Note that only one end of the relation needs to be required like
    // this, not both. `relationMappings` can also be a method or
    // a thunk if you prefer those instead of getters.
    const Movie = require('./Movie');

    return {
      directedMovies: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: {
          from: 'people.id',
          to: 'movies.directorId',
        },
      },

      actedIn: {
        relation: Model.ManyToManyRelation,
        // Solution 2:
        //
        // Absolute file path to a module that exports the model class.
        // This is similar to solution 1, but objection calls `require`
        // under the hood. The downside here is that you need to give
        // an absolute file path because of the way `require` works.
        modelClass: path.join(__dirname, 'Movie'),
        join: {
          from: 'people.id',
          through: {
            // movie_actors is the join table.
            from: 'movie_actors.personId',
            to: 'movie_actors.movieId',
          },
          to: 'movies.id',
        },
      },

      producedMovies: {
        relation: Model.ManyToManyRelation,
        // Solution 3:
        //
        // Use only a module name and define a `modelPaths` property
        // for your model (or a superclass of your model). Search for
        // `modelPaths` from the docs for more info.
        modelClass: 'Movie',
        join: {
          from: 'people.id',
          through: {
            from: 'movie_producers.personId',
            to: 'movie_producers.movieId',
          },
          to: 'movies.id',
        },
      },
    };
  }
}
```
