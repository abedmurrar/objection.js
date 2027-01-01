# Error handling

Objection throws four kinds of errors:

1. [ValidationError](/api/types/#class-validationerror) when an input that could come from the outside world is invalid. These inputs
   include model instances and POJOs, relation expressions, object graphs etc. [ValidationError](/api/types/#class-validationerror) has
   a `type` property that can be used to distinguish between the different error types.

2. [NotFoundError](/api/types/#class-notfounderror) when [throwIfNotFound](/api/query-builder/other-methods.html#throwifnotfound) was called for a query and no
   results were found.

3. Database errors as defined by the [db-errors library](https://github.com/Vincit/db-errors). You can access the error classes through objection. See the example. The errors of knex's `sqlite3` and `better-sqlite3` clients are wrapped in the same classes, with the same `table`, `columns` and `column`. A CHECK violation is a `CheckViolationError` on every database, and an ambiguous column name a `DBError`, although MySQL and MariaDB report it with the SQLSTATE of constraint violations. The class doesn't depend on the values or on the language of the server's messages: a second row with the email `''` is a `UniqueViolationError` like any other duplicate, and was a `ConstraintViolationError` before 5.26.0. With [constraintFields](/api/model/static-properties.html#static-constraintfields), the violations of the constraints that a model names are a `ValidationError` on its fields instead, like `email: must be unique`.

4. A basic JavaScript `Error` when a programming or logic error is detected. In these cases there is nothing the users
   can do and the only correct way to handle the error is to send a 500 response to the user and to fix the program.

## Examples

An example error handler function that handles all possible errors. The message of a database error has the SQL and often the values of other rows, so the example sends texts of its own for those, and only logs the error. The names of tables, columns and constraints tell about your database too: leave them out if your clients shouldn't know them.

```js
const {
  ValidationError,
  NotFoundError,
  DBError,
  ConstraintViolationError,
  UniqueViolationError,
  NotNullViolationError,
  ForeignKeyViolationError,
  CheckViolationError,
  DataError
} = require('objection');

// In this example `res` is an express response object.
function errorHandler(err, res) {
  console.error(err);

  if (err instanceof ValidationError) {
    switch (err.type) {
      case 'ModelValidation':
        res.status(400).send({
          message: err.message,
          type: err.type,
          data: err.data
        });
        break;
      case 'RelationExpression':
        res.status(400).send({
          message: err.message,
          type: 'RelationExpression',
          data: {}
        });
        break;
      case 'UnallowedRelation':
        res.status(400).send({
          message: err.message,
          type: err.type,
          data: {}
        });
        break;
      case 'InvalidGraph':
        res.status(400).send({
          message: err.message,
          type: err.type,
          data: {}
        });
        break;
      default:
        res.status(400).send({
          message: err.message,
          type: 'UnknownValidationError',
          data: {}
        });
        break;
    }
  } else if (err instanceof NotFoundError) {
    res.status(404).send({
      message: err.message,
      type: 'NotFound',
      data: {}
    });
  } else if (err instanceof UniqueViolationError) {
    res.status(409).send({
      message: 'The value is taken',
      type: 'UniqueViolation',
      data: {
        columns: err.columns,
        table: err.table,
        constraint: err.constraint
      }
    });
  } else if (err instanceof NotNullViolationError) {
    res.status(400).send({
      message: 'A value is missing',
      type: 'NotNullViolation',
      data: {
        column: err.column,
        table: err.table
      }
    });
  } else if (err instanceof ForeignKeyViolationError) {
    res.status(409).send({
      message: 'The row refers to a missing row, or others refer to it',
      type: 'ForeignKeyViolation',
      data: {
        table: err.table,
        constraint: err.constraint
      }
    });
  } else if (err instanceof CheckViolationError) {
    res.status(400).send({
      message: 'A value is not allowed',
      type: 'CheckViolation',
      data: {
        table: err.table,
        constraint: err.constraint
      }
    });
  } else if (err instanceof DataError) {
    res.status(400).send({
      message: 'A value has the wrong type or size',
      type: 'InvalidData',
      data: {}
    });
  } else if (err instanceof DBError) {
    res.status(500).send({
      message: 'Something went wrong',
      type: 'UnknownDatabaseError',
      data: {}
    });
  } else {
    res.status(500).send({
      message: 'Something went wrong',
      type: 'UnknownError',
      data: {}
    });
  }
}
```
