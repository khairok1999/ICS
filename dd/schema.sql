-- شغّل هذا الملف كاملاً في Supabase: SQL Editor ← New query ← Run

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text, email text,
  role text not null default 'pending' check (role in ('pending','prep','driver','manager')),
  created_at timestamptz default now()
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  customer text not null, num text not null, stop int,
  material text not null, qty text not null, address text not null, phone text,
  status text not null default 'new' check (status in ('new','ready','done')),
  checked boolean not null default false,
  rcv_name text, rcv_phone text, sig text, done_at timestamptz,
  created_by uuid references auth.users(id), delivered_by uuid references auth.users(id),
  created_at timestamptz default now()
);
create index on public.orders(status);

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), new.email);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.orders enable row level security;

create policy "profiles read" on public.profiles for select
  using (id = auth.uid() or public.my_role() = 'manager');
create policy "profiles manager update" on public.profiles for update
  using (public.my_role() = 'manager') with check (public.my_role() = 'manager');

create policy "orders read" on public.orders for select
  using (public.my_role() in ('prep','driver','manager'));
create policy "orders insert" on public.orders for insert
  with check (public.my_role() in ('prep','manager'));
create policy "orders update" on public.orders for update
  using (public.my_role() in ('prep','driver','manager'))
  with check (public.my_role() in ('prep','driver','manager'));
create policy "orders delete" on public.orders for delete
  using (public.my_role() = 'manager' or (public.my_role() = 'prep' and status = 'new'));

-- حماية الصلاحيات: السائق يسلّم فقط، والمجهّز لا يعدّل المسلَّم
create or replace function public.guard_order_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if r = 'manager' then return new; end if;
  if r = 'driver' then
    if old.status <> 'ready' or new.status <> 'done'
       or row(new.customer,new.num,new.stop,new.material,new.qty,new.address,new.phone,new.checked)
          is distinct from
          row(old.customer,old.num,old.stop,old.material,old.qty,old.address,old.phone,old.checked)
    then raise exception 'غير مسموح'; end if;
  elsif r = 'prep' then
    if old.status = 'done' or new.status = 'done' then raise exception 'غير مسموح'; end if;
  end if;
  return new;
end $$;
create trigger orders_guard before update on public.orders
for each row execute function public.guard_order_update();

alter publication supabase_realtime add table public.orders;

-- بعد أن تنشئ حسابك من التطبيق، اجعل نفسك مديراً (غيّر البريد):
-- update public.profiles set role = 'manager' where email = 'بريدك@example.com';

-- ===== تحديث: طلبيات متعددة المواد واستيراد PDF (إن كنت نفّذتَ الجزء الأعلى قبلاً فنفّذ هذا الجزء فقط) =====
alter table public.orders add column if not exists items jsonb not null default '[]'::jsonb;
alter table public.orders add column if not exists invoice_date text;
alter table public.orders add column if not exists so_number text;
alter table public.orders add column if not exists rep text;
alter table public.orders add column if not exists batch text;
alter table public.orders add column if not exists expected_count int;
alter table public.orders add column if not exists expected_total int;
alter table public.orders alter column material drop not null;
alter table public.orders alter column qty drop not null;
create unique index if not exists orders_num_unique on public.orders(num);

create or replace function public.guard_order_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare r text := public.my_role();
begin
  if r = 'manager' then return new; end if;
  if r = 'driver' then
    if old.status <> 'ready' or new.status <> 'done'
       or row(new.customer,new.num,new.stop,new.material,new.qty,new.address,new.phone,new.checked,new.items)
          is distinct from
          row(old.customer,old.num,old.stop,old.material,old.qty,old.address,old.phone,old.checked,old.items)
    then raise exception 'غير مسموح'; end if;
  elsif r = 'prep' then
    if old.status = 'done' or new.status = 'done' then raise exception 'غير مسموح'; end if;
  end if;
  return new;
end $$;
