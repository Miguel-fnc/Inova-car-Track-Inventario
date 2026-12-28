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
const listaProductos = document.querySelector('#listaProductos');
const productosPorTexto = new Map();   // "texto visible" → { tabla, id, descripcion, stock }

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
  agregarBtn.disabled = true;
  const grupos = await cargarProductos(supabase);

  productosPorTexto.clear();
  listaProductos.replaceChildren();

  for (const { tabla, productos } of grupos) {
    for (const p of productos) {
      const texto = `#${p.id} · ${p.descripcion} · ${tabla}`;
      productosPorTexto.set(texto, { tabla, id: p.id, descripcion: p.descripcion, stock: p.stock });
      listaProductos.append(new Option(texto));
    }
  }

  agregarBtn.disabled = false;
  crearRenglon();
  console.log('Productos cargados:', productosPorTexto.size);
}

function celda(...hijos) {
  const td = document.createElement('td');
  td.append(...hijos);
  return td;
}

function crearRenglon() {
  // 1) Producto: una COPIA del molde que cargamos en el paso 2
  const producto = document.createElement('input');
  producto.type = 'text';
  producto.setAttribute('list', 'listaProductos');   // lo conecta con el datalist
  producto.placeholder = 'Escribe para buscar…';
  producto.className = 'partida-producto';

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
  const esFactura = buttonFacturar.checked;

  // ---------- 1) Validar los datos de factura (solo si es factura) ----------
  if (esFactura) {
    if (!selCliente.value || !selMetodo.value || !selForma.value || !selUso.value) {
      alert('Para facturar selecciona cliente, método de pago, forma de pago y uso de CFDI.');
      return;
    }
    const c = clientes.find((cli) => cli.id === selCliente.value);
    if (!c || !c.rfc || !c.codigo_postal || !c.regimen_fiscal) {
      alert('Este cliente no tiene RFC, código postal o régimen fiscal. Complétalo antes de facturar.');
      return;
    }
  }

  // ---------- 2) Juntar los renglones ----------
  const filas = partidasBody.querySelectorAll('tr');
  if (filas.length === 0) {
    alert('Agrega al menos un producto.');
    return;
  }

  const partidas = [];
  for (const f of filas) {
    const producto = f.querySelector('.partida-producto');
    const cantidad = f.querySelector('.partida-cantidad').valueAsNumber;
    const precio   = f.querySelector('.partida-precio').valueAsNumber;

    if (!producto.dataset.productoId) {
      alert('Hay un renglón sin producto válido. Elige uno de la lista.');
      producto.focus();
      return;
    }
    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      alert(`La cantidad de "${producto.dataset.descripcion}" debe ser un número entero mayor a 0.`);
      return;
    }
    if (!Number.isFinite(precio) || precio < 0) {
      alert(`Escribe el precio de "${producto.dataset.descripcion}".`);
      return;
    }

    partidas.push({
      tabla:           producto.dataset.tabla,
      producto_id:     producto.dataset.productoId,
      descripcion:     producto.dataset.descripcion,
      cantidad:        cantidad,
      precio_unitario: precio,
    });
  }

  // ---------- 3) Confirmar ----------
  const tipo = esFactura ? 'factura' : 'remisión';
  if (!confirm(`¿Registrar esta ${tipo} con ${partidas.length} producto(s)? Se descontará del inventario.`)) {
    return;
  }

  // ---------- 4) Mandar a Supabase ----------
  PedidoBtn.disabled = true;   // evita que le den doble clic y se registre dos veces
  try {
    const { data, error } = await db_inv.rpc('registrar_venta', {
      p_tipo_documento: esFactura ? 'factura' : 'remision',
      p_cliente_id:     selCliente.value || null,
      p_cliente_nombre: null,
      p_metodo_pago:    esFactura ? selMetodo.value : null,
      p_forma_pago:     esFactura ? selForma.value  : null,
      p_uso_cfdi:       esFactura ? selUso.value    : null,
      p_notas:          null,
      p_partidas:       partidas,
    });

    if (error) throw error;

    // ---------- 5) Avisar y limpiar ----------
    const folio = data.folio_remision ? ` · Remisión R-${data.folio_remision}` : '';
    alert(`Pedido registrado (#${data.id}${folio}). Total: $${Number(data.total).toFixed(2)}`);

    partidasBody.replaceChildren();          // borra todos los renglones
    await prepararProductos();                // recarga el stock nuevo y crea un renglón vacío
    totalPedido.textContent = '$0.00';
  } catch (error) {
    console.error('Error al registrar el pedido:', error);
    alert(`No se pudo registrar el pedido: ${error.message}`);
  } finally {
    PedidoBtn.disabled = false;
  }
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

partidasBody.addEventListener('change', (e) => {
  if (!e.target.matches('.partida-producto')) return;

  const input = e.target;
  const fila = input.closest('tr');
  const prod = productosPorTexto.get(input.value);

  if (prod) {
    input.dataset.tabla = prod.tabla;
    input.dataset.productoId = prod.id;
    input.dataset.descripcion = prod.descripcion;
    fila.querySelector('.partida-stock').textContent = prod.stock;
  } else {
    // escribieron algo que no es de la lista
    delete input.dataset.tabla;
    delete input.dataset.productoId;
    delete input.dataset.descripcion;
    fila.querySelector('.partida-stock').textContent = '—';
  }
});

prepararProductos();
esFactura();
iniciar();