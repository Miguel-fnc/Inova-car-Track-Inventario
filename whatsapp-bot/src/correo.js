// Envía el correo con el PDF usando la API de Brevo (por HTTPS, que Render sí permite).

export async function enviarCorreo({ para, asunto, html, nombreArchivo, pdf }) {
  const respuesta = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: {
        name: process.env.CORREO_REMITENTE_NOMBRE || 'Facturación Inova Car',
        email: process.env.CORREO_REMITENTE,
      },
      to: [{ email: para }],
      subject: asunto,
      htmlContent: html,
      attachment: [{ name: nombreArchivo, content: pdf.toString('base64') }],
    }),
  });

  if (!respuesta.ok) {
    throw new Error(`Brevo respondió ${respuesta.status}: ${await respuesta.text()}`);
  }
}