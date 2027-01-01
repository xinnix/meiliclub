import { initTRPC, TRPCError } from '@trpc/server';
import { ZodError } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { FileStorageService } from '../shared/services/file-storage.service';
import { OrderService } from '../modules/product/services/order.service';
import { InventoryService } from '../modules/product/services/inventory.service';
import { WechatPayService } from '../modules/payment/services/wechat-pay.service';
import { WechatKfApiService } from '../modules/wechat-kf/services/kf-api.service';
import { WechatService } from '../modules/wechat/wechat.service';
import { WecomApiService } from '../modules/wecom/services/wecom-api.service';
import { OneidMergeService } from '../modules/wecom/services/oneid-merge.service';
import { EventService } from '../modules/event/services/event.service';
import { SettingsService } from '../modules/settings/settings.service';
import { MasterDataGuardService } from '../modules/masterdata/master-data-guard.service';
import { ItemcodeDictSyncService } from '../modules/itemcode/services/itemcode-dict-sync.service';
import { PointsService } from '../modules/points/services/points.service';
import { MembershipService } from '../modules/points/services/membership.service';
import { GiftService } from '../modules/points/services/gift.service';
import { CouponGrantService } from '../modules/coupon/services/coupon-grant.service';
import { WelcomeGiftService } from '../modules/welcome-gift/services/welcome-gift.service';
import { StoreCouponClaimService } from '../modules/channel/services/store-coupon-claim.service';
import { EmployeeService } from '../modules/employee/services/employee.service';
import { AdvisorAssignService } from '../modules/employee/services/advisor-assign.service';
import { ChannelPairingService } from '../modules/channel/services/channel-pairing.service';
import { WecomDeptMappingService } from '../modules/channel/services/wecom-dept-mapping.service';
import { StoreLiveCodeBatchService } from '../modules/livecode/services/store-livecode-batch.service';
import { ChannelBindingService } from '../modules/channel/services/channel-binding.service';
import { ChannelGuideStoresService } from '../modules/channel/services/channel-guide-stores.service';
import { BeauticianHandoverService } from '../modules/channel/services/beautician-handover.service';
import { NotifyService } from '../modules/notify/notify.service';
import { LiveCodeService } from '../modules/livecode/services/livecode.service';
import { AreaCodeService } from '../modules/areacode/services/area-code.service';
import { StoreGroupCodeService } from '../modules/groupcode/services/store-group-code.service';
import { AcquisitionLinkService } from '../modules/acquisitionlink/services/acquisition-link.service';
import { MomentDraftService } from '../modules/moment/services/moment-draft.service';
import { MomentLlmService } from '../modules/moment/services/moment-llm.service';
import { MomentPublishService } from '../modules/moment/services/moment-publish.service';
import { ContentTaskService } from '../modules/content/services/content-task.service';
import { RedisService } from '../shared/services/redis.service';
import { KnowledgeService } from '../modules/knowledge/services/knowledge.service';
import { StyleTrainingService } from '../modules/style-training/services/style-training.service';
import { KnowledgeDocService } from '../modules/knowledge/services/knowledge-doc.service';
import { CopilotTaskService } from '../modules/task/services/copilot-task.service';
import { CustomerProfileService } from '../modules/customer-profile/services/customer-profile.service';
import { ContactMemoryService } from '../modules/contact-memory/services/contact-memory.service';
import { PreferenceQuestionsService } from '../modules/service-desk/services/preference-questions.service';
import { MerchantService } from '../modules/merchant/services/merchant.service';
import { SettlementService } from '../modules/settlement/services/settlement.service';
import { ProfitSharingExecutionService } from '../modules/settlement/services/profit-sharing-execution.service';
import { ProfitSharingBatchService } from '../modules/settlement/services/profit-sharing-batch.service';
import jwt from 'jsonwebtoken';
import { INestApplication } from '@nestjs/common';
import { BusinessException } from '../core/exceptions';
import { businessExceptionToTRPCError } from '../core/middleware/trpc-error-formatter';
import { JWT_DEV_FALLBACK_SECRET } from '../shared/jwt-fallback';
import { assembleFileUrlsDeep, resolveServerUrl } from '../shared/utils/file-url';

