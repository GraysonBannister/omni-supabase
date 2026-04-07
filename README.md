# Omni Supabase

An [Omni Code](https://github.com/GraysonBannister/omni-code) add-on that connects your AI agent to Supabase via the Management API. Browse projects, inspect table schemas, and run SQL queries — all without leaving your editor.

## Setup

1. Generate a Personal Access Token at [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens)
2. Run the `SupabaseConnect` tool:

```
Connect to Supabase with my token: sbp_xxxxxxxxxxxx
```

Optionally set a default project to avoid specifying it on every call:

```
Connect to Supabase with token sbp_xxx and project ref abcdefghijklmnop
```

Credentials are saved to `~/.config/omni-supabase/credentials.json`. Your token is never included in tool output.

## Tools

### `SupabaseConnect`
Save your Personal Access Token and optional default project ref.

```
SupabaseConnect: access_token=sbp_xxx, project_ref=abcdefgh
```

### `SupabaseListProjects`
List all projects in your Supabase account.

```
List my Supabase projects
```

### `SupabaseListTables`
List tables in a project, with estimated row counts and RLS status.

```
Show all tables in my Supabase project
Show tables in the auth schema
```

### `SupabaseDescribeTable`
Get the full structure of a table: columns, types, primary keys, foreign keys, and indexes.

```
Describe the users table in Supabase
Show me the structure of the public.orders table
```

### `SupabaseQuery`
Run a SQL query against your project. Read-only by default.

```
Run: SELECT * FROM users LIMIT 10
Count rows in each table
```

To allow write operations:

```
Insert a test record (read_only: false)
```

The following are always blocked regardless of `read_only`:
- `DROP` statements
- `TRUNCATE` statements
- `DELETE` without a `WHERE` clause

### `SupabaseGetSchema`
Get a compact schema map of the entire database — tables, column types, PKs, FKs, and RLS status.

```
Show me the full database schema
Get the schema for the public and auth schemas
```

## Architecture

All tools communicate with the **Supabase Management API** (`https://api.supabase.com/v1`) using your PAT. No subprocess is spawned and no external packages are required — only Node.js built-ins (`fs/promises`, `fetch`).

## Security

- **Credentials** are stored in `~/.config/omni-supabase/credentials.json`, outside your project directory
- **Tokens** are never echoed in full — only the last 4 characters are shown in confirmations
- **Read-only mode** is enforced by default for SQL queries
- **Dangerous operations** (DROP, TRUNCATE, unqualified DELETE) are blocked unconditionally
- Use a development project rather than production to reduce risk

## Installation

Install via the Omni Code Add-ons panel or directly from the [registry](https://graysonbannister.github.io/omni-code-website/addons).

## License

MIT
