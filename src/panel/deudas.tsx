import { useState } from 'react'
import type { Deuda, DeudaRecurrente } from '../types'
import { formatearImporte, hoyISO } from '../lib/formato'
import { CabSeccion } from './secciones'

function fechaCorta(iso: string): string {
  const [, m, d] = iso.split('-')
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
  return `${Number(d)} ${meses[Number(m) - 1]}`
}

const TH = 'border-b border-linea px-2.5 py-2 text-left text-[10.5px] font-medium tracking-[.07em] text-tinta-3 uppercase'
const TD = 'border-b border-linea px-2.5 py-[7px]'
const IN = 'bg-superficie px-3 py-2 !text-[13px] text-tinta outline-none placeholder:text-tinta-3 border-r border-borde focus:bg-superficie-2'

interface Props {
  deudas: Deuda[]
  recurrentes: DeudaRecurrente[]
  disponible: boolean // false = falta la migración en Supabase
  onCobrar: (deuda: Deuda) => Promise<void>
  onEliminar: (deudaId: string) => Promise<void>
  onCrear: (d: { fecha: string; concepto: string; deudor: string; importe: number }) => Promise<void>
  onCrearRecurrente: (r: { concepto: string; deudor: string; importe: number; dia: number }) => Promise<void>
  onEliminarRecurrente: (id: number) => Promise<void>
}

