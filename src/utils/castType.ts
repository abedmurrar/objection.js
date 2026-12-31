// The SQL types that `castTo()` of `ref()` and `val()`, and the columns of
// `fn.jsonTable()`, accept. The type is
// written into the SQL as it is, `CAST(x AS <type>)`, since a type can't be a
// binding. So only type names are let through: words, optionally qualified with
// a schema (`public.mytype`), each with numeric arguments (`varchar(255)`,
// `decimal(10, 2)`), separated by spaces (`double precision`, `timestamp(3) with
// time zone`, `char(10) character set utf8mb4`), and array brackets at the end
// (`integer[]`). Nothing that closes the `CAST(` or starts a comment or another
// statement can pass, like `int) or 1=1 --`.
const WORD = '[A-Za-z_][A-Za-z0-9_]*';
const ARGS = '(?: *\\( *\\d+(?: *, *\\d+)* *\\))?';
const PART = `${WORD}(?:\\.${WORD})*${ARGS}`;
const CAST_TYPE = new RegExp(`^${PART}(?: +${PART})*(?: *\\[ *\\d* *\\])*$`);

function checkCastType(sqlType: unknown, method = 'castTo()'): string {
  if (typeof sqlType !== 'string' || !CAST_TYPE.test(sqlType)) {
    throw new Error(
      `${method}: ${JSON.stringify(sqlType)} is not an SQL type name. ` +
        "Pass a type like 'integer', 'varchar(255)', 'decimal(10, 2)' or 'integer[]', " +
        'and use raw() for any other type.',
    );
  }

  return sqlType;
}

// `json` and `jsonb`, which SQLite has no type for: `CAST(x AS json)` there
// gives x NUMERIC affinity.
function isJsonType(sqlType: string | undefined | null): boolean {
  const type = sqlType?.toLowerCase();
  return type === 'json' || type === 'jsonb';
}

export { checkCastType, isJsonType };
