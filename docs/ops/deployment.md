# 部署指南

## 双环境域名架构（生产 remo / 开发 wesale）

生产与开发通过「域名 + 企微应用」双维度隔离，互不干扰：

|          | 生产环境                                                        | 开发环境                                                          |
| -------- | --------------------------------------------------------------- | ----------------------------------------------------------------- |
| 域名     | `remo.classmaster.cn`（admin 子域 `admin-remo.classmaster.cn`） | `wesale.classmaster.cn`                                           |
| 运行位置 | 服务器容器（`docker-compose.prod.yml` + ghcr 镜像）             | 本机 dev（openresty → frps → frpc → `host.docker.internal:3000`） |
| 企微应用 | 生产自建应用 + 生产客服账号（独立 agentid/secret/token/aeskey） | 开发自建应用 + 开发客服账号                                       |
| 数据库   | 1Panel PostgreSQL `wesale-prod`                                 | 本机 postgres                                                     |

### 生产主域路由表（openresty，`remo.classmaster.cn` server 块）

| 路径             | 转发到           | 说明                                                                  |
| ---------------- | ---------------- | --------------------------------------------------------------------- |
| `/`              | `127.0.0.1:3001` | landing 官网                                                          |
| `/api/`          | `127.0.0.1:3000` | REST 全量（含支付/KF/OAuth 回调）；**SSE 必须 `proxy_buffering off`** |
| `/sidebar/`      | `127.0.0.1:3000` | 企微侧边栏 H5（API 容器托管）                                         |
| `/scan/`         | `127.0.0.1:3000` | 区域码扫码 H5 落地页（API 容器托管；二维码烧进物料，漏配则物料作废）  |
| `^~ /images/`    | `127.0.0.1:3000` | 上传文件（express.static 挂根）                                       |
| `~ ^/WW_verify_` | `127.0.0.1:3000` | 企微域名归属验证文件（可信域名校验）                                  |

```nginx
# 公共代理头（每个 location 内或 include）
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;

location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_read_timeout 300s;
    proxy_buffering off;   # 侧边栏 /api/sidebar/analyze 是 SSE 流式，缓冲会毁掉流式体验
    proxy_cache off;
}
location /sidebar/       { proxy_pass http://127.0.0.1:3000; }
location /scan/          { proxy_pass http://127.0.0.1:3000; }
location ^~ /images/     { proxy_pass http://127.0.0.1:3000; }
location ~ ^/WW_verify_  { proxy_pass http://127.0.0.1:3000; }
location /               { proxy_pass http://127.0.0.1:3001; }  # landing 兜底
```

主域**不需要** `/trpc`：admin 走独立子域，admin 容器内 nginx 自带 `/trpc`、`/api/` 反代到 api 容器（见根目录 `nginx.conf`）。

### admin 子域（`admin-remo.classmaster.cn`）

整域一条反代即可（admin 容器 80 → 宿主 8081）：

```nginx
location / { proxy_pass http://127.0.0.1:8081; }
```

> **域名必须是「一级子域」**（横杠命名 `admin-remo`，而非 `admin.remo`）：服务器现有证书为泛域名 `*.classmaster.cn`，只覆盖一级子域，二级子域（`admin.remo.…`）会证书不匹配。

### 开发域（`wesale.classmaster.cn`）

openresty 现有站点保持「整域 → frps vhost → frpc → 本机 3000」不动。本地联调需要临时恢复时，把生产主域的 `/api/`、`/sidebar/`（按需含 `/images/`、`/WW_verify_`）的 `proxy_pass` 临时指回 frps 端口即可；两种模式不共存。

### 生产环境配置要点