// Global service references
let prismaServiceInstance: PrismaService | null = null;
let fileStorageServiceInstance: FileStorageService | null = null;
let orderServiceInstance: OrderService | null = null;
let inventoryServiceInstance: InventoryService | null = null;
let wechatPayServiceInstance: WechatPayService | null = null;
let pointsServiceInstance: PointsService | null = null;
let membershipServiceInstance: MembershipService | null = null;
let giftServiceInstance: GiftService | null = null;
let couponGrantServiceInstance: CouponGrantService | null = null;
let welcomeGiftServiceInstance: WelcomeGiftService | null = null;
let storeCouponClaimServiceInstance: StoreCouponClaimService | null = null;
let wechatKfApiServiceInstance: WechatKfApiService | null = null;
let wechatServiceInstance: WechatService | null = null;
let wecomApiServiceInstance: WecomApiService | null = null;
let oneidMergeServiceInstance: OneidMergeService | null = null;
let eventServiceInstance: EventService | null = null;
let employeeServiceInstance: EmployeeService | null = null;
let advisorAssignServiceInstance: AdvisorAssignService | null = null;
let channelPairingServiceInstance: ChannelPairingService | null = null;
let wecomDeptMappingServiceInstance: WecomDeptMappingService | null = null;
let storeLiveCodeBatchServiceInstance: StoreLiveCodeBatchService | null = null;
let channelBindingServiceInstance: ChannelBindingService | null = null;
let channelGuideStoresServiceInstance: ChannelGuideStoresService | null = null;
let beauticianHandoverServiceInstance: BeauticianHandoverService | null = null;
let liveCodeServiceInstance: LiveCodeService | null = null;
let areaCodeServiceInstance: AreaCodeService | null = null;
let storeGroupCodeServiceInstance: StoreGroupCodeService | null = null;
let acquisitionLinkServiceInstance: AcquisitionLinkService | null = null;
let settingsServiceInstance: SettingsService | null = null;
let masterDataGuardServiceInstance: MasterDataGuardService | null = null;
let redisServiceInstance: RedisService | null = null;
let knowledgeServiceInstance: KnowledgeService | null = null;
let knowledgeDocServiceInstance: KnowledgeDocService | null = null;
let styleTrainingServiceInstance: StyleTrainingService | null = null;
let copilotTaskServiceInstance: CopilotTaskService | null = null;
let customerProfileServiceInstance: CustomerProfileService | null = null;
let momentDraftServiceInstance: MomentDraftService | null = null;
let momentLlmServiceInstance: MomentLlmService | null = null;
let momentPublishServiceInstance: MomentPublishService | null = null;
let contentTaskServiceInstance: ContentTaskService | null = null;
let appInstance: INestApplication | null = null;

export const setPrismaService = (prisma: PrismaService) => {
  prismaServiceInstance = prisma;
};

export const setFileStorageService = (fileStorage: FileStorageService) => {
  fileStorageServiceInstance = fileStorage;
};

export const setOrderService = (orderService: OrderService) => {
  orderServiceInstance = orderService;
};

export const setCopilotTaskService = (service: CopilotTaskService) => {
  copilotTaskServiceInstance = service;
};

export const getCopilotTaskService = (): CopilotTaskService => {
  if (!copilotTaskServiceInstance) {
    throw new Error(
      'CopilotTaskService 未注册（应在 main.ts 启动时通过 setCopilotTaskService 注入）',
    );
  }
  return copilotTaskServiceInstance;
};

export const setPointsService = (service: PointsService) => {
  pointsServiceInstance = service;
};

export const setMembershipService = (service: MembershipService) => {
  membershipServiceInstance = service;
};

export const setGiftService = (service: GiftService) => {
  giftServiceInstance = service;
};

export const setCouponGrantService = (service: CouponGrantService) => {
  couponGrantServiceInstance = service;
};

export const setWelcomeGiftService = (service: WelcomeGiftService) => {
  welcomeGiftServiceInstance = service;
};

export const getWelcomeGiftService = (): WelcomeGiftService => {
  if (!welcomeGiftServiceInstance) {
    throw new Error(
      'WelcomeGiftService 未注册（应在 main.ts 启动时通过 setWelcomeGiftService 注入）',
    );
  }
  return welcomeGiftServiceInstance;
};

export const setStoreCouponClaimService = (service: StoreCouponClaimService) => {
  storeCouponClaimServiceInstance = service;
};

