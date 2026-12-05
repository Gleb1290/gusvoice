// The activity store records affected scopes in its outbox together with the deletion.
export {
  clearBotActivities as clearActivityForBot,
  clearBotChannelActivity as clearActivityOnVoiceExit,
  clearBotServerActivities as clearActivityForServer,
} from './botActivity.js';
