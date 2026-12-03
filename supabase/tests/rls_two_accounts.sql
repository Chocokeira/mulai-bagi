-- Tes RLS dua akun untuk tabel public.expenses.
-- Bisa dijalankan di Supabase SQL Editor SETELAH migration. Semua perubahan di-ROLLBACK di akhir,
-- jadi tidak meninggalkan data. Hasil yang benar: baris terakhir "RLS OK: 2 akun terisolasi".
begin;

-- Dua akun uji (dibuat sementara)
insert into auth.users (id, email, aud, role)
values ('11111111-1111-4111-8111-111111111111', 'uji-a@example.test', 'authenticated', 'authenticated'),
       ('22222222-2222-4222-8222-222222222222', 'uji-b@example.test', 'authenticated', 'authenticated');

-- ===== Akun A =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);

insert into public.expenses (user_id, client_ref, spent_on, title, amount, currency)
values ('11111111-1111-4111-8111-111111111111', 'bill-a-0001', '2026-11-28', 'Cafe Mula', 113190, 'IDR');

-- Simpan ulang dengan client_ref sama = perbarui, bukan entri ganda
insert into public.expenses (user_id, client_ref, spent_on, title, amount, currency)
values ('11111111-1111-4111-8111-111111111111', 'bill-a-0001', '2026-11-28', 'Cafe Mula', 113190, 'IDR')
on conflict (user_id, client_ref) do update set amount = excluded.amount;

do $$ begin
  if (select count(*) from public.expenses) <> 1 then raise exception 'GAGAL: A seharusnya punya tepat 1 baris'; end if;
end $$;

-- A tidak boleh membuat baris atas nama B
do $$ begin
  begin
    insert into public.expenses (user_id, client_ref, spent_on, title, amount)
    values ('22222222-2222-4222-8222-222222222222', 'palsu-0001', '2026-11-28', 'Palsu', 1);
    raise exception 'GAGAL: A bisa insert atas nama B';
  exception when insufficient_privilege then null; -- diharapkan: ditolak RLS
  end;
end $$;

-- ===== Akun B =====
select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);

insert into public.expenses (user_id, client_ref, spent_on, title, amount, currency)
values ('22222222-2222-4222-8222-222222222222', 'bill-b-0001', '2026-11-29', 'Warung', 50000, 'IDR');

do $$
declare n int;
begin
  if (select count(*) from public.expenses) <> 1 then raise exception 'GAGAL: B melihat baris milik orang lain'; end if;
  if exists (select 1 from public.expenses where client_ref = 'bill-a-0001') then raise exception 'GAGAL: B bisa membaca baris A'; end if;
  update public.expenses set amount = 0 where client_ref = 'bill-a-0001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'GAGAL: B bisa mengubah baris A'; end if;
  delete from public.expenses where client_ref = 'bill-a-0001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'GAGAL: B bisa menghapus baris A'; end if;
  -- B tidak boleh memindahkan barisnya ke A
  begin
    update public.expenses set user_id = '11111111-1111-4111-8111-111111111111' where client_ref = 'bill-b-0001';
    raise exception 'GAGAL: B bisa memindahkan baris ke A';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ===== Tamu (anon) =====
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$ begin
  begin
    perform 1 from public.expenses limit 1;
    raise exception 'GAGAL: tamu bisa membaca tabel';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ===== Kembali ke A: datanya masih utuh =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
do $$ begin
  if (select amount from public.expenses where client_ref = 'bill-a-0001') <> 113190 then raise exception 'GAGAL: data A berubah'; end if;
end $$;

select 'RLS OK: 2 akun terisolasi' as hasil;
rollback;
