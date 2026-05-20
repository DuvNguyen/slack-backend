import { Pool } from 'pg';

const pool = new Pool({
  connectionString:
    process.env.WORKSPACE_DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5434/workspace_db',
});

export async function initWorkspaceDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      owner_id UUID NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS workspace_members (
      id UUID PRIMARY KEY,
      workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id UUID NOT NULL,
      role TEXT NOT NULL DEFAULT 'MEMBER',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (workspace_id, user_id)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS channels (
      id UUID PRIMARY KEY,
      workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      is_private BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS channel_members (
      id UUID PRIMARY KEY,
      channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      user_id UUID NOT NULL,
      role TEXT NOT NULL DEFAULT 'MEMBER',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (channel_id, user_id)
    );
  `);
}

export { pool };