export function Deudas({
  deudas,
  recurrentes,
  disponible,
  onCobrar,
  onEliminar,
  onCrear,
  onCrearRecurrente,
  onEliminarRecurrente,
}: Props) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mostrandoFormRec, setMostrandoFormRec] = useState(false)

  // Alta rápida (siempre visible)
  const [fecha, setFecha] = useState(hoyISO())
  const [concepto, setConcepto] = useState('')
  const [deudor, setDeudor] = useState('')
  const [importe, setImporte] = useState('')
  // Formulario de recurrente
  const [conceptoRec, setConceptoRec] = useState('')
  const [deudorRec, setDeudorRec] = useState('')
  const [importeRec, setImporteRec] = useState('')
  const [dia, setDia] = useState('1')

  const pendientes = deudas.filter((d) => d.estado === 'pendiente')
  const cobradas = deudas.filter((d) => d.estado === 'cobrada').slice(0, 5)
  const totalPendiente = pendientes.reduce((s, d) => s + d.importe, 0)

  // Deudores ya conocidos, para autocompletar el "quién"
  const deudoresConocidos = [
    ...new Set(
      [...deudas.map((d) => d.deudor), ...recurrentes.map((r) => r.deudor)]
        .map((d) => d?.trim())
        .filter((d): d is string => !!d),
    ),
  ]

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

  const importeNum = Number(importe.replace(',', '.'))
  const formValido = concepto.trim().length > 0 && isFinite(importeNum) && importeNum > 0
  const importeRecNum = Number(importeRec.replace(',', '.'))
  const formRecValido = conceptoRec.trim().length > 0 && isFinite(importeRecNum) && importeRecNum > 0

  function crearRapida() {
    if (!formValido) return
    void ejecutar('crear', async () => {
      await onCrear({ fecha, concepto, deudor, importe: importeNum })
      setConcepto('')
      setDeudor('')
      setImporte('')
      setFecha(hoyISO())
    })
  }

  function limpiarFormRec() {
    setConceptoRec('')
    setDeudorRec('')
    setImporteRec('')
    setDia('1')
    setMostrandoFormRec(false)
  }

  return (
    <div id="deudas">
      <CabSeccion
        titulo="Me deben"
        resumen={`pendiente ${formatearImporte(totalPendiente)} · desde el atajo: «60 cena deben 45»`}
      />

      {!disponible && (
        <p className="mt-3 rounded-xl border border-borde bg-superficie px-4 py-3 text-sm text-tinta-2">
          Falta ejecutar <code className="text-tinta">supabase/migracion-deudas.sql</code> en el SQL Editor de Supabase para activar esta sección.
        </p>
      )}

      {error && <p className="mt-2 text-xs text-rojo">{error}</p>}

      {disponible && (
        <>
          {/* ------------------------------- Alta rápida */}
          <div
            className="mt-3 flex overflow-hidden rounded-[10px] border border-borde"
            onKeyDown={(e) => { if (e.key === 'Enter') crearRapida() }}
          >
            <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)}
              className={`num w-34 flex-none ${IN}`} aria-label="Fecha de la deuda" />
            <input placeholder="Concepto (cena, entradas…)" value={concepto} onChange={(e) => setConcepto(e.target.value)}
              className={`min-w-0 flex-1 ${IN}`} />
            <input placeholder="Quién" list="deudores-conocidos" value={deudor} onChange={(e) => setDeudor(e.target.value)}
              className={`w-32 flex-none ${IN}`} />
            <datalist id="deudores-conocidos">
              {deudoresConocidos.map((d) => <option key={d} value={d} />)}
            </datalist>
            <input placeholder="€" inputMode="decimal" value={importe} onChange={(e) => setImporte(e.target.value)}
              className={`num w-20 flex-none ${IN}`} />
            <button type="button" disabled={!formValido || ocupado !== null} onClick={crearRapida}
              className="flex-none bg-acento px-4 !text-[13px] font-semibold text-white disabled:opacity-40">
              {ocupado === 'crear' ? '…' : '+ Me deben'}
            </button>
          </div>

          <div className="mt-2 grid gap-x-12 gap-y-4 xl:grid-cols-[1fr_360px]">
            {/* ------------------------------- Pendientes + cobradas */}
            <div>
              {pendientes.length === 0 && cobradas.length === 0 && (
                <p className="py-6 text-center text-sm text-tinta-3">Nadie te debe nada ahora mismo. 🎉</p>
              )}
              {(pendientes.length > 0 || cobradas.length > 0) && (
                <table className="num w-full border-collapse text-[13px]">
                  <thead>
                    <tr>
                      <th className={TH}>Fecha</th>
                      <th className={TH}>Concepto</th>
                      <th className={TH}>Quién</th>
                      <th className={`${TH} text-right`}>Importe</th>
                      <th className={TH} />
                    </tr>
                  </thead>
                  <tbody>
                    {pendientes.map((d) => (
                      <tr key={d.id} className="hover:bg-white/[0.02]">
                        <td className={`${TD} whitespace-nowrap text-tinta-3`}>{fechaCorta(d.fecha)}</td>
                        <td className={`${TD} font-medium`}>
                          {d.concepto}
                          {d.origen === 'atajo' && <span className="font-normal text-tinta-3"> · del atajo</span>}
                          {d.origen === 'recurrente' && <span className="font-normal text-tinta-3"> · recurrente</span>}
                        </td>
                        <td className={`${TD} text-tinta-3`}>{d.deudor || '—'}</td>
                        <td className={`${TD} text-right font-semibold`}>{formatearImporte(d.importe)}</td>
                        <td className={`${TD} text-right whitespace-nowrap`}>
                          <button
                            type="button"
                            disabled={ocupado !== null}
                            onClick={() => void ejecutar(d.id, () => onCobrar(d))}
                            className="rounded-lg bg-acento px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40"
                            title="Marcar como cobrada (crea un ingreso en Reembolsos)"
                          >
                            {ocupado === d.id ? '…' : '✓ Cobrada'}
                          </button>{' '}
                          <button
                            type="button"
                            disabled={ocupado !== null}
                            onClick={() => void ejecutar('del' + d.id, () => onEliminar(d.id))}
                            className="px-1 text-xs text-tinta-3 hover:text-rojo"
                            title="Eliminar sin cobrar"
                            aria-label="Eliminar deuda"
                          >
                            ✕
                          </button>
                        </td>
                      </tr>
                    ))}
                    {cobradas.map((d) => (
                      <tr key={d.id} className="text-tinta-3">
                        <td className={`${TD} whitespace-nowrap`}><span className="text-verde">✓</span> {fechaCorta(d.fecha)}</td>
                        <td className={TD}>{d.concepto}</td>
                        <td className={TD}>{d.deudor || '—'}</td>
                        <td className={`${TD} text-right`}>{formatearImporte(d.importe)}</td>
                        <td className={TD} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* ------------------------------- Recurrentes */}
            <div>
              <table className="num w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={TH}>Recurrente</th>
                    <th className={TH}>Quién</th>
                    <th className={`${TH} text-right`}>€/mes</th>
                    <th className={`${TH} text-right`}>Día</th>
                    <th className={TH} />
                  </tr>
                </thead>
                <tbody>
                  {recurrentes.length === 0 && (
                    <tr><td colSpan={5} className={`${TD} py-4 text-center text-tinta-3`}>Ninguna configurada. Se generan solas cada mes (p. ej. tu plan familiar de Spotify).</td></tr>
                  )}
                  {recurrentes.map((r) => (
                    <tr key={r.id}>
                      <td className={`${TD} font-medium`}>{r.concepto}</td>
                      <td className={`${TD} text-tinta-3`}>{r.deudor || '—'}</td>
                      <td className={`${TD} text-right font-semibold`}>{formatearImporte(r.importe)}</td>
                      <td className={`${TD} text-right text-tinta-3`}>{r.dia}</td>
                      <td className={`${TD} text-right`}>
                        <button
                          type="button"
                          disabled={ocupado !== null}
                          onClick={() => void ejecutar('rec' + r.id, () => onEliminarRecurrente(r.id))}
                          className="text-xs text-tinta-3 hover:text-rojo"
                          aria-label={`Eliminar recurrente ${r.concepto}`}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {!mostrandoFormRec ? (
                <button
                  type="button"
                  onClick={() => setMostrandoFormRec(true)}
                  className="mt-3 rounded-lg border border-borde px-3 py-1.5 !text-[12.5px] text-tinta-2 hover:bg-superficie"
                >
                  + Añadir recurrente
                </button>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input placeholder="Concepto (Spotify…)" value={conceptoRec} onChange={(e) => setConceptoRec(e.target.value)}
                    className="w-36 rounded-lg border border-borde bg-superficie px-2.5 py-1.5 !text-[12.5px] outline-none focus:border-acento" />
                  <input placeholder="Quién" list="deudores-conocidos" value={deudorRec} onChange={(e) => setDeudorRec(e.target.value)}
                    className="w-24 rounded-lg border border-borde bg-superficie px-2.5 py-1.5 !text-[12.5px] outline-none focus:border-acento" />
                  <input placeholder="€/mes" inputMode="decimal" value={importeRec} onChange={(e) => setImporteRec(e.target.value)}
                    className="num w-18 rounded-lg border border-borde bg-superficie px-2.5 py-1.5 !text-[12.5px] outline-none focus:border-acento" />
                  <label className="flex items-center gap-1 !text-[12.5px] text-tinta-3">
                    día
                    <input inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value)}
                      className="num w-11 rounded-lg border border-borde bg-superficie px-2 py-1.5 !text-[12.5px] outline-none focus:border-acento" />
                  </label>
                  <button type="button" disabled={!formRecValido || ocupado !== null}
                    onClick={() => void ejecutar('crearrec', async () => {
                      await onCrearRecurrente({ concepto: conceptoRec, deudor: deudorRec, importe: importeRecNum, dia: Number(dia) || 1 })
                      limpiarFormRec()
                    })}
                    className="rounded-lg bg-acento px-3 py-1.5 !text-[12.5px] font-semibold text-white disabled:opacity-40">
                    Guardar
                  </button>
                  <button type="button" onClick={limpiarFormRec} className="!text-[12.5px] text-tinta-3">Cancelar</button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
