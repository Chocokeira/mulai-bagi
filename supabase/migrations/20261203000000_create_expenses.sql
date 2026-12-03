-- Mulai Bagi: riwayat pengeluaran per akun.
-- Menyimpan data minimum: pemilik, tanggal, judul/merchant, jatah pribadi, mata uang.
-- Kolom talangan (owed_amount, settled) opsional untuk fitur "uang talangan".
-- Foto struk TIDAK disimpan.

create table if not exists public.expenses (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- ID dari aplikasi per split bill; mencegah entri ganda saat Simpan ditekan lagi atau request diulang
  client_ref   text not null check (char_length(client_ref) between 6 and 64),
  spent_on     date not null,
  title        text not null check (char_length(title) between 1 and 120),
  amount       numeric(14, 2) not null check (amount >= 0),
  currency     char(3) not null default 'IDR' check (currency ~ '^[A-Z]{3}$'),
  owed_amount  numeric(14, 2) not null default 0 check (owed_amount >= 0),
  settled      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint expenses_user_ref_unique unique (user_id, client_ref)
);

create index if not exists expenses_user_spent_on_idx on public.expenses (user_id, spent_on desc);

-- updated_at otomatis
create or replace function public.expenses_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists expenses_touch_updated_at on public.expenses;
create trigger expenses_touch_updated_at before update on public.expenses
for each row execute function public.expenses_touch_updated_at();

-- Row Level Security: setiap operasi hanya untuk pemilik baris.
alter table public.expenses enable row level security;

drop policy if exists "expenses_select_own" on public.expenses;
drop policy if exists "expenses_insert_own" on public.expenses;
drop policy if exists "expenses_update_own" on public.expenses;
drop policy if exists "expenses_delete_own" on public.expenses;

create policy "expenses_select_own" on public.expenses
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "expenses_insert_own" on public.expenses
  for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "expenses_update_own" on public.expenses
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "expenses_delete_own" on public.expenses
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Hak akses tabel: tamu (anon) tidak punya akses sama sekali.
revoke all on table public.expenses from anon;
grant select, insert, update, delete on table public.expenses to authenticated;
