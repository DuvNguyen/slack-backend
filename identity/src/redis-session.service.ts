import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { createClient } from 'redis';

type RedisClient = ReturnType<typeof createClient>;

@Injectable()
export class RedisSessionService implements OnModuleDestroy {
  private client: RedisClient | null = null;
  private connecting: Promise<RedisClient> | null = null;

  private async getClient(): Promise<RedisClient> {
    if (this.client?.isOpen) return this.client;
    if (!this.connecting) {
      const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
      const c = createClient({ url });
      c.on('error', () => {
        // Do not crash auth flow on transient Redis errors.
      });
      this.connecting = c.connect().then(() => {
        this.client = c;
        return c;
      });
    }
    return this.connecting;
  }

  private key(token: string) {
    return `identity:refresh:${token}`;
  }

  async setRefreshToken(token: string, userId: string, ttlSec: number) {
    try {
      const client = await this.getClient();
      await client.set(this.key(token), userId, { EX: ttlSec });
      return true;
    } catch {
      return false;
    }
  }

  async hasRefreshToken(token: string) {
    try {
      const client = await this.getClient();
      const exists = await client.exists(this.key(token));
      return exists === 1;
    } catch {
      return false;
    }
  }

  async delRefreshToken(token: string) {
    try {
      const client = await this.getClient();
      await client.del(this.key(token));
    } catch {
      // noop
    }
  }

  async onModuleDestroy() {
    if (this.client?.isOpen) {
      await this.client.quit();
    }
  }
}
