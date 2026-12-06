-- ============================================================================
-- Quản lý tài chính gia đình — BẢN DÙNG CHUNG 1 GIA ĐÌNH (v2, Supabase)
-- Mỗi người 1 tài khoản riêng (email + mật khẩu), cùng dùng CHUNG 1 sổ.
-- KHÔNG có admin hệ thống, KHÔNG có duyệt tài khoản. Người tạo gia đình
-- là Chủ hộ; người khác xin vào bằng mã mời, Chủ hộ duyệt.
-- Chạy toàn bộ file này 1 lần trong Supabase Dashboard > SQL Editor.
-- Chạy lại trên project đã có dữ liệu có thể báo trùng bảng — đó là
-- hành vi an toàn, không tự xóa dữ liệu.
-- ============================================================================

create extension if not exists pgcrypto;

-- Hàm tiện ích (SECURITY DEFINER, tránh đệ quy RLS trong policy).
create or replace function public.is_approved_member(p_family_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return exists (
    select 1 from public.family_members
    where family_id = p_family_id
      and user_id = auth.uid()
      and status = 'approved'
  );
end;
$$;

create or replace function public.family_role(p_family_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  select role into v_role from public.family_members
  where family_id = p_family_id
    and user_id = auth.uid()
    and status = 'approved'
  limit 1;
  return v_role;
end;
$$;

-- ----------------------------------------------------------------------------
-- 1. profiles — hồ sơ gắn với Supabase Auth, KHÔNG lưu mật khẩu ở đây.
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists profiles_email_idx on public.profiles (email);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, ''), '@', 1), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. families — 1 gia đình = 1 sổ chung. Người tạo là Chủ hộ.
-- savings_goal: mục tiêu tiết kiệm / tháng. opening_balance: số dư đầu kỳ.
-- ----------------------------------------------------------------------------
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique,
  savings_goal numeric(15, 2) not null default 0,
  opening_balance numeric(15, 2) not null default 0,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists families_invite_code_idx on public.families (invite_code);

