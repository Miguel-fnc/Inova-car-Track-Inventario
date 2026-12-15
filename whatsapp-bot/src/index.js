// Bot de facturas: lee los PDF de un grupo de WhatsApp y los manda por correo a cada cliente.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import pino from 'pino';
import QRCode from 'qrcode';
import { createClient } from '@supabase/supabase-js';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
} from 'baileys';
import { usarSesionSupabase } from './sesion.js';
import { leerTextoPdf, identificarCliente } from './factura.js';
import { enviarCorreo } from './correo.js';
import { iniciarColaWhatsApp, programarEnvio } from './whatsapp-envio.js';

// ---------- Configuración (viene de las variables de entorno de Render) ----------
const OBLIGATORIAS = [
  'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'BREVO_API_KEY', 'CORREO_REMITENTE',
  'CORREO_REVISION', 'MI_RFC', 'PANEL_TOKEN',
];
const faltan = OBLIGATORIAS.filter((n) => !process.env[n]);
if (faltan.length) {
  console.error(`Faltan variables de entorno: ${faltan.join(', ')}`);
  process.exit(1);
}

const {
  SUPABASE_URL, SUPABASE_SECRET_KEY, CORREO_REVISION, MI_RFC, PANEL_TOKEN,
  WA_GRUPO_ID = '',                     // se llena después de ver /grupos
  TABLA_CLIENTES = 'CLIENTES-RFC',
  PORT = '3000',
} = process.env;
const DIAS_MAXIMOS = 3;                 // no procesar PDFs más viejos que esto

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const supabase = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
  db: { schema: process.env.SUPABASE_SCHEMA || 'public' },   // esquema donde están las tablas
});
let sock = null;
let ultimoQr = null;
let estado = 'iniciando';

// ---------- Conexión con WhatsApp ----------
async function conectar() {
  const { state, guardarCredenciales, borrarSesion } = await usarSesionSupabase(supabase);

  const opciones = {};
  try {
    opciones.version = (await fetchLatestBaileysVersion()).version;
  } catch {
    // si falla, Baileys usa su versión por defecto
  }

  sock = makeWASocket({
    ...opciones,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    logger: logger.child({ modulo: 'whatsapp' }, { level: 'warn' }),
    browser: Browsers.ubuntu('Bot Facturas'),
    markOnlineOnConnect: false,          // para que tu celular siga recibiendo notificaciones
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
  });

  sock.ev.on('creds.update', guardarCredenciales);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      ultimoQr = qr;
      estado = 'esperando que escanees el QR';
      logger.info('QR nuevo listo: abre /qr para escanearlo');
    }
    if (connection === 'open') {
      ultimoQr = null;
      estado = 'conectado';
      logger.info('WhatsApp conectado');
    }
    if (connection === 'close') {
      const codigo = lastDisconnect?.error?.output?.statusCode;
      if (codigo === DisconnectReason.connectionReplaced) {
        // Otra copia del bot tomó la sesión (por ejemplo, durante un deploy). Esta se detiene.
        estado = 'sesión tomada por otra instancia';
        logger.warn(estado);
        return;
      }
      if (codigo === DisconnectReason.loggedOut) {
        estado = 'sesión cerrada desde el celular: se necesita un QR nuevo';
        logger.warn(estado);
        await borrarSesion();
      } else {
        estado = 'reconectando';
        logger.warn({ codigo }, 'Conexión cerrada, reconectando');
      }
      setTimeout(() => conectar().catch((e) => logger.error(e, 'Error al reconectar')), 5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const mensaje of messages) {
      try {
        await procesarMensaje(mensaje);
      } catch (error) {
        logger.error({ err: error, id: mensaje.key?.id }, 'Error procesando mensaje');
      }
    }
  });
}

