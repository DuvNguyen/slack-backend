import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';
import { RefreshToken } from './entities/refresh-token.entity';
import { GlobalRole, User } from './entities/user.entity';
import { RedisSessionService } from './redis-session.service';

type GoogleTokenResponse = {
  access_token?: string;
  id_token?: string;
  token_type?: string;
  expires_in?: number;
};

type GoogleUserInfo = {
  email?: string;
  name?: string;
  picture?: string;
  verified_email?: boolean;
};

type JwtTokenPayload = {
  sub: string;
  email: string;
  role: GlobalRole;
  type: 'access' | 'refresh';
};

@Injectable()
export class AppService {
  private readonly jwtSecret = process.env.JWT_SECRET ?? 'dev-secret-change-me';
  private readonly accessTtlSec = Number(
    process.env.JWT_ACCESS_TTL_SEC ?? 3600,
  );
  private readonly refreshTtlSec = Number(
    process.env.JWT_REFRESH_TTL_SEC ?? 604800,
  );
  private readonly googleClientId = process.env.GOOGLE_CLIENT_ID ?? '';
  private readonly googleClientSecret = process.env.GOOGLE_CLIENT_SECRET ?? '';
  private readonly googleRedirectUri = process.env.GOOGLE_REDIRECT_URI ?? '';
  private readonly frontendBaseUrl =
    process.env.FRONTEND_BASE_URL ?? 'http://localhost:3005';

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(RefreshToken)
    private readonly refreshTokenRepo: Repository<RefreshToken>,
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
    return (
      this.slugifyUsername(local) || `user-${Date.now().toString().slice(-6)}`
    );
  }

  private async ensureUniqueUsername(rawBase: string) {
    const base =
      this.slugifyUsername(rawBase) ||
      `user-${Date.now().toString().slice(-6)}`;
    let candidate = base;
    let suffix = 1;

    while (await this.userRepo.exists({ where: { username: candidate } })) {
      const postfix = `-${suffix++}`;
      candidate = `${base.slice(0, Math.max(1, 32 - postfix.length))}${postfix}`;
    }

    return candidate;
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

  private normalizeNext(next?: string) {
    if (!next || !next.startsWith('/')) return '/workspaces';
    return next;
  }

  private issueAuthPayload(user: User) {
    const accessToken = jwt.sign(
      { sub: user.id, email: user.email, role: user.role, type: 'access' },
      this.jwtSecret,
      {
        expiresIn: this.accessTtlSec,
      },
    );
    const refreshToken = jwt.sign(
      { sub: user.id, email: user.email, role: user.role, type: 'refresh' },
      this.jwtSecret,
      {
        expiresIn: this.refreshTtlSec,
      },
    );
    return { accessToken, refreshToken };
  }

  private async persistRefreshToken(userId: string, refreshToken: string) {
    await this.refreshTokenRepo.save(
      this.refreshTokenRepo.create({
        token: refreshToken,
        userId,
        expiresAt: new Date(Date.now() + this.refreshTtlSec * 1000),
      }),
    );
    await this.redisSession.setRefreshToken(
      refreshToken,
      userId,
      this.refreshTtlSec,
    );
  }

  buildGoogleAuthUrl(next?: string, inviteToken?: string) {
    if (
      !this.googleClientId ||
      !this.googleClientSecret ||
      !this.googleRedirectUri
    ) {
      throw new BadRequestException('Google OAuth is not configured');
    }

    const state = jwt.sign(
      {
        type: 'google_oauth_state',
        next: this.normalizeNext(next),
        invite_token: inviteToken?.trim() || null,
      },
      this.jwtSecret,
      { expiresIn: 600 },
    );

    const params = new URLSearchParams({
      client_id: this.googleClientId,
      redirect_uri: this.googleRedirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'offline',
      prompt: 'consent',
      state,
    });

    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }

  private async getGoogleUserFromCode(code: string) {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.googleClientId,
        client_secret: this.googleClientSecret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: this.googleRedirectUri,
      }),
    });

    const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
    if (!tokenRes.ok || !tokenData.access_token) {
      throw new UnauthorizedException('Google token exchange failed');
    }

    const userRes = await fetch(
      'https://www.googleapis.com/oauth2/v2/userinfo',
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      },
    );

    const userData = (await userRes.json()) as GoogleUserInfo;
    if (!userRes.ok || !userData.email) {
      throw new UnauthorizedException('Cannot fetch Google profile');
    }

    return userData;
  }

  private async upsertGoogleUser(profile: GoogleUserInfo) {
    const normalizedEmail = profile.email!.trim().toLowerCase();
    let user = await this.userRepo.findOne({
      where: { email: normalizedEmail },
    });

    if (!user) {
      const username = await this.ensureUniqueUsername(
        this.fallbackUsernameFromEmail(normalizedEmail),
      );
      user = this.userRepo.create({
        email: normalizedEmail,
        username,
        passwordHash: null,
        name: profile.name?.trim() || null,
        displayName: profile.name?.trim() || null,
        avatarUrl: profile.picture?.trim() || null,
        avatarPublicId: null,
        statusText: null,
        phone: null,
        role: GlobalRole.MEMBER,
        authProvider: 'google',
        emailVerifiedAt: profile.verified_email ? new Date() : null,
      });
    } else {
      user.authProvider =
        user.authProvider === 'local' ? 'local+google' : user.authProvider;
      if (!user.avatarUrl && profile.picture)
        user.avatarUrl = profile.picture.trim();
      if (!user.displayName && profile.name)
        user.displayName = profile.name.trim();
      if (!user.name && profile.name) user.name = profile.name.trim();
      if (!user.emailVerifiedAt && profile.verified_email)
        user.emailVerifiedAt = new Date();
    }

    return this.userRepo.save(user);
  }

  async googleCallback(code?: string, state?: string) {
    if (!code || !state) {
      throw new UnauthorizedException('Missing google callback params');
    }

    let payload: { type: string; next?: string; invite_token?: string | null };
    try {
      payload = jwt.verify(state, this.jwtSecret) as {
        type: string;
        next?: string;
        invite_token?: string | null;
      };
    } catch {
      throw new UnauthorizedException('Invalid OAuth state');
    }

    if (payload.type !== 'google_oauth_state') {
      throw new UnauthorizedException('Invalid OAuth state type');
    }

    const googleUser = await this.getGoogleUserFromCode(code);
    const user = await this.upsertGoogleUser(googleUser);
    const { accessToken, refreshToken } = this.issueAuthPayload(user);
    await this.persistRefreshToken(user.id, refreshToken);

    const callbackUrl = new URL('/auth/google/callback', this.frontendBaseUrl);
    callbackUrl.searchParams.set('access_token', accessToken);
    callbackUrl.searchParams.set('refresh_token', refreshToken);
    callbackUrl.searchParams.set('next', this.normalizeNext(payload.next));
    if (payload.invite_token) {
      callbackUrl.searchParams.set('invite_token', payload.invite_token);
    }

    return callbackUrl.toString();
  }

  async signup(
    email: string,
    password: string,
    name?: string,
    username?: string,
  ) {
    const normalizedEmail = email.trim().toLowerCase();
    const exists = await this.userRepo.exists({
      where: { email: normalizedEmail },
    });
    if (exists) {
      throw new ConflictException('Email already exists');
    }

    const normalizedUsername = await this.ensureUniqueUsername(
      username ?? this.fallbackUsernameFromEmail(normalizedEmail),
    );
    if (!normalizedUsername) {
      throw new ConflictException('Invalid username');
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
      authProvider: 'local',
      emailVerifiedAt: null,
    });

    const saved = await this.userRepo.save(user);
    return { ok: true, user: this.mapUser(saved) };
  }

  async signin(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.userRepo.findOne({
      where: { email: normalizedEmail },
    });
    if (!user || !user.passwordHash)
      throw new UnauthorizedException('Invalid credentials');

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');

    const { accessToken, refreshToken } = this.issueAuthPayload(user);
    await this.persistRefreshToken(user.id, refreshToken);

    return {
      ok: true,
      access_token: accessToken,
      refresh_token: refreshToken,
      user: this.mapUser(user),
    };
  }

  async refresh(refreshToken: string) {
    let payload: JwtTokenPayload;
    try {
      payload = jwt.verify(refreshToken, this.jwtSecret) as JwtTokenPayload;
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (payload?.type !== 'refresh')
      throw new UnauthorizedException('Invalid refresh token type');

    const tokenInRedis = await this.redisSession.hasRefreshToken(refreshToken);
    const tokenRow = await this.refreshTokenRepo.findOne({
      where: { token: refreshToken, expiresAt: MoreThan(new Date()) },
    });
    if (!tokenInRedis && !tokenRow)
      throw new UnauthorizedException('Refresh token expired or revoked');

    const user = await this.userRepo.findOne({ where: { id: payload.sub } });
    if (!user) throw new UnauthorizedException('User not found');

    const accessToken = jwt.sign(
      { sub: user.id, email: user.email, role: user.role, type: 'access' },
      this.jwtSecret,
      {
        expiresIn: this.accessTtlSec,
      },
    );

    if (!tokenInRedis) {
      await this.redisSession.setRefreshToken(
        refreshToken,
        user.id,
        this.refreshTtlSec,
      );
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

    let payload: JwtTokenPayload;
    try {
      payload = jwt.verify(accessToken, this.jwtSecret) as JwtTokenPayload;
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
    if (typeof input.display_name === 'string')
      user.displayName = input.display_name.trim() || null;
    if (typeof input.avatar_url === 'string')
      user.avatarUrl = input.avatar_url.trim() || null;
    if (typeof input.avatar_public_id === 'string')
      user.avatarPublicId = input.avatar_public_id.trim() || null;
    if (typeof input.status_text === 'string')
      user.statusText = input.status_text.trim() || null;
    if (typeof input.phone === 'string')
      user.phone = input.phone.trim() || null;
    if (typeof input.username === 'string' && input.username.trim()) {
      const normalized = this.slugifyUsername(input.username);
      if (!normalized) throw new ConflictException('Invalid username');
      const exists = await this.userRepo.findOne({
        where: { username: normalized },
      });
      if (exists && exists.id !== user.id)
        throw new ConflictException('Username already exists');
      user.username = normalized;
    }

    const saved = await this.userRepo.save(user);
    return { ok: true, user: this.mapUser(saved) };
  }

  async getByUsernames(usernames: string[]) {
    const normalized = Array.from(
      new Set(
        (usernames ?? []).map((u) => this.slugifyUsername(u)).filter(Boolean),
      ),
    );
    if (normalized.length === 0) return { ok: true, users: [] };

    const users = await this.userRepo
      .createQueryBuilder('user')
      .where('user.username IN (:...usernames)', { usernames: normalized })
      .getMany();

    return { ok: true, users: users.map((user) => this.mapUser(user)) };
  }

  async getByIds(userIds: string[]) {
    const ids = Array.from(
      new Set((userIds ?? []).map((x) => x.trim()).filter(Boolean)),
    );
    if (ids.length === 0) return { ok: true, users: [] };

    const users = await this.userRepo
      .createQueryBuilder('user')
      .where('user.id IN (:...ids)', { ids })
      .getMany();

    return { ok: true, users: users.map((user) => this.mapUser(user)) };
  }

  async getByEmails(emails: string[]) {
    const normalized = Array.from(
      new Set(
        (emails ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean),
      ),
    );
    if (normalized.length === 0) return { ok: true, users: [] };

    const users = await this.userRepo
      .createQueryBuilder('user')
      .where('LOWER(user.email) IN (:...emails)', { emails: normalized })
      .getMany();

    return { ok: true, users: users.map((user) => this.mapUser(user)) };
  }
}
