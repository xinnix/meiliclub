import { router } from './trpc';

// Merge all feature routers here
import { authRouter } from '../modules/auth/trpc/auth.router';
import { userRouter } from '../modules/user/trpc/user.router';
import { adminRouter } from '../modules/admin/trpc/admin.router';
import { roleRouter } from '../modules/role/trpc/role.router';
import { permissionRouter } from '../modules/permission/trpc/permission.router';
import { uploadRouter } from '../modules/upload/trpc/upload.router';
import { paymentRouter } from '../modules/payment/trpc/payment.router';
import { wecomRouter } from '../modules/wecom/trpc/wecom.router';
import { contactTagRouter } from '../modules/wecom/trpc/contact-tag.router';
import { tagDefRouter } from '../modules/tag-def/trpc/tag-def.router';
import { copilotTaskRouter } from '../modules/task/trpc/copilot-task.router';
import { wechatKfRouter } from '../modules/wechat-kf/trpc/wechat-kf.router';
import { productRouter } from '../modules/product/trpc/product.router';
import { inventoryRouter } from '../modules/product/trpc/inventory.router';
import { productCategoryRouter } from '../modules/product/trpc/product-category.router';
import { skinServiceItemRouter } from '../modules/skin/trpc/skin-service-item.router';
import { serviceCategoryRouter } from '../modules/skin/trpc/service-category.router';
import { skinRouter } from '../modules/skin/trpc/skin.router';
import { orderRouter } from '../modules/product/trpc/order.router';
import { storeRouter } from '../modules/store/trpc/store.router';
import { merchantRouter } from '../modules/merchant/trpc/merchant.router';
import { settlementRouter } from '../modules/settlement/trpc/settlement.router';
import { posRouter } from '../modules/pos/trpc/pos.router';
import { articleRouter } from '../modules/article/trpc/article.router';
import { pointsRouter } from '../modules/points/trpc/points.router';
import { employeeRouter } from '../modules/employee/trpc/employee.router';
import { channelRouter } from '../modules/channel/trpc/channel.router';
import { liveCodeRouter } from '../modules/livecode/trpc/livecode.router';
import { areaCodeRouter } from '../modules/areacode/trpc/area-code.router';
import { storeGroupCodeRouter } from '../modules/groupcode/trpc/groupcode.router';
import { acquisitionLinkRouter } from '../modules/acquisitionlink/trpc/acquisition-link.router';
import { momentRouter } from '../modules/moment/trpc/moment.router';
import { settingsRouter } from '../modules/settings/trpc/settings.router';
import { masterdataRouter } from '../modules/masterdata/masterdata.router';
import { itemcodeRouter } from '../modules/itemcode/trpc/itemcode.router';
import { itemcodeCategoryRouter } from '../modules/itemcode/trpc/itemcode-category.router';
import { systemRouter } from '../modules/system/trpc/system.router';
import { knowledgeRouter } from '../modules/knowledge/trpc/knowledge.router';
import { knowledgeDocRouter } from '../modules/knowledge/trpc/knowledge-doc.router';
import { agentProfileRouter } from '../modules/agent-profile/trpc/agent-profile.router';
import { llmConfigRouter } from '../modules/llm-config/trpc/llm-config.router';
import { agentToolsRouter } from '../modules/agent-runtime/trpc/agent-tools.router';
import { agentTriggerRouter } from '../modules/agent-trigger/trpc/agent-trigger.router';
import { agentRunRouter } from '../modules/agent-trigger/trpc/agent-run.router';
import { llmUsageRouter } from '../modules/llm-trace/trpc/llm-usage.router';
import { couponRouter } from '../modules/coupon/trpc/coupon.router';
import { welcomeGiftRouter } from '../modules/welcome-gift/trpc/welcome-gift.router';
import { dashboardRouter } from '../modules/dashboard/trpc/dashboard.router';
import { externalOrderRouter } from '../modules/external-order/trpc/external-order.router';
import { materialRouter } from '../modules/material/trpc/material.router';
import { eventRouter } from '../modules/event/trpc/event.router';
import { oneidRouter } from '../modules/wecom/trpc/oneid.router';
import { customerRouter } from '../modules/customer/trpc/customer.router';
import { segmentRouter } from '../modules/customer/trpc/segment.router';
import { campaignRouter } from '../modules/campaign/trpc/campaign.router';
import { marketingRouter } from '../modules/marketing/trpc/marketing.router';
import { referralRouter } from '../modules/referral/trpc/referral.router';
import { styleTrainingRouter } from '../modules/style-training/trpc/style-training.router';
import { contentAssetRouter } from '../modules/content/trpc/content-asset.router';
import { contentTaskRouter } from '../modules/content/trpc/content-task.router';
import { contentStyleTemplateRouter } from '../modules/content/trpc/content-style-template.router';
import { preferenceQuestionsRouter } from '../modules/service-desk/trpc/preference-questions.router';
import { serviceScenarioRouter } from '../modules/service-desk/trpc/service-scenario.router';
import { staffTaskRuleRouter } from '../modules/staff/trpc/staff-task-rule.router';
import { skinTipRouter } from '../modules/skin/trpc/skin-tip.router';
import { notifyRouter } from '../modules/notify/trpc/notify.router';
import { dataResetRouter } from '../modules/data-reset/trpc/data-reset.router';

