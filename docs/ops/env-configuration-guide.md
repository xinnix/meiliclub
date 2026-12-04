# 环境变量配置指南

> **配置优先级**：admin「系统设置 → 平台参数」页（DB 存储，热生效）> `.env` 环境变量。
> 首次部署后建议直接在后台维护配置；部署验收用「系统设置 → 系统体检」页（只读检查配置存在性与关键约束）。

所有环境变量统一在根目录 `.env` 配置，各应用共享。

## 基础配置

```bash
PORT=3000                          # API 服务端口
CORS_ORIGIN="*"                    # CORS 来源（生产环境指定域名）
NODE_ENV=development               # 运行环境
```

## JWT 认证

```bash
JWT_SECRET=your-super-secret-jwt-key-change-in-production
JWT_EXPIRES_IN=1h                  # Access Token 过期时间
JWT_REFRESH_EXPIRES_IN=30d         # Refresh Token 过期时间
```

## 数据库

```bash
DATABASE_URL=postgresql://user:password@localhost:5432/dbname
```

## 微信小程序

```bash
WX_APP_ID=your-wechat-app-id
WX_APP_SECRET=your-wechat-app-secret
# 供企微侧边栏/KF 发送小程序卡片使用，通常与 WX_APP_ID 相同
MINIAPP_APPID=your-wechat-app-id
```

## 微信支付

> **关键约束**：`WX_PAY_APP_ID` 必须与小程序 `WX_APP_ID` 一致（JSAPI 下单绑定约束），不一致时支付必失败。

```bash
WX_PAY_APP_ID=your-wechat-pay-app-id
WX_PAY_MCH_ID=your-merchant-id
WX_PAY_API_KEY=your-api-v3-key
WX_PAY_SERIAL_NO=your-certificate-serial-no
WX_PAY_PRIVATE_KEY_PATH=./certs/apiclient_key.pem
WX_PAY_NOTIFY_URL=https://your-domain.com/api/payments/wechat/callback
WX_PAY_SANDBOX=false
```

**微信支付服务商（商户进件/分账，平台参数页为主，env 仅密钥类）：**

服务商凭据（`WX_PAY_SP_*`）在管理后台「平台参数 → 微信支付（服务商）」填写、热更新生效。
唯一走 env 的是进件表单敏感字段的应用层加密密钥（不进库）：

```bash
# 商户进件表单敏感字段 AES-256-GCM 加密密钥（≥32 字符；生产必配）
MERCHANT_SENSITIVE_KEY=your-32-bytes-random-secret-here
```

> **注意**：未配置时回落 SHA256(JWT_SECRET)（仅开发可用）；生产显式配置后不可变更，
> 变更会导致已存进件资料无法解密回显（驳回重提要重填）。

## LLM（AI 生成）

微信客服自动接待与企微侧边栏 Copilot 的模型配置（OpenAI 兼容接口）：

```bash
LLM_API_URL=https://api.deepseek.com/v1
LLM_API_KEY=your-llm-api-key
LLM_MODEL=deepseek-chat
# 可选
LLM_MAX_HISTORY_MESSAGES=20
LLM_SYSTEM_PROMPT_OVERRIDE=
```

## 文件上传

### OSS（推荐）

```bash
FILE_STORAGE_PROVIDER=aliyun-oss
OSS_ENDPOINT=oss-cn-hangzhou.aliyuncs.com
OSS_BUCKET=your-bucket-name
OSS_ACCESS_KEY_ID=your-access-key-id
OSS_ACCESS_KEY_SECRET=your-access-key-secret
OSS_REGION=oss-cn-hangzhou
```

### 本地存储（开发用）

```bash
FILE_STORAGE_PROVIDER=local
UPLOAD_PATH=./uploads
SERVER_URL=http://localhost:3000
```

## 区域码（扫码就近匹配门店）

```bash
# 区域码落地页托管基地址（API 公网域名；admin 生成二维码时拼接 PUBLIC_SCAN_BASE_URL/scan/a/<code>）
# 未配置时默认 http://localhost:3030（本地开发）
PUBLIC_SCAN_BASE_URL=https://api.example.com
```

## 生产环境检查清单

| 变量                   | 要求                                        |
| ---------------------- | ------------------------------------------- |
| `JWT_SECRET`           | ≥32 字符强密钥                              |
| `CORS_ORIGIN`          | 指定具体域名，不用 `*`                      |
| `WX_PAY_NOTIFY_URL`    | HTTPS 域名                                  |
| `WX_PAY_SANDBOX`       | 设为 `false`                                |
| `PUBLIC_SCAN_BASE_URL` | API 公网 HTTPS 域名（区域码落地页同域托管） |
| 证书文件               | 放在 `apps/api/certs/`，已加入 `.gitignore` |

完整配置模板见根目录 `.env.example`。
