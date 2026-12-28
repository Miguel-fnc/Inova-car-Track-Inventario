// Catálogo de productos compartido: lo usan Entradas y, después, Pedidos.
// Si agregas una tabla de productos nueva, agrégala aquí y en inventario.tablas_producto.

const unir = (...partes) => partes.filter((v) => v != null && v !== '').join(' ');

const ACEITES = [
  'ACEITE MOBIL 1', 'ACEITE MOBIL BLEND', 'ACEITE MOBIL DELVAC',
  'ACEITE MOBIL NACIONAL', 'ACEITE MOBIL PEGASSO',
  'ACEITE CASTROL EDGE', 'ACEITE CASTROL GTX MINERAL', 'ACEITE CASTROL GTX SINTETICO',
  'ACEITE CHEVRON',
];

export const CATALOGO_PRODUCTOS = [
  ...ACEITES.map((tabla) => ({
    tabla,
    columnas: 'id, marca, tipo, viscosidad, presentacion, stock, precio',
    texto: (p) => unir(p.marca, p.tipo, p.viscosidad, p.presentacion),
  })),
  { tabla: 'FILTROS',                 columnas: 'id, codigo, tipo, stock, precio',                texto: (p) => unir('Filtro', p.codigo, p.tipo) },
  { tabla: 'BUJIAS',                  columnas: 'id, marca, codigo, stock, precio',               texto: (p) => unir('Bujía', p.marca, p.codigo) },
  { tabla: 'LIMPIAPARABRISAS BRONX',  columnas: 'id, marca, medida, presentacion, stock, precio', texto: (p) => unir('Limpiaparabrisas', p.marca, p.medida, p.presentacion) },
  { tabla: 'LIMPIAPARABRISAS RACING', columnas: 'id, marca, medida, presentacion, stock, precio', texto: (p) => unir('Limpiaparabrisas', p.marca, p.medida, p.presentacion) },
  { tabla: 'CUBREVOLANTES',           columnas: 'id, material, stock, precio',                    texto: (p) => unir('Cubrevolante', p.material) },
  { tabla: 'TAPETES',                 columnas: 'id, presentacion, color, piezas, stock, precio', texto: (p) => unir('Tapete', p.presentacion, p.color, p.piezas && `${p.piezas} pzas`) },
];

// Lee todas las tablas al mismo tiempo. Si una falla, las demás sí se cargan.
export async function cargarProductos(supabase) {
  const resultados = await Promise.allSettled(
    CATALOGO_PRODUCTOS.map(async (cfg) => {
      const { data, error } = await supabase.from(cfg.tabla).select(cfg.columnas).order('id');
      if (error) throw new Error(`${cfg.tabla}: ${error.message}`);
      return {
        tabla: cfg.tabla,
        productos: (data ?? []).map((p) => ({
          id: p.id,
          descripcion: cfg.texto(p),
          stock: p.stock ?? 0,
          precio: p.precio,
        })),
      };
    })
  );

  const grupos = [];
  for (const r of resultados) {
    if (r.status === 'fulfilled') grupos.push(r.value);
    else console.error('No se pudo cargar una tabla de productos:', r.reason);
  }
  return grupos;
}

// Arma un <select> con todos los productos, agrupados por tabla.
// El valor de cada opción es "TABLA|id"; descripción, stock y precio van en data-*.
export function crearSelectProductos(grupos) {
  const select = document.createElement('select');
  select.className = 'partida-producto';
  select.setAttribute('aria-label', 'Producto');

  const placeholder = new Option('Selecciona producto…', '', true, true);
  placeholder.disabled = true;
  select.add(placeholder);

  for (const { tabla, productos } of grupos) {
    if (!productos.length) continue;
    const grupo = document.createElement('optgroup');
    grupo.label = tabla;
    for (const p of productos) {
      const opcion = new Option(`#${p.id} · ${p.descripcion}`, `${tabla}|${p.id}`);
      opcion.dataset.descripcion = p.descripcion;
      opcion.dataset.stock = p.stock;
      opcion.dataset.precio = p.precio ?? '';
      grupo.append(opcion);
    }
    select.append(grupo);
  }
  return select;
}

export function crearBusquedaProductos() {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'partida-producto';
  input.placeholder = 'Buscar producto…';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Buscar producto');
  return input;
}