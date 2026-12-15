-- The owner's wrap of a capsule key may be removed in exactly one situation: the owner's account is being finally
-- deleted and the capsule is being detached from it (owner set to null and owner_deleted_at set) in the same statement,
-- inside the purge transaction that names that owner. Replacing a wrap, or removing it any other way, is still refused.
-- Recipients never use this wrap (they open with the key in their link), and the keys that could unwrap it are erased
-- with the account, so removing it loses nothing that could be read.
CREATE OR REPLACE FUNCTION tc_guard_capsule_key() RETURNS trigger AS $$
BEGIN
  IF OLD.owner_key_wrap IS NOT NULL AND NEW.owner_key_wrap IS DISTINCT FROM OLD.owner_key_wrap THEN
    IF NEW.owner_key_wrap IS NULL
       AND OLD.owner_id IS NOT NULL
       AND NEW.owner_id IS NULL
       AND NEW.owner_deleted_at IS NOT NULL
       AND coalesce(current_setting('tc.owner_purge', true), '') = OLD.owner_id::text THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'tc_guard_capsule_key: a capsule key wrap cannot be replaced or removed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
