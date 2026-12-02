# Validation

[JSON schema](https://json-schema.org/) validation can be enabled by setting the [jsonSchema](/api/model/static-properties.html#static-jsonschema) property of a model class. The validation is ran each time a [Model](/api/model/) instance is created.

You rarely need to call [\$validate](/api/model/instance-methods.html#validate) method explicitly, but you can do it when needed. If validation fails a [ValidationError](/api/types/#class-validationerror) will be thrown. Since we use Promises, this usually means that a promise will be rejected with an instance of [ValidationError](/api/types/#class-validationerror).

See [the recipe book](/recipes/custom-validation.html) for instructions if you want to use some other validation library.

## Examples

All these will trigger the validation:

```js
Person.fromJson({ firstName: 'jennifer', lastName: 'Lawrence' });
await Person.query().insert({ firstName: 'jennifer', lastName: 'Lawrence' });
await Person.query()
  .update({ firstName: 'jennifer', lastName: 'Lawrence' })
  .where('id', 10);

// Patch operation ignores the `required` property of the schema
// and only validates the given properties. This allows a subset
// of model's properties to be updated.
await Person.query()
  .patch({ age: 24 })
  .where('age', '<', 24);

await Person.query().insertGraph({
  firstName: 'Jennifer',
  pets: [
    {
      name: 'Fluffy'
    }
  ]
});

await Person.query().upsertGraph({
  id: 1,
  pets: [
    {
      name: 'Fluffy II'
    }
  ]
});
```

Validation errors provide detailed error message:

```js
try {
  await Person.query().insert({ firstName: 'jennifer' });
} catch (err) {
  console.log(err instanceof objection.ValidationError); // --> true
  console.log(err.data); // --> {lastName: [{message: "must have required property 'lastName'", ...}]}
}
```

Error parameters returned by [ValidationError](/api/types/#class-validationerror) could be used to provide custom error messages:

```js
try {
  await Person.query().insert({ firstName: 'jennifer' });
} catch (err) {
  let lastNameErrors = err.data.lastName;

  for (let i = 0; i < lastNameErrors.length; ++i) {
    let lastNameError = lastNameErrors[i];

    if (lastNameError.keyword === 'required') {
      console.log('This field is required!');
    } else if (lastNameError.keyword === 'minLength') {
      console.log('Must be longer than ' + lastNameError.params.limit);
    } else {
      console.log(lastNameError.message); // Fallback to default error message
    }
  }
}
```

## Validation in graph writes

[insertGraph](/api/query-builder/mutate-methods.html#insertgraph) and [upsertGraph](/api/query-builder/mutate-methods.html#upsertgraph) validate each model in the graph on its own, without its relation properties. [insert](/api/query-builder/mutate-methods.html#insert) and [patch](/api/query-builder/mutate-methods.html#patch) validate the input with the relation properties in it. So a schema rule or a [\$beforeValidate](/api/model/instance-methods.html#beforevalidate) check on a relation property gives different results:

| `Person` has                       | `insert()`, `patch()`              | `insertGraph()`, `upsertGraph()`                                                                |
| ---------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| `required: ['pets']`               | passes when `pets` is given        | fails, `pets` is never there (patches in `upsertGraph()` skip `required` and pass)              |
| `properties.pets: { minItems: 2 }` | checked                            | not checked                                                                                     |
| `$beforeValidate(schema, json)`    | `json.pets` is the input array     | `json.pets` is `undefined`                                                                      |

Put rules about the related rows in the related model's schema: graph writes check it for every row they insert or update. A rule about how many related rows there are can't be checked by the validator in a graph write: check it before the query, or in a [transaction](/guide/transactions.html) after it.

This is how objection.js has always worked. It will change in 5.0, so that graph writes validate with the relations like `insert()` does.

### `upsertGraph()` with `update: true`

By default `upsertGraph()` patches the rows it changes, and a patch only validates the properties it's given. With the [`update`](/api/types/#type-upsertgraphoptions) option it updates them instead, and validates each changed row like [update](/api/query-builder/mutate-methods.html#update) does:

- A changed node must give every `required` property.
- A schema `default` fills in a property that a changed node leaves out, and the update writes it over the value in the database.
- A node that doesn't differ from the database isn't updated, so it isn't validated either.

```js
class Person extends Model {
  static jsonSchema = {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string' },
      status: { type: 'string', default: 'new' },
    },
  };
}

// In the database: { id: 1, name: 'Jennifer', status: 'active' }

await Person.query().upsertGraph({ id: 1, name: 'Jen' }, { update: true });
// The row is now { id: 1, name: 'Jen', status: 'new' }: the default replaced
// 'active'. Without `update: true`, the patch would keep 'active'.

await Person.query().upsertGraph({ id: 1, name: 'Jen' }, { update: true });
// Nothing differs from the database, so nothing is updated or validated.
```
