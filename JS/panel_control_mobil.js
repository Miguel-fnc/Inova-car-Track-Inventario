import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://kxvedkhwuivbefdgrrzt.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4dmVka2h3dWl2YmVmZGdycnp0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAwMTUzMzgsImV4cCI6MjEwNTU5MTMzOH0.iAn67wdxPf1qB1Q7KWIQd3c1yS5eouS8Av6nv2t3vlw';
// Cambia estos valores por los nombres exactos de tus tablas en Supabase.
const TABLAS_POR_LINEA = {
  'blend': 'ACEITE MOBIL BLEND',
  'pegasso-sintetico': 'ACEITE MOBIL PEGASSO',
  'nacional': 'ACEITE MOBIL NACIONAL',
  'Mobil 1': 'ACEITE MOBIL 1',
  'Delvac': 'ACEITE MOBIL DELVAC',

};
const email = sessionStorage.getItem('userEmail');
const emailInput = document.querySelector('#userEmailDisplay');
const logoutButton = document.querySelector('#logoutBtn');
const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const inventoryTableBody = document.querySelector('#inventoryTableBody');
const lineFilter = document.querySelector('#lineFilter');
const resultCount = document.querySelector('#resultCount');
const searchInput = document.querySelector('#searchInput');
const updateButton = document.querySelector('#submitButton');

let productosCargados = [];
let tablaActual = TABLAS_POR_LINEA[lineFilter.value];

if (email && emailInput) {
    userEmailDisplay.textContent = email;
}

if (logoutButton){
    logoutButton.addEventListener('click', async () => {
        sessionStorage.removeItem('userEmail');
        window.location.assign('../index.html');
    });
}

async function cargarProductos(tabla) {
  const { data: productos, error } = await supabase
    .from(tabla)
    .select('id, marca, tipo, presentacion, viscosidad, stock, precio');

  if (error) {
    console.error(`Error al consultar la tabla ${tabla}:`, error);
    inventoryTableBody.innerHTML = '<tr><td colspan="6" class="empty-cell">No se pudo cargar esta línea. Revisa el nombre de la tabla y sus permisos en Supabase.</td></tr>';
    resultCount.textContent = 'Error';
    return null;
  }

  return productos ?? [];
}

async function guardarCambio(input, producto, columna, tabla) {
  const valorAnterior = producto[columna];
  const nuevoValor = input.valueAsNumber;

  if (input.value === '' || !Number.isFinite(nuevoValor)) {
    input.value = valorAnterior ?? '';
    return;
  }

  if (columna === 'stock' && (!Number.isInteger(nuevoValor) || nuevoValor < 0)) {
    input.value = valorAnterior ?? '';
    window.alert('El stock debe ser un número entero de 0 en adelante.');
    return;
  }

  input.disabled = true;
  input.title = 'Guardando…';

  try {
    if (columna === 'stock') {
      // El stock ya no se edita directo: se registra como ajuste en el kardex (inventario.movimientos)
      const { error } = await supabase
        .schema('inventario')
        .rpc('registrar_ajuste', {
          p_tabla: tabla,
          p_producto_id: String(producto.id),
          p_stock_nuevo: nuevoValor,
        });

      if (error) throw error;
    } else {
      const { data, error } = await supabase
        .from(tabla)
        .update({ [columna]: nuevoValor })
        .eq('id', producto.id)
        .select('id')
        .single();

      if (error) throw error;
      if (!data) throw new Error('No se encontró el producto para actualizar.');
    }

    producto[columna] = nuevoValor;
    input.title = 'Guardado';
    input.style.borderColor = '#3fbaa9';
  } catch (error) {
    console.error(`No se pudo guardar ${columna}:`, error);
    input.value = valorAnterior ?? '';
    input.title = 'No se guardó el cambio';
    input.style.borderColor = '#dc2626';
    window.alert(`No se guardó el cambio: ${error.message}`);
  } finally {
    input.disabled = false;
  }
}

function crearFila(producto, tabla) {
  const fila = document.createElement('tr');

  const celdaMarca = document.createElement('td');
  celdaMarca.textContent = producto.marca;

  const celdaTipo = document.createElement('td');
  celdaTipo.textContent = producto.tipo;

  const celdaPresentacion = document.createElement('td');
  celdaPresentacion.textContent = producto.presentacion;

  const celdaViscosidad = document.createElement('td');
  celdaViscosidad.textContent = producto.viscosidad;

  const celdaStock = document.createElement("td");
  const inputStock = document.createElement("input");
  inputStock.classList.add("stock-input");
  inputStock.type = "number";
  inputStock.value = producto.stock;
  inputStock.step = "1";
  inputStock.addEventListener('change', () => guardarCambio(inputStock, producto, 'stock', tabla));
  celdaStock.appendChild(inputStock);

  const celdaPrecio = document.createElement("td")
  const inputPrecio = document.createElement("input");
  inputPrecio.classList.add("precio-input");
  inputPrecio.type = "number";
  inputPrecio.value = producto.precio;
  inputPrecio.step = "0.01";
  inputPrecio.addEventListener('change', () => guardarCambio(inputPrecio, producto, 'precio', tabla));
  celdaPrecio.appendChild(inputPrecio);

  fila.append(celdaMarca, celdaTipo, celdaPresentacion, celdaViscosidad, celdaStock, celdaPrecio);
  return fila;
}

async function mostrarProductosDeLaLinea() {
  const tabla = TABLAS_POR_LINEA[lineFilter.value];
  inventoryTableBody.innerHTML = '<tr><td colspan="6" class="loading-cell">Cargando productos…</td></tr>';
  resultCount.textContent = '…';

  const productos = await cargarProductos(tabla);
  productosCargados = productos;
  tablaActual = tabla;
  
  if (!productos) return;

  inventoryTableBody.replaceChildren();
  resultCount.textContent = productos.length;

  if (productos.length === 0) {
    inventoryTableBody.innerHTML = '<tr><td colspan="6" class="empty-cell">No hay productos en esta línea.</td></tr>';
    return;
  }

  productos.forEach((producto) => {
    inventoryTableBody.appendChild(crearFila(producto, tabla));
  });
}

function buscarProductos() {
  const texto = searchInput.value.trim().toLowerCase();

  const productosFiltrados = productosCargados.filter((producto) => {
    return (
      String(producto.presentacion ?? '').toLowerCase().includes(texto) ||
      String(producto.viscosidad ?? '').toLowerCase().includes(texto)
    );
  });

  inventoryTableBody.replaceChildren();

  productosFiltrados.forEach((producto) => {
    inventoryTableBody.appendChild(crearFila(producto, tablaActual));
  });

  resultCount.textContent = productosFiltrados.length;
}

updateButton.addEventListener('click', async () => {
  window.location.reload();
});

searchInput.addEventListener('input', buscarProductos);
lineFilter.addEventListener('change', mostrarProductosDeLaLinea);
mostrarProductosDeLaLinea();
