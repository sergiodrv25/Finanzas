-- ============================================================
-- Migración 04-12-2026: registro completo de apuestas
-- Pega este script completo en: SQL Editor > New query > Run
-- (es seguro ejecutarlo más de una vez)
--
-- Requiere haber ejecutado antes migracion-multiusuario.sql
-- (usa user_id con default auth.uid(), igual que el resto).
-- ============================================================

-- Apuestas: una fila por apuesta, con su estado. Al crearla, la app
-- registra también el gasto (categoría Apuestas de gasto) y guarda su id
-- en gasto_id; al resolverla como ganada, el ingreso del cobro en ingreso_id.
-- Así los resúmenes existentes (balance, neto de apuestas) siguen cuadrando.
create table if not exists public.apuestas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  fecha       date not null default current_date,
  evento      text not null,                 -- qué se apuesta ("Madrid gana", combinada…)
  casa        text,                          -- casa de apuestas (Bet365, Codere…)
  cuota       numeric(8,2) check (cuota >= 1),
  importe     numeric(10,2) not null check (importe > 0),
  estado      text not null default 'pendiente'
              check (estado in ('pendiente', 'ganada', 'perdida')),
  ganancia    numeric(10,2) check (ganancia >= 0), -- cobro total si se ganó
  gasto_id    uuid references public.gastos(id) on delete set null,
  ingreso_id  uuid references public.gastos(id) on delete set null,
  resuelta_at timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists apuestas_user_fecha_idx
  on public.apuestas (user_id, fecha desc);

alter table public.apuestas enable row level security;

drop policy if exists "cada usuario sus apuestas" on public.apuestas;
create policy "cada usuario sus apuestas"
  on public.apuestas for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

notify pgrst, 'reload schema';
