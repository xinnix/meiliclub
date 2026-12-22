-- 加好友欢迎语固定文案化：把存量 AgentProfile(welcome_msg).fallbackText 回填到欢迎语专属配置
-- SystemSetting WELCOME_MESSAGE_TEXT（与 WELCOME_DEFAULT_CARD 同组 'channel'，由 /welcome-settings 读写）。
-- 幂等：ON CONFLICT DO NOTHING（重跑不覆盖线上已改文案）；空值 / 与内置默认模板相同则不回填（新配置留空=默认模板）。

INSERT INTO "system_settings" ("id", "key", "value", "group", "isSecret", "updatedAt", "createdAt")
SELECT
  'cmig_welcome_message_text',
  'WELCOME_MESSAGE_TEXT',
  btrim(ap."fallback_text"),
  'channel',
  false,
  now(),
  now()
FROM "agent_profiles" ap
WHERE ap."scene_key" = 'welcome_msg'
  AND ap."fallback_text" IS NOT NULL
  AND btrim(ap."fallback_text") <> ''
  AND btrim(ap."fallback_text") <> '您好呀～我是您的专属顾问，很高兴认识你！有任何问题随时找我，小程序里还有新人福利等你领取哦～'
LIMIT 1
ON CONFLICT ("key") DO NOTHING;
