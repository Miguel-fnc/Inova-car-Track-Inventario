import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { cargarProductos } from './productos.js';

const SUPABASE_URL = 'https://kxvedkhwuivbefdgrrzt.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4dmVka2h3dWl2YmVmZGdycnp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwMTUzMzgsImV4cCI6MjEwNTU5MTMzOH0.iAn67wdxPf1qB1Q7KWIQd3c1yS5eouS8Av6nv2t3vlw';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const inv = supabase.schema('inventario');

const moneda = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const redondear = (n) => Math.round(n * 100) / 100;

// --- Elementos de la página ---
const selProveedor   = document.querySelector('#selProveedor');
const nuevoProvBtn   = document.querySelector('#nuevoProveedor');
const inputFolio     = document.querySelector('#folio');
const inputFecha     = document.querySelector('#fecha');
const inputNotas     = document.querySelector('#notas');
const chkCosto       = document.querySelector('#actualizarCosto');
const partidasBody   = document.querySelector('#partidasBody');
const totalEl        = document.querySelector('#totalEntrada');
const partidasCount  = document.querySelector('#partidasCount');
const agregarBtn     = document.querySelector('#agregarPartida');
const registrarBtn   = document.querySelector('#registrarEntrada');
const aviso          = document.querySelector('#avisoEntrada');
const ultimasBody    = document.querySelector('#ultimasBody');
const emailDisplay   = document.querySelector('#userEmailDisplay');
const logoutButton   = document.querySelector('#logoutBtn');

const listaProductos = document.querySelector('#listaProductos');
const productosPorTexto = new Map(); // "texto visible" → { tabla, id, descripcion, stock, precio }

// --- Cuenta y cerrar sesión ---
const email = sessionStorage.getItem('userEmail');
if (email && emailDisplay) emailDisplay.textContent = email;

logoutButton?.addEventListener('click', () => {
  sessionStorage.removeItem('userEmail');
  window.location.assign('index.html');
});

// --- Utilidades ---
const hoy = () => new Date().toLocaleDateString('en-CA'); // "2026-12-22" en tu hora local

function mostrarAviso(texto, tipo = 'info') {
  aviso.textContent = texto;
  aviso.dataset.tipo = tipo; // el CSS lo pinta verde (ok), rojo (error) o gris (info)
}

function celda(...hijos) {
  const td = document.createElement('td');
  td.append(...hijos);
  return td;
}

// --- Proveedores ---
async function cargarProveedores(seleccionar) {
  const { data, error } = await inv
    .from('proveedores')
    .select('id, nombre')
    .eq('activo', true)
    .order('nombre');
  if (error) throw new Error(`proveedores: ${error.message}`);

  selProveedor.replaceChildren(new Option('Sin proveedor', ''));
  for (const p of data) selProveedor.add(new Option(p.nombre, p.id));
  if (seleccionar) selProveedor.value = String(seleccionar);
}

async function nuevoProveedor() {
  const nombre = prompt('Nombre del proveedor:')?.trim();
  if (!nombre) return;

  const { data, error } = await inv.from('proveedores').insert({ nombre }).select('id').single();
  if (error) {
    alert(`No se pudo guardar el proveedor: ${error.message}`);
    return;
  }
  await cargarProveedores(data.id); // recarga el menú y deja elegido el nuevo
}

// --- Productos ---
async function prepararProductos() {
  const grupos = await cargarProductos(supabase);

  productosPorTexto.clear();
  listaProductos.replaceChildren();

  for (const { tabla, productos } of grupos) {
    for (const p of productos) {
      const texto = `#${p.id} · ${p.descripcion} · ${tabla}`;
      productosPorTexto.set(texto, { tabla, ...p });
      listaProductos.append(new Option(texto));
    }
  }
}