export const getStoreCouponClaimService = (): StoreCouponClaimService => {
  if (!storeCouponClaimServiceInstance) {
    throw new Error(
      'StoreCouponClaimService 未注册（应在 main.ts 启动时通过 setStoreCouponClaimService 注入）',
    );
  }
  return storeCouponClaimServiceInstance;
};

export const setWechatPayService = (wechatPayService: WechatPayService) => {
  wechatPayServiceInstance = wechatPayService;
};

export const setWechatKfApiService = (service: WechatKfApiService) => {
  wechatKfApiServiceInstance = service;
};

export const setWechatService = (service: WechatService) => {
  wechatServiceInstance = service;
};

export const getWechatService = (): WechatService => {
  if (!wechatServiceInstance) {
    throw new Error('WechatService 未注册（应在 main.ts 启动时通过 setWechatService 注入）');
  }
  return wechatServiceInstance;
};

export const setWecomApiService = (service: WecomApiService) => {
  wecomApiServiceInstance = service;
};

export const setOneidMergeService = (service: OneidMergeService) => {
  oneidMergeServiceInstance = service;
};

export const getOneidMergeService = (): OneidMergeService => {
  if (!oneidMergeServiceInstance) {
    throw new Error(
      'OneidMergeService 未注册（应在 main.ts 启动时通过 setOneidMergeService 注入）',
    );
  }
  return oneidMergeServiceInstance;
};

export const setEventService = (service: EventService) => {
  eventServiceInstance = service;
};

export const getEventService = (): EventService => {
  if (!eventServiceInstance) {
    throw new Error('EventService 未注册（应在 main.ts 启动时通过 setEventService 注入）');
  }
  return eventServiceInstance;
};

export const getOrderService = (): OrderService => {
  if (!orderServiceInstance) {
    throw new Error('OrderService 未注册（应在 main.ts 启动时通过 setOrderService 注入）');
  }
  return orderServiceInstance;
};

export const setInventoryService = (service: InventoryService) => {
  inventoryServiceInstance = service;
};

export const getInventoryService = (): InventoryService => {
  if (!inventoryServiceInstance) {
    throw new Error('InventoryService 未注册（应在 main.ts 启动时通过 setInventoryService 注入）');
  }
  return inventoryServiceInstance;
};

export const setCustomerProfileService = (service: CustomerProfileService) => {
  customerProfileServiceInstance = service;
};

export const getCustomerProfileService = (): CustomerProfileService => {
  if (!customerProfileServiceInstance) {
    throw new Error(
      'CustomerProfileService 未注册（应在 main.ts 启动时通过 setCustomerProfileService 注入）',
    );
  }
  return customerProfileServiceInstance;
};

let contactMemoryServiceInstance: ContactMemoryService | null = null;
let preferenceQuestionsServiceInstance: PreferenceQuestionsService | null = null;

export const setPreferenceQuestionsService = (service: PreferenceQuestionsService) => {
  preferenceQuestionsServiceInstance = service;
};

export const getPreferenceQuestionsService = (): PreferenceQuestionsService => {
  if (!preferenceQuestionsServiceInstance) {
    throw new Error(
      'PreferenceQuestionsService 未注册（应在 main.ts 启动时通过 setPreferenceQuestionsService 注入）',
    );
  }
  return preferenceQuestionsServiceInstance;
};

export const setContactMemoryService = (service: ContactMemoryService) => {
  contactMemoryServiceInstance = service;
};

export const getContactMemoryService = (): ContactMemoryService => {
  if (!contactMemoryServiceInstance) {
    throw new Error(
      'ContactMemoryService 未注册（应在 main.ts 启动时通过 setContactMemoryService 注入）',
    );
  }
  return contactMemoryServiceInstance;
};

export const getWechatPayService = (): WechatPayService | null => {
  return wechatPayServiceInstance;
};

export const getPointsService = (): PointsService => {
  if (!pointsServiceInstance) {
    throw new Error('PointsService 未注册（应在 main.ts 启动时通过 setPointsService 注入）');
  }
  return pointsServiceInstance;
};

export const getCouponGrantService = (): CouponGrantService => {
  if (!couponGrantServiceInstance) {
    throw new Error(
      'CouponGrantService 未注册（应在 main.ts 启动时通过 setCouponGrantService 注入）',
    );
  }
  return couponGrantServiceInstance;
};

