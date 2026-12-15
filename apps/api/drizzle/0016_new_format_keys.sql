ALTER TYPE "public"."otp_purpose" ADD VALUE 'key_change';--> statement-breakpoint
CREATE TABLE "account_key_history" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "account_key_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"master_key_wrap" "bytea" NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "key_nonces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"nonce" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "keyset_pending" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"envelope" "bytea" NOT NULL,
	"wrapped_auth_key" "bytea" NOT NULL,
	"state" "bytea" NOT NULL,
	"tag" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "keyset_states" (
	"user_id" uuid NOT NULL,
	"epoch" integer NOT NULL,
	"state" "bytea" NOT NULL,
	"tag" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "keyset_states_user_id_epoch_pk" PRIMARY KEY("user_id","epoch")
);
--> statement-breakpoint
CREATE TABLE "keysets" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"keyset_id" uuid NOT NULL,
	"epoch" integer NOT NULL,
	"public_key" "bytea" NOT NULL,
	"envelope_id" uuid NOT NULL,
	"envelope" "bytea" NOT NULL,
	"wrapped_auth_key" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "crypto_version" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_key_history" ADD CONSTRAINT "account_key_history_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "key_nonces" ADD CONSTRAINT "key_nonces_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyset_pending" ADD CONSTRAINT "keyset_pending_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keyset_states" ADD CONSTRAINT "keyset_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "keysets" ADD CONSTRAINT "keysets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "keysets_keyset_id_unique" ON "keysets" USING btree ("keyset_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_crypto_version_check" CHECK ("users"."crypto_version" IN ('none','legacy','v2'));--> statement-breakpoint
-- Accounts that already hold keys in the older scheme. Only this column is written; the wraps are untouched.
UPDATE "users" SET "crypto_version" = 'legacy' WHERE "master_key_wrap" IS NOT NULL OR "recovery_key_wrap" IS NOT NULL;
--> statement-breakpoint
-- The guards below go by the data, not by which server is writing, so older server code is bound by them too.
CREATE OR REPLACE FUNCTION tc_guard_account_keys() RETURNS trigger AS $$
DECLARE has_wrap boolean := NEW.master_key_wrap IS NOT NULL OR NEW.recovery_key_wrap IS NOT NULL;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.crypto_version = 'v2' THEN
    IF NEW.crypto_version <> 'v2'
       OR (NEW.master_key_wrap IS NOT NULL AND NEW.master_key_wrap IS DISTINCT FROM OLD.master_key_wrap)
       OR (NEW.recovery_key_wrap IS NOT NULL AND NEW.recovery_key_wrap IS DISTINCT FROM OLD.recovery_key_wrap) THEN
      RAISE EXCEPTION 'tc_guard_account_keys: older key columns cannot be changed for this account';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.crypto_version = 'legacy' THEN
    IF NEW.crypto_version <> 'legacy' THEN
      RAISE EXCEPTION 'tc_guard_account_keys: this account cannot be converted';
    END IF;
    IF NEW.recovery_key_wrap IS DISTINCT FROM OLD.recovery_key_wrap THEN
      RAISE EXCEPTION 'tc_guard_account_keys: the recovery wrap cannot be replaced or removed';
    END IF;
    IF NEW.master_key_wrap IS DISTINCT FROM OLD.master_key_wrap THEN
      IF NEW.master_key_wrap IS NULL
         OR NEW.password_hash IS NOT DISTINCT FROM OLD.password_hash
         OR coalesce(current_setting('tc.key_rewrap', true), '') <> OLD.id::text THEN
        RAISE EXCEPTION 'tc_guard_account_keys: the key wrap changes only through the password re-wrap flow';
      END IF;
      IF OLD.master_key_wrap IS NOT NULL THEN
        INSERT INTO account_key_history (user_id, master_key_wrap) VALUES (OLD.id, OLD.master_key_wrap);
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.crypto_version = 'v2' AND has_wrap THEN
    RAISE EXCEPTION 'tc_guard_account_keys: older key columns cannot be set for this account';
  END IF;
  IF NEW.crypto_version = 'none' AND has_wrap THEN NEW.crypto_version := 'legacy'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER tc_guard_account_keys BEFORE INSERT OR UPDATE ON "users"
  FOR EACH ROW EXECUTE FUNCTION tc_guard_account_keys();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION tc_guard_capsule_key() RETURNS trigger AS $$
BEGIN
  IF OLD.owner_key_wrap IS NOT NULL AND NEW.owner_key_wrap IS DISTINCT FROM OLD.owner_key_wrap THEN
    RAISE EXCEPTION 'tc_guard_capsule_key: a capsule key wrap cannot be replaced or removed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER tc_guard_capsule_key BEFORE UPDATE ON "capsules"
  FOR EACH ROW EXECUTE FUNCTION tc_guard_capsule_key();