// --- Renglones ---
function crearPartida() {
  // 1) Producto: buscador conectado al datalist (el navegador filtra al escribir)
  const producto = document.createElement('input');
  producto.type = 'text';
  producto.setAttribute('list', 'listaProductos');
  producto.placeholder = 'Escribe para buscar…';
  producto.className = 'partida-producto';
  producto.setAttribute('aria-label', 'Producto');

  const productoWrap = document.createElement('label');
  productoWrap.className = 'line-filter producto-filter';
  productoWrap.append(producto);

  // 2) Stock: se llena al elegir producto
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
  cantidad.setAttribute('aria-label', 'Cantidad recibida');

  // 4) Costo unitario (lo que te cobra el proveedor)
  const costo = document.createElement('input');
  costo.type = 'number';
  costo.min = '0';
  costo.step = '0.01';
  costo.placeholder = '0.00';
  costo.className = 'precio-input partida-costo';
  costo.setAttribute('aria-label', 'Costo unitario');

  // 5) Subtotal: lo calcula recalcular()
  const subtotal = document.createElement('span');
  subtotal.className = 'price partida-subtotal';
  subtotal.textContent = moneda.format(0);

  // 6) Botón para quitar el renglón
  const quitar = document.createElement('button');
  quitar.type = 'button';
  quitar.className = 'partida-quitar';
  quitar.textContent = '✕';
  quitar.setAttribute('aria-label', 'Quitar producto');

  // Arma la fila y la mete en la tabla
  const tr = document.createElement('tr');
  tr.append(
    celda(productoWrap),
    celda(stock),
    celda(cantidad),
    celda(costo),
    celda(subtotal),
    celda(quitar),
  );
  partidasBody.append(tr);
  recalcular();
}

// Al escribir en el buscador: si el texto es un producto de la lista, guarda sus datos
// en el dataset, muestra su stock y propone su último costo. Si no, los borra.
function alElegirProducto(input) {
  const tr = input.closest('tr');
  const prod = productosPorTexto.get(input.value);

  if (prod) {
    input.dataset.tabla = prod.tabla;
    input.dataset.productoId = prod.id;
    input.dataset.descripcion = prod.descripcion;
  } else {
    delete input.dataset.tabla;
    delete input.dataset.productoId;
    delete input.dataset.descripcion;
  }

  tr.querySelector('.partida-stock').textContent = prod ? prod.stock : '—';
  tr.querySelector('.partida-costo').value = prod?.precio ?? '';
  recalcular();
}

function recalcular() {
  const filas = partidasBody.querySelectorAll('tr');
  let total = 0;

  for (const tr of filas) {
    const cantidad = tr.querySelector('.partida-cantidad').valueAsNumber;
    const costo = tr.querySelector('.partida-costo').valueAsNumber;
    const subtotal = Number.isFinite(cantidad) && Number.isFinite(costo) ? redondear(cantidad * costo) : 0;
    tr.querySelector('.partida-subtotal').textContent = moneda.format(subtotal);
    total += subtotal;
  }

  totalEl.textContent = moneda.format(redondear(total));
  partidasCount.textContent = `${filas.length} ${filas.length === 1 ? 'producto' : 'productos'}`;
}

function obtenerPartidas() {
  const filas = [...partidasBody.querySelectorAll('tr')];
  if (!filas.length) throw new Error('Agrega al menos un producto.');

  return filas.map((tr, i) => {
    const n = i + 1;
    const producto = tr.querySelector('.partida-producto');
    const cantidad = tr.querySelector('.partida-cantidad').valueAsNumber;
    const costo = tr.querySelector('.partida-costo').valueAsNumber;

    if (!producto.dataset.productoId) throw new Error(`Renglón ${n}: elige un producto de la lista.`);
    if (!Number.isInteger(cantidad) || cantidad < 1) throw new Error(`Renglón ${n}: la cantidad debe ser un número entero mayor a 0.`);
    if (!Number.isFinite(costo) || costo < 0) throw new Error(`Renglón ${n}: escribe el costo unitario.`);

    return {
      tabla: producto.dataset.tabla,
      producto_id: producto.dataset.productoId,
      descripcion: producto.dataset.descripcion,
      cantidad,
      costo_unitario: redondear(costo),
    };
  });
}