export const getMembershipService = (): MembershipService => {
  if (!membershipServiceInstance) {
    throw new Error(
      'MembershipService 未注册（应在 main.ts 启动时通过 setMembershipService 注入）',
    );
  }
  return membershipServiceInstance;
};

export const getGiftService = (): GiftService => {
  if (!giftServiceInstance) {
    throw new Error('GiftService 未注册（应在 main.ts 启动时通过 setGiftService 注入）');
  }
  return giftServiceInstance;
};

export const getWechatKfApiService = (): WechatKfApiService => {
  if (!wechatKfApiServiceInstance) {
    throw new Error(
      'WechatKfApiService 未注册（应在 main.ts 启动时通过 setWechatKfApiService 注入）',
    );
  }
  return wechatKfApiServiceInstance;
};

export const getWecomApiService = (): WecomApiService => {
  if (!wecomApiServiceInstance) {
    throw new Error('WecomApiService 未注册（应在 main.ts 启动时通过 setWecomApiService 注入）');
  }
  return wecomApiServiceInstance;
};

export const setEmployeeService = (service: EmployeeService) => {
  employeeServiceInstance = service;
};

export const getEmployeeService = (): EmployeeService => {
  if (!employeeServiceInstance) {
    throw new Error('EmployeeService 未注册（应在 main.ts 启动时通过 setEmployeeService 注入）');
  }
  return employeeServiceInstance;
};

export const setAdvisorAssignService = (service: AdvisorAssignService) => {
  advisorAssignServiceInstance = service;
};

export const getAdvisorAssignService = (): AdvisorAssignService => {
  if (!advisorAssignServiceInstance) {
    throw new Error(
      'AdvisorAssignService 未注册（应在 main.ts 启动时通过 setAdvisorAssignService 注入）',
    );
  }
  return advisorAssignServiceInstance;
};

export const setChannelPairingService = (service: ChannelPairingService) => {
  channelPairingServiceInstance = service;
};

export const getChannelPairingService = (): ChannelPairingService => {
  if (!channelPairingServiceInstance) {
    throw new Error(
      'ChannelPairingService 未注册（应在 main.ts 启动时通过 setChannelPairingService 注入）',
    );
  }
  return channelPairingServiceInstance;
};

export const setWecomDeptMappingService = (service: WecomDeptMappingService) => {
  wecomDeptMappingServiceInstance = service;
};

export const getWecomDeptMappingService = (): WecomDeptMappingService => {
  if (!wecomDeptMappingServiceInstance) {
    throw new Error(
      'WecomDeptMappingService 未注册（应在 main.ts 启动时通过 setWecomDeptMappingService 注入）',
    );
  }
  return wecomDeptMappingServiceInstance;
};

export const setStoreLiveCodeBatchService = (service: StoreLiveCodeBatchService) => {
  storeLiveCodeBatchServiceInstance = service;
};

export const getStoreLiveCodeBatchService = (): StoreLiveCodeBatchService => {
  if (!storeLiveCodeBatchServiceInstance) {
    throw new Error(
      'StoreLiveCodeBatchService 未注册（应在 main.ts 启动时通过 setStoreLiveCodeBatchService 注入）',
    );
  }
  return storeLiveCodeBatchServiceInstance;
};

export const setChannelBindingService = (service: ChannelBindingService) => {
  channelBindingServiceInstance = service;
};

export const getChannelBindingService = (): ChannelBindingService => {
  if (!channelBindingServiceInstance) {
    throw new Error(
      'ChannelBindingService 未注册（应在 main.ts 启动时通过 setChannelBindingService 注入）',
    );
  }
  return channelBindingServiceInstance;
};

export const setBeauticianHandoverService = (service: BeauticianHandoverService) => {
  beauticianHandoverServiceInstance = service;
};

export const getBeauticianHandoverService = (): BeauticianHandoverService => {
  if (!beauticianHandoverServiceInstance) {
    throw new Error(
      'BeauticianHandoverService 未注册（应在 main.ts 启动时通过 setBeauticianHandoverService 注入）',
    );
  }
  return beauticianHandoverServiceInstance;
};

export const setChannelGuideStoresService = (service: ChannelGuideStoresService) => {
  channelGuideStoresServiceInstance = service;
};

