/**
 * KF 顾客自助读工具已泛化上移 conversation 模块（S3：KF/Mall 双端共用一套身份口径）。
 * 旧路径保留 re-export——kf-order.tools 与既有 10 个 spec 的 import 不动。
 */
export type { SelfServiceToolContext as KfToolExecContext } from '../../conversation/types';
export { createSelfServiceReadTools as createKfCustomerTools } from '../../conversation/tools/self-service-read.tools';
