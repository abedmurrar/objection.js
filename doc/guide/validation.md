# Validation

[JSON schema](https://json-schema.org/) validation can be enabled by setting the [jsonSchema](/api/model/static-properties.html#static-jsonschema) property of a model class. The validation is ran each time a [Model](/api/model/) instance is created.

You rarely need to call [\$validate](/api/model/instance-methods.html#validate) method explicitly, but you can do it when needed. If validation fails a [ValidationError](/api/types/#class-validationerror) will be thrown. Since we use Promises, this usually means that a promise will be rejected with an instance of [ValidationError](/api/types/#class-validationerror).

See [the recipe book](/recipes/custom-validation.html) for instructions if you want to use some other validation library, like [Zod](/recipes/custom-validation.html#zod).

## Examples

All these will trigger the validation:

```js
Movie.fromJson({ title: 'Paper Moons', releaseYear: 2021 });
await Movie.query().insert({ title: 'Paper Moons', releaseYear: 2021 });
await Movie.query()
  .update({ title: 'Paper Moons', releaseYear: 2021 })
  .where('id', 3);

// Patch operation ignores the `required` property of the schema
// and only validates the given properties. This allows a subset
// of model's properties to be updated.
await Movie.query()
  .patch({ runtimeMinutes: 90 })
  .where('runtimeMinutes', '<', 90);

await Movie.query().insertGraph({
  title: 'Silver Coast',
  reviews: [
    {
      score: 8
    }
  ]
});

await Movie.query().upsertGraph({
  id: 1,
  reviews: [
    {
      score: 9
    }
  ]
});
```

Validation errors provide detailed error message:

```js
try {
  await Person.query().insert({ birthDate: '1990-04-12' });
} catch (err) {
  console.log(err instanceof objection.ValidationError); // --> true
  console.log(err.data); // --> {name: [{message: "must have required property 'name'", ...}]}
}
```

Error parameters returned by [ValidationError](/api/types/#class-validationerror) could be used to provide custom error messages:

```js
try {
  await Person.query().insert({ birthDate: '1990-04-12' });
} catch (err) {
  let nameErrors = err.data.name;

  for (let i = 0; i < nameErrors.length; ++i) {
    let nameError = nameErrors[i];

    if (nameError.keyword === 'required') {
      console.log('This field is required!');
    } else if (nameError.keyword === 'minLength') {
      console.log('Must be longer than ' + nameError.params.limit);
    } else {
      console.log(nameError.message); // Fallback to default error message
    }
  }
}
```

## Validation in graph writes

[insertGraph](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) validate each model in the graph with the relations it has in the graph, like [insert](/api/query-builder/mutate-methods.html#insert) and [patch](/api/query-builder/mutate-methods.html#patch) validate their input. So a schema rule or a [\$beforeValidate](/api/model/instance-methods.html#beforevalidate) check on a relation property works the same in both:

| `Movie` has                          | `insert()`, `insertGraph()`, `upsertGraph()`                |
| ------------------------------------ | ----------------------------------------------------------- |
| `required: ['actors']`               | passes when `actors` is given                               |
| `properties.actors: { minItems: 2 }` | checked                                                     |
| `$beforeValidate(schema, json)`      | `json.actors` is the array of actors                        |

In a graph write, `json.actors` holds the related models of the graph themselves, not copies, and each of them is also validated with its own model's schema.

If a validator replaces a relation property in the json, the model keeps its own related models, which the graph is built from.

Before 5.0, graph writes validated each model without its relation properties, so `required: ['actors']` always failed there and `minItems` was never checked. See [Migration from 4.x to 5.0](/release-notes/migration.html#migration-from-4-x-to-5-0).

### `upsertGraph()` with `update: true`

By default `upsertGraph()` patches the rows it changes, and a patch only validates the properties it's given. With the [`update`](/api/types/#type-upsertgraphoptions) option it updates them instead, and validates each changed row like [update](/api/query-builder/mutate-methods.html#update) does:

- A changed node must give every `required` property.
- A schema `default` fills in a property that a changed node leaves out, and the update writes it over the value in the database.
- A node that doesn't differ from the database isn't updated, so it isn't validated either.

```js
class Studio extends Model {
  static tableName = 'studios';

  static jsonSchema = {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string' },
      country: { type: 'string', default: 'USA' },
    },
  };
}

// In the database: { id: 1, name: 'North Pictures', country: 'Canada' }

await Studio.query().upsertGraph({ id: 1, name: 'North Pictures Ltd' }, { update: true });
// The row is now { id: 1, name: 'North Pictures Ltd', country: 'USA' }: the default
// replaced 'Canada'. Without `update: true`, the patch would keep 'Canada'.

await Studio.query().upsertGraph({ id: 1, name: 'North Pictures Ltd' }, { update: true });
// Nothing differs from the database, so nothing is updated or validated.
```
