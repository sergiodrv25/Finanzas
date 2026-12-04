import { useMemo, useState } from 'react'
import type { Apuesta, Gasto } from '../types'
import { esApuesta } from '../lib/categorias'
import { formatearImporte, hoyISO, mesActual, nombreMes } from '../lib/formato'
import { CabSeccion } from './secciones'
import { Tooltip, useTooltip } from './utiles'

const VERDE = 'var(--color-verde)'
const ROJO = 'var(--color-rojo)'

/** Casas de apuestas de Sergio, en orden de uso (pedido 04-12). */
const CASAS = ['Winamax', 'Bet365', 'Betfair', 'Spedy']

function fechaCorta(iso: string): string {
  const [, m, d] = iso.split('-')
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
  return `${Number(d)} ${meses[Number(m) - 1]}`
}

/** Último día de un mes 'YYYY-MM', como fecha ISO. */
function finDeMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  return `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`
}

const TH = 'border-b border-linea px-2.5 py-2 text-left text-[10.5px] font-medium tracking-[.07em] text-tinta-3 uppercase'
const TD = 'border-b border-linea px-2.5 py-[7px]'
const IN = 'bg-superficie px-3 py-2 !text-[13px] text-tinta outline-none placeholder:text-tinta-3 border-r border-borde focus:bg-superficie-2'
const IN_FECHA = 'num rounded-lg border border-borde bg-superficie px-2 py-1 !text-[12.5px] text-tinta outline-none focus:border-acento'

interface Props {
  /** Todos los movimientos de los últimos 12 meses (las apuestas se filtran aquí). */
  movs12m: Gasto[]
  /** Claves 'YYYY-MM' de los últimos 12 meses, en orden. */
  meses12: string[]
  /** Registro completo de apuestas (tabla `apuestas`). */
  registro: Apuesta[]
  /** false = falta la migración en Supabase */
  registroDisponible: boolean
  onCrear: (a: { fecha: string; evento: string; casa?: string | null; cuota?: number | null; importe: number }) => Promise<void>
  onResolver: (a: Apuesta, resultado: 'ganada' | 'perdida', ganancia?: number) => Promise<void>
  onEliminar: (a: Apuesta) => Promise<void>
}

