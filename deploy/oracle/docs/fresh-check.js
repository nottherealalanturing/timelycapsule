const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL});await c.connect();
const q=async(s)=>(await c.query(s)).rows[0];
const db=await q("select current_database() db,(select oid from pg_database where datname=current_database()) oid,current_user usr");
const t=await q("select count(*)::int tables from pg_tables where schemaname not in ('pg_catalog','information_schema')");
const m=await q("select to_regclass('drizzle.__drizzle_migrations') is not null has_drizzle,(select count(*)::int from drizzle.__drizzle_migrations) migrations").catch(()=>({has_drizzle:false,migrations:0}));
console.log(JSON.stringify({...db,...t,...m}));await c.end()})().catch(e=>{console.log('DB check failed:',e.code||e.name);process.exit(1)})
