# Plugins

## TypeScript Example

```ts
export function Mixin(options = {}) {
  return function <T extends typeof Model>(Base: T) {
    return class extends Base {
      mixinMethod() {}
    };
  };
}

// Usage

class Movie extends Model {}

const MixinMovie = Mixin()(Movie);

// Or as a decorator:

@Mixin()
class Movie extends Model {}
```

A decorator doesn't change the type of the class, so TypeScript doesn't know about `mixinMethod()` on the decorated `Movie`. Use `class Movie extends Mixin()(Model)` to keep the types.

## TypeScript Example with Custom QueryBuilder

TypeScript gives the class returned by a mixin function the type `MixinClass & typeof Base`, so a custom query builder set in a mixin is intersected with the query builder of the base class, which TypeScript can't type check efficiently. Set custom query builders in a shared base class instead, and use mixins for everything else:

```ts
class CustomQueryBuilder<
  M extends Model,
  R = M[],
  S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
> extends QueryBuilder<M, R, S> {
  declare '~rebind': CustomQueryBuilder<this['~M'], this['~R'], this['~S']>;

  someCustomMethod(): this {
    return this;
  }
}

class BaseModel extends Model {
  static QueryBuilder = CustomQueryBuilder;
  declare QueryBuilderType: CustomQueryBuilder<this>;
}

type Constructor<T> = new (...args: any[]) => T;

export function MixinMethodPlugin(options = {}) {
  return function <T extends Constructor<BaseModel>>(Base: T) {
    return class extends Base {
      mixinMethod() {}
    };
  };
}

// Usage

class Movie extends MixinMethodPlugin()(BaseModel) {}

async () => {
  const z = await Movie.query()
    .whereIn('id', [1, 2])
    .someCustomMethod()
    .where('releaseYear', 2024)
    .someCustomMethod();

  z[0].mixinMethod();
};
```