export const appRouter = router({
  auth: authRouter,
  user: userRouter,
  admin: adminRouter,
  role: roleRouter,
  permission: permissionRouter,
  upload: uploadRouter,
  payment: paymentRouter,
  wecom: wecomRouter,
  contactTag: contactTagRouter,
  tagDef: tagDefRouter,
  copilotTask: copilotTaskRouter,
  wechatKf: wechatKfRouter,
  product: productRouter,
  inventory: inventoryRouter,
  productCategory: productCategoryRouter,
  order: orderRouter,
  skinServiceItem: skinServiceItemRouter,
  serviceCategory: serviceCategoryRouter,
  skinTip: skinTipRouter,
  skin: skinRouter,
  notify: notifyRouter,
  dataReset: dataResetRouter,
  store: storeRouter,
  merchant: merchantRouter,
  settlement: settlementRouter,
  pos: posRouter,
  article: articleRouter,
  points: pointsRouter,
  employee: employeeRouter,
  channel: channelRouter,
  liveCode: liveCodeRouter,
  areaCode: areaCodeRouter,
  storeGroupCode: storeGroupCodeRouter,
  acquisitionLink: acquisitionLinkRouter,
  moment: momentRouter,
  settings: settingsRouter,
  masterdata: masterdataRouter,
  system: systemRouter,
  itemcode: itemcodeRouter,
  itemcodeCategory: itemcodeCategoryRouter,
  knowledge: knowledgeRouter,
  knowledgeDoc: knowledgeDocRouter,
  agentProfile: agentProfileRouter,
  llmConfig: llmConfigRouter,
  agentTools: agentToolsRouter,
  agentTrigger: agentTriggerRouter,
  agentRun: agentRunRouter,
  llmUsage: llmUsageRouter,
  coupon: couponRouter,
  welcomeGift: welcomeGiftRouter,
  dashboard: dashboardRouter,
  externalOrder: externalOrderRouter,
  material: materialRouter,
  event: eventRouter,
  oneid: oneidRouter,
  customer: customerRouter,
  segment: segmentRouter,
  campaign: campaignRouter,
  styleTraining: styleTrainingRouter,
  contentAsset: contentAssetRouter,
  contentTask: contentTaskRouter,
  contentStyleTemplate: contentStyleTemplateRouter,
  preferenceQuestions: preferenceQuestionsRouter,
  serviceScenario: serviceScenarioRouter,
  staffTaskRule: staffTaskRuleRouter,
  marketing: marketingRouter,
  referral: referralRouter,
});

export type AppRouter = typeof appRouter;