export const getChannelGuideStoresService = (): ChannelGuideStoresService => {
  if (!channelGuideStoresServiceInstance) {
    throw new Error(
      'ChannelGuideStoresService 未注册（应在 main.ts 启动时通过 setChannelGuideStoresService 注入）',
    );
  }
  return channelGuideStoresServiceInstance;
};

export const setLiveCodeService = (service: LiveCodeService) => {
  liveCodeServiceInstance = service;
};

export const getLiveCodeService = (): LiveCodeService => {
  if (!liveCodeServiceInstance) {
    throw new Error('LiveCodeService 未注册（应在 main.ts 启动时通过 setLiveCodeService 注入）');
  }
  return liveCodeServiceInstance;
};

export const setAreaCodeService = (service: AreaCodeService) => {
  areaCodeServiceInstance = service;
};

export const getAreaCodeService = (): AreaCodeService => {
  if (!areaCodeServiceInstance) {
    throw new Error('AreaCodeService 未注册（应在 main.ts 启动时通过 setAreaCodeService 注入）');
  }
  return areaCodeServiceInstance;
};

export const setStoreGroupCodeService = (service: StoreGroupCodeService) => {
  storeGroupCodeServiceInstance = service;
};

export const getStoreGroupCodeService = (): StoreGroupCodeService => {
  if (!storeGroupCodeServiceInstance) {
    throw new Error(
      'StoreGroupCodeService 未注册（应在 main.ts 启动时通过 setStoreGroupCodeService 注入）',
    );
  }
  return storeGroupCodeServiceInstance;
};

export const setAcquisitionLinkService = (service: AcquisitionLinkService) => {
  acquisitionLinkServiceInstance = service;
};

export const getAcquisitionLinkService = (): AcquisitionLinkService => {
  if (!acquisitionLinkServiceInstance) {
    throw new Error(
      'AcquisitionLinkService 未注册（应在 main.ts 启动时通过 setAcquisitionLinkService 注入）',
    );
  }
  return acquisitionLinkServiceInstance;
};

export const setMomentDraftService = (service: MomentDraftService) => {
  momentDraftServiceInstance = service;
};

export const getMomentDraftService = (): MomentDraftService => {
  if (!momentDraftServiceInstance) {
    throw new Error(
      'MomentDraftService 未注册（应在 main.ts 启动时通过 setMomentDraftService 注入）',
    );
  }
  return momentDraftServiceInstance;
};

export const setMomentLlmService = (service: MomentLlmService) => {
  momentLlmServiceInstance = service;
};

export const getMomentLlmService = (): MomentLlmService => {
  if (!momentLlmServiceInstance) {
    throw new Error('MomentLlmService 未注册（应在 main.ts 启动时通过 setMomentLlmService 注入）');
  }
  return momentLlmServiceInstance;
};

export const setMomentPublishService = (service: MomentPublishService) => {
  momentPublishServiceInstance = service;
};

export const getMomentPublishService = (): MomentPublishService => {
  if (!momentPublishServiceInstance) {
    throw new Error(
      'MomentPublishService 未注册（应在 main.ts 启动时通过 setMomentPublishService 注入）',
    );
  }
  return momentPublishServiceInstance;
};

export const setContentTaskService = (service: ContentTaskService) => {
  contentTaskServiceInstance = service;
};

export const getContentTaskService = (): ContentTaskService => {
  if (!contentTaskServiceInstance) {
    throw new Error(
      'ContentTaskService 未注册（应在 main.ts 启动时通过 setContentTaskService 注入）',
    );
  }
  return contentTaskServiceInstance;
};

export const setSettingsService = (service: SettingsService) => {
  settingsServiceInstance = service;
};

export const setMasterDataGuardService = (service: MasterDataGuardService) => {
  masterDataGuardServiceInstance = service;
};

export const getMasterDataGuardService = (): MasterDataGuardService => {
  if (!masterDataGuardServiceInstance) {
    throw new Error(
      'MasterDataGuardService 未注册（应在 main.ts 启动时通过 setMasterDataGuardService 注入）',
    );
  }
  return masterDataGuardServiceInstance;
};

// ============================================
// 一物一码对接（modules/itemcode）
// ============================================
let itemcodeDictSyncServiceInstance: ItemcodeDictSyncService | null = null;

export const setItemcodeDictSyncService = (service: ItemcodeDictSyncService) => {
  itemcodeDictSyncServiceInstance = service;
};

