// Lee el texto de un PDF y decide a qué cliente pertenece la factura.
import { PDFParse } from 'pdf-parse';

// Saca todo el texto del PDF.
export async function leerTextoPdf(buffer) {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const { text } = await parser.getText();
    return text ?? '';
  } finally {
    await parser.destroy();
  }
}

// Mayúsculas y sin acentos: "Refacciones Pérez" -> "REFACCIONES PEREZ"
function sinAcentos(texto) {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

// Para buscar RFC: quita espacios, guiones y puntos ("ABC-123456 XY1" -> "ABC123456XY1").
// La Ñ se respeta porque es parte de algunos RFC.
function compactar(texto) {
  return texto.toUpperCase().replace(/[\s\-.]/g, '');
}

// Para buscar nombres: sin acentos, sin signos y sin "S.A. DE C.V." y similares.
const SOCIEDADES = /\b(S\s*A\s*P\s*I|S\s*A\s*B|S\s*A|S\s*DE\s*R\s*L|S\s*C|A\s*C|DE\s*C\s*V|DE\s*R\s*L)\b/g;
function normalizarNombre(texto) {
  return sinAcentos(texto)
    .replace(/[^A-Z0-9Ñ&]+/g, ' ')
    .replace(SOCIEDADES, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Decide el cliente de una factura.
 * @param {string} texto   Texto del PDF
 * @param {string} miRfc   RFC de Inova Car (emisor)
 * @param {Array<{cliente:string, nombre:string, rfc:string, correo:string}>} clientes
 * @returns {{ esFactura: boolean, cliente: object|null, como: 'rfc'|'nombre'|null }}
 */
export function identificarCliente(texto, miRfc, clientes) {
  const compacto = compactar(texto);
  const rfcPropio = compactar(miRfc);

  // Si no trae el RFC de Inova Car, no es una factura nuestra: se ignora.
  if (!compacto.includes(rfcPropio)) {
    return { esFactura: false, cliente: null, como: null };
  }

  // 1) Por RFC. Si coinciden varios, gana el más largo
  //    (un RFC de 12 letras podría estar "dentro" de uno de 13).
  const porRfc = clientes
    .filter((c) => c.rfc && compactar(c.rfc) !== rfcPropio && compacto.includes(compactar(c.rfc)))
    .sort((a, b) => compactar(b.rfc).length - compactar(a.rfc).length);

  if (porRfc.length === 1 || (porRfc.length > 1 && compactar(porRfc[0].rfc).length > compactar(porRfc[1].rfc).length)) {
    return { esFactura: true, cliente: porRfc[0], como: 'rfc' };
  }
  if (porRfc.length > 1) {
    return { esFactura: true, cliente: null, como: null }; // ambiguo: mejor que lo revise una persona
  }

  // 2) Plan B: por nombre (razón social), solo si hay exactamente un nombre que coincida.
  const textoNorm = ` ${normalizarNombre(texto)} `;
  const porNombre = clientes.filter((c) => {
    const n = normalizarNombre(c.nombre ?? '');
    return n.length >= 6 && textoNorm.includes(` ${n} `);
  });

  if (porNombre.length === 1) {
    return { esFactura: true, cliente: porNombre[0], como: 'nombre' };
  }
  return { esFactura: true, cliente: null, como: null };
}