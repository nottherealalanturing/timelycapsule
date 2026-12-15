-- Read-only. Run before and after each cutover step and compare. Prints counts, ids, dates and hashes only.
--   on tc-db:  sudo docker exec -i tc-postgres psql -U tc_admin -d timelycapsule -X < tc-cutover-inventory.sql
\pset footer off
begin transaction read only;
select 'users' as item, count(*) from users
union all select 'guest_sessions', count(*) from guest_sessions
union all select 'capsules', count(*) from capsules
union all select 'capsule_recipients', count(*) from capsule_recipients
union all select 'media_items', count(*) from media_items
union all select 'capsule_replies', count(*) from capsule_replies
union all select 'capsule_versions', count(*) from capsule_versions
order by 1;

select state, count(*), count(*) filter (where guest_session_id is not null) as guest from capsules group by state order by state;

-- Stored files by state, and one fingerprint over every file record and every reply and version.
select status, count(*), coalesce(sum(size_bytes), 0) as bytes from media_items group by status order by status;
select 'media' as item, coalesce(md5(string_agg(md5(row(id, capsule_id, storage_key, size_bytes)::text), '' order by id)), '-') as md5 from media_items
union all select 'replies', coalesce(md5(string_agg(md5(r::text), '' order by id)), '-') from capsule_replies r
union all select 'versions', coalesce(md5(string_agg(md5(v::text), '' order by id)), '-') from capsule_versions v;

-- Every sealed guest capsule, with a fingerprint of everything that must not change before it opens.
select left(c.id::text, 8) as capsule, c.unlock_at,
       md5(row(c.id, c.state, c.unlock_at, c.sealed_at, c.content_doc_enc, c.owner_key_wrap, c.guest_session_id)::text) as capsule_md5,
       (select md5(string_agg(md5(row(r.id, r.access_token_hash)::text), '' order by r.id)) from capsule_recipients r where r.capsule_id = c.id) as recipient_md5,
       (select count(*) || ':' || coalesce(md5(string_agg(md5(row(m.id, m.storage_key, m.size_bytes, m.status)::text), '' order by m.id)), '-') from media_items m where m.capsule_id = c.id) as media,
       (select string_agg(a.kind || '/' || a.state || '@' || a.run_at::date, ' ' order by a.kind, a.run_at) from scheduled_actions a where a.subject_id = c.id) as jobs
  from capsules c where c.state = 'sealed' and c.guest_session_id is not null order by c.unlock_at;
commit;
