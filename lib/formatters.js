const MAX_SCHEMA_CHARS = 20000;
const MAX_QUERY_ROWS = 500;
const MAX_QUERY_CHARS = 50000;

/**
 * Format an array of objects as a markdown table.
 * @param {object[]} rows
 * @param {string[]} columns  - Keys to include as columns (in order)
 * @param {object} [headers]  - Optional display names: { key: 'Display Name' }
 * @returns {string}
 */
function markdownTable(rows, columns, headers = {}) {
  if (!rows || rows.length === 0) return '_No results._';

  const displayHeaders = columns.map(col => headers[col] || col);
  const separator = columns.map(() => '---');

  const lines = [
    `| ${displayHeaders.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...rows.map(row =>
      `| ${columns.map(col => {
        const val = row[col];
        if (val === null || val === undefined) return '';
        return String(val).replace(/\|/g, '\\|').replace(/\n/g, ' ');
      }).join(' | ')} |`
    ),
  ];

  return lines.join('\n');
}

/**
 * Format SQL query results as a markdown table with truncation.
 * @param {object} result  - { rows: object[], fields?: object[] }
 * @returns {string}
 */
function formatQueryResult(result) {
  const rows = result.rows || result;
  if (!Array.isArray(rows) || rows.length === 0) {
    return '_(Query returned no rows.)_';
  }

  const truncated = rows.length > MAX_QUERY_ROWS;
  const displayRows = rows.slice(0, MAX_QUERY_ROWS);
  const columns = Object.keys(displayRows[0] || {});

  let output = markdownTable(displayRows, columns);

  if (truncated) {
    output += `\n\n_Showing ${MAX_QUERY_ROWS} of ${rows.length} rows. Refine your query to see more._`;
  }

  if (output.length > MAX_QUERY_CHARS) {
    output = output.substring(0, MAX_QUERY_CHARS) + '\n\n_Output truncated. Use a more specific query._';
  }

  return output;
}

/**
 * Format a table's column list as a markdown table.
 */
function formatColumns(columns) {
  if (!columns || columns.length === 0) return '_No columns found._';
  return markdownTable(columns, ['name', 'data_type', 'is_nullable', 'column_default', 'is_identity'], {
    name: 'Column',
    data_type: 'Type',
    is_nullable: 'Nullable',
    column_default: 'Default',
    is_identity: 'Identity',
  });
}

/**
 * Build a compact schema summary suitable for agent context.
 * Produces output like:
 *
 *   TABLE public.users (RLS: on)
 *     id          uuid         PK  NOT NULL
 *     email       text             NOT NULL
 *     created_at  timestamptz
 *
 * @param {object[]} tables
 * @param {object} columnsByTable  - { "schema.table": column[] }
 * @returns {string}
 */
function formatSchemaMap(tables, columnsByTable) {
  if (!tables || tables.length === 0) return '_No tables found._';

  const lines = [];

  for (const table of tables) {
    const schema = table.schema || 'public';
    const name = table.name;
    const rls = table.rls_enabled ? 'on' : 'off';
    lines.push(`TABLE ${schema}.${name} (RLS: ${rls})`);

    const key = `${schema}.${name}`;
    const columns = columnsByTable[key] || columnsByTable[name] || [];

    for (const col of columns) {
      const colName = (col.name || '').padEnd(24);
      const colType = (col.data_type || '').padEnd(20);
      const pk = col.is_primary_key ? 'PK  ' : '    ';
      const nullable = col.is_nullable === 'NO' || col.is_nullable === false ? 'NOT NULL' : '';
      lines.push(`  ${colName}${colType}${pk}${nullable}`.trimEnd());
    }

    lines.push('');
  }

  let output = lines.join('\n');

  if (output.length > MAX_SCHEMA_CHARS) {
    output = output.substring(0, MAX_SCHEMA_CHARS) +
      '\n\n...(schema truncated — use SupabaseListTables and SupabaseDescribeTable for specific tables)';
  }

  return output;
}

/**
 * Redact all but the last 4 chars of a token for safe display.
 */
function redactToken(token) {
  if (!token || token.length <= 4) return '****';
  return `${'*'.repeat(Math.min(token.length - 4, 12))}${token.slice(-4)}`;
}

module.exports = {
  markdownTable,
  formatQueryResult,
  formatColumns,
  formatSchemaMap,
  redactToken,
};
