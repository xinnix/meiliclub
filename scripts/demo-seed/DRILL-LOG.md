# DRILL-LOG — 演示造数 dev 演练记录（2026-12-10/11）

> 环境：本地 dev 库（meiliclub PG + mono `yima-dev` MySQL），API localhost:3030。
> 验收标准：每个造数脚本连跑两遍、第二遍零新增；verify 三档全过。
> manifest 运行态在 `scripts/demo-seed/.state/`（已 gitignore）；行 id 清单已复制到 §三。

## 一、幂等演练（每脚本两遍）

| 脚本                    | 第一遍                                                                | 第二遍                                | 结论        |
| ----------------------- | --------------------------------------------------------------------- | ------------------------------------- | ----------- |
| `mono/seed.ts`          | 新增 1（门店）/ 跳过 8                                                | **新增 0** / 跳过 9                   | ✅ 幂等     |
| `seed-meiliclub.ts`     | 新增 6 / 跳过 12 → 二跑 0/18 → 三跑（无 mock）0/16 → 四跑（mock）0/18 | ✅ 幂等                               |
| `seed-issue-history.ts` | 新增 24 / 跳过 0                                                      | **新增 0** / 跳过 24                  | ✅ 幂等     |
| `seed-health.ts`        | 新增 3 / 跳过 0                                                       | **新增 0** / 跳过 3（又复跑一遍 0/3） | ✅ 幂等     |
| `reset-demo.ts`         | --dry-run 5 单待复位 → 实跑复位 5 单 POPPED→PENDING                   | **复位 0 单** / 余额核对 OK           | ✅ 复位幂等 |

seed-meiliclub 口径说明：无 `--with-mock-employees` 跳过 16（staging 口径）；带旗标跳过 18（dev 口径，多 2 条 mock Employee）。

## 二、验收断言（verify.ts 三档）

**静态（默认档）13/13 通过**，要点：

- §B1 演示门店：mono `dealer_dealer.id=1254` isStore=1 + PG `Store.externalId=1254` ACTIVE
- §B2 登录链：小芳 `user_expert=107` ↔ `base_sys_user=8742` ↔ `staff_staff=990011`；店长 `8743` role=store_manager dealerId=1254
- §B3 员工积分：balance=500 ≥ 最小礼品价 149（冰锤）
- §B4 券模板×2：`tpl-demo-redeem-0001`（REDEEM）+ `tpl-demo-storevisit-0002`（STORE_VISIT，scope 含 Store.id）
- §B5 商品×2：面霜 299 元 + 补水套餐 398 元（stock>0）；serviceItemId 映射 SkinServiceItem ACTIVE
- §B6 SkinTip 池：ACTIVE=22，医疗宣称词命中 0
- §B7 策略：`strategy-skin-test-suggest-001` ENABLED + `tpl-skin-suggest-0001` ACTIVE
- §B8 发卡漏斗：发放=24 已领=14 已核销=6（漏斗严格递减）
- §B9 健康快照：2026-12-10 GREEN(100) / 12-09 YELLOW(66.7) / 12-08 GREEN(100)

**--e2e 核销链路 16/16 通过**：user JWT REST 领到店券 → 0 元 STORE_COUPON 订单建单 → 影子行（换会话同构预插）→ staff JWT REST 核销 → 订单 COMPLETED / 券 REDEEMED / 应结凭证 39800 分 PENDING。核销产生的券/订单/应结行已记 manifest。

**--trigger 策略触发 14/14 通过**：直插 `behavior.skin_test_completed` 事件（userId=u_demo_wang）→ 等补扫 Cron（2 分钟）→ MarketingRun `SUGGESTED`，subject=CONTACT 桥命中王女士 Contact。

## 三、造出行 id 清单（manifest 快照）

**mono（yima-dev）**：门店 `dealer_dealer.id=1254`；admin 账号 `base_sys_user` 8742（demo_xiaofang）/ 8743（demo_dianzhang）；员工 `staff_staff` 990011 / 990012；美容师 `user_expert.id=107`。

**meiliclub（PG）**：

| 表                     | 行                                                                            |
| ---------------------- | ----------------------------------------------------------------------------- |
| Dealer / Store         | `cmx378p9b000bpmqdap49y0wy` / `73e0f74e3ff431745e664445`（externalId=1254）   |
| StoreStaff             | `8aaf8f80410d049d6af6efd3`（externalId=107，phone 配对 mock Employee）        |
| Employee（mock）       | `cmxi6k0ps…` / `cmxi6k0q8…`（wecomUserid demo_wecom_xf / demo_wecom_dz）      |
| Product ×2             | `cmxi6k0rb…` / `cmxi6k0s3…`                                                   |
| SkinServiceItem        | `demo-service-item-hydration`                                                 |
| CouponTemplate ×3      | `tpl-demo-redeem-0001` / `tpl-demo-storevisit-0002` / `tpl-skin-suggest-0001` |
| Coupon ×24+e2e         | `demo-cpn-001..024` + e2e 领券券 1 张（见 manifest couponIds 尾部）           |
| CouponGrant ×24        | `demo-cg-001..024`                                                            |
| Order                  | `demo-ord-rd-001..006`（核销历史）+ e2e 领券单 1 张                           |
| User ×2                | `u_demo_wang` / `u_demo_gf`                                                   |
| Contact                | `cmxi6k5vd0000o9qdtf1d0yd2`（userId 桥）                                      |
| StaffPointsAccount     | `cmxi6k5w00001o9qdiovu0a62`（expert/107，balance 500）                        |
| StoreHealthSnapshot ×3 | `cmxi6mz3x…` / `cmxi6mz4k…` / `cmxi6mz50…`                                    |

（`…` 为 cuid 缩写，全量 id 以 `.state/manifest-pg.json` 为准——清数唯一依据。）

## 四、演练中发现并已处理

1. **mono `user_expert` 幂等键漏列**：INSERT 曾漏 `salerCode` 列致幂等键永远 miss、重复建行（id 105/106 坏行）→ 已按行 id DELETE 自有行并补列重建（现 id=107）。坏行仅自造，未触碰他人数据。
2. **健康度新店宽松基线**：演示门店按新店基线打分，初版指标全 GREEN；day-2 指标降到宽松线下后得 YELLOW（66.7），三日梯度 GREEN→YELLOW→GREEN 达成。
3. **reset-demo 的券弹窗复位**会把 seed-issue-history 的 5 条 POPPED 触达态复位为 PENDING——这是演示预期（弹窗可重弹）；verify 静态断言不依赖该分布，复位后重跑 13/13 通过。
4. **占位符/工具输出遮掩**：工具输出中的敏感值会被遮掩，manifest 文件内是真实值；手册不复述口令，指向 common.ts 常量。

## 五、遗留 / staging 注意

- staging 通道就绪后按 [DEMO-SEED.md](./DEMO-SEED.md) §三执行；本批未 SSH、未碰任何服务器。
- staging 员工映射走真实企微同步（勿带 mock 旗标）；演示手机号需 owner 在企微通讯录落实（手册 §五）。
- mono 侧 `user_expert` 在 staging 可能自增到不同 id——对齐键以当次 mono/seed.ts 输出的 expertIds 为准（manifest 自动记录，勿手工假定 107）。
