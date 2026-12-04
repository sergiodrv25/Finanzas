import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Apuesta, Categoria, Deuda, DeudaRecurrente, Gasto, Presupuesto } from '../types'
import { CATEGORIAS_DEFECTO, esApuesta } from '../lib/categorias'
import { hoyISO, mesActual, nombreMes, sumarMeses } from '../lib/formato'
import {
  cobrarDeuda,
  crearApuesta,
  crearDeuda,
  crearDeudaRecurrente,
  eliminarApuesta,
  eliminarDeuda,
  eliminarDeudaRecurrente,
  generarDeudasRecurrentes,
  guardarPresupuestos,
  listarApuestas,
  listarCategorias,
  listarDeudas,
  listarDeudasRecurrentes,
  listarGastosRango,
  listarPresupuestos,
  resolverApuesta,
} from '../lib/store'
import { modoLocal } from '../lib/supabase'
import Icono from './iconos'
import { Calendario, Evolucion, GastoPorCategoria, Kpis } from './secciones'
import { Presupuestos, TablaMovimientos } from './bloques'
import { Deudas } from './deudas'
import { Apuestas } from './apuestas'
import { serieMensual } from './utiles'

type Preset = 'mes' | '3m' | '6m' | 'anio'

const PRESETS: { id: Preset; etiqueta: string }[] = [
  { id: 'mes', etiqueta: 'Este mes' },
  { id: '3m', etiqueta: '3 M' },
  { id: '6m', etiqueta: '6 M' },
  { id: 'anio', etiqueta: 'Año' },
]

/** Meses (claves 'YYYY-MM') del preset, el último es el mes actual. */
function mesesDelPreset(preset: Preset): string[] {
  const actual = mesActual()
  const n =
    preset === 'mes' ? 6 // el gráfico de evolución enseña contexto de 6 meses
    : preset === '3m' ? 3
    : preset === '6m' ? 6
    : Number(actual.slice(5, 7)) // 'anio': de enero al mes actual
  return Array.from({ length: n }, (_, i) => sumarMeses(actual, i - (n - 1)))
}

/** Rango [inicio, fin) de fechas ISO que cubre el preset (para KPIs y tabla). */
function rangoDelPreset(preset: Preset): { inicio: string; fin: string } {
  const actual = mesActual()
  const fin = `${sumarMeses(actual, 1)}-01`
  const inicio =
    preset === 'mes' ? `${actual}-01`
    : preset === '3m' ? `${sumarMeses(actual, -2)}-01`
    : preset === '6m' ? `${sumarMeses(actual, -5)}-01`
    : `${actual.slice(0, 4)}-01-01`
  return { inicio, fin }
}

