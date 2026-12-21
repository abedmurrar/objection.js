# Custom validation

If you want to use the json schema validation but add some custom validation on top of it you can override the [\$beforeValidate](/api/model/instance-methods.html#beforevalidate) or [\$afterValidate](/api/model/instance-methods.html#aftervalidate) method.

If you need to do validation on insert or update you can throw exceptions from the [\$beforeInsert](/api/model/instance-methods.html#beforeinsert) and [\$beforeUpdate](/api/model/instance-methods.html#beforeupdate) methods.

If you don't want to use the built-in json schema validation, you can just ignore the [jsonSchema](/api/model/static-properties.html#static-jsonschema) property. It is completely optional. If you want to use some other validation library you need to implement a custom [Validator](/api/types/#class-validator) (see the example).

## Examples

Additional validation:

```js
class Review extends Model {
  $beforeInsert() {
    if (this.id) {
      throw new objection.ValidationError({
        message: 'identifier should not be defined before insert',
        type: 'MyCustomError',
        data: someObjectWithSomeData
      });
    }
  }
}
```

Modifying the [Ajv](https://ajv.js.org/) based JSON schema validation:

```js
const { Model, AjvValidator } = require('objection');

class BaseModel extends Model {
  static createValidator() {
    return new AjvValidator({
      onCreateAjv: ajv => {
        // Here you can modify the `Ajv` instance.
      },
      options: {
        allErrors: true,
        validateSchema: false,
        ownProperties: true,
        v5: true
      }
    });
  }
}
```

Replace JSON schema validation with any other validation scheme by implementing a custom [Validator](/api/types/#class-validator):

```js
// MyCustomValidator.js

const { Validator } = require('objection');

class MyCustomValidator extends Validator {
  validate(args) {
    // The model instance. May be empty at this point.
    const model = args.model;

    // The properties to validate. After validation these values will
    // be merged into `model` by objection.
    const json = args.json;

    // `ModelOptions` object. If your custom validator sets default
    // values or has the concept of required properties, you need to
    // check the `opt.patch` boolean. If it is `true` we are validating
    // a patch object (an object with a subset of model's properties).
    const opt = args.options;

    // A context object shared between the validation methods. A new
    // object is created for each validation operation. You can store
    // whatever you need in this object.
    const ctx = args.ctx;

    // Do your validation here and throw any exception if the
    // validation fails.
    doSomeValidationAndThrowIfFails(json);

    // You need to return the (possibly modified) json.
    return json;
  }

  beforeValidate(args) {
    // Takes the same arguments as `validate`. Usually there is no need
    // to override this.
    return super.beforeValidate(args);
  }

  afterValidate(args) {
    // Takes the same arguments as `validate`. Usually there is no need
    // to override this.
    return super.afterValidate(args);
  }
}

// BaseModel.js

const Model = require('objection').Model;

// Override the `createValidator` method of a `Model` to use the
// custom validator.
class BaseModel extends Model {
  static createValidator() {
    return new MyCustomValidator();
  }
}
```

## Zod

To write the schemas of your models with [Zod](https://zod.dev/), make a validator that runs them, and a base class that uses it. This works with Zod 4:

<!-- doc-test: skip: needs zod -->

```js
const { Model, Validator } = require('objection');
const { z } = require('zod');

class ZodValidator extends Validator {
  constructor(schema) {
    super();
    this.schema = schema;
    // A patch has only some of the properties, so none of them is required.
    this.patchSchema = schema.partial();
  }

  validate({ json, model, options }) {
    const schema = options.patch ? this.patchSchema : this.schema;
    const result = schema.safeParse(json);

    if (!result.success) {
      const data = {};

      for (const { path, message, code } of result.error.issues) {
        const key = path.join('.');
        data[key] ??= [];
        data[key].push({ message, keyword: code, params: {} });
      }

      throw model.constructor.createValidationError({ type: 'ModelValidation', data });
    }

    if (options.patch) {
      // Zod sets the defaults of a partial schema too. Without this, a patch of
      // the title would also reset every column that has a default.
      return Object.fromEntries(
        Object.entries(result.data).filter(([key]) => Object.hasOwn(json, key)),
      );
    }

    return result.data;
  }
}

class ZodModel extends Model {
  static createValidator() {
    return new ZodValidator(this.schema);
  }
}
```

A model then has a `schema` instead of a `jsonSchema`:

<!-- doc-test: skip: needs zod -->

```js
class Movie extends ZodModel {
  static tableName = 'movies';

  // The columns that hold JSON. objection finds them in a jsonSchema, but it
  // can't read them from a Zod schema.
  static jsonAttributes = ['metadata'];

  static schema = z.looseObject({
    title: z.string().min(1).max(255),
    releaseYear: z.number().int().nullish(),
    runtimeMinutes: z.number().int().positive().default(90),
    metadata: z.object({ genres: z.array(z.string()) }).optional(),
  });
}

const movie = await Movie.query().insert({ title: 'Silver Coast', metadata: { genres: ['drama'] } });
console.log(movie.runtimeMinutes); // 90

try {
  await Movie.query().insert({ title: '', releaseYear: 'soon' });
} catch (err) {
  console.log(err.statusCode, Object.keys(err.data)); // 400 [ 'title', 'releaseYear' ]
}
```

The errors are the same `ValidationError` as with a JSON schema, so an [error handler](/recipes/error-handling.md) doesn't need to change.

- **Use `z.looseObject()` for the model.** `z.object()` drops the keys it doesn't know, without an error: `insert()` and `patch()` then don't write a column that you forgot in the schema, and `fromJson()` loses the related models. To reject unknown keys from a request, check the request with a strict schema of its own.
- **Put rules about several properties in `$afterValidate()`**, not in `refine()` on the whole schema. Zod can't make a partial schema of a refined one, and throws. A `refine()` on a single property is fine.
- **Only synchronous schemas work.** objection validates when it creates the model, which can't wait for a promise.
- **SQL expressions aren't validated.** In `insert({ title: raw('...') })`, Zod doesn't see the title, so a required property is reported as missing. Patches don't have this problem.
