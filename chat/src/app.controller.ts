import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { AppService } from './app.service';

type ProfilePatch = {
  name?: string;
  display_name?: string;
  status_text?: string;
  phone?: string;
};

@Controller('api')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Post('messages')
  send(
    @Headers('x-user-id') userId: string | undefined,
    @Body()
    body: { channelId?: string; conversationId?: string; content: string },
  ) {
    return this.appService.sendMessage(
      userId,
      body.channelId,
      body.conversationId,
      body.content,
    );
  }

  @Get('messages/channel/:channelId')
  listChannel(
    @Headers('x-user-id') userId: string | undefined,
    @Param('channelId') channelId: string,
  ) {
    return this.appService.getMessages(userId, { channelId });
  }

  @Get('messages/conversation/:conversationId')
  listConversation(
    @Headers('x-user-id') userId: string | undefined,
    @Param('conversationId') conversationId: string,
  ) {
    return this.appService.getMessages(userId, { conversationId });
  }

  @Patch('messages/:messageId')
  editMessage(
    @Headers('x-user-id') userId: string | undefined,
    @Param('messageId') messageId: string,
    @Body() body: { content: string },
  ) {
    return this.appService.editMessage(userId, messageId, body.content);
  }

  @Post('messages/:messageId/reactions')
  toggleReaction(
    @Headers('x-user-id') userId: string | undefined,
    @Param('messageId') messageId: string,
    @Body() body: { emoji: string },
  ) {
    return this.appService.toggleReaction(userId, messageId, body.emoji);
  }

  @Post('conversations/direct')
  openDirect(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { workspaceId: string; peerUserId: string },
  ) {
    return this.appService.openDirectConversation(
      userId,
      body.workspaceId,
      body.peerUserId,
    );
  }

  @Get('conversations/direct/:workspaceId')
  listDirect(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.appService.listDirectConversations(userId, workspaceId);
  }

  @Get('profile/me')
  me(@Headers('x-user-id') userId: string | undefined) {
    return this.appService.getMyProfile(userId);
  }

  @Patch('profile/me')
  updateMe(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: ProfilePatch,
  ) {
    return this.appService.updateMyProfile(userId, body);
  }

  @Post('profile/me/status')
  updateStatus(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { status_text?: string },
  ) {
    return this.appService.updateMyProfile(userId, {
      status_text: body.status_text,
    });
  }

  @Post('profile/me/avatar')
  uploadAvatar(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { data_url: string },
  ) {
    return this.appService.uploadMyAvatar(userId, body.data_url);
  }
}
