# Trees and hierarchies

Categories in categories, replies to replies, a manager's whole team: rows that point to a parent in the same table. In the [example schema](/guide/example-schema.md), a person has a `mentorId`. Ada Brook mentors Sam Reed, who mentors Nina Cole.

| You want | Use |
| --- | --- |
| the tree as nested objects | [a recursive relation expression](#the-tree-as-nested-objects) |
| all the rows below one, as a list | [withRecursive()](#everyone-below-a-person) |
| the way up to the root | [withRecursive(), upwards](#the-way-up) |

## The relations

A model can relate to itself, once in each direction:

<!-- doc-test: skip: the example schema has these relations -->

```js
class Person extends Model {
  static tableName = 'people';

  static relationMappings = () => ({
    mentor: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'people.mentorId', to: 'people.id' },
    },
    mentees: {
      relation: Model.HasManyRelation,
      modelClass: Person,
      join: { from: 'people.id', to: 'people.mentorId' },
    },
  });
}
```

Index the parent column. Every level of the tree looks for rows by it.

## The tree as nested objects

`^` in a [relation expression](/api/types/#type-relationexpression) repeats a relation until there are no more rows:

::: code-group

```js [String]
const ada = await Person.query().findById(1).withGraphFetched('mentees.^');

console.log(ada.mentees[0].name); // Sam Reed
console.log(ada.mentees[0].mentees[0].name); // Nina Cole
```

```js [Object]
const ada = await Person.query().findById(1).withGraphFetched({
  mentees: { $recursive: true },
});

console.log(ada.mentees[0].name); // Sam Reed
console.log(ada.mentees[0].mentees[0].name); // Nina Cole
```

:::

It runs one query for each level, not one for each person. `^2` stops after two levels, which is a good idea for a tree that users build:

::: code-group

```js [String]
const twoLevels = await Person.query().findById(1).withGraphFetched('mentees.^2');
```

```js [Object]
const twoLevels = await Person.query().findById(1).withGraphFetched({
  mentees: { $recursive: 2 },
});
```

:::

Relations inside the recursive one are loaded for the people of every level, like the movies of each mentee, or the author of each comment in a thread:

::: code-group

```js [String]
const withMovies = await Person.query().findById(1).withGraphFetched('mentees.^.actedIn');

console.log(withMovies.mentees[0].actedIn.length); // 2
console.log(withMovies.mentees[0].mentees[0].actedIn[0].title); // Paper Moons
```

```js [Object]
const withMovies = await Person.query().findById(1).withGraphFetched({
  mentees: { $recursive: true, actedIn: true },
});

console.log(withMovies.mentees[0].actedIn.length); // 2
console.log(withMovies.mentees[0].mentees[0].actedIn[0].title); // Paper Moons
```

:::

More than one goes in a list, like `mentees.^.[actedIn, directedMovies]`. Before 5.20.0, relations inside a recursive one were left out without an error.

To load whole trees, start from the roots:

::: code-group

```js [String]
const roots = await Person.query().whereNull('mentorId').withGraphFetched('mentees.^');
```

```js [Object]
const roots = await Person.query().whereNull('mentorId').withGraphFetched({
  mentees: { $recursive: true },
});
```

:::

## Everyone below a person

When you need a list, like the ids for another query, a recursive query finds all the levels at once. [withRecursive()](/api/query-builder/find-methods.html#withrecursive) starts with one row, and adds the children of the rows it has until it finds no more:

```js
function descendants(personId) {
  return Person.query()
    .withRecursive(
      'tree',
      Person.query()
        .select('people.id', raw('0 as depth'))
        .where('people.id', personId)
        .unionAll(
          Person.query()
            .select('people.id', raw('?? + 1', 'tree.depth'))
            .join('tree', 'people.mentorId', 'tree.id')
            // Stops at a loop in the data, like A > B > A.
            .where('tree.depth', '<', 50),
        ),
    )
    .join('tree', 'tree.id', 'people.id')
    .select('people.*', 'tree.depth');
}

const team = await descendants(1).where('tree.depth', '>', 0).orderBy('tree.depth');

console.log(team.map((person) => `${person.depth} ${person.name}`)); // [ '1 Sam Reed', '2 Nina Cole' ]
```

```sql
with recursive "tree" as (
  select "people"."id", 0 as depth from "people" where "people"."id" = 1
  union all
  select "people"."id", "tree"."depth" + 1 from "people"
  inner join "tree" on "people"."mentorId" = "tree"."id"
  where "tree"."depth" < 50
)
select "people".*, "tree"."depth" from "people"
inner join "tree" on "tree"."id" = "people"."id"
where "tree"."depth" > 0
order by "tree"."depth" asc
```

The recursive part only collects ids and depths, and the join gets the rest. The result is `Person` models, so relations and more conditions work as usual:

::: code-group

```js [String]
const teamWithMovies = await descendants(1).withGraphFetched('actedIn');
```

```js [Object]
const teamWithMovies = await descendants(1).withGraphFetched({ actedIn: true });
```

:::

## The way up

For breadcrumbs, go from the row to its parent instead. Only the join changes:

```js
function ancestors(personId) {
  return Person.query()
    .withRecursive(
      'path',
      Person.query()
        .select('people.id', 'people.mentorId', raw('0 as depth'))
        .where('people.id', personId)
        .unionAll(
          Person.query()
            .select('people.id', 'people.mentorId', raw('?? + 1', 'path.depth'))
            .join('path', 'people.id', 'path.mentorId')
            .where('path.depth', '<', 50),
        ),
    )
    .join('path', 'path.id', 'people.id')
    .select('people.*')
    .orderBy('path.depth', 'desc');
}

const path = await ancestors(5);
console.log(path.map((person) => person.name).join(' > ')); // Ada Brook > Sam Reed > Nina Cole
```

## Moving a branch

To move a row with everything below it, change its parent. First make sure that the new parent isn't below the row, which would cut the branch off in a loop:

```js
async function moveTo(personId, newMentorId) {
  await Person.transaction(async (trx) => {
    const inside = await descendants(personId).transacting(trx).where('people.id', newMentorId);

    if (inside.length > 0) {
      throw new Error("A person can't be below their own mentee");
    }

    await Person.query(trx).findById(personId).patch({ mentorId: newMentorId });
  });
}

await moveTo(2, 3); // Sam Reed, and Nina Cole with them, to Lia Park
```

<!-- doc-test: throws: below their own mentee -->

```js
await moveTo(2, 5); // Nina Cole is below Sam Reed
```

Two moves at the same time can still make a loop together. Where that can happen, [lock](/recipes/locking-and-concurrent-updates.md#locking-the-row) a row that all moves share, like the root.

## Writes that read the tree

The condition and the values of a write can look at other rows of the tree. This moves everyone without mentees up one level, to the mentor of their mentor:

```js
await Person.query()
  .patch({ mentorId: Person.relatedQuery('mentor').select('mentorId') })
  .whereNotExists(Person.relatedQuery('mentees'));
```

objection picks the rows and their values before the write, so someone who only loses their last mentee by it stays where they are. Use 5.19.6 or newer for such a write: MySQL, and SQLite for the values, read the rows that the write had already changed. See [writes that read their own table](/fork/mysql.md#writes-that-read-their-own-table).

## What it needs

Recursive queries work on MySQL 8, MariaDB 10.2, SQLite and Postgres. `^` works on every database.

## Related recipes

- [Relation subqueries](/recipes/relation-subqueries.md)
- [The latest rows of each parent](/recipes/latest-rows-per-parent.md)
