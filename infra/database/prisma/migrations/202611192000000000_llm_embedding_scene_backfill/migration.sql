-- 用量归因补全：EMBEDDING 行此前未标注 scene_key（看板「未归因」桶），
-- api 侧埋点已补 knowledge_embedding，此迁移回填存量行；带 call_type 条件防误伤
UPDATE "llm_call_logs" SET "scene_key" = 'knowledge_embedding'
WHERE "scene_key" IS NULL AND "call_type" = 'EMBEDDING';