export const getItemcodeDictSyncService = (): ItemcodeDictSyncService => {
  if (!itemcodeDictSyncServiceInstance) {
    throw new Error(
      'ItemcodeDictSyncService 未注册（应在 main.ts 启动时通过 setItemcodeDictSyncService 注入）',
    );
  }
  return itemcodeDictSyncServiceInstance;
};

let personMasterSyncServiceInstance:
  | import('../modules/itemcode/services/person-master-sync.service').PersonMasterSyncService
  | null = null;

export const setPersonMasterSyncService = (
  service: NonNullable<typeof personMasterSyncServiceInstance>,
) => {
  personMasterSyncServiceInstance = service;
};

export const getPersonMasterSyncService = (): NonNullable<
  typeof personMasterSyncServiceInstance
> => {
  if (!personMasterSyncServiceInstance) {
    throw new Error(
      'PersonMasterSyncService 未注册（应在 main.ts 启动时通过 setPersonMasterSyncService 注入）',
    );
  }
  return personMasterSyncServiceInstance;
};

// M3-R 死信视图：收件箱重放入口（staff 模块服务，main.ts 启动时注册）
let itemcodeEventInboxServiceInstance:
  | import('../modules/staff/services/itemcode-event-inbox.service').ItemcodeEventInboxService
  | null = null;

export const setItemcodeEventInboxService = (
  service: NonNullable<typeof itemcodeEventInboxServiceInstance>,
) => {
  itemcodeEventInboxServiceInstance = service;
};

export const getItemcodeEventInboxService = (): NonNullable<
  typeof itemcodeEventInboxServiceInstance
> => {
  if (!itemcodeEventInboxServiceInstance) {
    throw new Error(
      'ItemcodeEventInboxService 未注册（应在 main.ts 启动时通过 setItemcodeEventInboxService 注入）',
    );
  }
  return itemcodeEventInboxServiceInstance;
};

// 凭据连通性自检探针（itemcode.probe；main.ts 启动时注册）
let itemcodeClientServiceInstance:
  | import('../modules/itemcode/services/itemcode-client.service').ItemcodeClientService
  | null = null;

export const setItemcodeClientService = (
  service: NonNullable<typeof itemcodeClientServiceInstance>,
) => {
  itemcodeClientServiceInstance = service;
};

export const getItemcodeClientService = (): NonNullable<typeof itemcodeClientServiceInstance> => {
  if (!itemcodeClientServiceInstance) {
    throw new Error(
      'ItemcodeClientService 未注册（应在 main.ts 启动时通过 setItemcodeClientService 注入）',
    );
  }
  return itemcodeClientServiceInstance;
};

export const getSettingsService = (): SettingsService => {
  if (!settingsServiceInstance) {
    throw new Error('SettingsService 未注册（应在 main.ts 启动时通过 setSettingsService 注入）');
  }
  return settingsServiceInstance;
};

export const setRedisService = (service: RedisService) => {
  redisServiceInstance = service;
};

export const getRedisService = (): RedisService => {
  if (!redisServiceInstance) {
    throw new Error('RedisService 未注册（应在 main.ts 启动时通过 setRedisService 注入）');
  }
  return redisServiceInstance;
};

export const setKnowledgeService = (service: KnowledgeService) => {
  knowledgeServiceInstance = service;
};

export const getKnowledgeService = (): KnowledgeService => {
  if (!knowledgeServiceInstance) {
    throw new Error('KnowledgeService 未注册（应在 main.ts 启动时通过 setKnowledgeService 注入）');
  }
  return knowledgeServiceInstance;
};

export const setKnowledgeDocService = (service: KnowledgeDocService) => {
  knowledgeDocServiceInstance = service;
};

export const getKnowledgeDocService = (): KnowledgeDocService => {
  if (!knowledgeDocServiceInstance) {
    throw new Error(
      'KnowledgeDocService 未注册（应在 main.ts 启动时通过 setKnowledgeDocService 注入）',
    );
  }
  return knowledgeDocServiceInstance;
};

export const setStyleTrainingService = (service: StyleTrainingService) => {
  styleTrainingServiceInstance = service;
};

export const getStyleTrainingService = (): StyleTrainingService => {
  if (!styleTrainingServiceInstance) {
    throw new Error(
      'StyleTrainingService 未注册（应在 main.ts 启动时通过 setStyleTrainingService 注入）',
    );
  }
  return styleTrainingServiceInstance;
};

