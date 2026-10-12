/**
 * KF 合规输出红线已平移至 conversation 模块（S2 引擎抽取：通道无关的输出合规判定）。
 * 旧路径保留 re-export，wechat-kf 内既有 import 与 5 个 compliance spec 不动。
 */
export * from '../../conversation/services/kf-compliance.service';
