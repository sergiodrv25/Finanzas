import { useMemo, useState } from 'react'
import type { Apuesta, Gasto } from '../types'
import { esApuesta } from '../lib/categorias'
import { formatearImporte, hoyISO, nombreMes } from '../lib/formato'
import Icono from './iconos'
import { Tooltip, useTooltip } from './utiles'

const VERDE = 'var(--color-verde)'
const ROJO = 'var(--color-rojo)'

function fechaCorta(iso: string): string {
  const [, m, d] = iso.split('-')
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
  return `${Number(d)} ${meses[Number(m) - 1]}`
}

interface Props {
  /** Movimientos de apuestas del período seleccionado (ya filtrados). */
  periodo: Gasto[]
  /** Todos los movimientos de los últimos 12 meses (para evolución y acumulado). */
  movs12m: Gasto[]
  /** Claves 'YYYY-MM' de los últimos 12 meses, en orden. */
  meses12: string[]
  etiquetaPeriodo: string
  /** Registro completo de apuestas (tabla `apuestas`). */
  registro: Apuesta[]
  /** false = falta la migración en Supabase */
  registroDisponible: boolean
  onCrear: (a: { fecha: string; evento: string; casa?: string | null; cuota?: number | null; importe: number }) => Promise<void>
  onResolver: (a: Apuesta, resultado: 'ganada' | 'perdida', ganancia?: number) => Promise<void>
  onEliminar: (a: Apuesta) => Promise<void>
}

