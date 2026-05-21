import { Pool } from 'pg';

const pool = new Pool({
  connectionString:
    process.env.CHAT_DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5435/chat_db',
});

export async function initChatDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS direct_conversations (
      id UUID PRIMARY KEY,
      workspace_id UUID NOT NULL,
      created_by UUID,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS direct_conversation_members (
      id UUID PRIMARY KEY,
      conversation_id UUID NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
      user_id UUID NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (conversation_id, user_id)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id UUID PRIMARY KEY,
      channel_id UUID,
      conversation_id UUID REFERENCES direct_conversations(id) ON DELETE CASCADE,
      user_id UUID NOT NULL,
      content TEXT NOT NULL,
      message_type TEXT NOT NULL DEFAULT 'TEXT',
      image_url TEXT,
      file_url TEXT,
      is_edited BOOLEAN NOT NULL DEFAULT FALSE,
      is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);

  await pool.query(`
    ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS conversation_id UUID,
    ADD COLUMN IF NOT EXISTS message_type TEXT DEFAULT 'TEXT',
    ADD COLUMN IF NOT EXISTS image_url TEXT,
    ADD COLUMN IF NOT EXISTS file_url TEXT,
    ADD COLUMN IF NOT EXISTS is_edited BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
  `);
}

export { pool };
