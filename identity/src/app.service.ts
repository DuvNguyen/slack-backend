import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { RefreshToken } from './entities/refresh-token.entity';
import { GlobalRole, User } from './entities/user.entity';
import { RedisSessionService } from './redis-session.service';

@Injectable()
export class AppService {
  private readonly jwtSecret = process.env.JWT_SECRET ?? 'dev-secret-change-me';
  private readonly accessTtlSec = Number(process.env.JWT_ACCESS_TTL_SEC ?? 3600);
  private readonly refreshTtlSec = Number(process.env.JWT_REFRESH_TTL_SEC ?? 604800);

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(RefreshToken) private readonly refreshTokenRepo: Repository<RefreshToken>,
    private readonly redisSession: RedisSessionService,
  ) {}

  private slugifyUsername(raw: string) {
    return raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
  }

  private fallbackUsernameFromEmail(email: string) {
    const local = email.split('@')[0] ?? 'user';
    return this.slugifyUsername(local) || `user-${Date.now().toString().slice(-6)}`;
  }

  private mapUser(user: User) {
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      name: user.name,
      display_name: user.displayName,
      avatar_url: user.avatarUrl,
      avatar_public_id: user.avatarPublicId,
      status_text: user.statusText,
      phone: user.phone,
      role: user.role,
      created_at: user.createdAt,
    };
  }

  async signup(email: string, password: string, name?: string, username?: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const exists = await this.userRepo.exists({ where: { email: normalizedEmail } });
    if (exists) {
      throw new ConflictException('Email already exists');
    }

    const normalizedUsername = this.slugifyUsername(username ?? this.fallbackUsernameFromEmail(normalizedEmail));
    if (!normalizedUsername) {
      throw new ConflictException('Invalid username');
    }

    const usernameTaken = await this.userRepo.exists({ where: { username: normalizedUsername } });
    if (usernameTaken) {
      throw new ConflictException('Username already exists');
    }

    const user = this.userRepo.create({
      email: normalizedEmail,
      username: normalizedUsername,
      passwordHash: await bcrypt.hash(password, 10),
      name: name ?? null,
      displayName: name ?? null,
      avatarUrl: null,
      avatarPublicId: null,
      statusText: null,
      phone: null,
      role: GlobalRole.MEMBER,
    });

    const saved = await this.userRepo.save(user);
    return { ok: true, user: this.mapUser(saved) };
  }

  async signin(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.userRepo.findOne({ where: { email: normalizedEmail } });
    if (!user) throw new UnauthorizedException('Invalid credentials');

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');

    const accessToken = jwt.sign({ sub: user.id, email: user.email, role: user.role, type: 'access' }, this.jwtSecret, {
      expiresIn: this.accessTtlSec,
    });
    const refreshToken = jwt.sign({ sub: user.id, email: user.email, role: user.role, type: 'refresh' }, this.jwtSecret, {
      expiresIn: this.refreshTtlSec,
    });

    await this.refreshTokenRepo.save(
      this.refreshTokenRepo.create({
        token: refreshToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + this.refreshTtlSec * 1000),
      }),
    );

    await this.redisSession.setRefreshToken(refreshToken, user.id, this.refreshTtlSec);

    return {
      ok: true,
      access_token: accessToken,
      refresh_token: refreshToken,
      user: this.mapUser(user),
    };
  }

  async refresh(refreshToken: string) {
    let payload: any;
    try {
      payload = jwt.verify(refreshToken, this.jwtSecret);
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (payload?.type !== 'refresh') throw new UnauthorizedException('Invalid refresh token type');

    const tokenInRedis = await this.redisSession.hasRefreshToken(refreshToken);
    const tokenRow = await this.refreshTokenRepo.findOne({ where: { token: refreshToken, expiresAt: MoreThan(new Date()) } });
    if (!tokenInRedis && !tokenRow) throw new UnauthorizedException('Refresh token expired or revoked');

    const user = await this.userRepo.findOne({ where: { id: payload.sub } });
    if (!user) throw new UnauthorizedException('User not found');

    const accessToken = jwt.sign({ sub: user.id, email: user.email, role: user.role, type: 'access' }, this.jwtSecret, {
      expiresIn: this.accessTtlSec,
    });

    if (!tokenInRedis) {
      await this.redisSession.setRefreshToken(refreshToken, user.id, this.refreshTtlSec);
    }

    return { ok: true, access_token: accessToken };
  }

  async signout(refreshToken: string) {
    if (!refreshToken) return { ok: true };
    await this.redisSession.delRefreshToken(refreshToken);
    await this.refreshTokenRepo.delete({ token: refreshToken });
    return { ok: true };
  }

  async validateAccessToken(accessToken: string) {
    if (!accessToken) throw new UnauthorizedException('Missing access token');

    let payload: any;
    try {
      payload = jwt.verify(accessToken, this.jwtSecret);
    } catch {
      throw new UnauthorizedException('Invalid access token');
    }

    if (payload?.type !== 'access' || !payload?.sub) {
      throw new UnauthorizedException('Invalid access token type');
    }

    const user = await this.userRepo.findOne({ where: { id: payload.sub } });
    if (!user) throw new UnauthorizedException('User not found');

    return { ok: true, user: this.mapUser(user) };
  }

  async me(userId: string) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');

    return { ok: true, user: this.mapUser(user) };
  }

  async updateMe(
    userId: string,
    input: {
      name?: string;
      display_name?: string;
      avatar_url?: string;
      avatar_public_id?: string;
      username?: string;
      status_text?: string;
      phone?: string;
    },
  ) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('User not found');

    if (typeof input.name === 'string') user.name = input.name.trim() || null;
    if (typeof input.display_name === 'string') user.displayName = input.display_name.trim() || null;
    if (typeof input.avatar_url === 'string') user.avatarUrl = input.avatar_url.trim() || null;
    if (typeof input.avatar_public_id === 'string') user.avatarPublicId = input.avatar_public_id.trim() || null;
    if (typeof input.status_text === 'string') user.statusText = input.status_text.trim() || null;
    if (typeof input.phone === 'string') user.phone = input.phone.trim() || null;
    if (typeof input.username === 'string' && input.username.trim()) {
      const normalized = this.slugifyUsername(input.username);
      if (!normalized) throw new ConflictException('Invalid username');
      const exists = await this.userRepo.findOne({ where: { username: normalized } });
      if (exists && exists.id !== user.id) throw new ConflictException('Username already exists');
      user.username = normalized;
    }

    const saved = await this.userRepo.save(user);
    return { ok: true, user: this.mapUser(saved) };
  }

  async getByUsernames(usernames: string[]) {
    const normalized = Array.from(new Set((usernames ?? []).map((u) => this.slugifyUsername(u)).filter(Boolean)));
    if (normalized.length === 0) return { ok: true, users: [] };

    const users = await this.userRepo
      .createQueryBuilder('user')
      .where('user.username IN (:...usernames)', { usernames: normalized })
      .getMany();

    return { ok: true, users: users.map((user) => this.mapUser(user)) };
  }

  async getByIds(userIds: string[]) {
    const ids = Array.from(new Set((userIds ?? []).map((x) => x.trim()).filter(Boolean)));
    if (ids.length === 0) return { ok: true, users: [] };

    const users = await this.userRepo
      .createQueryBuilder('user')
      .where('user.id IN (:...ids)', { ids })
      .getMany();

    return { ok: true, users: users.map((user) => this.mapUser(user)) };
  }
}
