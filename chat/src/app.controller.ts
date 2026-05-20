import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { AppService } from './app.service';

@Controller('api')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Post('messages')
  send(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { channelId?: string; conversationId?: string; content: string },
  ) {
    return this.appService.sendMessage(userId, body.channelId, body.conversationId, body.content);
  }

  @Get('messages/channel/:channelId')
  listChannel(@Headers('x-user-id') userId: string | undefined, @Param('channelId') channelId: string) {
    return this.appService.getMessages(userId, { channelId });
  }

  @Get('messages/conversation/:conversationId')
  listConversation(@Headers('x-user-id') userId: string | undefined, @Param('conversationId') conversationId: string) {
    return this.appService.getMessages(userId, { conversationId });
  }

  @Post('conversations/direct')
  openDirect(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { workspaceId: string; peerUserId: string },
  ) {
    return this.appService.openDirectConversation(userId, body.workspaceId, body.peerUserId);
  }

  @Get('conversations/direct/:workspaceId')
  listDirect(@Headers('x-user-id') userId: string | undefined, @Param('workspaceId') workspaceId: string) {
    return this.appService.listDirectConversations(userId, workspaceId);
  }
}
