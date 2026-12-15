// Guarda la sesión de WhatsApp en Supabase (tabla wa_sesion) en lugar de en disco,
// porque Render borra el disco cada vez que el servicio se reinicia.
import { BufferJSON, initAuthCreds, proto } from 'baileys';

const TABLA = 'wa_sesion';
const LOTE = 100; // cuántas claves pedir/guardar por llamada

// Las llaves de WhatsApp traen datos binarios; BufferJSON los convierte a JSON y de regreso.
const aJson = (valor) => JSON.parse(JSON.stringify(valor, BufferJSON.replacer));
const deJson = (valor) => JSON.parse(JSON.stringify(valor), BufferJSON.reviver);

function enLotes(lista) {
  const lotes = [];
  for (let i = 0; i < lista.length; i += LOTE) lotes.push(lista.slice(i, i + LOTE));
  return lotes;
}

export async function usarSesionSupabase(supabase) {
  async function leer(claves) {
    const encontrados = new Map();
    for (const lote of enLotes(claves)) {
      const { data, error } = await supabase.from(TABLA).select('clave, valor').in('clave', lote);
      if (error) throw error;
      for (const fila of data) encontrados.set(fila.clave, deJson(fila.valor));
    }
    return encontrados;
  }

  async function guardar(filas) {
    const ahora = new Date().toISOString();
    for (const lote of enLotes(filas)) {
      const { error } = await supabase
        .from(TABLA)
        .upsert(lote.map(({ clave, valor }) => ({ clave, valor: aJson(valor), updated_at: ahora })));
      if (error) throw error;
    }
  }

  async function borrar(claves) {
    for (const lote of enLotes(claves)) {
      const { error } = await supabase.from(TABLA).delete().in('clave', lote);
      if (error) throw error;
    }
  }

  const creds = (await leer(['creds'])).get('creds') || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (tipo, ids) => {
          const guardados = await leer(ids.map((id) => `${tipo}-${id}`));
          const resultado = {};
          for (const id of ids) {
            let valor = guardados.get(`${tipo}-${id}`);
            if (valor && tipo === 'app-state-sync-key') {
              valor = proto.Message.AppStateSyncKeyData.fromObject(valor);
            }
            if (valor) resultado[id] = valor;
          }
          return resultado;
        },
        set: async (datos) => {
          const aGuardar = [];
          const aBorrar = [];
          for (const tipo in datos) {
            for (const id in datos[tipo]) {
              const valor = datos[tipo][id];
              const clave = `${tipo}-${id}`;
              if (valor) aGuardar.push({ clave, valor });
              else aBorrar.push(clave);
            }
          }
          await guardar(aGuardar);
          await borrar(aBorrar);
        },
      },
    },
    guardarCredenciales: () => guardar([{ clave: 'creds', valor: creds }]),
    // Se usa cuando cierras la sesión desde tu celular: borra todo para pedir un QR nuevo.
    borrarSesion: async () => {
      const { error } = await supabase.from(TABLA).delete().neq('clave', '');
      if (error) throw error;
    },
  };
}