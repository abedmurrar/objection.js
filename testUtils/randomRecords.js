const fc = require('fast-check');

// `fc.record()` without some of its keys: each set of the keys that aren't in
// `requiredKeys` is as likely as the others. The `requiredKeys` option of
// fast-check leaves out each key in 1 of 6 records, so a record without two of
// them is rare, and such records found bugs.
function recordOfSome(values, requiredKeys = []) {
  const optional = Object.keys(values).filter((key) => !requiredKeys.includes(key));

  return fc
    .subarray(optional)
    .chain((keys) =>
      fc.record(Object.fromEntries([...requiredKeys, ...keys].map((key) => [key, values[key]]))),
    );
}

module.exports = { recordOfSome };
