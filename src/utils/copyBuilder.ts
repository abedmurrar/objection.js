// The methods of `ref()`, `raw()`, `val()` and `fn()` return a copy, so that one of them can be
// used twice: `select(total.as('a'), total.as('b'))` selected `b` twice.
function copyBuilder<T extends object>(builder: T): T {
  return Object.assign(Object.create(Object.getPrototypeOf(builder)), builder);
}

export { copyBuilder };
