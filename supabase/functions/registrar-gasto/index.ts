// ============================================================
// Edge Function: registrar-gasto
//
// Recibe un gasto desde la automatización de Atajos de iOS
// (disparador "Transacción" de Apple Pay) y lo guarda en la
// base de datos, aplicando las reglas de categorización.
//
// Despliegue (desde la carpeta raíz del proyecto):
//   npx supabase functions deploy registrar-gasto --no-verify-jwt
//
// Secretos necesarios (Dashboard > Edge Functions > Secrets):
//   TOKEN_ATAJOS: una cadena larga y aleatoria que solo conozcas tú.
//   (SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY las inyecta Supabase.)
//
// MULTIUSUARIO (migración 04-09-2026): cada movimiento pertenece a
// un usuario (columna user_id). El token identifica al usuario:
//   - Un token dado de alta en la tabla `tokens_atajos` -> su usuario.
//   - El TOKEN_ATAJOS de los Secrets (compatibilidad con los atajos
//     ya montados) -> el usuario más antiguo de auth.users (el dueño
//     original de la app). No hay que tocar nada en el iPhone.
// Las reglas de categorización y la deduplicación también son por
// usuario. Las categorías siguen siendo compartidas.
//
// Petición esperada (POST, JSON):
//   Cabeceras: x-token: <TOKEN_ATAJOS o token de tokens_atajos>
//   Cuerpo: { "importe": "12,50", "comercio": "Mercadona", "fecha": "..." }
//   El importe admite formato español ("12,50") o número (12.5).
//
// Campos opcionales del cuerpo:
//   "origen": "manual"  -> etiqueta el gasto como manual (si no, apple_pay).
//   "categoria": "Restaurantes" -> nombre de la categoría elegida en el
//     atajo. Insensible a mayúsculas y tildes. Si viene vacía, es "Auto"
//     o no coincide con ninguna categoría, se aplican las reglas de la
//     tabla `reglas` como hasta ahora.
//   "tipo": "ingreso" -> registra un ingreso en vez de un gasto.
//     Atajo rápido: si el importe llega con prefijo "+" ("+1500"),
//     también se interpreta como ingreso.
//
// Deudas ("me deben"): si el comercio termina en "deben <importe>"
// (o "> <importe>"), p. ej. "cena cumpleaños deben 45", se limpia el
// nombre y se crea una deuda pendiente enlazada al gasto en la tabla
// `deudas`. Solo aplica a gastos.
//
// Split automático: "/N" al final divide entre N personas (tú incluido)
// y crea la deuda por las N-1 partes restantes. Ej: "60 cena /4"
// -> gasto de 60 € + deuda de 45 €.
// ============================================================

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

function parsearImporte(valor: unknown): number | null {
  if (typeof valor === 'number' && isFinite(valor)) return Math.abs(valor)
  if (typeof valor === 'string') {
    // Acepta "12,50 €", "12.50", "-12,50", "1.234,56"...
    let limpio = valor.replace(/[^\d.,-]/g, '')
    if (limpio.includes(',') && limpio.includes('.')) {
      // "1.234,56" -> puntos = miles, coma = decimal
      limpio = limpio.replace(/\./g, '').replace(',', '.')
    } else {
      limpio = limpio.replace(',', '.')
    }
    const n = Number(limpio)
    if (isFinite(n) && n !== 0) return Math.abs(n)
  }
  return null
}

// "Restaurantes", "restaurantes " y "RESTAURANTES" se consideran iguales.
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quita tildes/diacríticos
    .toLowerCase()
    .trim()
}

function parsearFecha(valor: unknown): string {
  if (typeof valor === 'string' && valor.trim()) {
    const d = new Date(valor)
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10)
    // Formato español "11/8/2026" o "11/08/2026"
    const m = valor.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
    if (m) {
      return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
    }
  }
  return new Date().toISOString().slice(0, 10)
}

/**
 * Traduce el token de la cabecera x-token al usuario dueño del
 * movimiento. Devuelve null si el token no es válido.
 */