// ---------- Procesar cada mensaje ----------
async function procesarMensaje(mensaje) {
  // Solo el grupo elegido. Ojo: NO se filtra fromMe, porque tú también mandas facturas al grupo.
  if (!WA_GRUPO_ID || mensaje.key.remoteJid !== WA_GRUPO_ID) return;

  const doc = normalizeMessageContent(mensaje.message)?.documentMessage;
  const esPdf = doc && (doc.mimetype === 'application/pdf' || /\.pdf$/i.test(doc.fileName || ''));
  if (!esPdf) return;

  const enviadoEn = Number(mensaje.messageTimestamp) * 1000;
  if (enviadoEn && Date.now() - enviadoEn > DIAS_MAXIMOS * 24 * 60 * 60 * 1000) return;

  const id = mensaje.key.id;
  const nombreArchivo = doc.fileName || `factura-${id}.pdf`;

  // ¿Ya se mandó antes? (WhatsApp a veces entrega el mismo mensaje dos veces)
  const { data: previo, error: errPrevio } = await supabase
    .from('facturas_whatsapp').select('estado').eq('message_id', id).maybeSingle();
  if (errPrevio) throw errPrevio;
  if (previo && previo.estado !== 'error') return;

  try {
    const pdf = await downloadMediaMessage(mensaje, 'buffer', {}, {
      logger, reuploadRequest: sock.updateMediaMessage,
    });
    const texto = await leerTextoPdf(pdf);

    const { data: clientes, error } = await supabase
      .from(TABLA_CLIENTES).select('cliente, nombre, rfc, correo, whatsapp');
    if (error) throw error;

    const resultado = identificarCliente(texto, MI_RFC, clientes);
    if (!resultado.esFactura) {
      logger.info({ nombreArchivo }, 'PDF ignorado: no trae el RFC de Inova Car');
      return;
    }

    const cliente = resultado.cliente;
    const conWhatsApp = Boolean(cliente?.whatsapp);
    const conCorreo = Boolean(cliente?.correo);

    // Correo: al cliente si tiene correo; a "por revisar" si no se encontró
    // o si se encontró pero no tiene ni correo ni WhatsApp.
    let para = null;
    if (conCorreo) para = cliente.correo;
    else if (!cliente || !conWhatsApp) para = CORREO_REVISION;

    if (para) {
      const asunto = conCorreo
        ? `Factura – ${cliente.cliente}`
        : `Factura por revisar – ${nombreArchivo}`;
      const html = conCorreo
        ? `<p>Hola ${escapar(cliente.cliente)},</p><p>Te compartimos tu factura adjunta.</p><p>Inova Car</p>`
        : `<p>No se pudo enviar esta factura a un cliente (${cliente ? `${escapar(cliente.cliente)} no tiene correo ni WhatsApp` : `no está en la tabla ${escapar(TABLA_CLIENTES)}`}).</p>
           <p>Archivo: ${escapar(nombreArchivo)}</p>`;
      await enviarCorreo({ para, asunto, html, nombreArchivo, pdf });
    }

    await registrar(id, {
      nombre_archivo: nombreArchivo,
      rfc_detectado: cliente?.rfc ?? null,
      razon_social: cliente?.nombre ?? null,
      cliente_nombre: cliente?.cliente ?? null,
      correo_destino: para,
      estado: cliente ? 'enviada' : 'sin_proveedor',
      detalle: cliente ? `encontrado por ${resultado.como}` : null,
      // WhatsApp: no se manda aquí; se deja en la cola y sale unos minutos después.
      ...(conWhatsApp ? {
        whatsapp_destino: cliente.whatsapp,
        whatsapp_estado: 'pendiente',
        whatsapp_programado: programarEnvio().toISOString(),
        whatsapp_intentos: 0,
        pdf_base64: pdf.toString('base64'),
      } : {}),
    });
    logger.info({ nombreArchivo, correo: para, whatsapp: conWhatsApp }, 'Factura procesada');
  } catch (error) {
    await registrar(id, { nombre_archivo: nombreArchivo, estado: 'error', detalle: String(error.message).slice(0, 500) })
      .catch((e) => logger.error(e, 'No se pudo registrar el error'));
    throw error;
  }
}

async function registrar(id, datos) {
  const { error } = await supabase.from('facturas_whatsapp').upsert({ message_id: id, ...datos });
  if (error) throw error;
}

function escapar(texto) {
  return String(texto ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// ---------- Pequeño servidor web ----------
// /salud  -> para UptimeRobot (mantiene despierto el servicio)
// /qr     -> muestra el QR para vincular WhatsApp   (requiere ?token=)
// /grupos -> lista tus grupos con su ID              (requiere ?token=)
function tokenValido(url) {
  const recibido = Buffer.from(url.searchParams.get('token') || '');
  const esperado = Buffer.from(PANEL_TOKEN);
  return recibido.length === esperado.length && timingSafeEqual(recibido, esperado);
}

function pagina(res, codigo, cuerpo) {
  res.writeHead(codigo, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px">${cuerpo}</body>`);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/salud') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('ok');
    }
    if (url.pathname === '/qr' || url.pathname === '/grupos') {
      if (!tokenValido(url)) return pagina(res, 401, '<p>No autorizado</p>');

      if (url.pathname === '/qr') {
        if (!ultimoQr) return pagina(res, 200, `<p>Estado: <b>${escapar(estado)}</b></p><p>No hay QR pendiente.</p>`);
        const imagen = await QRCode.toDataURL(ultimoQr, { width: 320 });
        return pagina(res, 200, `<meta http-equiv="refresh" content="20">
<h2>Escanea con WhatsApp</h2><p>Celular → Ajustes → Dispositivos vinculados → Vincular un dispositivo</p>
<img src="${imagen}" alt="QR"><p>La página se actualiza sola cada 20 segundos.</p>`);
      }

      if (estado !== 'conectado') return pagina(res, 200, `<p>Estado: <b>${escapar(estado)}</b>. Conecta WhatsApp primero.</p>`);
      const grupos = Object.values(await sock.groupFetchAllParticipating());
      const filas = grupos
        .sort((a, b) => (a.subject || '').localeCompare(b.subject || ''))
        .map((g) => `<tr><td>${escapar(g.subject)}</td><td><code>${escapar(g.id)}</code></td></tr>`)
        .join('');
      return pagina(res, 200, `<h2>Tus grupos</h2><p>Copia el ID del grupo de facturas en la variable <code>WA_GRUPO_ID</code>.</p>
<table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Grupo</th><th>ID</th></tr>${filas}</table>`);
    }
    res.writeHead(404).end();
  } catch (error) {
    logger.error(error, 'Error en el servidor web');
    res.writeHead(500).end();
  }
}).listen(Number(PORT), () => logger.info(`Servidor web escuchando en el puerto ${PORT}`));

conectar().catch((error) => {
  logger.error(error, 'No se pudo iniciar WhatsApp');
  process.exit(1);
});

// Cola de envíos por WhatsApp: revisa cada minuto si hay una factura lista para mandar.
iniciarColaWhatsApp({
  supabase,
  logger,
  obtenerSock: () => sock,
  estaConectado: () => estado === 'conectado',
});