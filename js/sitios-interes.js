(() => {
  "use strict";
  const contenedor = document.getElementById("directorio");
  const categorias = document.getElementById("categorias");
  const buscar = document.getElementById("buscar-recursos");
  const estado = document.getElementById("directorio-estado");
  const normalizar = valor => String(valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
  const el = (tag, texto, clase) => {
    const nodo = document.createElement(tag);
    if (texto) nodo.textContent = texto;
    if (clase) nodo.className = clase;
    return nodo;
  };
  fetch("data/sitios-interes.json", {cache:"no-cache"}).then(res => {
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }).then(grupos => {
    if (!Array.isArray(grupos)) throw new Error("Directorio inválido");
    const fragmento = document.createDocumentFragment();
    const enlaces = document.createDocumentFragment();
    const secciones = [];
    for (const grupo of grupos) {
      const seccion = el("section");
      seccion.id = grupo.id;
      seccion.setAttribute("aria-labelledby", grupo.id + "-titulo");
      const titulo = el("h2", grupo.titulo, "section");
      titulo.id = grupo.id + "-titulo";
      const grid = el("div", "", "grid");
      const salto = el("a", grupo.titulo);
      salto.href = "#" + grupo.id;
      enlaces.append(salto);
      const recursos = [];
      for (const sitio of grupo.sitios) {
        const url = new URL(sitio.url, document.baseURI);
        if (url.protocol !== "https:" && url.origin !== location.origin) continue;
        const tarjeta = el("article", "", "card recurso");
        const etiqueta = el("span", sitio.tipo, "tag");
        if (sitio.tipo === "Complementario") etiqueta.classList.add("complementario");
        const nombre = el("h3", sitio.nombre);
        const descripcion = el("p", sitio.descripcion, "muted");
        const enlace = el("a", "Visitar sitio ↗", "enlace");
        enlace.href = url.href;
        enlace.target = "_blank";
        enlace.rel = "noopener noreferrer";
        enlace.setAttribute("aria-label", "Visitar " + sitio.nombre + " (se abre en otra pestaña)");
        tarjeta.append(etiqueta, nombre, descripcion, enlace);
        grid.append(tarjeta);
        recursos.push({tarjeta, texto:normalizar([grupo.titulo,sitio.nombre,sitio.descripcion,sitio.tipo].join(" "))});
      }
      seccion.append(titulo,grid);
      fragmento.append(seccion);
      secciones.push({seccion,salto,recursos});
      salto.addEventListener("click", () => {
        if (buscar.value) { buscar.value = ""; aplicar(); }
      });
    }
    contenedor.replaceChildren(fragmento);
    categorias.replaceChildren(enlaces);
    function aplicar() {
      const terminos = normalizar(buscar.value).split(/\s+/).filter(Boolean);
      let total = 0;
      for (const {seccion,recursos} of secciones) {
        let cantidad = 0;
        for (const {tarjeta,texto} of recursos) {
          const visible = terminos.every(t => texto.includes(t));
          tarjeta.hidden = !visible;
          if (visible) cantidad++;
        }
        seccion.hidden = cantidad === 0;
        total += cantidad;
      }
      estado.textContent = total ? total + (total === 1 ? " sitio disponible." : " sitios disponibles.") : "No se encontraron sitios que coincidan con la búsqueda.";
    }
    buscar.disabled = false;
    buscar.addEventListener("input", aplicar);
    aplicar();
  }).catch(error => {
    console.warn("Directorio:",error);
    estado.textContent = "No se pudo cargar el directorio. Comprobá tu conexión y recargá la página.";
  });
})();
