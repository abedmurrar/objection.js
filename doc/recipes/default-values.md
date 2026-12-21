# Default values

You can set the default values for properties using the `default` property in [jsonSchema](/api/model/static-properties.html#static-jsonschema).

```js
class MovieProducer extends Model {
  static get jsonSchema() {
    return {
      type: 'object',
      properties: {
        credit: {
          type: 'string',
          enum: ['producer', 'executive producer'],
          default: 'producer'
        }
      }
    };
  }
}
```

Note that you can also set default values in the database. See the documentation of knex and the appropriate database engine for more info. If you need to set dynamic default values, you can use the [\$beforeInsert](/api/model/instance-methods.html#beforeinsert) hook.
