# Backend API (NestJS + tRPC)

## 架构

- **tRPC Router** — Admin 端强类型 API，所有 CRUD 操作
- **REST Controller** — 外部/小程序 API，标准 HTTP 端点
- **Service** — 业务逻辑层，应继承 BaseService

## 关键模式

### Service 必须继承 BaseService

```typescript
export class XxxService extends BaseService<Xxx> {
  constructor(prisma: PrismaService) {
    super(prisma, 'xxx');
  }
}
```

### Router 优先使用 createCrudRouter

```typescript
export const xxxRouter = createCrudRouter({
  model: 'xxx',
  service: XxxService,
  schemas: { createInput: CreateXxxSchema, updateInput: UpdateXxxSchema },
  // 可选：searchFields, filterableFields, auth 配置
});
```

### 自定义 procedure 用 createCrudRouterWithCustom

```typescript
export const xxxRouter = createCrudRouterWithCustom(
  { /* CRUD 配置 */ },
  (t) => ({
    customAction: protectedProcedure.input(...).mutation(...),
  })
);
```

## 目录结构

```
src/
├── modules/<name>/       # 业务模块
│   ├── <name>.service.ts
│   ├── <name>.router.ts
│   └── <name>.controller.ts  # 可选，REST 端点
├── trpc/
│   ├── app.router.ts     # 路由注册
│   └── trpc.helper.ts    # createCrudRouter 工厂
├── common/
│   └── base.service.ts   # CRUD 基类
└── shared/services/      # 共享服务（文件存储等）
```

## 注意事项

- tRPC 路由在 `app.router.ts` 中注册
- REST Controller 需要 `@Controller()` 装饰器
- userId 注入：BaseService 自动处理 `createdById`/`updatedById`
- 数据隔离：User 端查询必须加 `where: { userId }`
- **图片 URL 约定**：数据库存相对路径（如 `images/merchant_gallery/xxx.jpg`），出口由 tRPC 中间件 / TransformInterceptor 拼装 SERVER_URL，写入由 file-url Prisma 扩展剥离域名（`shared/utils/file-url.ts` 白名单驱动）。新模块的图片字段命名在白名单内即可自动生效；REST service 直写图片字段需显式调 `stripFileUrl`（不走 extended client）

## Agent 循环内核与编排双源（2026-10-13 归一）

- **工具循环单源**：三场景（Boss/KF/mall）的工具循环一律走 `modules/agent-runtime/services/agent-loop.ts` 的 `runToolLoop`（流式 `streaming: true`；JSON 出参契约传 `output: { parse, retryInstruction }`）。新场景禁止再手写 agent loop——只写场景壳（prompt 组装、身份上下文、出参解析）
- **工具注册表单源**：`ToolRegistryService`（zod + 白名单 + 身份硬绑定 + 审计）是唯一工具层；各场景用独立注册表实例（KF_TOOL_REGISTRY/MALL_TOOL_REGISTRY token）
- **编排双源**：AgentPipeline 默认管线只在 seed 里 upsert（出厂默认），DB 行是运营权威（Admin 可改）；新场景默认管线沿用 seed upsert 模式，禁止运行时从代码读默认值覆盖 DB
