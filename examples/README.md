# Examples

| Example | What |
| --- | --- |
| [movies](movies) | A REST API on Express 5 and MySQL with the schema of the docs: migrations, seeds, models, services, routes and tests against a real database. Start here. |
| [tenants](tenants) | A movie catalog for many tenants on Express 5 and MySQL, with a database for each tenant: `bindKnex()` on each request, a control database of tenants and their API keys, and a database created and migrated for each new tenant. |
| [jobs](jobs) | Jobs over a table of 200,000 movies on MySQL: an export with `stream()` whose memory hardly grows with the table, and a batch update with `cursorPage()` and `patchMany()` that carries on after a crash. |
| [admin](admin) | An admin list of movies on Express 5 and MySQL with the plugins: a DataTables table served by objection-datatables, and soft deletes with restore and erase by @abedmurrar/objection-soft-delete. |
| [fastify-ts](fastify-ts) | A typed movie API on Fastify 5, TypeScript and PostgreSQL 17, with no build step: relations typed from their mappings, `Loaded<>` results, the mistakes the types catch, `RETURNING`, and a GIN index for jsonb. |
| [plugin](plugin) | How to write a plugin: a model mixin with options, a query builder method, async hooks, the query context and typings, with tests on SQLite in memory. |
| [koa](koa), [koa-ts](koa-ts), [minimal](minimal) | Older and smaller examples, to be replaced. |

Each example has its own `package.json`: run `npm install` in its folder.