export const setAppInstance = (app: INestApplication) => {
  appInstance = app;
};

// User interface for context
export interface User {
  id: string;
  email: string;
  username?: string;
  permissions: string[];
  roles: any[];
}

interface JwtPayload {
  sub: string;
  email: string;
}

/**
 * Extract and verify JWT token from Authorization header
 * Returns user object if token is valid, null otherwise
 */
async function verifyJwtToken(req: any, prisma: PrismaService): Promise<User | null> {
  try {
    // Extract Authorization header
    const authHeader = req?.headers?.authorization || req?.req?.headers?.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return null;
    }

    const token = authHeader.split(' ')[1];
    if (!token) {
      return null;
    }

    // Verify JWT token
    const secret = process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET;
    const payload = jwt.verify(token, secret) as JwtPayload;

    // Fetch admin from database with roles and permissions
    const admin = await prisma.admin.findUnique({
      where: { id: payload.sub },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!admin || !admin.isActive) {
      return null;
    }

    // Flatten permissions
    const permissions =
      admin.roles?.flatMap((ar: any) =>
        ar.role.permissions?.map((rp: any) => `${rp.permission.resource}:${rp.permission.action}`),
      ) || [];

    return {
      id: admin.id,
      email: admin.email,
      username: admin.username,
      permissions,
      roles: admin.roles?.map((ar: any) => ar.role) || [],
    };
  } catch (error) {
    // Token is invalid or expired
    if (error instanceof jwt.JsonWebTokenError) {
      return null;
    }
    // Re-throw unexpected errors
    throw error;
  }
}

// —— 商户进件（MerchantService，main.ts 启动注入）——
let merchantServiceInstance: MerchantService | null = null;
export const setMerchantService = (service: MerchantService) => {
  merchantServiceInstance = service;
};
export const getMerchantService = (): MerchantService => {
  if (!merchantServiceInstance) {
    throw new Error('MerchantService 未注册（应在 main.ts 启动时通过 setMerchantService 注入）');
  }
  return merchantServiceInstance;
};

// —— 三方分账（SettlementService，main.ts 启动注入）——
let settlementServiceInstance: SettlementService | null = null;
export const setSettlementService = (service: SettlementService) => {
  settlementServiceInstance = service;
};
export const getSettlementService = (): SettlementService => {
  if (!settlementServiceInstance) {
    throw new Error(
      'SettlementService 未注册（应在 main.ts 启动时通过 setSettlementService 注入）',
    );
  }
  return settlementServiceInstance;
};

// —— 连锁品牌真实分账引擎（ProfitSharingExecutionService，main.ts 启动注入）——
let profitSharingExecutionServiceInstance: ProfitSharingExecutionService | null = null;
export const setProfitSharingExecutionService = (service: ProfitSharingExecutionService) => {
  profitSharingExecutionServiceInstance = service;
};
// —— 手动分账批次服务（ProfitSharingBatchService，main.ts 启动注入）——
let profitSharingBatchServiceInstance: ProfitSharingBatchService | null = null;
export const setProfitSharingBatchService = (service: ProfitSharingBatchService) => {
  profitSharingBatchServiceInstance = service;
};
export const getProfitSharingBatchService = (): ProfitSharingBatchService => {
  if (!profitSharingBatchServiceInstance) {
    throw new Error(
      'ProfitSharingBatchService 未注册（应在 main.ts 启动时通过 setProfitSharingBatchService 注入）',
    );
  }
  return profitSharingBatchServiceInstance;
};

export const getProfitSharingExecutionService = (): ProfitSharingExecutionService => {
  if (!profitSharingExecutionServiceInstance) {
    throw new Error(
      'ProfitSharingExecutionService 未注册（应在 main.ts 启动时通过 setProfitSharingExecutionService 注入）',
    );
  }
  return profitSharingExecutionServiceInstance;
};

// Create context with optional user (from JWT verification)
export const createContext = async (opts: any) => {
  const prisma = prismaServiceInstance || opts?.prisma;
  const fileStorage = fileStorageServiceInstance || opts?.fileStorage;
  const app = appInstance || opts?.app;
  const req = opts?.req;

  // Verify JWT token and get user
  let user: User | null = null;
  if (prisma && req) {
    user = await verifyJwtToken(req, prisma);
  }

  // Extract request ID from header (generated by pino/exception filter if not present)
  const requestId = req?.headers?.['x-request-id'] || undefined;

  return {
    prisma,
    fileStorage,
    app,
    req,
    res: opts?.res,
    user,
    requestId,
  };
};