async function usuarioDelToken(
  supabase: SupabaseClient,
  token: string,
): Promise<string | null> {
  // 1) Tokens por usuario (tabla tokens_atajos)
  const { data: fila } = await supabase
    .from('tokens_atajos')
    .select('user_id')
    .eq('token', token)
    .maybeSingle()
  if (fila?.user_id) return fila.user_id as string

  // 2) Compatibilidad: el TOKEN_ATAJOS original de los Secrets
  //    pertenece al usuario más antiguo (el dueño original).
  const esperado = Deno.env.get('TOKEN_ATAJOS')
  if (esperado && token === esperado) {
    const { data } = await supabase.auth.admin.listUsers({ page: 1, perPage: 100 })
    const usuarios = (data?.users ?? [])
      .slice()
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    if (usuarios.length > 0) return usuarios[0].id
  }
  return null
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Método no permitido', { status: 405 })
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  // --- Autenticación con token secreto: el token identifica al usuario ---
  const token = req.headers.get('x-token')
  const userId = token ? await usuarioDelToken(supabase, token) : null
  if (!userId) {
    return new Response('No autorizado', { status: 401 })
  }

  let cuerpo: Record<string, unknown>
  try {
    cuerpo = await req.json()
  } catch {
    return new Response('JSON inválido', { status: 400 })
  }

  const importe = parsearImporte(cuerpo.importe)
  let comercio = String(cuerpo.comercio ?? '').trim() || 'Desconocido'

  // --- Marcador de deuda al final del concepto: "deben 45", "> 45" o "/4" ---
  let importeDeuda: number | null = null
  const mDeuda = comercio.match(
    /(?:(?:^|\s)deben|\s*>)\s*([\d]+(?:[.,]\d+)?)\s*$/i,
  )
  if (mDeuda && typeof mDeuda.index === 'number') {
    const v = parsearImporte(mDeuda[1])
    if (v !== null) {
      importeDeuda = v
      comercio = comercio.slice(0, mDeuda.index).trim() || 'Desconocido'
    }
  } else {
    // "/N": dividir entre N personas (tú incluido) -> te deben N-1 partes
    const mSplit = comercio.match(/\s*\/\s*(\d{1,2})\s*$/)
    if (mSplit && typeof mSplit.index === 'number') {
      const n = Number(mSplit[1])
      if (n >= 2 && importe !== null) {
        importeDeuda = Math.round(((importe * (n - 1)) / n) * 100) / 100
        comercio = comercio.slice(0, mSplit.index).trim() || 'Desconocido'
      }
    }
  }
  const fecha = parsearFecha(cuerpo.fecha)
  const origen = cuerpo.origen === 'manual' ? 'manual' : 'apple_pay'
  const categoriaSolicitada = String(cuerpo.categoria ?? '').trim()
  // Ingreso si lo dice el campo "tipo" o si el importe llega con "+"
  const tipo =
    cuerpo.tipo === 'ingreso' ||
    (typeof cuerpo.importe === 'string' && cuerpo.importe.trim().startsWith('+'))
      ? 'ingreso'
      : 'gasto'

  if (importe === null) {
    return new Response(JSON.stringify({ error: 'Importe inválido' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }

  // --- Deduplicación: mismo comercio e importe en la misma fecha,
  //     registrado hace menos de 2 minutos (Atajos a veces reintenta).
  //     Solo entre los movimientos del propio usuario. ---
  const hace2min = new Date(Date.now() - 2 * 60 * 1000).toISOString()
  const { data: duplicados } = await supabase
    .from('gastos')
    .select('id')
    .eq('user_id', userId)
    .eq('fecha', fecha)
    .eq('importe', importe)
    .eq('comercio', comercio)
    .eq('tipo', tipo)
    .gte('created_at', hace2min)
    .limit(1)

  if (duplicados && duplicados.length > 0) {
    return new Response(JSON.stringify({ ok: true, duplicado: true }), {
      headers: { 'content-type': 'application/json' },
    })
  }

  let categoriaId: string | null = null

  // --- 1) Categoría elegida en el atajo (campo opcional "categoria") ---
  //     "Auto" o vacío significa: dejar que decidan las reglas.
  if (categoriaSolicitada && normalizar(categoriaSolicitada) !== 'auto') {
    const { data: categorias } = await supabase
      .from('categorias')
      .select('id, nombre, tipo')
    if (categorias) {
      const buscada = normalizar(categoriaSolicitada)
      const candidatas = categorias.filter(
        (c) => normalizar(String(c.nombre)) === buscada,
      )
      // Si hay dos categorías con el mismo nombre (p. ej. "Apuestas" de
      // gasto y de ingreso), gana la que coincide con el tipo del movimiento.
      const encontrada =
        candidatas.find((c) => (c.tipo ?? 'gasto') === tipo) ?? candidatas[0]
      if (encontrada) categoriaId = encontrada.id
      // Si no coincide con ninguna categoría, no se falla:
      // se sigue con las reglas automáticas.
    }
  }

  // --- 2) Categorización automática por reglas del usuario (solo gastos:
  //     las reglas describen comercios, no fuentes de ingreso) ---
  if (categoriaId === null && tipo === 'gasto') {
    const { data: reglas } = await supabase
      .from('reglas')
      .select('patron, categoria_id')
      .eq('user_id', userId)
    if (reglas) {
      const comercioMin = comercio.toLowerCase()
      for (const regla of reglas) {
        if (comercioMin.includes(String(regla.patron).toLowerCase())) {
          categoriaId = regla.categoria_id
          break
        }
      }
    }
  }

  const { data, error } = await supabase
    .from('gastos')
    .insert({
      user_id: userId,
      fecha,
      importe,
      comercio,
      categoria_id: categoriaId,
      origen,
      tipo,
      moneda: 'EUR',
    })
    .select()
    .single()

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    })
  }

  // --- Crear la deuda enlazada (si el concepto traía marcador) ---
  let deuda: unknown = null
  if (importeDeuda !== null && tipo === 'gasto') {
    const { data: d } = await supabase
      .from('deudas')
      .insert({
        user_id: userId,
        fecha,
        concepto: comercio,
        importe: importeDeuda,
        estado: 'pendiente',
        origen: 'atajo',
        gasto_id: (data as { id: string }).id,
      })
      .select()
      .single()
    deuda = d ?? null
    // Si la tabla no existe aún, el gasto se registra igualmente.
  }

  return new Response(JSON.stringify({ ok: true, gasto: data, deuda }), {
    headers: { 'content-type': 'application/json' },
  })
})