export function Apuestas({
  movs12m,
  meses12,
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

  // ------------------------------------------------ Filtro de fechas propio
  // Por defecto, el mes actual entero. Un solo día: desde = hasta.
  const [desde, setDesde] = useState(`${mesActual()}-01`)
  const [hasta, setHasta] = useState(finDeMes(mesActual()))
  const [ini, fin] = desde <= hasta ? [desde, hasta] : [hasta, desde]

  const importeNum = Number(importe.replace(',', '.'))
  const cuotaNum = cuota.trim() === '' ? null : Number(cuota.replace(',', '.'))
  const formValido =
    evento.trim().length > 0 &&
    isFinite(importeNum) &&
    importeNum > 0 &&
    (cuotaNum === null || (isFinite(cuotaNum) && cuotaNum >= 1))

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

  function confirmarGanada(a: Apuesta) {
    const v = Number(gananciaTxt.replace(',', '.'))
    if (!isFinite(v) || v < 0) return
    void ejecutar('g' + a.id, async () => {
      await onResolver(a, 'ganada', v)
      setGanandoId(null)
    })
  }

  // ------------------------------------------------ Cifras del rango elegido
  const apuestas12m = useMemo(() => movs12m.filter((g) => esApuesta(g.categoria_id)), [movs12m])

  // Balance de dinero real del rango: cobros − apostado (incluye también las
  // apuestas del atajo, que no están en el registro).
  const movsRango = useMemo(
    () => apuestas12m.filter((g) => g.fecha >= ini && g.fecha <= fin),
    [apuestas12m, ini, fin],
  )
  const apostado = movsRango.filter((g) => g.tipo !== 'ingreso').reduce((s, g) => s + g.importe, 0)
  const ganado = movsRango.filter((g) => g.tipo === 'ingreso').reduce((s, g) => s + g.importe, 0)
  const balance = ganado - apostado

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

  // ------------------------------------------------ Registro del rango (pendientes primero)
  const registroRango = registro.filter((a) => a.fecha >= ini && a.fecha <= fin)
  const pendientes = registroRango.filter((a) => a.estado === 'pendiente')
  const resueltas = registroRango.filter((a) => a.estado !== 'pendiente')
  const ganadas = resueltas.filter((a) => a.estado === 'ganada').length
  const acierto = resueltas.length > 0 ? Math.round((ganadas / resueltas.length) * 100) : null

  const signo = (v: number) => (v >= 0 ? '+' : '−')

  const etiquetaRango =
    ini === `${mesActual()}-01` && fin === finDeMes(mesActual()) ? nombreMes(mesActual()).toLowerCase()
    : ini === fin ? fechaCorta(ini)
    : `${fechaCorta(ini)} — ${fechaCorta(fin)}`

  const resumen = [
    etiquetaRango,
    `apostado ${formatearImporte(apostado)}`,
    `ganado ${formatearImporte(ganado)}`,
    acierto === null ? null : `acierto ${acierto} %`,
    `acumulado 12 m ${signo(acumulado12m)}${formatearImporte(Math.abs(acumulado12m))}`,
  ].filter(Boolean).join(' · ')

  function filaRegistro(a: Apuesta) {
    const netoAp = a.estado === 'ganada' ? (a.ganancia ?? 0) - a.importe : a.estado === 'perdida' ? -a.importe : null
    return (
      <tr key={a.id} className="hover:bg-white/[0.02]">
        <td className={`${TD} whitespace-nowrap text-tinta-3`}>{fechaCorta(a.fecha)}</td>
        <td className={`${TD} font-medium`}>{a.evento}</td>
        <td className={`${TD} text-tinta-3`}>{a.casa ?? '—'}</td>
        <td className={`${TD} text-right`}>{a.cuota != null ? String(a.cuota).replace('.', ',') : '—'}</td>
        <td className={`${TD} text-right`}>{formatearImporte(a.importe)}</td>
        <td className={`${TD} whitespace-nowrap`}>
          {a.estado === 'pendiente' && <span className="text-ambar">● pendiente</span>}
          {a.estado === 'ganada' && <span className="text-verde">● ganada</span>}
          {a.estado === 'perdida' && <span className="text-rojo">● perdida</span>}
        </td>
        <td className={`${TD} text-right font-semibold ${netoAp === null ? 'text-tinta-3' : netoAp >= 0 ? 'text-verde' : 'text-rojo'}`}>
          {netoAp === null ? '—' : `${signo(netoAp)}${formatearImporte(Math.abs(netoAp))}`}
        </td>
        <td className={`${TD} text-right whitespace-nowrap`}>
          {a.estado !== 'pendiente' && (
            <button type="button" disabled={ocupado !== null}
              onClick={() => void ejecutar('del' + a.id, () => onEliminar(a))}
              className="px-1 text-xs text-tinta-3 hover:text-rojo"
              title="Eliminar la apuesta y sus movimientos" aria-label={`Eliminar apuesta ${a.evento}`}>
              {ocupado === 'del' + a.id ? '…' : '✕'}
            </button>
          )}
          {a.estado === 'pendiente' && (
            ganandoId === a.id ? (
              <span className="inline-flex items-center gap-1.5">
                <input
                  autoFocus
                  inputMode="decimal"
                  placeholder="Cobro €"
                  value={gananciaTxt}
                  onChange={(e) => setGananciaTxt(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') confirmarGanada(a) }}
                  className="num w-22 rounded-lg border border-borde bg-superficie px-2 py-1 !text-[12.5px] outline-none focus:border-acento"
                />
                <button type="button" disabled={ocupado !== null} onClick={() => confirmarGanada(a)}
                  className="rounded-lg bg-acento px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40">
                  {ocupado === 'g' + a.id ? '…' : 'Cobrar'}
                </button>
                <button type="button" onClick={() => setGanandoId(null)} className="text-xs text-tinta-3">Cancelar</button>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <button type="button" disabled={ocupado !== null} onClick={() => empezarGanada(a)}
                  className="rounded-lg border border-borde px-2 py-1 text-xs font-semibold text-verde hover:bg-superficie"
                  title="Marcar como ganada (crea el ingreso del cobro)">
                  ✓ Ganada
                </button>
                <button type="button" disabled={ocupado !== null}
                  onClick={() => void ejecutar('p' + a.id, () => onResolver(a, 'perdida'))}
                  className="rounded-lg border border-borde px-2 py-1 text-xs font-semibold text-rojo hover:bg-superficie"
                  title="Marcar como perdida">
                  {ocupado === 'p' + a.id ? '…' : '✕ Perdida'}
                </button>
                <button type="button" disabled={ocupado !== null}
                  onClick={() => void ejecutar('del' + a.id, () => onEliminar(a))}
                  className="px-1 text-xs text-tinta-3 hover:text-rojo"
                  title="Eliminar la apuesta y su gasto" aria-label={`Eliminar apuesta ${a.evento}`}>
                  ✕
                </button>
              </span>
            )
          )}
        </td>
      </tr>
    )
  }

  return (
    <div id="apuestas">
      <CabSeccion titulo="Apuestas" resumen={resumen} />

      {/* ------------------------------- Alta rápida */}
      {registroDisponible ? (
        <div
          className="mt-3 flex overflow-hidden rounded-[10px] border border-borde"
          onKeyDown={(e) => { if (e.key === 'Enter') crear() }}
        >
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)}
            className={`num w-34 flex-none ${IN}`} aria-label="Fecha de la apuesta" />
          <input placeholder="Apuesta (Madrid gana, combinada…)" value={evento} onChange={(e) => setEvento(e.target.value)}
            className={`min-w-0 flex-1 ${IN}`} />
          <select
            value={casa}
            onChange={(e) => setCasa(e.target.value)}
            aria-label="Casa de apuestas"
            className={`w-28 flex-none appearance-none ${IN} ${casa ? '' : 'text-tinta-3'}`}
          >
            <option value="">Casa</option>
            {CASAS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <input placeholder="Cuota" inputMode="decimal" value={cuota} onChange={(e) => setCuota(e.target.value)}
            className={`num w-18 flex-none ${IN}`} />
          <input placeholder="€" inputMode="decimal" value={importe} onChange={(e) => setImporte(e.target.value)}
            className={`num w-20 flex-none ${IN}`} />
          <button type="button" disabled={!formValido || ocupado !== null} onClick={crear}
            className="flex-none bg-acento px-4 !text-[13px] font-semibold text-white disabled:opacity-40">
            {ocupado === 'crear' ? '…' : '+ Apostar'}
          </button>
        </div>
      ) : (
        <p className="mt-3 rounded-xl border border-borde bg-superficie px-4 py-3 text-sm text-tinta-2">
          Falta ejecutar <code className="text-tinta">supabase/migracion-apuestas.sql</code> en el SQL Editor de
          Supabase para activar el registro de apuestas.
        </p>
      )}
      {registroDisponible && cuotaNum !== null && isFinite(importeNum) && importeNum > 0 && isFinite(cuotaNum) && cuotaNum >= 1 && (
        <p className="num mt-1.5 text-[11.5px] text-tinta-3">
          posible cobro: {formatearImporte(Math.round(importeNum * cuotaNum * 100) / 100)}
        </p>
      )}

      {error && <p className="mt-2 text-xs text-rojo">{error}</p>}

      {/* ------------------------------- Filtro de fechas + balance */}
      <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2">
        <label className="flex items-center gap-1.5 text-[12px] text-tinta-3">
          del
          <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={IN_FECHA} />
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-tinta-3">
          al
          <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className={IN_FECHA} />
        </label>
        <button type="button"
          onClick={() => { setDesde(`${mesActual()}-01`); setHasta(finDeMes(mesActual())) }}
          className="rounded-lg border border-borde px-2.5 py-1 !text-[12px] text-tinta-2 hover:bg-superficie">
          Este mes
        </button>
        <button type="button"
          onClick={() => { setDesde(hoyISO()); setHasta(hoyISO()) }}
          className="rounded-lg border border-borde px-2.5 py-1 !text-[12px] text-tinta-2 hover:bg-superficie">
          Hoy
        </button>
        <div className="ml-auto flex items-baseline gap-2.5">
          <span className="micro">Balance · {etiquetaRango}</span>
          <span className={`num text-[22px] font-semibold tracking-[-.03em] ${balance > 0 ? 'text-verde' : balance < 0 ? 'text-rojo' : ''}`}>
            {signo(balance)}{formatearImporte(Math.abs(balance))}
          </span>
        </div>
      </div>

      {/* ------------------------------- Registro */}
      {registroDisponible && registro.length === 0 ? (
        <p className="py-6 text-center text-sm text-tinta-3">
          Sin apuestas en el registro. Apunta la primera con el formulario de arriba.
        </p>
      ) : registro.length > 0 && registroRango.length === 0 ? (
        <p className="py-6 text-center text-sm text-tinta-3">Sin apuestas registradas entre esas fechas.</p>
      ) : registroRango.length > 0 && (
        <table className="num mt-2 w-full border-collapse text-[13px]">
          <thead>
            <tr>
              <th className={TH}>Fecha</th>
              <th className={TH}>Apuesta</th>
              <th className={TH}>Casa</th>
              <th className={`${TH} text-right`}>Cuota</th>
              <th className={`${TH} text-right`}>Apostado</th>
              <th className={TH}>Estado</th>
              <th className={`${TH} text-right`}>Neto</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {pendientes.map(filaRegistro)}
            {resueltas.map(filaRegistro)}
          </tbody>
        </table>
      )}

      {/* ------------------------------- Neto por mes */}
      {(apuestas12m.length > 0 || registro.length > 0) && (
        <div className="mt-6">
          <p className="micro mb-2">Neto por mes · últimos 12</p>
          <div className="relative flex h-[96px] items-stretch gap-1">
            {/* línea de cero */}
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-linea" />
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
                  {nombreMes(m.mes).slice(0, 3).toLowerCase()}
                </span>
              </div>
            ))}
          </div>
          <div className="h-4" />
        </div>
      )}
      <Tooltip tip={tip} />
    </div>
  )
}
