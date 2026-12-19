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

Objection checks that the tables in `join` belong to the two models, but not that their columns exist. When the owner models of a fetch don't have the join property, because the mapping misspells the column or the models were fetched without it, nothing is fetched for them, and a warning is logged once.

If you've used other ORMs you may notice that objection's [relationMappings](/api/model/static-properties.html#static-relationmappings) are pretty verbose. There are couple of reasons for that:

1. For a new user, this style underlines what is happening, and which columns and tables are involved.

2. You only need to define relations once. Writing a couple of lines more for clarity shouldn't impact your productivity.

## Examples

Vocabulary for the relation descriptions:

- source model: The model for which you are writing the `relationMapping` for.
- related model: The model at the other end of the relation.

`BelongsToOneRelation`: Use this relation when the source model has the foreign key

```js
class Animal extends Model {
  static tableName = 'animals';

  static relationMappings = {
    owner: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: {
        from: 'animals.ownerId',
        to: 'persons.id',
      },
    },
  };
}
```

`HasManyRelation`: Use this relation when the related model has the foreign key

```js
class Person extends Model {
  static tableName = 'persons';

  static relationMappings = {
    animals: {
      relation: Model.HasManyRelation,
      modelClass: Animal,
      join: {
        from: 'persons.id',
        to: 'animals.ownerId',
      },
    },
  };
}
```

`HasOneRelation`: Just like `HasManyRelation` but for one related row

```js
class Person extends Model {
  static tableName = 'persons';

  static relationMappings = {
    animal: {
      relation: Model.HasOneRelation,
      modelClass: Animal,
      join: {
        from: 'persons.id',
        to: 'animals.ownerId',
      },
    },
  };
}
```

`ManyToManyRelation`: Use this relation when the model is related to a list of other models through a join table

```js
class Person extends Model {
  static tableName = 'persons';

  static relationMappings = {
    movies: {
      relation: Model.ManyToManyRelation,
      modelClass: Movie,
      join: {
        from: 'persons.id',
        through: {
          // persons_movies is the join table.
          from: 'persons_movies.personId',
          to: 'persons_movies.movieId',
        },
        to: 'movies.id',
      },
    },
  };
}
```

`HasOneThroughRelation`: Use this relation when the model is related to a single model through a join table

```js
class Person extends Model {
  static tableName = 'persons';

  static relationMappings = {
    movie: {
      relation: Model.HasOneThroughRelation,
      modelClass: Movie,
      join: {
        from: 'persons.id',
        through: {
          // persons_movies is the join table.
          from: 'persons_movies.personId',
          to: 'persons_movies.movieId',
        },
        to: 'movies.id',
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
  static tableName = 'persons';

  id!: number;
  firstName!: string;

  // Don't annotate the type (like `: RelationMappingsThunk`): that throws away
  // the information the types are inferred from.
  static relationMappings = defineRelations(() => ({
    pets: {
      relation: Model.HasManyRelation,
      modelClass: Animal,
      join: { from: 'persons.id', to: 'animals.ownerId' },
    },
    mom: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'persons.momId', to: 'persons.id' },
    },
    movies: {
      relation: Model.ManyToManyRelation,
      modelClass: () => Movie,
      join: {
        from: 'persons.id',
        through: {
          modelClass: PersonMovie,
          from: 'persons_movies.personId',
          to: 'persons_movies.movieId',
          extra: ['role'],
        },
        to: 'movies.id',
      },
    },
  }));
}

const person = Person.fromJson({ firstName: 'Jennifer' });

person.pets; // Animal[] | undefined
person.mom; // Person | null | undefined
person.movies; // (Movie & { role: PersonMovie['role'] })[] | undefined

await Person.relatedQuery('pets').for(1); // ModelRow<Animal>[]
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
person.pets; // Animal[] | undefined
```

There's also a shortcut that adds the relations to the class itself, so they're there for `new Person()` and for `this` in the model's methods:

```ts
interface Person extends RelationsOf<typeof Person> {}
interface Animal extends RelationsOf<typeof Animal> {}
```

It works when a relation leads back to the model, like `mom` above, which refers to `Person` itself, and `pets`, which leads to `Animal`, whose owner is a `Person`. Before 4.4.10, TypeScript reported a circularity error for models like these. See [TypeScript](/fork/typescript) for more.

### Loaded relations

Query results only have the relations the query loaded. A result is a `ModelRow<Person>`: the model without its relation properties. `withGraphFetched()`, `withGraphJoined()` and `fetchGraph()` add the relations they load:

```ts
const person = await Person.query().findById(1).throwIfNotFound();
person.pets; // Error: the query didn't load `pets`

const withPets = await Person.query()
  .withGraphFetched('[pets.owner, mom]')
  .findById(1)
  .throwIfNotFound();

withPets.pets[0].owner; // ModelRow<Person> | null
withPets.mom; // ModelRow<Person> | null
withPets.movies; // Error: not loaded
```

Relation expressions are checked, in string and in object notation: `withGraphFetched('pets.ownr')` is an error `Unknown relation "ownr" at "pets"`. Use `Loaded<Person, '[pets, mom]'>` to annotate the type of a result.

To-one relations are `| null` when the relation is typed with `| null`, like the inferred ones. Relations declared as `mom?: Person` are `| undefined` instead, so that the rows can still be used where `Person` is expected, but objection sets them to `null`.

The types can't see everything that loads relations. In these cases the result has all relations of the model as optional properties, like in objection 3:

- Modifiers that don't return the query builder, and modifiers given by name. Return the query builder from a modifier to keep its relations in the types: `(query) => query.withGraphFetched('pets')`.
- Relation expressions that aren't known at compile time, like a `string` variable.
- `insertGraph()`, `upsertGraph()` and `castTo(Model)`.
- Query builders whose type is written explicitly, like `const query: QueryBuilder<Person> = ...`.

Query builders change in place, but their types don't. Calls like `query.withGraphFetched('pets')` that don't use the returned query builder aren't in the type of `query`. Give `query` an explicit type, or chain the calls.

Models whose rows couldn't be used where the model is expected keep their relations as optional properties: models with `private` or `protected` members, and models that declare a relation as required (`pets!: Animal[]`).

## Require loops (non ECMAScript modules only)

Require loops (circular dependencies, circular requires) are a very common problem when defining relations. Whenever a module `A` imports module `B` that immediately (synchronously) imports module `A`, you create a require loop that node.js or objection cannot solve automatically. A require loop usually leads to the other imported value to be an empty object which causes all kinds of problems. Objection attempts to detect these situations and mention the words `require loop` in the thrown error. Objection offers multiple solutions to this problem. See the circular dependency solutions examples in this section. In addition to objection's solutions, you can always organize your code so that such loops are not created.

If you are using [ECMAScript modules](https://nodejs.org/api/esm.html), circular imports are not a problem. You can just do:

```js
import Animal from './Animal.js';

class Person extends Model {
  static get tableName() {
    return 'persons';
  }

  static get relationMappings() {
    return {
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Animal,
        join: {
          from: 'persons.id',
          to: 'animals.ownerId',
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
    return 'persons';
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
    const Animal = require('./Animal');

    return {
      pets: {
        relation: Model.HasManyRelation,
        modelClass: Animal,
        join: {
          from: 'persons.id',
          to: 'animals.ownerId',
        },
      },

      movies: {
        relation: Model.ManyToManyRelation,
        // Solution 2:
        //
        // Absolute file path to a module that exports the model class.
        // This is similar to solution 1, but objection calls `require`
        // under the hood. The downside here is that you need to give
        // an absolute file path because of the way `require` works.
        modelClass: path.join(__dirname, 'Movie'),
        join: {
          from: 'persons.id',
          through: {
            // persons_movies is the join table.
            from: 'persons_movies.personId',
            to: 'persons_movies.movieId',
          },
          to: 'movies.id',
        },
      },

      movies: {
        relation: Model.ManyToManyRelation,
        // Solution 3:
        //
        // Use only a module name and define a `modelPaths` property
        // for your model (or a superclass of your model). Search for
        // `modelPaths` from the docs for more info.
        modelClass: 'Movie',
        join: {
          from: 'persons.id',
          through: {
            from: 'persons_movies.personId',
            to: 'persons_movies.movieId',
          },
          to: 'movies.id',
        },
      },
    };
  }
}
```