// --- Guardar ---
async function registrarEntrada() {
  let partidas;
  try {
    partidas = obtenerPartidas();
  } catch (err) {
    mostrarAviso(err.message, 'error');
    return;
  }

  const total = redondear(partidas.reduce((s, p) => s + p.cantidad * p.costo_unitario, 0));
  if (!confirm(`¿Registrar la entrada de ${partidas.length} producto(s) por ${moneda.format(total)}?`)) return;

  registrarBtn.disabled = true; // evita guardar dos veces por doble clic
  mostrarAviso('Guardando…');

  try {
    const { data: entradaId, error } = await inv.rpc('registrar_entrada', {
      p_proveedor_id: selProveedor.value ? Number(selProveedor.value) : null,
      p_folio: inputFolio.value,
      p_fecha: inputFecha.value || null,
      p_notas: inputNotas.value,
      p_actualizar_costo: chkCosto.checked,
      p_partidas: partidas,
    });
    if (error) throw error;

    mostrarAviso(`✔ Entrada #${entradaId} registrada. El stock ya se actualizó.`, 'ok');
    limpiarFormulario();
    await Promise.all([prepararProductos(), cargarUltimas()]); // recarga para ver el stock nuevo
    crearPartida();
  } catch (err) {
    console.error('Error al registrar la entrada:', err);
    mostrarAviso(`No se pudo registrar: ${err.message}`, 'error');
  } finally {
    registrarBtn.disabled = false;
  }
}

function limpiarFormulario() {
  inputFolio.value = '';
  inputNotas.value = '';
  inputFecha.value = hoy();
  partidasBody.replaceChildren();
  recalcular();
}

// --- Últimas entradas ---
async function cargarUltimas() {
  const { data, error } = await inv
    .from('entradas')
    .select('id, fecha, folio_proveedor, total, proveedores(nombre)')
    .order('id', { ascending: false })
    .limit(10);
  if (error) throw new Error(`entradas: ${error.message}`);

  if (!data.length) {
    const td = celda('Todavía no hay entradas.');
    td.colSpan = 5;
    td.className = 'empty-cell';
    const tr = document.createElement('tr');
    tr.append(td);
    ultimasBody.replaceChildren(tr);
    return;
  }

  ultimasBody.replaceChildren(...data.map((e) => {
    const [anio, mes, dia] = e.fecha.split('-');
    const tr = document.createElement('tr');
    tr.append(
      celda(`#${e.id}`),
      celda(`${dia}/${mes}/${anio}`),
      celda(e.proveedores?.nombre ?? '—'),
      celda(e.folio_proveedor ?? '—'),
      celda(moneda.format(e.total)),
    );
    return tr;
  }));
}

// --- Eventos ---
partidasBody.addEventListener('input', (e) => {
  if (e.target.matches('.partida-producto')) alElegirProducto(e.target);
  else recalcular();
});
partidasBody.addEventListener('click', (e) => {
  const boton = e.target.closest('.partida-quitar');
  if (!boton) return;
  boton.closest('tr').remove();
  recalcular();
});
agregarBtn.addEventListener('click', crearPartida);
nuevoProvBtn.addEventListener('click', nuevoProveedor);
registrarBtn.addEventListener('click', registrarEntrada);

// --- Arranque ---
async function iniciar() {
  inputFecha.value = hoy();
  agregarBtn.disabled = true;
  registrarBtn.disabled = true;

  try {
    await Promise.all([cargarProveedores(), prepararProductos(), cargarUltimas()]);
    crearPartida();
    agregarBtn.disabled = false;
    registrarBtn.disabled = false;
  } catch (err) {
    console.error('Error al cargar Entradas:', err);
    mostrarAviso('No se pudieron cargar los datos. Revisa la consola (F12) y los permisos en Supabase.', 'error');
  }
}

iniciar();