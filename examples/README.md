# Examples

| Example | What |
| --- | --- |
| [movies](movies) | A REST API on Express 5 and MySQL with the schema of the docs: migrations, seeds, models, services, routes and tests against a real database. Start here. |
| [tenants](tenants) | A movie catalog for many tenants on Express 5 and MySQL, with a database for each tenant: `bindKnex()` on each request, a control database of tenants and their API keys, and a database created and migrated for each new tenant. |
| [plugin](plugin), [plugin-with-options](plugin-with-options) | How to write a plugin. |
| [koa](koa), [koa-ts](koa-ts), [minimal](minimal) | Older and smaller examples, to be replaced. |

Each example has its own `package.json`: run `npm install` in its folder.
