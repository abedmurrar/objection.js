const v8 = require('node:v8');

// Whether V8 keeps `obj` in fast mode, not as a dictionary, whose properties
// are read several times slower. A `delete` turns an object into a dictionary.
//
// The flag stays on. V8 compiles the body of the function when it first runs,
// and again after it has flushed its bytecode, which a garbage collection can
// do to a function that hasn't run for a while. With the flag off by then, the
// compile throws `SyntaxError: Unexpected token '%'`. That failed 96 tests in
// CI on Node 24.24.0, and `node --stress-flush-code` shows it on any version.
// The flag only makes code that starts a call with `%` valid, which other code
// never does.
v8.setFlagsFromString('--allow-natives-syntax');

const hasFastProperties = new Function('obj', 'return %HasFastProperties(obj)');

module.exports = { hasFastProperties };
