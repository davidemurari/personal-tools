begin;

create table public.app_documents (
  user_id uuid not null references auth.users (id) on delete cascade,
  app_id text not null check (app_id ~ '^[a-z][a-z0-9-]{0,62}$'),
  version uuid not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (user_id, app_id)
);

alter table public.app_documents enable row level security;

revoke all on table public.app_documents from public, anon, authenticated;
grant select, insert on table public.app_documents to authenticated;
grant update (version, data) on table public.app_documents to authenticated;

create policy "Read own documents" on public.app_documents
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "Insert own documents" on public.app_documents
  for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "Update own documents" on public.app_documents
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;
