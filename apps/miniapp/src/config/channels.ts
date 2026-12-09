/**
 * 视频号直播配置
 *
 * TODO: 等小程序与视频号主体关系核实（同主体/关联主体）后，
 * 填入 sph 开头的 finderUserName（视频号助手 channels.weixin.qq.com 可查）。
 * 未配置时首页「视频号直播卡」整体不渲染，线上零影响；填好后自然点亮。
 *
 * 参考官方文档：
 * - 拉取直播/预告 https://developers.weixin.qq.com/miniprogram/dev/api/open-api/channels/wx.getChannelsLiveInfo.html
 * - 主体判断 https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/channels-live.html
 */
export const CHANNELS_FINDER_USER_NAME = ''
