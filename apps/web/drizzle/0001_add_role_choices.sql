ALTER TABLE "profile" ADD COLUMN "roles" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "levels" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
-- Carries over what people had typed, before the old column goes.
UPDATE "profile" SET
  "roles" = array_remove(ARRAY[
    CASE WHEN "target_roles" ~* 'back.?end|java\M|server.?side' THEN 'backend' END,
    CASE WHEN "target_roles" ~* 'full.?stack|\mmern\M|\mmean\M' THEN 'fullstack' END,
    CASE WHEN "target_roles" ~* 'front.?end|react' THEN 'frontend' END,
    CASE WHEN "target_roles" ~* '\m(sde|swe)\M|software' THEN 'software' END,
    CASE WHEN "target_roles" ~* '\mml\M|machine learning' THEN 'ml' END,
    CASE WHEN "target_roles" ~* '\mai\M|llm' THEN 'ai' END,
    CASE WHEN "target_roles" ~* 'data scien' THEN 'data-scientist' END,
    CASE WHEN "target_roles" ~* 'data engineer' THEN 'data-engineer' END,
    CASE WHEN "target_roles" ~* 'devops|\msre\M' THEN 'devops' END
  ], NULL),
  "levels" = CASE WHEN "target_roles" ~* 'intern' THEN ARRAY['internship'] ELSE '{}'::text[] END
WHERE "target_roles" IS NOT NULL;
