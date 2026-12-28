-- 0012: bulk imports that run in the background.
-- imports      one row per file: who started it, and why it was stopped if it was.
-- import_rows  one row per line of the file, written as "pending" BEFORE anything goes on the queue.
--              A consumer may only save an order for a line it moves from "pending" to "done", in the
--              same transaction. A message that arrives twice finds nothing pending and saves nothing.
create table public.imports (
  org_id         text not null,
  id             uuid not null,
  created_by     text not null,
  file_hash      text not null,
  created_at     timestamptz not null default now(),
  refused_reason text,
  primary key (org_id, id)
);
create index imports_org_file_idx on public.imports (org_id, file_hash);
create index imports_org_person_idx on public.imports (org_id, created_by, created_at desc);

create table public.import_rows (
  org_id     text not null,
  import_id  uuid not null,
  row_number integer not null check (row_number >= 2), -- as in a spreadsheet: the header is row 1
  status     text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  problem    text, -- a short code, so that many failures can be counted by kind
  reason     text, -- a sentence for the user
  primary key (org_id, import_id, row_number),
  foreign key (org_id, import_id) references public.imports (org_id, id),
  check ((status = 'failed') = (reason is not null and problem is not null))
);

-- Which line of which import an order came from. The unique key is a second lock against duplicates.
-- Orders made by hand keep nulls here, and nulls never clash with each other.
alter table public.orders add column import_id uuid;
alter table public.orders add column import_row integer;
alter table public.orders add constraint orders_org_import_row_key unique (org_id, import_id, import_row);
alter table public.orders add constraint orders_import_row_fkey
  foreign key (org_id, import_id, import_row) references public.import_rows (org_id, import_id, row_number);

do $$
declare t text;
begin
  foreach t in array array['imports', 'import_rows'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format(
      'create policy tenant_isolation on public.%I for all to public
         using (org_id = current_setting(''app.tenant_id'', true))
         with check (org_id = current_setting(''app.tenant_id'', true))', t);
    execute format('grant select, insert, update on public.%I to stockroom_app', t);
    execute format('revoke truncate on public.%I from public, stockroom_app, current_user', t);
  end loop;
end $$;
