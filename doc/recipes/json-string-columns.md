# JSON columns that hold strings

A JSON column can hold any JSON value, not only objects and arrays: a string like `"ada@example.com"`, or a string of digits like `"123"`. objection reads such a string back as the same string, when the property's schema allows strings. The examples use the `contact` column of the `people` table of the [example schema](/guide/example-schema.md), a JSON column that holds an object with `email` and `phone`.

## Allowing strings in the schema

Rows imported from an older system have only an email address in `contact`, as a string. Allow both in the schema:

```js
class ImportedPerson extends Person {
  static jsonSchema = {
    ...Person.jsonSchema,
    properties: {
      ...Person.jsonSchema.properties,
      contact: { anyOf: [{ type: 'object' }, { type: 'string' }] },
    },
  };
}

await ImportedPerson.query().insert({ name: 'Omar Field', contact: 'omar@example.com' });
await ImportedPerson.query().insert({ name: 'Code Digits', contact: '123' });

const people = await ImportedPerson.query().whereIn('name', ['Omar Field', 'Code Digits']).orderBy('id');
console.log(people.map((person) => JSON.stringify(person.contact)));
// ["\"omar@example.com\"", "\"123\""]
```

`contact` is a JSON attribute because its schema allows an object, so the string is written as the JSON string `"omar@example.com"`, and read back as the string, on every database.

Write the two types with `anyOf`. `type: ['object', 'string']` allows the same, but Ajv's strict mode, objection's default, warns about it (`use allowUnionTypes to allow union type keyword`) unless the validator is created with `allowUnionTypes: true`.

## Why the schema matters

The Postgres drivers, mysql2 (on MariaDB from version 3.23, and not with its `jsonStrings` option) and the mariadb driver return JSON columns already parsed, so a string column value comes back as a JavaScript string. Other drivers, like SQLite's, return the JSON text, which objection parses. When the schema doesn't allow strings, objection parses every string of a JSON attribute, so that a `text` column that holds JSON objects works with any driver. So with a schema that doesn't allow strings, the parsed `"123"` is parsed once more, into the number `123`:

```js
// Person's schema only allows an object for contact.
const digits = await Person.query().findOne({ name: 'Code Digits' });
console.log(typeof digits.contact); // 'number' on Postgres and MySQL, 'string' on SQLite
```

Give the properties of JSON columns that can hold strings a schema that allows them, as above, and they read the same on every database. See [jsonAttributes](/api/model/static-properties.html#static-jsonattributes) for the table of what each driver returns.

## Querying the strings

A string in a JSON column is a JSON value, not text, so compare it with a JSON value. On Postgres and MySQL, `val().castJson()` makes one:

<!-- doc-test: only postgres mysql -->

```js
const omar = await ImportedPerson.query()
  .where('contact', val('omar@example.com').castJson())
  .first();

console.log(omar.name);
```

```sql
select "people".* from "people" where "contact" = CAST('"omar@example.com"' AS jsonb)
```

Compared with the plain string `'omar@example.com'`, the column wouldn't match: `ref('contact').castText()` is the column as text, `"omar@example.com"` with its quotes.
