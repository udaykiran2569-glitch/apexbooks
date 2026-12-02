-- ApexBooks API schema (PostgreSQL)
create table if not exists users (
  id          uuid primary key default gen_random_uuid(),
  email       text not null unique,
  name        text not null default '',
  pass_hash   text not null,
  pass_salt   text not null,
  created_at  timestamptz not null default now()
);

create table if not exists ledgers (
  user_id     uuid primary key references users(id) on delete cascade,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create index if not exists ledgers_updated_idx on ledgers (updated_at desc);

-- PIN was removed from the product; drop the columns on databases that still have them.
alter table users drop column if exists pin_hash;
alter table users drop column if exists pin_salt;
