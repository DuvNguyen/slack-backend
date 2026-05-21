import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;
  const appServiceMock = {
    sendMessage: jest.fn(),
    getMessages: jest.fn(),
    editMessage: jest.fn(),
    toggleReaction: jest.fn(),
    openDirectConversation: jest.fn(),
    listDirectConversations: jest.fn(),
    getMyProfile: jest.fn(),
    updateMyProfile: jest.fn(),
    uploadMyAvatar: jest.fn(),
  };

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        {
          provide: AppService,
          useValue: appServiceMock,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  it('should be defined', () => {
    expect(appController).toBeDefined();
  });
});
