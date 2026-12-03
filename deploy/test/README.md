# 美丽俱乐部（meiliclub）线上测试实例部署手册

给罗丽芬定制线联调和演示用，与 luolifen staging 同一台测试机：

- 数据库和缓存都不单起：PostgreSQL 用 1Panel 共享实例（`1panel-network`）里的**专用库**，Redis 用同一实例的**独立 DB 号**，和如故的 key 互不可见（2026-11-28 拍板）。
- api 和 admin 的镜像都来自 `xinnix/meiliclub` 的 `main` 分支（GHCR 的 `latest` 标签），api 启动时自动执行 `prisma migrate deploy`。
- 端口只绑 127.0.0.1，由 1Panel 站点反向代理进来。

访问路径：浏览器或小程序 → 宿主机站点（HTTPS）→ `127.0.0.1:3031`（admin 容器里的 nginx）→ 后台页面；`/trpc`、`/api/`（含 SSE）、`/sidebar/`、`WW_verify_*`、`/images/`、`/avatars/` 由它转给 api 容器。

未含 landing（如故营销站，罗丽芬线用不到）；需要时再取 3032。

## 测试机端口分配（全机）

| 宿主机端口 | 归属                    | 绑定      | 容器内 | 说明                                                                      |
| ---------- | ----------------------- | --------- | ------ | ------------------------------------------------------------------------- |
| 3000       | wesale-api-prod         | 0.0.0.0   | 3000   | 如故 API（在跑，勿动）                                                    |
| 3001       | wesale-landing-prod     | 0.0.0.0   | 3001   | 如故 landing（在跑，勿动）                                                |
| 3005       | loom-landing            | 0.0.0.0   | 80     | loom 官网（在跑，勿动）                                                   |
| 8081       | wesale-admin-prod       | 0.0.0.0   | 80     | 如故后台（在跑，勿动）                                                    |
| 8011       | luolifen-staging-server | 127.0.0.1 | 8001   | 一物一码测试 API（luolifen-mono `deploy/staging/`）                       |
| 8082       | luolifen-staging-admin  | 127.0.0.1 | 80     | 一物一码测试后台（原 8081 撞如故后台，已改）                              |
| 3030       | meiliclub-test-api      | 127.0.0.1 | 3000   | 美丽俱乐部测试 API（本 compose；与本地开发端口一致）                      |
| 3031       | meiliclub-test-admin    | 127.0.0.1 | 80     | 美丽俱乐部测试后台，1Panel 站点指到这里                                   |
| 3306       | 1Panel-mysql            | 127.0.0.1 | 3306   | 1Panel 的 MySQL（在跑；一物一码测试库是其中的专用库）                     |
| 5432       | 1Panel-postgresql       | 0.0.0.0   | 5432   | 1Panel 的 PostgreSQL（在跑；美丽俱乐部测试库是其中的专用库）              |
| 6379       | 1Panel-redis            | 127.0.0.1 | 6379   | 1Panel 的 Redis（在跑；美丽俱乐部和一物一码测试环境各用其中的独立 DB 号） |

规则：一个端口全机只属于一个服务；在跑的服务不动；新服务一律绑 127.0.0.1、由 1Panel 反代，取号先查这张表。预留 3020（kaiyan 若上机）、3032（meiliclub landing 若需要）。

> 这张表在 luolifen-mono 仓 `deploy/staging/README.md` 有一份副本，改动时两边同步。

⚠️ 既有配置提醒：5432 目前绑在 0.0.0.0（对公网开放）。建议在 1Panel 里改绑 127.0.0.1、维护走 SSH 隧道；这是既有的共享实例配置，本手册只标注、不代改。

## 文件一览

| 文件                 | 作用                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------- |
| `docker-compose.yml` | api、admin 两个常驻容器（数据库和缓存都用 1Panel 共享实例，不自带）                     |
| `.env.example`       | 配置模板，复制为 `.env` 填写（compose 插值 + api 运行时两用）                           |
| `.gitignore`         | 服务器上生成的 `data/` 不入库（`.env`、`uploads/`、`*.pem` 由仓库根的 .gitignore 覆盖） |

## 首次部署

命令都在服务器上的部署目录执行（路径自定，下文用 `/opt/meiliclub-test`）。

### 1. 预检

