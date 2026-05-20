import {
  Body,
  Controller,
  Get,
  Headers,
  Patch,
  Post,
  Query,
  Redirect,
  UnauthorizedException,
} from '@nestjs/common';
import { AppService } from './app.service';

@Controller('api/v1')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Post('auth/signup')
  signup(
    @Body()
    body: {
      email: string;
      password: string;
      name?: string;
      username?: string;
    },
  ) {
    return this.appService.signup(
      body.email,
      body.password,
      body.name,
      body.username,
    );
  }

  @Post('auth/signin')
  signin(@Body() body: { email: string; password: string }) {
    return this.appService.signin(body.email, body.password);
  }

  @Get('auth/google/start')
  @Redirect()
  googleStart(
    @Query('next') next?: string,
    @Query('invite_token') inviteToken?: string,
  ) {
    return { url: this.appService.buildGoogleAuthUrl(next, inviteToken) };
  }

  @Get('auth/google/callback')
  @Redirect()
  async googleCallback(
    @Query('code') code?: string,
    @Query('state') state?: string,
  ) {
    return { url: await this.appService.googleCallback(code, state) };
  }

  @Post('auth/refresh-token')
  refresh(@Body() body: { refresh_token: string }) {
    return this.appService.refresh(body.refresh_token);
  }

  @Post('auth/signout')
  signout(@Body() body: { refresh_token: string }) {
    return this.appService.signout(body.refresh_token);
  }

  @Post('auth/validate-access-token')
  validateAccessToken(@Body() body: { access_token: string }) {
    return this.appService.validateAccessToken(body.access_token);
  }

  @Get('users/me')
  me(@Headers('x-user-id') userId?: string) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return this.appService.me(userId);
  }

  @Patch('users/me')
  updateMe(
    @Headers('x-user-id') userId: string | undefined,
    @Body()
    body: {
      name?: string;
      display_name?: string;
      avatar_url?: string;
      avatar_public_id?: string;
      username?: string;
      status_text?: string;
      phone?: string;
    },
  ) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return this.appService.updateMe(userId, body);
  }

  @Post('users/by-usernames')
  byUsernames(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { usernames: string[] },
  ) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return this.appService.getByUsernames(body.usernames ?? []);
  }

  @Post('users/by-ids')
  byIds(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { user_ids: string[] },
  ) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return this.appService.getByIds(body.user_ids ?? []);
  }

  @Post('users/by-email')
  byEmail(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { emails: string[] },
  ) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return this.appService.getByEmails(body.emails ?? []);
  }
}
