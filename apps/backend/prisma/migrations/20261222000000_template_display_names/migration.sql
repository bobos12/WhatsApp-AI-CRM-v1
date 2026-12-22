-- Template messages were labelled with Meta's slug ("qalb_tsjyl_...") instead of
-- the name the team saved. Record the saved name on existing messages and fix
-- the chat-list previews that show the slug. Data only; no schema change.

UPDATE "Conversation" c
SET "lastMessage" = t.name, "lastMessagePreview" = t.name
FROM "Message" m
JOIN "MessageTemplate" t ON t.id = m.content->>'templateId'
WHERE m."conversationId" = c.id
  AND m.content->>'kind' = 'template'
  AND c."lastMessagePreview" = m.content->>'templateName'
  AND t.name <> m.content->>'templateName';

UPDATE "Message" m
SET
  content = jsonb_set(m.content, '{templateDisplayName}', to_jsonb(t.name)),
  body = CASE WHEN m.body = m.content->>'templateName' THEN t.name ELSE m.body END,
  renderable = CASE
    WHEN jsonb_typeof(m.renderable->'blocks') = 'array' THEN jsonb_set(m.renderable, '{blocks}', (
      SELECT COALESCE(jsonb_agg(CASE WHEN x.b->>'type' = 'template_marker' THEN x.b || jsonb_build_object('displayName', t.name) ELSE x.b END ORDER BY x.ord), '[]'::jsonb)
      FROM jsonb_array_elements(m.renderable->'blocks') WITH ORDINALITY AS x(b, ord)
    ))
    ELSE m.renderable
  END
FROM "MessageTemplate" t
WHERE m.content->>'kind' = 'template'
  AND t.id = m.content->>'templateId'
  AND t.name <> m.content->>'templateName';