```bash
ss -lntp | grep -E ':(3030|3031)\b'        # 两个端口没被占用（8011/8082 是 luolifen staging 的，别混）
docker network ls | grep 1panel-network    # 1Panel 的共享网络在（pg、redis 容器都在里面）
free -h                                    # 与 luolifen staging 同机，注意内存余量
```

### 2. 登录镜像仓库

同 luolifen staging 手册第 2 步：GitHub 只读令牌（classic，勾 `read:packages`），然后 `docker login ghcr.io`。

### 3. 域名与站点

1. DNS：把测试域名（暂定 `mall-staging.luolifen.cn`）解析到这台服务器——找罗丽芬在备案域名下加解析（配合清单 ⑤）。
2. 1Panel：网站 → 创建网站 → 反向代理，目标 `http://127.0.0.1:3031`。
3. 给站点申请并开启 HTTPS 证书。

### 4. 在共享实例里建专用库、选 Redis DB 号

```bash
# pg：建专用库和专用账号（容器名以 docker ps 实际为准；也可在 1Panel 数据库界面建）
docker exec 1Panel-postgresql-P7ye psql -U postgres -c \
  "CREATE USER meiliclub_test WITH PASSWORD '换成强密码'; CREATE DATABASE meiliclub_test OWNER meiliclub_test;"

# redis：看哪些 DB 号被占用，选一个空的填到 .env 的 REDIS_DB
docker exec 1Panel-redis-LXMb redis-cli info keyspace
```

**账号、库、DB 号都是新的**：不要复用如故的账号和密码，不要动它的库，redis 不要和它用同一个 DB 号。

### 5. 同步部署目录并准备配置

在本机：

```bash
rsync -av deploy/test/ user@server:/opt/meiliclub-test/
```

在服务器上：

```bash
cd /opt/meiliclub-test
cp .env.example .env && chmod 600 .env
```

必填项：`JWT_SECRET`、`DATABASE_URL`（主机名填 pg 容器名，密码用第 4 步的）、`REDIS_DB`（第 4 步选的空号）。

### 6. 启动

```bash
docker compose up -d --wait
docker compose logs -f api     # 看 migrate deploy 跑完、Nest 起来
```

api 的 entrypoint 会自动执行 `prisma migrate deploy`，空库直接建满表。

### 7. 首次初始化数据

空库没有管理员，从开发机灌一次种子（幂等，可反复跑）：

```bash
# 本机开隧道
ssh -L 5432:127.0.0.1:5432 user@server
# 开发机另一个终端，在 meiliclub 仓库里：
DATABASE_URL='postgresql://meiliclub_test:<密码>@127.0.0.1:5432/meiliclub_test' \
  pnpm --filter @meiliclub/database exec prisma db seed
```

种子会建第一个管理员（superadmin@example.com / password123，**登录后立刻在后台改密**）和 RBAC 权限。

### 8. 录入平台参数

管理端登录 → 平台参数：小程序、企微、微信支付、模型逐项录入。**密钥全部新生成，不沿用如故的**——测试库是空的，不录这些，小程序和 AI 都是死的。

### 9. 验证

浏览器打开站点出现后台登录页、能登录；小程序开发者工具把 API 地址指到 `https://<测试域名>/api` 能拉到数据。

## 日常操作

```bash
docker compose pull api admin && docker compose up -d api admin   # 更新（CI 推 main 出 latest）
docker compose logs -f api
docker exec 1Panel-postgresql-P7ye psql -U meiliclub_test -d meiliclub_test   # 进测试库
docker exec 1Panel-redis-LXMb redis-cli -n <REDIS_DB> info keyspace           # 看缓存 key
docker compose ps                                                 # 状态
```

临时验证某个提交：把 `.env` 里的 `API_TAG` / `ADMIN_TAG` 改成 `main-<短提交号>`，再 `docker compose up -d api admin`。

## 红线

- `.env` 里有密钥，不要提交、不要外发。
- 共享实例里的东西都是**专用**的：pg 用专用库和专用账号，redis 用独立 DB 号——不要复用如故的账号密码、库和 DB 号，不要动它的数据，也不要改共享实例本身的配置（要改在 1Panel 里改）。
- 5432 目前对公网开放（既有配置）：建议尽快在 1Panel 改绑 127.0.0.1，维护走 SSH 隧道。
- `latest` 是 main 分支的镜像；验证某个提交用 `main-<短提交号>` 标签（CI 对每次 push 都打）。
