import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://kxvedkhwuivbefdgrrzt.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4dmVka2h3dWl2YmVmZGdycnp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwMTUzMzgsImV4cCI6MjEwNTU5MTMzOH0.iAn67wdxPf1qB1Q7KWIQd3c1yS5eouS8Av6nv2t3vlw';


const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const db = supabase.schema('facturacion');

const selCliente   = document.querySelector('#selCliente');
const selMetodo    = document.querySelector('#selMetodoPago');
const selForma     = document.querySelector('#selFormaPago');
const selUso       = document.querySelector('#selUsoCfdi');
const avisoCliente = document.querySelector('#avisoCliente');
const resultCount  = document.querySelector('#resultCount');
const facturarBtn  = document.querySelector('#submitButton');
const emailDisplay = document.querySelector('#userEmailDisplay');
const logoutButton = document.querySelector('#logoutBtn');
const selFormaPago = document.querySelector('#selFormaPago');

let clientes = [];

// --- Cuenta y cerrar sesión (igual que en tus paneles) ---
const email = sessionStorage.getItem('userEmail');

if (email && emailDisplay) {
    emailDisplay.textContent = email;
}

if (logoutButton){
    logoutButton.addEventListener('click', async () => {
        sessionStorage.removeItem('userEmail');
        window.location.assign('../index.html');
    });
}

function llenarSelect(select, filas, obtenerValor, obtenerTexto) {
  const placeholder = new Option('Selecciona…', '');
  placeholder.disabled = true;
  placeholder.selected = true;
  select.replaceChildren(placeholder);

  for (const fila of filas) {
    select.add(new Option(obtenerTexto(fila), obtenerValor(fila)));
  }
}

// --- Consultas a Supabase ---
async function cargarCatalogo(tabla, columnas, orden) {
  const { data, error } = await db
    .from(tabla)
    .select(columnas)
    .order(orden);

  if (error) throw new Error(`${tabla}: ${error.message}`);
  return data ?? [];
}

// "01 - Efectivo" → "01"   ·   "PUE" → "PUE"
function claveDe(texto) {
  return String(texto).trim().split(/[\s-]/)[0];
}

async function cargarClientes() {
  const { data, error } = await db
    .from('CLIENTES-RFC')
    .select('id, cliente, nombre, rfc, codigo_postal, regimen_fiscal')
    .order('cliente');

  if (error) throw new Error(`CLIENTES-RFC: ${error.message}`);
  return data ?? [];
}

// --- Regla del SAT: si el método es PPD, la forma de pago es 99 ---
function aplicarReglaPPD() {
  const esPPD = selMetodo.value === 'PPD';
  if (esPPD) selForma.value = '99';
  selForma.disabled = esPPD;
}

// --- Mostrar los datos fiscales del cliente elegido ---
function mostrarCliente() {
  const c = clientes.find((cli) => cli.id === selCliente.value);
  if (!c) {
    avisoCliente.textContent = '';
    return;
  }
  if (!c.codigo_postal || !c.regimen_fiscal) {
    avisoCliente.textContent = `⚠ A ${c.cliente} le falta código postal o régimen fiscal. Complétalo antes de facturar.`;
    return;
  }
  avisoCliente.textContent = `${c.nombre} · RFC ${c.rfc} · CP ${c.codigo_postal} · Régimen ${c.regimen_fiscal}`;
}

// --- Arranque: carga todo al mismo tiempo ---
async function iniciar() {
  try {
        const [cli, metodos, formas, usos] = await Promise.all([
      cargarClientes(),
      cargarCatalogo('METODOS DE PAGO', 'metodo_pago', 'metodo_pago'),
      cargarCatalogo('FORMA DE PAGO', 'forma_pago',  'forma_pago'),
      cargarCatalogo('USO CFDI', 'clave, cfdi', 'clave'),
    ]);

    clientes = cli;

    llenarSelect(selCliente, clientes, (c) => c.id, (c) => `${c.cliente} — ${c.rfc}`);
    llenarSelect(selMetodo, metodos, (f) => claveDe(f.metodo_pago), (f) => f.metodo_pago);
    llenarSelect(selForma,  formas,  (f) => claveDe(f.forma_pago),  (f) => f.forma_pago);
    llenarSelect(selUso,    usos,    (f) => f.clave,                (f) => `${f.clave} - ${f.cfdi}`);

    // Valores más comunes ya seleccionados (se pueden cambiar en cada nota)
    selMetodo.value = 'PUE';
    selUso.value = 'G01';

    resultCount.textContent = `${clientes.length} clientes`;
  } catch (err) {
    console.error('Error al cargar facturación:', err);
    resultCount.textContent = 'Error';
    avisoCliente.textContent = 'No se pudieron cargar los datos. Revisa la consola (F12) y los permisos en Supabase.';
  }
}

selMetodo.addEventListener('change', aplicarReglaPPD);
selCliente.addEventListener('change', mostrarCliente);

// --- Botón Facturar: por ahora solo junta y valida los datos ---
facturarBtn.addEventListener('click', () => {
  const nota = {
    cliente_id:  selCliente.value,
    metodo_pago: selMetodo.value,
    forma_pago:  selForma.value,   // un select deshabilitado sí devuelve su valor
    uso_cfdi:    selUso.value,
  };

  if (Object.values(nota).some((v) => !v)) {
    alert('Selecciona cliente, método de pago, forma de pago y uso de CFDI.');
    return;
  }

  const c = clientes.find((cli) => cli.id === nota.cliente_id);
  if (!c.codigo_postal || !c.regimen_fiscal) {
    alert('Este cliente no tiene código postal o régimen fiscal.');
    return;
  }

  console.log('Nota lista:', nota);   // en el siguiente paso aquí se guarda la venta
});

iniciar();