- `PUBLIC_API_URL=https://remo.classmaster.cn`（平台参数页/DB，热生效）：支付/侧边栏回调自动派生为 `/api/...`，落在本生产主域
- `PUBLIC_SCAN_BASE_URL`（平台参数「基础」组，热生效）：区域码落地页域名，默认派生自 PUBLIC_API_URL；扫码域与 API 域不同时手动覆盖，且该域的 server 块必须含 `/scan/` 与 `/api/` 两条 location（URL 直接烧进二维码物料，投放前务必扫码验证）
- `SIDEBAR_EXTERNAL_URL=https://remo.classmaster.cn/sidebar/`
- 企微参数（CORP*ID/AGENT_ID/SECRET/CALLBACK_TOKEN/CALLBACK_AES_KEY）填**生产自建应用**（微信客服的 Secret / 回调 Token / EncodingAESKey 常规留空即可自动复用主应用配置，仅旧独立版微信客服后台需单独填写）；可信域名 `remo.classmaster.cn` 的 `WW_verify*\*.txt` 需放进生产 api 容器 uploads 根（`docker cp`）
- 小程序后台 `request 合法域名` 需加 `remo.classmaster.cn`（若开发/生产共用同一小程序）
- admin 平台参数页配置优先于 env，改完即热生效；「系统体检」页核验配置完整性

### 首次上线步骤（按序执行）

1. **DNS**（域名控制台）：`remo.classmaster.cn`、`admin-remo.classmaster.cn` A 记录 → `111.229.4.238`
2. **1Panel 建站点**：
   - `remo.classmaster.cn`：反代类型，先指向 `http://127.0.0.1:3001`（landing）；申请 Let's Encrypt 证书并开启 HTTPS
   - `admin-remo.classmaster.cn`：反代 `http://127.0.0.1:8081`；HTTPS 直接复用泛域名证书 `*.classmaster.cn`（域名须为一级子域，见上节说明）
3. **改主域 location**：按上方「生产主域路由表」在站点配置中加入 5 条 location（`/api/`、`/sidebar/`、`^~ /images/`、`~ ^/WW_verify_`、`/` 兜底）；保存后 1Panel 会自动 reload openresty（可先在容器内 `nginx -t` 校验）
4. **拉镜像启动**（生产 api/admin/landing 三容器，端口映射 3000/8081/3001 已在 compose 就绪）：
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.prod pull
   docker compose -f docker-compose.prod.yml --env-file .env.prod up -d
   ```
   首次启动 entrypoint 自动执行 `prisma migrate deploy`
5. **生产参数配置**：登录 `admin-remo.classmaster.cn`（初始管理员见 seed），「系统设置 → 平台参数」逐组填入生产值（基础/小程序/支付/企微/客服/侧边栏/LLM），「系统体检」页核验无红色项
6. **企微后台（生产应用）**：
   - **自建应用（统一回调）**：新建生产自建应用 → 在「应用管理 → 自建应用 → 接收消息 → 设置API接收」填写统一回调 URL `https://remo.classmaster.cn/api/wecom/callback`（与平台参数「企业微信」组回调 Token / EncodingAESKey 一致），事件类型勾选「微信客服消息和事件」及所需客户联系事件（历史路径 `/api/wecom/callback/:configId` 与 `/api/wechat-kf/callback` 作为兼容端点保留）→ 可信域名 `remo.classmaster.cn` → 下载 `WW_verify_*.txt` 放进生产 api 容器 uploads 根：
     ```bash
     docker cp ~/Downloads/WW_verify_xxxx.txt <api容器名>:/app/uploads/
     ```
   - **微信客服授权与账号绑定**：进入「应用管理 → 微信客服 → API」：① 在「可调用接口的应用」勾选该生产自建应用；② 在「通过API管理微信客服账号 · 企业内部开发」将对应品牌的客服账号绑定给该自建应用（企微微信客服页无独立回调 URL/Token/AESKey 输入框，`kf_msg_or_event` 走上方自建应用统一回调 `/api/wecom/callback`；平台参数「微信客服接入」组的 Secret 与回调 Token/EncodingAESKey 常规留空即可自动复用主应用配置，仅旧独立版 `kf.weixin.qq.com` 需单独填写）
   - **侧边栏**：生产应用「聊天工具栏」主页 URL 配 `https://remo.classmaster.cn/sidebar/`（登录资格由员工管理在职员工决定）
7. **小程序后台**（如共用小程序）：`request 合法域名` 追加 `remo.classmaster.cn`

### 生产验证清单（curl + 真机）

