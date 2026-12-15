-- Account deletion (policy approved 2026-12-15).
-- A deleted owner's retained capsules are detached, not deleted, so the capsule says so itself: owner_deleted_at
-- closes it to new replies (an unclaimed guest capsule also has no owner and must stay open).
ALTER TABLE "capsules" ADD COLUMN "owner_deleted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "capsules" ADD CONSTRAINT "capsules_owner_deleted_has_no_owner" CHECK ("owner_deleted_at" IS NULL OR "owner_id" IS NULL);
--> statement-breakpoint
-- This reference had no delete rule, so removing any user who had uploaded media failed outright. A retained
-- capsule's media must outlive its uploader's account.
ALTER TABLE "media_items" DROP CONSTRAINT "media_items_uploader_id_users_id_fk";
--> statement-breakpoint
ALTER TABLE "media_items" ADD CONSTRAINT "media_items_uploader_id_users_id_fk" FOREIGN KEY ("uploader_id") REFERENCES "users"("id") ON DELETE SET NULL;