export default function Panel() {
  const [movs, setMovs] = useState<Gasto[]>([]) // últimos 12 meses
  const [categorias, setCategorias] = useState<Categoria[]>(CATEGORIAS_DEFECTO)
  const [presupuestos, setPresupuestos] = useState<Presupuesto[]>([])
  const [deudas, setDeudas] = useState<Deuda[]>([])
  const [recurrentes, setRecurrentes] = useState<DeudaRecurrente[]>([])
  const [deudasDisponibles, setDeudasDisponibles] = useState(true)
  const [apuestasReg, setApuestasReg] = useState<Apuesta[]>([])
  const [apuestasDisponibles, setApuestasDisponibles] = useState(true)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [preset, setPreset] = useState<Preset>('mes')
  const [tipoFiltro, setTipoFiltro] = useState<'todos' | 'gasto' | 'ingreso'>('todos')
  const [origenFiltro, setOrigenFiltro] = useState<'todos' | 'apple_pay' | 'manual' | 'csv'>('todos')

  const recargar = useCallback(async () => {
    try {
      setError(null)
      const inicio = `${sumarMeses(mesActual(), -11)}-01`
      const fin = `${sumarMeses(mesActual(), 1)}-01`
      const [g, c, p] = await Promise.all([
        listarGastosRango(inicio, fin),
        listarCategorias(),
        // Si la tabla de presupuestos aún no existe, el resto del panel
        // debe cargar igualmente.
        listarPresupuestos().catch(() => [] as Presupuesto[]),
      ])
      // Las nóminas quedan fuera del panel (decisión 04-12): ni en cifras,
      // ni en gráficas, ni en la tabla. Siguen en la BD y en la app móvil.
      setMovs(g.filter((x) => x.categoria_id !== 'nomina'))
      setCategorias(c.filter((x) => x.id !== 'nomina'))
      setPresupuestos(p)
      // Deudas: generar las recurrentes del mes y cargar; si falta la
      // migración, la sección lo indica sin tumbar el panel.
      try {
        await generarDeudasRecurrentes(mesActual())
        const [d, r] = await Promise.all([listarDeudas(), listarDeudasRecurrentes()])
        setDeudas(d)
        setRecurrentes(r)
        setDeudasDisponibles(true)
      } catch {
        setDeudasDisponibles(false)
      }
      // Registro de apuestas: si falta la migración, la sección lo indica.
      try {
        setApuestasReg(await listarApuestas())
        setApuestasDisponibles(true)
      } catch {
        setApuestasDisponibles(false)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error cargando los datos.')
    } finally {
      setCargando(false)
    }
  }, [])

  useEffect(() => {
    void recargar()
  }, [recargar])

  // --- Derivados del preset y los filtros globales -------------------------
  const { inicio, fin } = rangoDelPreset(preset)

  const filtradosGlobal = useMemo(
    () =>
      movs.filter((g) => {
        if (tipoFiltro !== 'todos' && g.tipo !== tipoFiltro) return false
        if (origenFiltro !== 'todos' && g.origen !== origenFiltro) return false
        return true
      }),
    [movs, tipoFiltro, origenFiltro],
  )

  const periodo = useMemo(
    () => filtradosGlobal.filter((g) => g.fecha >= inicio && g.fecha < fin),
    [filtradosGlobal, inicio, fin],
  )

  // Período anterior equivalente (para las variaciones): solo en "Este mes"
  const previo = useMemo(() => {
    if (preset !== 'mes') return null
    const mesPrev = sumarMeses(mesActual(), -1)
    return filtradosGlobal.filter((g) => g.fecha.slice(0, 7) === mesPrev)
  }, [filtradosGlobal, preset])

  const meses = mesesDelPreset(preset)
  const serie = useMemo(() => serieMensual(filtradosGlobal, meses), [filtradosGlobal, meses])
  const meses12 = useMemo(
    () => Array.from({ length: 12 }, (_, i) => sumarMeses(mesActual(), i - 11)),
    [],
  )

  const apuestasPeriodo = useMemo(
    () =>
      movs.filter(
        (g) => esApuesta(g.categoria_id) && g.fecha >= inicio && g.fecha < fin,
      ),
    [movs, inicio, fin],
  )

  const gastoMesActualPorCat = useMemo(() => {
    const mapa = new Map<string, number>()
    for (const g of movs) {
      if (g.tipo === 'ingreso' || g.fecha.slice(0, 7) !== mesActual()) continue
      const id = g.categoria_id ?? 'otros'
      mapa.set(id, (mapa.get(id) ?? 0) + g.importe)
    }
    return mapa
  }, [movs])

  const diasRestantes = useMemo(() => {
    const [a, m] = mesActual().split('-').map(Number)
    return new Date(a, m, 0).getDate() - Number(hoyISO().slice(8, 10))
  }, [])

  const pendientesCobro = deudas.filter((d) => d.estado === 'pendiente')
  const apuestasEnJuego = apuestasReg.filter((a) => a.estado === 'pendiente')

  async function guardarPpto(lista: Presupuesto[]) {
    await guardarPresupuestos(lista)
    setPresupuestos(lista)
  }

  async function cobrar(deuda: Deuda) {
    await cobrarDeuda(deuda)
    await recargar() // refresca deudas y el ingreso nuevo en movimientos
  }

  async function quitarDeuda(id: string) {
    await eliminarDeuda(id)
    setDeudas((ds) => ds.filter((d) => d.id !== id))
  }

  async function nuevaDeuda(d: { fecha: string; concepto: string; deudor: string; importe: number }) {
    await crearDeuda(d)
    setDeudas(await listarDeudas())
  }

  async function nuevaRecurrente(r: { concepto: string; deudor: string; importe: number; dia: number }) {
    await crearDeudaRecurrente(r)
    await generarDeudasRecurrentes(mesActual())
    const [d, rec] = await Promise.all([listarDeudas(), listarDeudasRecurrentes()])
    setDeudas(d)
    setRecurrentes(rec)
  }

  async function quitarRecurrente(id: number) {
    await eliminarDeudaRecurrente(id)
    setRecurrentes((rs) => rs.filter((r) => r.id !== id))
  }

  // Las acciones de apuestas crean/borran también movimientos, así que
  // se recarga todo para que cifras y gráficas queden al día.
  async function nuevaApuesta(a: { fecha: string; evento: string; casa?: string | null; cuota?: number | null; importe: number }) {
    await crearApuesta(a)
    await recargar()
  }

  async function resolver(a: Apuesta, resultado: 'ganada' | 'perdida', ganancia?: number) {
    await resolverApuesta(a, resultado, ganancia)
    await recargar()
  }

  async function quitarApuesta(a: Apuesta) {
    await eliminarApuesta(a)
    await recargar()
  }

  function irA(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
  }

  const etiquetaPeriodo =
    preset === 'mes' ? `${nombreMes(mesActual())} · comparado con ${nombreMes(sumarMeses(mesActual(), -1)).toLowerCase()}`
    : preset === '3m' ? 'Últimos 3 meses'
    : preset === '6m' ? 'Últimos 6 meses'
    : `Año ${mesActual().slice(0, 4)}`

  const navCls = 'text-tinta-3 hover:text-tinta'

  return (
    <main className="mx-auto min-h-dvh max-w-[1180px] px-7 pt-7 pb-14">
      {/* ------------------------------------------------ Cabecera */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b-2 border-tinta pb-3">
        <h1 className="text-[22px] font-semibold tracking-tight">Finanzas · {nombreMes(mesActual())}</h1>
        <nav className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] font-medium">
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} className="font-semibold text-tinta">
            Resumen
          </button>
          <button type="button" onClick={() => irA('apuestas')} className={navCls}>Apuestas</button>
          <button type="button" onClick={() => irA('deudas')} className={navCls}>Me deben</button>
          <button type="button" onClick={() => irA('movimientos')} className={navCls}>Movimientos</button>
          <button type="button" onClick={() => irA('presupuestos')} className={navCls}>Presupuestos</button>
        </nav>
      </div>

      {/* ------------------------------------------------ Filtros */}
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2 py-2.5">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPreset(p.id)}
            className={`rounded-lg px-2.5 py-1 !text-[12.5px] ${
              preset === p.id ? 'bg-superficie-2 font-semibold text-tinta' : 'text-tinta-3 hover:text-tinta'
            }`}
          >
            {p.etiqueta}
          </button>
        ))}
        <span className="ml-2 text-[12px] text-tinta-3">{etiquetaPeriodo}</span>
        <div className="ml-auto flex gap-2">
          <select
            value={tipoFiltro}
            onChange={(e) => setTipoFiltro(e.target.value as typeof tipoFiltro)}
            className="rounded-lg border border-borde bg-superficie px-2 py-1 !text-[12px] text-tinta-2 outline-none"
          >
            <option value="todos">Tipo: todos</option>
            <option value="gasto">Solo gastos</option>
            <option value="ingreso">Solo ingresos</option>
          </select>
          <select
            value={origenFiltro}
            onChange={(e) => setOrigenFiltro(e.target.value as typeof origenFiltro)}
            className="rounded-lg border border-borde bg-superficie px-2 py-1 !text-[12px] text-tinta-2 outline-none"
          >
            <option value="todos">Origen: todos</option>
            <option value="apple_pay">Apple Pay</option>
            <option value="manual">Manual</option>
            <option value="csv">CSV</option>
          </select>
        </div>
      </div>

      {error && (
        <p className="mb-4 rounded-xl border border-red-900 bg-red-950/40 px-4 py-2.5 text-sm text-red-300">{error}</p>
      )}

      {cargando ? (
        <p className="py-16 text-center text-tinta-3">Cargando…</p>
      ) : (
        <>
          <Kpis
            periodo={periodo}
            previo={previo}
            etiquetaComparacion={preset === 'mes' ? 'vs mes anterior' : ''}
            enJuego={apuestasEnJuego.reduce((s, a) => s + a.importe, 0)}
            numEnJuego={apuestasEnJuego.length}
            pendienteCobro={pendientesCobro.reduce((s, d) => s + d.importe, 0)}
            numPendientes={pendientesCobro.length}
            onVerDeudas={() => irA('deudas')}
          />

          <Apuestas
            periodo={apuestasPeriodo}
            movs12m={movs}
            meses12={meses12}
            etiquetaPeriodo={etiquetaPeriodo}
            registro={apuestasReg}
            registroDisponible={apuestasDisponibles}
            onCrear={nuevaApuesta}
            onResolver={resolver}
            onEliminar={quitarApuesta}
          />

          <Deudas
            deudas={deudas}
            recurrentes={recurrentes}
            disponible={deudasDisponibles}
            onCobrar={cobrar}
            onEliminar={quitarDeuda}
            onCrear={nuevaDeuda}
            onCrearRecurrente={nuevaRecurrente}
            onEliminarRecurrente={quitarRecurrente}
          />

          <div className="grid gap-x-12 xl:grid-cols-[3fr_2fr]">
            <GastoPorCategoria periodo={periodo} previo={previo} categorias={categorias} />
            <Calendario mes={mesActual()} movs={movs} />
          </div>

          <Evolucion serie={serie} />

          <div id="presupuestos">
            <Presupuestos
              categorias={categorias}
              presupuestos={presupuestos}
              gastoMes={gastoMesActualPorCat}
              diasRestantes={diasRestantes}
              onGuardar={guardarPpto}
            />
          </div>

          <TablaMovimientos movs={periodo} categorias={categorias} />

          <footer className="mt-12 flex flex-wrap items-center justify-between gap-2 border-t border-linea pt-3 text-xs text-tinta-3">
            <a href="/" className="flex items-center gap-1.5 text-tinta-2 hover:text-tinta">
              <Icono id="movil" tam={13} /> Abrir la app móvil
            </a>
            <span>{modoLocal ? 'Modo local (sin Supabase)' : 'Sincronizado con la PWA'}</span>
          </footer>
        </>
      )}
    </main>
  )
}