export function Apuestas({
  periodo,
  movs12m,
  meses12,
  etiquetaPeriodo,
  registro,
  registroDisponible,
  onCrear,
  onResolver,
  onEliminar,
}: Props) {
  const { tip, mover, salir } = useTooltip()

  // ------------------------------------------------ Alta rápida
  const [fecha, setFecha] = useState(hoyISO())
  const [evento, setEvento] = useState('')
  const [casa, setCasa] = useState('')
  const [cuota, setCuota] = useState('')
  const [importe, setImporte] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Apuesta que se está marcando como ganada (pide la ganancia)
  const [ganandoId, setGanandoId] = useState<string | null>(null)
  const [gananciaTxt, setGananciaTxt] = useState('')

  const importeNum = Number(importe.replace(',', '.'))
  const cuotaNum = cuota.trim() === '' ? null : Number(cuota.replace(',', '.'))
  const formValido =
    evento.trim().length > 0 &&
    isFinite(importeNum) &&
    importeNum > 0 &&
    (cuotaNum === null || (isFinite(cuotaNum) && cuotaNum >= 1))

  const casasConocidas = useMemo(
    () => [...new Set(registro.map((a) => a.casa?.trim()).filter((c): c is string => !!c))],
    [registro],
  )

  async function ejecutar(clave: string, accion: () => Promise<void>) {
    if (ocupado) return
    setOcupado(clave)
    setError(null)
    try {
      await accion()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo completar la acción.')
    } finally {
      setOcupado(null)
    }
  }

  function crear() {
    if (!formValido) return
    void ejecutar('crear', async () => {
      await onCrear({ fecha, evento, casa: casa || null, cuota: cuotaNum, importe: importeNum })
      setEvento('')
      setCasa('')
      setCuota('')
      setImporte('')
      setFecha(hoyISO())
    })
  }

  function empezarGanada(a: Apuesta) {
    setGanandoId(a.id)
    setGananciaTxt(a.cuota ? String(Math.round(a.importe * a.cuota * 100) / 100).replace('.', ',') : '')
  }

  // ------------------------------------------------ Cifras del período
  const apostado = periodo.filter((g) => g.tipo !== 'ingreso').reduce((s, g) => s + g.importe, 0)
  const ganado = periodo.filter((g) => g.tipo === 'ingreso').reduce((s, g) => s + g.importe, 0)
  const neto = ganado - apostado
  const numApuestas = periodo.filter((g) => g.tipo !== 'ingreso').length
  const retorno = apostado > 0 ? (ganado / apostado) * 100 : null

  const apuestas12m = useMemo(() => movs12m.filter((g) => esApuesta(g.categoria_id)), [movs12m])

  const netoPorMes = useMemo(() => {
    const mapa = new Map<string, number>(meses12.map((m) => [m, 0]))
    for (const g of apuestas12m) {
      const clave = g.fecha.slice(0, 7)
      if (!mapa.has(clave)) continue
      mapa.set(clave, (mapa.get(clave) ?? 0) + (g.tipo === 'ingreso' ? g.importe : -g.importe))
    }
    return meses12.map((m) => ({ mes: m, neto: mapa.get(m) ?? 0 }))
  }, [apuestas12m, meses12])

  const acumulado12m = netoPorMes.reduce((s, m) => s + m.neto, 0)
  const maxAbs = Math.max(...netoPorMes.map((m) => Math.abs(m.neto)), 1)

  // ------------------------------------------------ Registro
  const pendientes = registro.filter((a) => a.estado === 'pendiente')
  const resueltas = registro.filter((a) => a.estado !== 'pendiente')
  const enJuego = pendientes.reduce((s, a) => s + a.importe, 0)
  const ganadas = resueltas.filter((a) => a.estado === 'ganada').length
  const acierto = resueltas.length > 0 ? (ganadas / resueltas.length) * 100 : null

  const colorNeto = (v: number) => (v > 0 ? 'text-verde' : v < 0 ? 'text-rojo' : 'text-tinta')
  const signo = (v: number) => (v >= 0 ? '+' : '−')

  const inputCls =
    'rounded-lg border border-borde bg-superficie-2 px-2.5 py-1.5 !text-[12.5px] outline-none placeholder:text-tinta-3 focus:border-acento'

  return (
    <div className="mb-3 rounded-2xl border border-borde bg-superficie p-5" id="apuestas">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Icono id="dado" tam={15} className="text-tinta-3" /> Apuestas
          </h2>
          <p className="text-xs text-tinta-3">{etiquetaPeriodo} · fuera de gastos e ingresos, incluido en el balance</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-tinta-3">Neto del período</p>
          <p className={`num text-xl font-semibold ${colorNeto(neto)}`}>
            {signo(neto)}{formatearImporte(Math.abs(neto))}
          </p>
        </div>
      </div>

      {/* ------------------------------- Alta rápida */}
      {registroDisponible ? (
        <div
          className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-borde bg-superficie-2/40 p-3"
          onKeyDown={(e) => { if (e.key === 'Enter') crear() }}
        >
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)}
            className={`num w-34 ${inputCls}`} aria-label="Fecha de la apuesta" />
          <input placeholder="Apuesta (Madrid gana, combinada…)" value={evento} onChange={(e) => setEvento(e.target.value)}
            className={`min-w-44 flex-1 ${inputCls}`} />
          <input placeholder="Casa" list="casas-apuestas" value={casa} onChange={(e) => setCasa(e.target.value)}
            className={`w-28 ${inputCls}`} />
          <datalist id="casas-apuestas">
            {casasConocidas.map((c) => <option key={c} value={c} />)}
          </datalist>
          <input placeholder="Cuota" inputMode="decimal" value={cuota} onChange={(e) => setCuota(e.target.value)}
            className={`num w-18 ${inputCls}`} />
          <input placeholder="€" inputMode="decimal" value={importe} onChange={(e) => setImporte(e.target.value)}
            className={`num w-20 ${inputCls}`} />
          <button type="button" disabled={!formValido || ocupado !== null} onClick={crear}
            className="rounded-lg bg-acento px-3 py-1.5 !text-[12.5px] font-semibold text-white disabled:opacity-40">
            {ocupado === 'crear' ? '…' : '+ Apostar'}
          </button>
          {cuotaNum !== null && isFinite(importeNum) && importeNum > 0 && isFinite(cuotaNum) && cuotaNum >= 1 && (
            <span className="num text-[11.5px] text-tinta-3">
              posible cobro: {formatearImporte(Math.round(importeNum * cuotaNum * 100) / 100)}
            </span>
          )}
        </div>
      ) : (
        <p className="mb-4 rounded-xl border border-borde bg-superficie-2 px-4 py-3 text-sm text-tinta-2">
          Falta ejecutar <code className="text-tinta">supabase/migracion-apuestas.sql</code> en el SQL Editor de
          Supabase para activar el registro de apuestas.
        </p>
      )}

      {error && <p className="mb-2 text-xs text-rojo">{error}</p>}

      {periodo.length === 0 && apuestas12m.length === 0 && registro.length === 0 ? (
        <p className="py-6 text-center text-sm text-tinta-3">
          Sin apuestas registradas. Apunta la primera con el formulario de arriba.
        </p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[2fr_3fr]">
          {/* -------------------------------- Cifras + evolución */}
          <div>
            <div className="mb-4 grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-borde bg-superficie-2/40 px-3.5 py-2.5">
                <p className="text-[11.5px] text-tinta-3">Apostado</p>
                <p className="num text-[17px] font-semibold">{formatearImporte(apostado)}</p>
                <p className="text-[11px] text-tinta-3">{numApuestas} {numApuestas === 1 ? 'apuesta' : 'apuestas'}</p>
              </div>
              <div className="rounded-xl border border-borde bg-superficie-2/40 px-3.5 py-2.5">
                <p className="text-[11.5px] text-tinta-3">Ganado</p>
                <p className="num text-[17px] font-semibold">{formatearImporte(ganado)}</p>
                <p className="text-[11px] text-tinta-3">cobros de apuestas</p>
              </div>
              <div className="rounded-xl border border-borde bg-superficie-2/40 px-3.5 py-2.5">
                <p className="text-[11.5px] text-tinta-3">Retorno</p>
                <p className={`num text-[17px] font-semibold ${retorno !== null && retorno < 100 ? 'text-rojo' : retorno !== null ? 'text-verde' : ''}`}>
                  {retorno === null ? '—' : `${Math.round(retorno)} %`}
                </p>
                <p className="text-[11px] text-tinta-3">ganado / apostado</p>
              </div>
              <div className="rounded-xl border border-borde bg-superficie-2/40 px-3.5 py-2.5">
                <p className="text-[11.5px] text-tinta-3">Acumulado 12 meses</p>
                <p className={`num text-[17px] font-semibold ${colorNeto(acumulado12m)}`}>
                  {signo(acumulado12m)}{formatearImporte(Math.abs(acumulado12m))}
                </p>
                <p className="text-[11px] text-tinta-3">neto histórico</p>
              </div>
              <div className="rounded-xl border border-borde bg-superficie-2/40 px-3.5 py-2.5">
                <p className="text-[11.5px] text-tinta-3">Acierto</p>
                <p className="num text-[17px] font-semibold">
                  {acierto === null ? '—' : `${Math.round(acierto)} %`}
                </p>
                <p className="text-[11px] text-tinta-3">
                  {resueltas.length === 0 ? 'sin apuestas resueltas' : `${ganadas} de ${resueltas.length} resueltas`}
                </p>
              </div>
              <div className="rounded-xl border border-borde bg-superficie-2/40 px-3.5 py-2.5">
                <p className="text-[11.5px] text-tinta-3">En juego</p>
                <p className="num text-[17px] font-semibold">{formatearImporte(enJuego)}</p>
                <p className="text-[11px] text-tinta-3">
                  {pendientes.length} {pendientes.length === 1 ? 'pendiente' : 'pendientes'}
                </p>
              </div>
            </div>

            <p className="mb-1.5 text-xs text-tinta-3">Neto por mes (últimos 12)</p>
            <div className="relative flex h-[110px] items-stretch gap-1">
              {/* línea de cero */}
              <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-borde" />
              {netoPorMes.map((m) => (
                <div
                  key={m.mes}
                  className="relative flex-1 rounded hover:bg-white/[0.04]"
                  onPointerMove={(e) =>
                    mover(e, nombreMes(m.mes), [
                      { color: m.neto >= 0 ? VERDE : ROJO, texto: 'Neto', valor: `${signo(m.neto)}${formatearImporte(Math.abs(m.neto))}` },
                    ])
                  }
                  onPointerLeave={salir}
                >
                  {m.neto !== 0 && (
                    <div
                      className="absolute right-[15%] left-[15%] rounded-[3px]"
                      style={
                        m.neto > 0
                          ? { bottom: '50%', height: `${(m.neto / maxAbs) * 46}%`, background: VERDE }
                          : { top: '50%', height: `${(-m.neto / maxAbs) * 46}%`, background: ROJO }
                      }
                    />
                  )}
                  <span className="absolute inset-x-0 -bottom-4 text-center text-[9.5px] text-tinta-3">
                    {nombreMes(m.mes).slice(0, 1)}
                  </span>
                </div>
              ))}
            </div>
            <div className="h-4" />
          </div>

          {/* -------------------------------- Registro: pendientes + historial */}
          <div>
            {registroDisponible && (
              <>
                <p className="mb-1 text-xs text-tinta-3">Pendientes de resolver</p>
                {pendientes.length === 0 && (
                  <p className="py-4 text-center text-[12.5px] text-tinta-3">Ninguna apuesta en juego.</p>
                )}
                {pendientes.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center gap-2.5 border-b border-borde py-2 text-[13px] last:border-b-0">
                    <span className="w-12 flex-none text-tinta-3">{fechaCorta(a.fecha)}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {a.evento}
                      {a.casa && <span className="font-normal text-tinta-3"> · {a.casa}</span>}
                    </span>
                    {a.cuota != null && (
                      <span className="num flex-none rounded-full bg-superficie-2 px-2 py-0.5 text-[11px] text-tinta-2">
                        @{String(a.cuota).replace('.', ',')}
                      </span>
                    )}
                    <span className="num flex-none font-semibold">{formatearImporte(a.importe)}</span>
                    {ganandoId === a.id ? (
                      <span className="flex items-center gap-1.5">
                        <input
                          autoFocus
                          inputMode="decimal"
                          placeholder="Cobro €"
                          value={gananciaTxt}
                          onChange={(e) => setGananciaTxt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key !== 'Enter') return
                            const v = Number(gananciaTxt.replace(',', '.'))
                            if (isFinite(v) && v >= 0) void ejecutar('g' + a.id, async () => { await onResolver(a, 'ganada', v); setGanandoId(null) })
                          }}
                          className={`num w-22 ${inputCls}`}
                        />
                        <button type="button" disabled={ocupado !== null}
                          onClick={() => {
                            const v = Number(gananciaTxt.replace(',', '.'))
                            if (isFinite(v) && v >= 0) void ejecutar('g' + a.id, async () => { await onResolver(a, 'ganada', v); setGanandoId(null) })
                          }}
                          className="rounded-lg bg-acento px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40">
                          {ocupado === 'g' + a.id ? '…' : 'Cobrar'}
                        </button>
                        <button type="button" onClick={() => setGanandoId(null)} className="text-xs text-tinta-3">Cancelar</button>
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5">
                        <button type="button" disabled={ocupado !== null} onClick={() => empezarGanada(a)}
                          className="rounded-lg border border-borde px-2.5 py-1 text-xs font-semibold text-verde hover:bg-superficie-2">
                          ✓ Ganada
                        </button>
                        <button type="button" disabled={ocupado !== null}
                          onClick={() => void ejecutar('p' + a.id, () => onResolver(a, 'perdida'))}
                          className="rounded-lg border border-borde px-2.5 py-1 text-xs font-semibold text-rojo hover:bg-superficie-2">
                          {ocupado === 'p' + a.id ? '…' : '✕ Perdida'}
                        </button>
                        <button type="button" disabled={ocupado !== null}
                          onClick={() => void ejecutar('del' + a.id, () => onEliminar(a))}
                          className="px-1 text-xs text-tinta-3 hover:text-rojo"
                          title="Eliminar la apuesta y su gasto" aria-label={`Eliminar apuesta ${a.evento}`}>
                          ✕
                        </button>
                      </span>
                    )}
                  </div>
                ))}

                {resueltas.length > 0 && (
                  <>
                    <p className="mt-4 mb-1 text-[11px] font-semibold tracking-wider text-tinta-3 uppercase">
                      Historial
                    </p>
                    <div className="max-h-[220px] overflow-y-auto pr-1">
                      {resueltas.map((a) => {
                        const netoAp = a.estado === 'ganada' ? (a.ganancia ?? 0) - a.importe : -a.importe
                        return (
                          <div key={a.id} className="flex items-center gap-2.5 border-b border-borde py-1.5 text-[12.5px] last:border-b-0">
                            <span
                              className="inline-block h-2 w-2 flex-none rounded-full"
                              style={{ background: a.estado === 'ganada' ? VERDE : ROJO }}
                              aria-hidden="true"
                            />
                            <span className="w-12 flex-none text-tinta-3">{fechaCorta(a.fecha)}</span>
                            <span className="min-w-0 flex-1 truncate">
                              {a.evento}
                              {a.casa && <span className="text-tinta-3"> · {a.casa}</span>}
                              {a.cuota != null && <span className="num text-tinta-3"> · @{String(a.cuota).replace('.', ',')}</span>}
                            </span>
                            <span className="num flex-none text-tinta-3">{formatearImporte(a.importe)}</span>
                            <span className={`num w-18 flex-none text-right font-semibold ${netoAp >= 0 ? 'text-verde' : 'text-rojo'}`}>
                              {signo(netoAp)}{formatearImporte(Math.abs(netoAp))}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
      <Tooltip tip={tip} />
    </div>
  )
}