-- Tra gia đình bằng mã mời: chỉ trả id + tên, không trả dữ liệu sổ.
create or replace function public.get_family_by_invite_code(p_code text)
returns table (id uuid, name text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return query
    select f.id, f.name
    from public.families f
    where f.invite_code = upper(trim(p_code));
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. family_members — role: owner | member | viewer. status: pending | approved.
-- ----------------------------------------------------------------------------
create table if not exists public.family_members (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member'
    check (role in ('owner', 'member', 'viewer')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  unique (family_id, user_id)
);
create index if not exists family_members_family_idx on public.family_members (family_id);
create index if not exists family_members_user_idx on public.family_members (user_id);

-- ----------------------------------------------------------------------------
-- 4. join_requests — đơn xin vào gia đình, Chủ hộ duyệt.
-- ----------------------------------------------------------------------------
create table if not exists public.join_requests (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  requester_name text not null default '',
  requester_email text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  rejection_reason text,
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (family_id, user_id)
);
create index if not exists join_requests_family_idx on public.join_requests (family_id);
create index if not exists join_requests_user_idx on public.join_requests (user_id);

-- ----------------------------------------------------------------------------
-- 5. transactions — sổ thu chi, LUÔN gắn family_id (1 sổ chung).
-- ----------------------------------------------------------------------------
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  type text not null check (type in ('thu', 'chi')),
  category text not null,
  amount numeric(15, 2) not null check (amount > 0),
  transaction_date date not null,
  member_name text not null default 'Chung cả nhà',
  content text not null default '',
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists transactions_family_date_idx
  on public.transactions (family_id, transaction_date desc);

-- ----------------------------------------------------------------------------
-- 6. budgets — hạn mức theo danh mục, theo gia đình. Chỉ Chủ hộ sửa.
-- ----------------------------------------------------------------------------
create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  category text not null,
  limit_amount numeric(15, 2) not null check (limit_amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id, category)
);
drop trigger if exists budgets_updated_at on public.budgets;
create trigger budgets_updated_at
  before update on public.budgets
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 7. recurring_items — khoản cố định hàng tháng, dùng chung cả nhà.
-- ----------------------------------------------------------------------------
create table if not exists public.recurring_items (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  type text not null check (type in ('thu', 'chi')),
  name text not null,
  category text not null,
  amount numeric(15, 2) not null check (amount > 0),
  day_of_month int not null default 1 check (day_of_month between 1 and 28),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists recurring_family_idx on public.recurring_items (family_id);

-- ----------------------------------------------------------------------------
-- 8. custom_categories — danh mục tự thêm, dùng chung cả nhà.
-- ----------------------------------------------------------------------------
create table if not exists public.custom_categories (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  type text not null check (type in ('thu', 'chi')),
  name text not null,
  created_at timestamptz not null default now(),
  unique (family_id, type, name)
);

-- ============================================================================
-- ROW LEVEL SECURITY — BẬT CHO MỌI BẢNG.
-- Nguyên tắc: chỉ thành viên đã duyệt của đúng gia đình đó mới thấy sổ.
-- Không có tài khoản nào ngoài gia đình đọc được giao dịch, kể cả admin
-- Supabase Dashboard thì chỉ xem được qua Dashboard, không qua app.
-- Viewer chỉ đọc, không ghi.
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.join_requests enable row level security;
alter table public.transactions enable row level security;
alter table public.budgets enable row level security;
alter table public.recurring_items enable row level security;
alter table public.custom_categories enable row level security;

-- profiles: tự đọc/sửa mình; thành viên cùng gia đình đọc được tên nhau.
create policy profiles_select_self on public.profiles
  for select using (id = auth.uid());
create policy profiles_select_family_member on public.profiles
  for select using (
    exists (
      select 1 from public.family_members a
      join public.family_members b on b.family_id = a.family_id
      where a.user_id = auth.uid() and a.status = 'approved'
        and b.user_id = public.profiles.id and b.status = 'approved'
    )
  );
create policy profiles_update_self on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- families: thành viên đã duyệt đọc; ai cũng tạo được gia đình mới;
-- Chủ hộ đổi tên / mục tiêu / số dư đầu kỳ / xóa gia đình.
create policy families_select_member on public.families
  for select using (public.is_approved_member(id));
create policy families_insert_any on public.families
  for insert with check (created_by = auth.uid());
create policy families_update_owner on public.families
  for update using (public.family_role(id) = 'owner')
  with check (public.family_role(id) = 'owner');
create policy families_delete_owner on public.families
  for delete using (public.family_role(id) = 'owner');

-- family_members: thành viên đọc danh sách; tự chèn mình làm owner khi
-- vừa tạo gia đình; Chủ hộ chèn / sửa / xóa thành viên.
create policy members_select_member on public.family_members
  for select using (public.is_approved_member(family_id));
create policy members_insert_self_owner on public.family_members
  for insert with check (
    user_id = auth.uid() and role = 'owner' and status = 'approved'
    and exists (select 1 from public.families f where f.id = family_id and f.created_by = auth.uid())
  );
create policy members_insert_owner on public.family_members
  for insert with check (public.family_role(family_id) = 'owner');
create policy members_update_owner on public.family_members
  for update using (public.family_role(family_id) = 'owner')
  with check (public.family_role(family_id) = 'owner');
create policy members_delete_owner on public.family_members
  for delete using (public.family_role(family_id) = 'owner');

-- join_requests: tự đọc đơn mình; Chủ hộ đọc/duyệt đơn vào gia đình mình;
-- tự gửi đơn xin vào.
create policy join_select_self on public.join_requests
  for select using (user_id = auth.uid());
create policy join_select_owner on public.join_requests
  for select using (public.family_role(family_id) = 'owner');
create policy join_insert_self on public.join_requests
  for insert with check (user_id = auth.uid());
create policy join_update_owner on public.join_requests
  for update using (public.family_role(family_id) = 'owner')
  with check (public.family_role(family_id) = 'owner');

-- transactions: chỉ thành viên đã duyệt đọc; chỉ owner/member ghi.
create policy transactions_select_member on public.transactions
  for select using (public.is_approved_member(family_id));
create policy transactions_insert_member on public.transactions
  for insert with check (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  );
create policy transactions_update_member on public.transactions
  for update using (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  )
  with check (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  );
create policy transactions_delete_member on public.transactions
  for delete using (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  );

-- budgets: thành viên đọc; chỉ Chủ hộ ghi.
create policy budgets_select_member on public.budgets
  for select using (public.is_approved_member(family_id));
create policy budgets_insert_owner on public.budgets
  for insert with check (public.family_role(family_id) = 'owner');
create policy budgets_update_owner on public.budgets
  for update using (public.family_role(family_id) = 'owner')
  with check (public.family_role(family_id) = 'owner');
create policy budgets_delete_owner on public.budgets
  for delete using (public.family_role(family_id) = 'owner');

-- recurring_items: thành viên đọc; owner/member ghi.
create policy recurring_select_member on public.recurring_items
  for select using (public.is_approved_member(family_id));
create policy recurring_insert_member on public.recurring_items
  for insert with check (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  );
create policy recurring_delete_member on public.recurring_items
  for delete using (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  );

-- custom_categories: thành viên đọc; owner/member ghi.
create policy customcat_select_member on public.custom_categories
  for select using (public.is_approved_member(family_id));
create policy customcat_insert_member on public.custom_categories
  for insert with check (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  );
create policy customcat_delete_member on public.custom_categories
  for delete using (
    public.is_approved_member(family_id)
    and public.family_role(family_id) in ('owner', 'member')
  );

-- GHI CHÚ: tuyệt đối không điền service_role key vào config.js / trình duyệt.
-- An toàn dựa vào RLS ở trên, không dựa vào việc giấu anon key.