type Context = Awaited<ReturnType<typeof createContext>>;

// Initialize tRPC with custom error formatter
const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error }) {
    const cause = error.cause;
    const errorCode = cause instanceof BusinessException ? cause.errorCode : null;
    const details = cause instanceof BusinessException ? cause.details : null;

    return {
      ...shape,
      data: {
        ...shape.data,
        errorCode,
        details,
        zodError: error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

export const router = t.router;

// 图片 URL 出口拼装：DB 相对路径 → 客户端完整 URL
// （幂等：绝对 URL 原样放行，兼容存量数据；白名单字段见 shared/utils/file-url.ts）
// 走 resolver 机制而非 getSettingsService()：拼装失败不应 500 整个请求，
// 未注册时 resolveServerUrl 兜底 localhost（生产 bootstrap 必然注册 resolver）
const fileUrlAssemblyMiddleware = t.middleware(async ({ next }) => {
  const result = await next();
  if (result.ok) {
    assembleFileUrlsDeep(result.data, resolveServerUrl());
  }
  return result;
});

// Business error middleware: catches BusinessException and converts to TRPCError
// tRPC v11 的 next() 返回结果对象（不抛出异常），因此按 result.ok + result.error(.cause) 转换；
// 否则 BusinessException 会被 tRPC 兜底成 500 INTERNAL_SERVER_ERROR（丢失 409/400 等业务状态码）。
const businessErrorMiddleware = t.middleware(async ({ next }) => {
  const result = await next();
  const error = (result as { ok: boolean; error?: unknown }).error;
  if (!result.ok && error !== undefined) {
    const trpcError =
      businessExceptionToTRPCError(error) ??
      businessExceptionToTRPCError((error as { cause?: unknown } | null)?.cause);
    if (trpcError) throw trpcError;
  }
  return result;
});

export const publicProcedure = t.procedure
  .use(fileUrlAssemblyMiddleware)
  .use(businessErrorMiddleware);

// Rate-limited public procedure for auth endpoints (5 req/min per IP)
import { authRateLimit } from '../core/middleware/trpc-rate-limit.middleware';
export const rateLimitedPublicProcedure = t.procedure
  .use(authRateLimit)
  .use(fileUrlAssemblyMiddleware)
  .use(businessErrorMiddleware);

// Protected procedure - requires authentication
export const protectedProcedure = t.procedure
  .use(fileUrlAssemblyMiddleware)
  .use(businessErrorMiddleware)
  .use(async ({ ctx, next }) => {
    if (!ctx.user) {
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: 'Authentication required. Please provide a valid JWT token.',
      });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  });

// Permission procedure - requires specific permission
// —— 通知中心（NotifyService，main.ts 启动注入）——
let notifyServiceInstance: NotifyService | null = null;
export const setNotifyService = (service: NotifyService) => {
  notifyServiceInstance = service;
};
export const getNotifyService = (): NotifyService => {
  if (!notifyServiceInstance) {
    throw new Error('NotifyService 未注册（应在 main.ts 启动时通过 setNotifyService 注入）');
  }
  return notifyServiceInstance;
};

export const permissionProcedure = (resource: string, action: string) =>
  protectedProcedure.use(async ({ ctx, next }) => {
    const permissionString = `${resource}:${action}`;

    const userPermissions: string[] = ctx.user?.permissions || [];
    const hasSuperAdminRole = ctx.user?.roles?.some((r: any) => r?.slug === 'super_admin') || false;

    if (!hasSuperAdminRole && !userPermissions.includes(permissionString)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: `Missing permission: ${permissionString}`,
      });
    }

    return next();
  });

// Export permission helpers for use in routers
export { hasPermission, hasSuperAdminRole, hasAdminRole } from '../shared/permissions';

// Re-export CRUD helpers from trpc.helper
export {
  createCrudRouter,
  createReadOnlyRouter,
  createCrudRouterWithCustom,
  type CrudRouterOptions,
} from './trpc.helper';

// BaseService can still be used for REST controllers or custom services
export { BaseService } from '../common/base.service';
