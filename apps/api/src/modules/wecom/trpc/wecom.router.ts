import { createCrudRouter } from '../../../trpc/trpc.helper';

// WecomMessage 只读 Router —— 日志类数据，挂 event:read（与「系统设置 → 运维」页对齐）
const messageRouter = createCrudRouter(
  'WecomMessage',
  {},
  {
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
    permissions: {
      getMany: { resource: 'event', action: 'read' },
      getOne: { resource: 'event', action: 'read' },
    },
  },
);

// WecomEvent 只读 Router —— 同上
const eventRouter = createCrudRouter(
  'WecomEvent',
  {},
  {
    includeCreate: false,
    includeUpdate: false,
    includeDelete: false,
    includeDeleteMany: false,
    permissions: {
      getMany: { resource: 'event', action: 'read' },
      getOne: { resource: 'event', action: 'read' },
    },
  },
);

// 主 Router
export const wecomRouter = {
  message: messageRouter,
  event: eventRouter,
};
