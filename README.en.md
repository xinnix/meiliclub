<h1 align="center">Rugul Remo</h1>

<p align="center">
  <strong>AI sales toolkit for e-commerce & private-domain merchants — WeChat KF auto-reception, WeCom sidebar Copilot, membership points, mini-program store</strong>
</p>

---

Helps merchants sell **their own** products: customers arrive via WeChat customer service or QR codes, AI handles inquiries around the clock, sales reps get customer profiles and reply suggestions in the WeCom sidebar, and membership points drive repeat purchases. Deployed as a single instance per merchant.

## Capabilities

- **WeChat KF AI reception** — automated replies, intent-based order creation with mini-program card checkout, automatic human handoff
- **WeCom sidebar Copilot** — customer profile (OneID order merge + semantic tags), intent/psychology analysis, streaming 3-strategy reply drafts (each send manually confirmed by the sales rep)
- **Mini-program store** — browse → order → address → JSAPI payment, complete loop
- **Membership points** — earn on purchase, gift redemption store, membership levels
- **Attribution** — WeCom live codes with channel state tracking, employee directory sync, landing-page funnel events
- **Merchant console** — RBAC, products/orders/customers/employees, hot-reload platform settings, system health check

## Stack

NestJS + tRPC + Prisma + PostgreSQL · React + Refine + Ant Design · uni-app + Vue 3 · pnpm workspace.

See [README.md](./README.md) (Chinese) and `docs/` for product definition, roadmap, deployment and configuration guides.
