-- ============================================================
-- Migración 04-09-2026: MULTIUSUARIO
--
-- Añade user_id a las tablas de datos y cambia las políticas RLS
-- para que cada usuario vea SOLO lo suyo. Las categorías siguen
-- siendo compartidas (solo lectura para los usuarios).
--
-- ⚠️ ORDEN IMPORTANTE:
--   1. Ejecuta este script ANTES de crear el usuario de tu amigo
--      (el backfill asigna todos los datos existentes al único
--      usuario que haya en auth.users, es decir, a ti).
--   2. Justo después, redespliega la Edge Function:
--        npx supabase functions deploy registrar-gasto --no-verify-jwt
--      (entre la migración y el redespliegue, la automatización de
--      Apple Pay fallaría; hazlo seguido y a una hora tranquila).
--   3. Y solo entonces crea el usuario nuevo en
--      Authentication > Users > Add user.
--
-- Es seguro ejecutarlo más de una vez.
-- Pega este script completo en: SQL Editor > New query > Run
-- ============================================================

-- ------------------------------------------------------------
-- 1) Columna user_id (nullable de momento, para poder backfillear)
-- ------------------------------------------------------------
alter table public.gastos
  add column if not exists user_id uuid references auth.users(id);
alter table public.deudas
  add column if not exists user_id uuid references auth.users(id);
alter table public.deudas_recurrentes
  add column if not exists user_id uuid references auth.users(id);
alter table public.reglas
  add column if not exists user_id uuid references auth.users(id);
alter table public.presupuestos
  add column if not exists user_id uuid references auth.users(id);

-- ------------------------------------------------------------
-- 2) Backfill: todo lo existente pasa a ser del único usuario actual.
--    Si ya hay más de un usuario Y quedan filas sin dueño, el script
--    se detiene para no asignar datos al usuario equivocado.
-- ------------------------------------------------------------
do $$
declare
  uid uuid;
  n int;
  hay_nulos boolean;
begin
  select exists(select 1 from public.gastos where user_id is null)
      or exists(select 1 from public.deudas where user_id is null)
      or exists(select 1 from public.deudas_recurrentes where user_id is null)
      or exists(select 1 from public.reglas where user_id is null)
      or exists(select 1 from public.presupuestos where user_id is null)
    into hay_nulos;

  if hay_nulos then
    select count(*) into n from auth.users;
    if n <> 1 then
      raise exception 'Hay % usuarios en auth.users. El backfill espera exactamente 1 (ejecuta esta migración ANTES de crear el segundo usuario, o asigna los user_id a mano).', n;
    end if;
    select id into uid from auth.users limit 1;

    update public.gastos             set user_id = uid where user_id is null;
    update public.deudas             set user_id = uid where user_id is null;
    update public.deudas_recurrentes set user_id = uid where user_id is null;
    update public.reglas             set user_id = uid where user_id is null;
    update public.presupuestos       set user_id = uid where user_id is null;
  end if;
end $$;

-- ------------------------------------------------------------
-- 3) NOT NULL + default auth.uid(): los inserts de la app (que no
--    mandan user_id) quedan asignados solos al usuario con sesión.
--    (La Edge Function usa service_role, donde auth.uid() es null,
--    por eso ella SÍ manda user_id explícito.)
-- ------------------------------------------------------------
alter table public.gastos             alter column user_id set not null;
alter table public.gastos             alter column user_id set default auth.uid();
alter table public.deudas             alter column user_id set not null;
alter table public.deudas             alter column user_id set default auth.uid();
alter table public.deudas_recurrentes alter column user_id set not null;
alter table public.deudas_recurrentes alter column user_id set default auth.uid();
alter table public.reglas             alter column user_id set not null;
alter table public.reglas             alter column user_id set default auth.uid();
alter table public.presupuestos       alter column user_id set not null;
alter table public.presupuestos       alter column user_id set default auth.uid();

-- ------------------------------------------------------------
-- 4) presupuestos: la clave primaria era solo categoria_id (un
--    presupuesto por categoría EN TOTAL). Ahora es (user_id,
--    categoria_id): un presupuesto por categoría Y usuario.
-- ------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    where c.conname = 'presupuestos_pkey' and t.relname = 'presupuestos'
      and (select count(*) from unnest(c.conkey)) = 1
  ) then
    alter table public.presupuestos drop constraint presupuestos_pkey;
  end if;
  if not exists (
    select 1 from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    where c.conname = 'presupuestos_pkey' and t.relname = 'presupuestos'
  ) then
    alter table public.presupuestos
      add constraint presupuestos_pkey primary key (user_id, categoria_id);
  end if;
end $$;

-- Índice para las consultas típicas (mes de un usuario)
create index if not exists gastos_user_fecha_idx
  on public.gastos (user_id, fecha desc);

-- ------------------------------------------------------------
-- 5) Políticas RLS: cada usuario solo ve y toca lo suyo
-- ------------------------------------------------------------
drop policy if exists "usuario autenticado - gastos" on public.gastos;
drop policy if exists "cada usuario sus gastos" on public.gastos;
create policy "cada usuario sus gastos"
  on public.gastos for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "usuario autenticado - deudas" on public.deudas;
drop policy if exists "cada usuario sus deudas" on public.deudas;
create policy "cada usuario sus deudas"
  on public.deudas for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "usuario autenticado - deudas_recurrentes" on public.deudas_recurrentes;
drop policy if exists "cada usuario sus deudas recurrentes" on public.deudas_recurrentes;
create policy "cada usuario sus deudas recurrentes"
  on public.deudas_recurrentes for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "usuario autenticado - reglas" on public.reglas;
drop policy if exists "cada usuario sus reglas" on public.reglas;
create policy "cada usuario sus reglas"
  on public.reglas for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "usuario autenticado - presupuestos" on public.presupuestos;
drop policy if exists "cada usuario sus presupuestos" on public.presupuestos;
create policy "cada usuario sus presupuestos"
  on public.presupuestos for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Categorías: compartidas y de SOLO LECTURA para los usuarios
-- (la app nunca las escribe; así nadie puede romper las del otro).
drop policy if exists "usuario autenticado - categorias" on public.categorias;
drop policy if exists "categorias solo lectura" on public.categorias;
create policy "categorias solo lectura"
  on public.categorias for select to authenticated
  using (true);

-- ------------------------------------------------------------
-- 6) Tokens de la Edge Function: un token por usuario.
--    Sin políticas RLS: solo la service_role (la función) la lee.
--
--    Tu token actual (TOKEN_ATAJOS en los Secrets) sigue funcionando
--    sin hacer nada: la función lo reconoce como el del usuario más
--    antiguo (tú). Esta tabla es para dar tokens a OTROS usuarios,
--    p. ej. si tu amigo quiere registrar gastos por HTTP desde
--    Android (HTTP Shortcuts, MacroDroid, Tasker...):
--
--    insert into public.tokens_atajos (token, user_id)
--    select 'UN-TOKEN-LARGO-Y-ALEATORIO-SOLO-PARA-EL', id
--    from auth.users where email = 'correo-de-tu-amigo@ejemplo.com';
-- ------------------------------------------------------------
create table if not exists public.tokens_atajos (
  token      text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  nota       text,
  created_at timestamptz not null default now()
);
alter table public.tokens_atajos enable row level security;

notify pgrst, 'reload schema';
