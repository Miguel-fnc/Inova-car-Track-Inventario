import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { cargarProductos, crearSelectProductos } from './productos.js';

const SUPABASE_URL = 'https://kxvedkhwuivbefdgrrzt.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4dmVka2h3dWl2YmVmZGdycnp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwMTUzMzgsImV4cCI6MjEwNTU5MTMzOH0.iAn67wdxPf1qB1Q7KWIQd3c1yS5eouS8Av6nv2t3vlw';


const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const db_fact = supabase.schema('facturacion');
const db_prod = supabase.schema('public');
const db_inv = supabase.schema('inventario');

const selCliente   = document.querySelector('#selCliente');
const selMetodo    = document.querySelector('#selMetodoPago');
const selForma     = document.querySelector('#selFormaPago');
const selUso       = document.querySelector('#selUsoCfdi');
const avisoCliente = document.querySelector('#avisoCliente');
const resultCount  = document.querySelector('#resultCount');
const PedidoBtn  = document.querySelector('#submitButton');
const emailDisplay = document.querySelector('#userEmailDisplay');
const logoutButton = document.querySelector('#logoutBtn');
const selFormaPago = document.querySelector('#selFormaPago');
const buttonFacturar = document.querySelector('#buttonFacturar');
const partidasBody = document.querySelector('#partidasBody');
const totalPedido  = document.querySelector('#totalPedido');
const agregarBtn   = document.querySelector('#agregarPartida');

let plantillaProductos = null;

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

function esFactura() {
    let factura = buttonFacturar.checked;

    selMetodo.disabled = true;
    selForma.disabled = true;
    selUso.disabled = true;

  console.log('Es factura:', factura);

  if (factura){
    console.log('entro al if');
    selCliente.disabled = false;
    selMetodo.disabled = false;
    selForma.disabled = false;
    selUso.disabled = false;
  }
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
  const { data, error } = await db_fact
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
  const { data, error } = await db_fact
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

async function prepararProductos() {
  agregarBtn.disabled = true;                      // no se puede agregar hasta que carguen
  const grupos = await cargarProductos(supabase);  // lee las 15 tablas
  plantillaProductos = crearSelectProductos(grupos);
  agregarBtn.disabled = false;
  crearRenglon();

  console.log('Productos cargados:', plantillaProductos.options.length - 1);
}

function celda(...hijos) {
  const td = document.createElement('td');
  td.append(...hijos);
  return td;
}

function crearRenglon() {
  // 1) Producto: una COPIA del molde que cargamos en el paso 2
  const producto = plantillaProductos.cloneNode(true);
  const productoWrap = document.createElement('label');
  productoWrap.className = 'line-filter producto-filter';
  productoWrap.append(producto);

  // 2) Stock: por ahora un guion; se llena al elegir producto (paso 4)
  const stock = document.createElement('span');
  stock.className = 'product-detail partida-stock';
  stock.textContent = '—';

  // 3) Cantidad en piezas
  const cantidad = document.createElement('input');
  cantidad.type = 'number';
  cantidad.min = '1';
  cantidad.step = '1';
  cantidad.value = '1';
  cantidad.className = 'stock-input partida-cantidad';

  // 4) Precio unitario (el que negociaste con el cliente)
  const precio = document.createElement('input');
  precio.type = 'number';
  precio.min = '0';
  precio.step = '0.01';
  precio.placeholder = '0.00';
  precio.className = 'precio-input partida-precio';

  // 5) Importe: solo texto, lo calcula el JS (paso 4)
  const importe = document.createElement('span');
  importe.className = 'price partida-importe';
  importe.textContent = '$0.00';

  // 6) Botón para quitar el renglón (paso 5)
  const quitar = document.createElement('button');
  quitar.type = 'button';
  quitar.className = 'partida-quitar';
  quitar.textContent = '✕';

  // Arma la fila y la mete en la tabla
  const tr = document.createElement('tr');
  tr.append(
    celda(productoWrap),
    celda(stock),
    celda(cantidad),
    celda(precio),
    celda(importe),
    celda(quitar),
  );
  partidasBody.append(tr);
}

function calcularImporte(){
  let totalPedido = 0;
  let totalRenglon = 0;

  const filas = partidasBody.querySelectorAll('tr');

  for (const f of filas){
    const partidaImporte = f.querySelector('.partida-importe');
    const cantidad = Number(f.querySelector('.partida-cantidad').value);
    const precio = Number(f.querySelector('.partida-precio').value);
    totalRenglon = cantidad * precio;
    totalPedido += totalRenglon;
    partidaImporte.textContent = `${totalRenglon.toFixed(2)}`;
  }
  return totalPedido;
}

async function realizarPedido() {
  const esFactura = buttonFacturar.checked ? 'factura' : 'remision';
  const partidas = [];

  const filas = partidasBody.querySelectorAll('tr');
  for (const f of filas) {
    const producto = f.querySelector('.partida-producto');
    const [tabla, productoId] = producto.value.split('|');

    partidas.push({
      tabla: tabla,
      producto_id: productoId,
      descripcion: f.querySelector('.partida-producto').selectedOptions[0].dataset.descripcion,
      cantidad: Number(f.querySelector('.partida-cantidad').value),
      precio_unitario: Number(f.querySelector('.partida-precio').value),
    });
  }

  console.log('Partidas:', partidas);   // revisa en consola antes de mandar

  const { data, error } = await db_inv.rpc('registrar_venta', {
    p_tipo_documento: esFactura,
    p_cliente_id:     selCliente.value || null,
    p_cliente_nombre: null,
    p_metodo_pago:    esFactura ? selMetodo.value : null,
    p_forma_pago:     esFactura ? selForma.value : null,
    p_uso_cfdi:       esFactura ? selUso.value : null,
    p_notas:          null,
    p_partidas:       partidas,
  });

  if (error) {
    alert(`No se pudo registrar el pedido: ${error.message}`);
    return;
  }

  console.log('Venta registrada:', data);   // { id, folio_remision, total }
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
buttonFacturar.addEventListener('change', esFactura);
agregarBtn.addEventListener('click', crearRenglon);
PedidoBtn.addEventListener('click', realizarPedido);

partidasBody.addEventListener('click', (e) => {
  const quitar = e.target.closest('.partida-quitar');
  if (!quitar) return;
  if (quitar){
    const renglon = e.target.closest('tr');
    renglon.remove();
  }
});

partidasBody.addEventListener('input', () => {
  const total = calcularImporte();
  const importe = document.querySelector('.total-general');
  importe.textContent = `${total.toFixed(2)}`;
})

partidasBody.addEventListener('click', () => {
  const total = calcularImporte();
  const importe = document.querySelector('.total-general');
  importe.textContent = `${total.toFixed(2)}`;})

// --- Botón Facturar: por ahora solo junta y valida los datos ---
PedidoBtn.addEventListener('click', () => {
  if (buttonFacturar.checked){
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
  }
});

prepararProductos();
esFactura();
realizarPedido();
iniciar();