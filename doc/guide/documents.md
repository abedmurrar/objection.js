# Documents

Objection.js makes it easy to store non-flat documents as table rows. All properties of a model that are marked as objects or arrays in the model's [jsonSchema](/api/model/static-properties.html#static-jsonschema) are automatically converted to JSON strings in the database and back to objects when read from the database. The database columns for the object properties can be normal text columns. Postgresql has the `json` and `jsonb` data types and MySQL has the `json` data type, which can be used instead for better performance and possibility to [query the documents](/recipes/json-queries.html). Field expressions like `ref('contact:email')` and the `whereJson*` methods work on postgres and MySQL, and throw on other databases. See [MySQL](/fork/mysql#json-field-expressions). If you don't want to use [jsonSchema](/api/model/static-properties.html#static-jsonschema) you can mark properties as objects using the [jsonAttributes](/api/model/static-properties.html#static-jsonattributes)
Model property.

The `contact` property of the Person model is defined as an object in the [Person.jsonSchema](/api/model/static-properties.html#static-jsonschema):

```js
const mia = await Person.query().insert({
  name: 'Mia Stone',
  birthDate: '1990-04-12',
  contact: {
    email: 'mia@example.com',
    phone: '555-0107'
  }
});

const miaFromDb = await Person.query().findById(mia.id);

console.log(mia.contact.email); // --> mia@example.com
console.log(miaFromDb.contact.email); // --> mia@example.com
```

A value of a document is stored as it is, so `raw()`, `ref()`, `fn()` and queries can't be inside one: the query throws. Set the field alone, with a [field expression](/api/types/#type-fieldexpression), or build the whole document in the database, on MySQL and MariaDB with `fn.jsonObject()`:

```js
await Person.query()
  .findById(mia.id)
  .patch({ 'contact:name': ref('name') });

// MySQL and MariaDB. On PostgreSQL: raw('jsonb_build_object(?::text, ??)', ['name', 'name']).
await Person.query()
  .findById(mia.id)
  .patch({ contact: fn.jsonObject({ name: ref('name') }) });
```
