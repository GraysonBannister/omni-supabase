const { supabaseRequest } = require('./lib/api');
const { readCredentials, writeCredentials, requireCredentials, resolveProjectRef } = require('./lib/credentials');
const { markdownTable, formatQueryResult, formatColumns, formatSchemaMap, redactToken } = require('./lib/formatters');

// Regex patterns for blocking dangerous write operations in read_only mode
const DANGEROUS_PATTERNS = [
  /^\s*drop\s/i,
  /^\s*truncate\s/i,
  /^\s*delete\s+from\s+\w+\s*$/i,  // DELETE without WHERE
  /^\s*delete\s+from\s+\w+\s*;\s*$/i,
];

function isReadOnlyQuery(sql) {
  const normalized = sql.trim().toLowerCase();
  return (
    normalized.startsWith('select') ||
    normalized.startsWith('explain') ||
    normalized.startsWith('show') ||
    normalized.startsWith('with') // CTEs are often SELECT-based
  );
}

function hasDangerousPattern(sql) {
  return DANGEROUS_PATTERNS.some(p => p.test(sql));
}

module.exports = {
  name: 'Omni Supabase',
  version: '1.0.0',

  activate(context) {

    // ─── Tool 1: SupabaseConnect ─────────────────────────────────────────────

    context.registerTool({
      name: 'SupabaseConnect',
      description: 'Connect to Supabase by saving your Personal Access Token (PAT). Optionally set a default project ref. Get your PAT at https://supabase.com/dashboard/account/tokens.',
      permissionLevel: 'safe',
      category: 'read',

      inputSchema: {
        type: 'object',
        properties: {
          access_token: {
            type: 'string',
            description: 'Supabase Personal Access Token (starts with sbp_)',
          },
          project_ref: {
            type: 'string',
            description: 'Optional default project ref (e.g. abcdefghijklmnop). Set this to avoid passing project_ref to every tool call.',
          },
        },
        required: ['access_token'],
      },

      validate(input) {
        if (!input.access_token || typeof input.access_token !== 'string') {
          return 'access_token is required';
        }
        if (input.access_token.length < 10) {
          return 'access_token appears invalid (too short)';
        }
        return null;
      },

      async execute(input, toolContext) {
        const token = input.access_token;
        try {
          // Validate token by listing projects
          const projects = await supabaseRequest('/projects', {
            signal: toolContext.abortSignal,
            accessToken: token,
          });

          const projectList = Array.isArray(projects) ? projects : [];

          await writeCredentials({
            accessToken: token,
            defaultProject: input.project_ref || null,
          });

          let msg = `Connected to Supabase (token: ${redactToken(token)}).\n`;
          msg += `Found ${projectList.length} project(s) in your account.\n`;

          if (input.project_ref) {
            const matched = projectList.find(p => p.id === input.project_ref);
            if (matched) {
              msg += `Default project set to: **${matched.name}** (\`${matched.id}\`)`;
            } else {
              msg += `Default project ref set to: \`${input.project_ref}\` (not found in project list — verify the ref).`;
            }
          } else if (projectList.length > 0) {
            msg += `\nTip: Run SupabaseConnect again with a \`project_ref\` to avoid specifying it on every call.`;
          }

          return { content: msg, metadata: { projectCount: projectList.length } };
        } catch (err) {
          return { content: `Failed to connect: ${err.message}`, isError: true };
        }
      },
    });

    // ─── Tool 2: SupabaseListProjects ────────────────────────────────────────

    context.registerTool({
      name: 'SupabaseListProjects',
      description: 'List all Supabase projects accessible with the configured Personal Access Token.',
      permissionLevel: 'safe',
      category: 'network',

      inputSchema: {
        type: 'object',
        properties: {
          filter: {
            type: 'string',
            description: 'Optional text filter applied to project name (case-insensitive)',
          },
        },
      },

      validate() { return null; },

      async execute(input, toolContext) {
        try {
          const projects = await supabaseRequest('/projects', { signal: toolContext.abortSignal });
          let list = Array.isArray(projects) ? projects : [];

          if (input.filter) {
            const term = input.filter.toLowerCase();
            list = list.filter(p => (p.name || '').toLowerCase().includes(term));
          }

          if (list.length === 0) {
            return { content: input.filter ? `No projects matching "${input.filter}".` : 'No projects found in your account.' };
          }

          const rows = list.map(p => ({
            name: p.name,
            ref: p.id,
            region: p.region,
            status: p.status,
            created: (p.created_at || '').substring(0, 10),
          }));

          const table = markdownTable(rows, ['name', 'ref', 'region', 'status', 'created'], {
            name: 'Name',
            ref: 'Project Ref',
            region: 'Region',
            status: 'Status',
            created: 'Created',
          });

          return {
            content: `## Supabase Projects (${list.length})\n\n${table}`,
            metadata: { count: list.length, projects: list.map(p => ({ name: p.name, ref: p.id })) },
          };
        } catch (err) {
          return { content: err.message, isError: true };
        }
      },
    });

    // ─── Tool 3: SupabaseListTables ──────────────────────────────────────────

    context.registerTool({
      name: 'SupabaseListTables',
      description: 'List all tables in a Supabase project, optionally filtered by schema. Shows table names, schema, estimated row count, and RLS status.',
      permissionLevel: 'safe',
      category: 'network',

      inputSchema: {
        type: 'object',
        properties: {
          project_ref: {
            type: 'string',
            description: 'Project ref (uses default if configured via SupabaseConnect)',
          },
          schema: {
            type: 'string',
            description: 'Schema to filter by (default: shows all schemas)',
          },
        },
      },

      validate() { return null; },

      async execute(input, toolContext) {
        try {
          const ref = await resolveProjectRef(input.project_ref);
          const tables = await supabaseRequest(`/projects/${ref}/database/tables`, {
            signal: toolContext.abortSignal,
          });

          let list = Array.isArray(tables) ? tables : [];

          if (input.schema) {
            list = list.filter(t => t.schema === input.schema);
          }

          if (list.length === 0) {
            return { content: `No tables found${input.schema ? ` in schema "${input.schema}"` : ''}.` };
          }

          const rows = list.map(t => ({
            schema: t.schema || 'public',
            name: t.name,
            rows: t.live_rows_estimate != null ? t.live_rows_estimate.toLocaleString() : '—',
            rls: t.rls_enabled ? 'on' : 'off',
          }));

          // Sort: schema first, then table name
          rows.sort((a, b) => a.schema.localeCompare(b.schema) || a.name.localeCompare(b.name));

          const table = markdownTable(rows, ['schema', 'name', 'rows', 'rls'], {
            schema: 'Schema',
            name: 'Table',
            rows: 'Est. Rows',
            rls: 'RLS',
          });

          return {
            content: `## Tables in project \`${ref}\` (${list.length})\n\n${table}`,
            metadata: { count: list.length, ref },
          };
        } catch (err) {
          return { content: err.message, isError: true };
        }
      },
    });

    // ─── Tool 4: SupabaseDescribeTable ───────────────────────────────────────

    context.registerTool({
      name: 'SupabaseDescribeTable',
      description: 'Get the full structure of a table: columns with types, primary keys, foreign keys, indexes, and RLS status.',
      permissionLevel: 'safe',
      category: 'network',

      inputSchema: {
        type: 'object',
        properties: {
          table: {
            type: 'string',
            description: 'Table name',
          },
          schema: {
            type: 'string',
            description: 'Schema name (default: public)',
          },
          project_ref: {
            type: 'string',
            description: 'Project ref (uses default if configured)',
          },
        },
        required: ['table'],
      },

      validate(input) {
        if (!input.table || typeof input.table !== 'string') return 'table is required';
        return null;
      },

      async execute(input, toolContext) {
        const schema = input.schema || 'public';
        const tableName = input.table;

        try {
          const ref = await resolveProjectRef(input.project_ref);

          // Fetch tables and columns in parallel
          const [tablesRaw, columnsRaw] = await Promise.all([
            supabaseRequest(`/projects/${ref}/database/tables`, { signal: toolContext.abortSignal }),
            supabaseRequest(`/projects/${ref}/database/columns`, { signal: toolContext.abortSignal }),
          ]);

          const tables = Array.isArray(tablesRaw) ? tablesRaw : [];
          const tableInfo = tables.find(
            t => t.name === tableName && (t.schema || 'public') === schema
          );

          if (!tableInfo) {
            return {
              content: `Table \`${schema}.${tableName}\` not found in project \`${ref}\`. Use SupabaseListTables to see available tables.`,
              isError: true,
            };
          }

          const allColumns = Array.isArray(columnsRaw) ? columnsRaw : [];
          const columns = allColumns.filter(
            c => c.table_name === tableName && (c.schema || c.table_schema || 'public') === schema
          );

          let output = `## Table: \`${schema}.${tableName}\`\n\n`;
          output += `**Project:** \`${ref}\`  \n`;
          output += `**RLS:** ${tableInfo.rls_enabled ? 'Enabled ✓' : 'Disabled ✗'}  \n`;
          output += `**Estimated rows:** ${tableInfo.live_rows_estimate != null ? tableInfo.live_rows_estimate.toLocaleString() : '—'}\n\n`;

          output += `### Columns\n\n`;
          output += formatColumns(columns) + '\n\n';

          // Primary keys
          const pks = columns.filter(c => c.is_primary_key);
          if (pks.length > 0) {
            output += `### Primary Key\n\n`;
            output += pks.map(c => `- \`${c.name}\` (${c.data_type})`).join('\n') + '\n\n';
          }

          // Foreign keys
          const fks = columns.filter(c => c.foreign_key_name || (c.foreign_table_name && c.foreign_column_name));
          if (fks.length > 0) {
            output += `### Foreign Keys\n\n`;
            for (const fk of fks) {
              const target = fk.foreign_table_schema
                ? `${fk.foreign_table_schema}.${fk.foreign_table_name}.${fk.foreign_column_name}`
                : `${fk.foreign_table_name}.${fk.foreign_column_name}`;
              output += `- \`${fk.name}\` → \`${target}\`\n`;
            }
            output += '\n';
          }

          // Indexes (from tableInfo if available)
          if (tableInfo.indexes && tableInfo.indexes.length > 0) {
            output += `### Indexes\n\n`;
            for (const idx of tableInfo.indexes) {
              const unique = idx.is_unique ? ' UNIQUE' : '';
              output += `- \`${idx.name}\`${unique}: ${idx.columns ? idx.columns.join(', ') : '—'}\n`;
            }
          }

          return {
            content: output,
            metadata: { ref, schema, table: tableName, columnCount: columns.length, rlsEnabled: tableInfo.rls_enabled },
          };
        } catch (err) {
          return { content: err.message, isError: true };
        }
      },
    });

    // ─── Tool 5: SupabaseQuery ───────────────────────────────────────────────

    context.registerTool({
      name: 'SupabaseQuery',
      description: 'Execute a SQL query against a Supabase project. Defaults to read-only mode (SELECT/EXPLAIN/SHOW only). Set read_only: false to allow write operations.',
      permissionLevel: 'moderate',
      category: 'network',

      inputSchema: {
        type: 'object',
        properties: {
          sql: {
            type: 'string',
            description: 'SQL query to execute',
          },
          project_ref: {
            type: 'string',
            description: 'Project ref (uses default if configured)',
          },
          read_only: {
            type: 'boolean',
            description: 'Enforce read-only queries only (default: true). Set to false to allow INSERT/UPDATE/DELETE.',
          },
        },
        required: ['sql'],
      },

      validate(input) {
        if (!input.sql || typeof input.sql !== 'string') return 'sql is required';
        if (!input.sql.trim()) return 'sql must not be empty';
        return null;
      },

      async execute(input, toolContext) {
        const sql = input.sql.trim();
        const readOnly = input.read_only !== false;

        // Safety checks
        if (hasDangerousPattern(sql)) {
          return {
            content: 'Query blocked: contains a dangerous operation (DROP, TRUNCATE, or DELETE without WHERE). Review your query carefully before proceeding.',
            isError: true,
          };
        }

        if (readOnly && !isReadOnlyQuery(sql)) {
          return {
            content: 'Query blocked: only SELECT, EXPLAIN, SHOW, and WITH queries are allowed in read-only mode. Set read_only: false to allow writes.',
            isError: true,
          };
        }

        try {
          const ref = await resolveProjectRef(input.project_ref);
          const startTime = Date.now();

          const result = await supabaseRequest(`/projects/${ref}/database/query`, {
            method: 'POST',
            body: { query: sql },
            signal: toolContext.abortSignal,
          });

          const elapsed = Date.now() - startTime;

          const rows = result.rows || result;
          const rowCount = Array.isArray(rows) ? rows.length : 0;
          const formatted = formatQueryResult(result);

          let output = `## Query Result\n\n`;
          output += `**Project:** \`${ref}\`  \n`;
          output += `**Rows:** ${rowCount}  \n`;
          output += `**Time:** ${elapsed}ms\n\n`;
          output += formatted;

          return {
            content: output,
            metadata: { ref, rowCount, executionTimeMs: elapsed },
          };
        } catch (err) {
          return { content: err.message, isError: true };
        }
      },
    });

    // ─── Tool 6: SupabaseGetSchema ───────────────────────────────────────────

    context.registerTool({
      name: 'SupabaseGetSchema',
      description: 'Get a compact schema map of a Supabase project — all tables with column types, primary keys, foreign keys, and RLS status. Useful for understanding the database structure at a glance.',
      permissionLevel: 'safe',
      category: 'network',

      inputSchema: {
        type: 'object',
        properties: {
          project_ref: {
            type: 'string',
            description: 'Project ref (uses default if configured)',
          },
          schemas: {
            type: 'array',
            items: { type: 'string' },
            description: 'Schemas to include (default: ["public"])',
          },
        },
      },

      validate() { return null; },

      async execute(input, toolContext) {
        const schemas = input.schemas && input.schemas.length > 0 ? input.schemas : ['public'];

        try {
          const ref = await resolveProjectRef(input.project_ref);

          const [tablesRaw, columnsRaw] = await Promise.all([
            supabaseRequest(`/projects/${ref}/database/tables`, { signal: toolContext.abortSignal }),
            supabaseRequest(`/projects/${ref}/database/columns`, { signal: toolContext.abortSignal }),
          ]);

          let tables = Array.isArray(tablesRaw) ? tablesRaw : [];
          const allColumns = Array.isArray(columnsRaw) ? columnsRaw : [];

          // Filter to requested schemas
          tables = tables.filter(t => schemas.includes(t.schema || 'public'));

          if (tables.length === 0) {
            return { content: `No tables found in schema(s): ${schemas.join(', ')}` };
          }

          // Group columns by schema.table
          const columnsByTable = {};
          for (const col of allColumns) {
            const colSchema = col.schema || col.table_schema || 'public';
            if (!schemas.includes(colSchema)) continue;
            const key = `${colSchema}.${col.table_name}`;
            if (!columnsByTable[key]) columnsByTable[key] = [];
            // Mark primary keys
            columnsByTable[key].push({ ...col, is_primary_key: col.is_primary_key || false });
          }

          const schemaMap = formatSchemaMap(tables, columnsByTable);

          return {
            content: `## Schema Map: project \`${ref}\` (schemas: ${schemas.join(', ')})\n\n\`\`\`\n${schemaMap}\n\`\`\``,
            metadata: { ref, tableCount: tables.length, schemas },
          };
        } catch (err) {
          return { content: err.message, isError: true };
        }
      },
    });
  },

  deactivate() {},
};