```bash
# 路由层
curl -sI https://remo.classmaster.cn/ | head -1                 # → 200（landing HTML）
curl -s https://remo.classmaster.cn/api/health                  # → api 响应
curl -sI https://remo.classmaster.cn/sidebar/ | head -5         # → 200 且 Cache-Control: no-cache
curl -sI https://remo.classmaster.cn/images/<已有文件> | head -1 # → 200
curl -sI https://remo.classmaster.cn/WW_verify_<生产应用文件名>.txt | head -1  # → 200
curl -sI https://admin-remo.classmaster.cn/ | head -1           # → 200（admin HTML）
```

- **admin 功能**：登录（tRPC `/trpc` 同域）→ 列表页加载 → 图片上传（`/api/upload`）→ 封面图回显
- **SSE 流式**：侧边栏「分析」生成时事件应增量到达（`proxy_buffering off` 生效）；可 `curl -N` 直接打 `/api/sidebar/analyze` 观察
- **企微真机**：生产客服号发消息 → AI 自动回复；聊天工具栏打开侧边栏 → OAuth → 画像 → 3 策略生成 → 发送
- **开发域回归**：`wesale.classmaster.cn` 现有链路（KF 回调到本机、侧边栏联调）不受影响，抽查即可

## Docker 部署（推荐）

### 1. 环境变量

复制 `.env.example` 为 `.env`，修改以下配置：

| 变量                | 说明                     | 必须修改           |
| ------------------- | ------------------------ | ------------------ |
| `JWT_SECRET`        | JWT 签名密钥             | 是                 |
| `CORS_ORIGIN`       | 允许的前端域名           | 是                 |
| `DATABASE_URL`      | PostgreSQL 连接串        | 是                 |
| `WX_PAY_NOTIFY_URL` | 微信支付回调（需 HTTPS） | 是                 |
| `WX_PAY_SANDBOX`    | 支付沙箱模式             | 是（生产设 false） |

### 2. Dockerfile

API 服务使用多阶段构建：

```dockerfile
# 构建阶段
FROM node:20-alpine AS builder
WORKDIR /app
COPY . .
RUN corepack enable && pnpm install --frozen-lockfile
RUN pnpm run build

# 运行阶段
FROM node:20-alpine AS runner
WORKDIR /app
COPY --from=builder /app .
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
```

### 3. 数据库迁移

容器启动时自动执行迁移（通过 entrypoint 脚本）：

```bash
#!/bin/sh
npx prisma migrate deploy
node apps/api/dist/main.js
```

也可手动执行：

```bash
docker exec <container> npx prisma migrate deploy
```

### 4. 健康检查

API 服务提供健康检查端点：

```bash
curl http://localhost:3000/health
```

Docker Compose 配置：

```yaml
healthcheck:
  test: ['CMD', 'curl', '-f', 'http://localhost:3000/health']
  interval: 30s
  timeout: 10s
  retries: 3
```

## 部署检查清单

### 部署前

- [ ] `.env` 所有生产变量已配置
- [ ] `JWT_SECRET` 已替换为强密钥（≥32 字符）
- [ ] `CORS_ORIGIN` 已指定具体域名
- [ ] 微信小程序 AppID/AppSecret 已配置
- [ ] 微信支付证书已放置到 `apps/api/certs/`
- [ ] OSS Bucket 已创建并配置 CORS
- [ ] 数据库迁移已测试（`prisma migrate dev` 本地验证）

### 部署后

- [ ] 健康检查端点返回 200
- [ ] 管理后台可正常登录
- [ ] 「系统设置 → 系统体检」页无红色缺失/失败项（DB/Redis 连通、支付密钥、LLM、侧边栏白名单等）
- [ ] 「系统设置 → 平台参数」页已维护企微/客服/支付/LLM 配置（DB 优先，热生效）
- [ ] 小程序可正常授权登录
- [ ] 文件上传功能正常
- [ ] 微信支付流程可完成

## 常见问题

### Prisma 迁移失败

确认 `DATABASE_URL` 正确且数据库可连接。Docker 中需确保 Prisma CLI 可解析：

```bash
# 检查迁移状态
npx prisma migrate status
# 手动应用迁移
npx prisma migrate deploy
```

### 微信支付回调失败

1. `WX_PAY_NOTIFY_URL` 必须为 HTTPS
2. 服务器可从外网访问
3. 证书文件路径正确
4. API v3 密钥正确
