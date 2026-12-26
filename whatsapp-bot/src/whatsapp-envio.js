// Envía las facturas por WhatsApp a cada cliente, con cuidado para no parecer un bot:
//  - espera unos minutos al azar antes de mandar
//  - solo manda en horario laboral (hora de México)
//  - manda como máximo una factura por minuto
//  - el texto cambia un poco cada vez
// Las facturas pendientes se guardan en Supabase, así no se pierden si Render se reinicia.

const ZONA = 'America/Mexico_City';
const HORA_INICIO = Number(process.env.WA_HORA_INICIO ?? 9);   // 9:00
const HORA_FIN = Number(process.env.WA_HORA_FIN ?? 23);        // hasta las 23:59
const DIAS_LABORALES = [1, 2, 3, 4, 5, 6];                     // lunes a sábado (0 = domingo)
const MAX_INTENTOS = 3;

const TEXTOS = [
  `Buen día, te comparto tu factura.\nPor parte del señor ramon\nAtte: Inova car`,
  `Te envío la factura de tu pedido.\nSaludos de parte del señor ramon\nAtte: Inova car`,
  `Hola, te mando tu factura. Cualquier cosa me avisas.\nAtte: Inova car`,
];

const minutos = (n) => n * 60 * 1000;
const alAzar = (min, max) => min + Math.random() * (max - min);

// "55 1234 5678" -> "525512345678". Si ya trae lada de país, se respeta.
export function normalizarTelefono(texto) {
  let d = String(texto ?? '').replace(/\D/g, '');
  if (d.length === 10) d = `52${d}`;                         // número de México sin lada de país
  if (d.length === 13 && d.startsWith('521')) d = `52${d.slice(3)}`; // formato viejo de celular
  return d;
}

// ¿Esta fecha cae en horario laboral en México?
export function dentroDeHorario(fecha) {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONA, weekday: 'short', hour: 'numeric', hourCycle: 'h23',
  }).formatToParts(fecha);
  const hora = Number(partes.find((p) => p.type === 'hour').value);
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    .indexOf(partes.find((p) => p.type === 'weekday').value);
  return DIAS_LABORALES.includes(dia) && hora >= HORA_INICIO && hora < HORA_FIN;
}

// Primer momento en horario laboral a partir de "desde" (avanza de 15 en 15 minutos).
export function siguienteHorario(desde) {
  let t = new Date(desde);
  if (dentroDeHorario(t)) return t;
  t = new Date(Math.ceil(t.getTime() / minutos(15)) * minutos(15)); // redondea a :00, :15, :30 o :45
  for (let i = 0; i < 8 * 24 * 4 && !dentroDeHorario(t); i++) {
    t = new Date(t.getTime() + minutos(15));
  }
  return t;
}

// Cuándo mandar una factura nueva: en 2 a 6 minutos, o al abrir el siguiente horario laboral
// (más unos minutos al azar para que no salgan todas juntas a las 9:00).
export function programarEnvio(ahora = new Date()) {
  const propuesta = new Date(ahora.getTime() + minutos(alAzar(1, 2)));
  if (dentroDeHorario(propuesta)) return propuesta;
  return new Date(siguienteHorario(propuesta).getTime() + minutos(alAzar(0, 20)));
}

export function textoAlAzar() {
  return TEXTOS[Math.floor(Math.random() * TEXTOS.length)];
}

// Revisa cada minuto si hay una factura lista para mandar y manda solo una.
export function iniciarColaWhatsApp({ supabase, obtenerSock, estaConectado, logger, cadaMs = minutos(1) }) {
  let ocupado = false;

  async function enviarSiguiente() {
    const { data: fila, error } = await supabase
      .from('facturas_whatsapp')
      .select('message_id, whatsapp_destino, nombre_archivo, pdf_base64, whatsapp_intentos')
      .eq('whatsapp_estado', 'pendiente')
      .lte('whatsapp_programado', new Date().toISOString())
      .order('whatsapp_programado', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!fila) return;

    const actualizar = async (cambios) => {
      const { error: e } = await supabase.from('facturas_whatsapp').update(cambios).eq('message_id', fila.message_id);
      if (e) throw e;
    };

    // Si ya se salió del horario (por ejemplo, el bot estuvo dormido), se pasa al siguiente.
    if (!dentroDeHorario(new Date())) {
      await actualizar({ whatsapp_programado: programarEnvio().toISOString() });
      return;
    }

    try {
      const sock = obtenerSock();
      const numero = normalizarTelefono(fila.whatsapp_destino);
      const [resultado] = (await sock.onWhatsApp(numero)) ?? [];
      if (!resultado?.exists) {
        await actualizar({ whatsapp_estado: 'error', detalle: `El número ${numero} no tiene WhatsApp`, pdf_base64: null });
        logger.warn({ numero }, 'Número sin WhatsApp');
        return;
      }

      await sock.sendMessage(resultado.jid, {
        document: Buffer.from(fila.pdf_base64, 'base64'),
        mimetype: 'application/pdf',
        fileName: fila.nombre_archivo,
        caption: textoAlAzar(),
      });

      await actualizar({
        whatsapp_estado: 'enviado',
        whatsapp_enviado_at: new Date().toISOString(),
        pdf_base64: null,                       // ya no hace falta guardar el PDF
      });
      logger.info({ archivo: fila.nombre_archivo, numero }, 'Factura enviada por WhatsApp');
    } catch (err) {
      const intentos = (fila.whatsapp_intentos ?? 0) + 1;
      const seRinde = intentos >= MAX_INTENTOS;
      await actualizar({
        whatsapp_intentos: intentos,
        whatsapp_estado: seRinde ? 'error' : 'pendiente',
        whatsapp_programado: new Date(Date.now() + minutos(10)).toISOString(),
        detalle: String(err.message).slice(0, 500),
        ...(seRinde ? { pdf_base64: null } : {}),
      });
      throw err;
    }
  }

  const intervalo = setInterval(async () => {
    if (ocupado || !estaConectado()) return;
    ocupado = true;
    try {
      await enviarSiguiente();
    } catch (err) {
      logger.error(err, 'Error enviando factura por WhatsApp');
    } finally {
      ocupado = false;
    }
  }, cadaMs);

  return { detener: () => clearInterval(intervalo), enviarSiguiente };
}