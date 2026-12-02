// Interfaz compartida de los paneles: íconos y menú lateral en móvil.

if (window.lucide) {
  window.lucide.createIcons();
}

const sidebar = document.querySelector('#sidebar');
const menuToggle = document.querySelector('#menuToggle');
const scrim = document.querySelector('#sidebarScrim');

function setMenu(open) {
  if (!sidebar) return;
  sidebar.classList.toggle('open', open);
  scrim?.classList.toggle('show', open);
  menuToggle?.setAttribute('aria-expanded', String(open));
  menuToggle?.setAttribute('aria-label', open ? 'Cerrar menú' : 'Abrir menú');
}

menuToggle?.addEventListener('click', () => {
  setMenu(!sidebar.classList.contains('open'));
});

scrim?.addEventListener('click', () => setMenu(false));

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setMenu(false);
});
