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
  // La lista se actualiza antes del despliegue; los enlaces son a fuentes oficiales o al directorio.
  const listaNovedades = document.getElementById("lista-novedades");
  const estadoNovedades = document.getElementById("estado-novedades");
  const fuentes = document.getElementById("fuentes-novedades");
  const detallesFuentes = document.getElementById("fuentes-monitoreadas");
  const nombresTemas = {"sitios-normativa":"Normativa ANAC y RAAC","sitios-ais":"Información aeronáutica","sitios-seguridad":"Seguridad operacional","sitios-formacion":"Formación y documentación","sitios-nuevos":"Nuevo sitio"};
  if (listaNovedades) fetch("data/novedades-sitios.json", {cache:"no-cache"}).then(res => {
    if (!res.ok) throw new Error("HTTP "+res.status);
    return res.json();
  }).then(datos => {
    for (const item of datos.novedades || []) {
      if (!nombresTemas[item.categoria] || !/^[a-f0-9]{24}$/.test(item.id)) continue;
      const url = new URL(item.url, document.baseURI);
      if (url.protocol !== "https:" && url.origin !== location.origin) continue;
      const card = el("article","","card recurso");
      card.id = "novedad-"+item.id;
      const fecha = item.fecha ? item.fecha.split("-").reverse().join("/") : "";
      card.append(el("span",nombresTemas[item.categoria]+" · "+item.fuente,"tag"),el("h3",item.titulo),
        el("p","Detectado: "+fecha,"muted"));
      const link = el("a","Consultar fuente ↗","enlace");
      link.href = url.href; link.target = "_blank"; link.rel = "noopener noreferrer";
      card.append(link); listaNovedades.append(card);
    }
    const estados = Object.values(datos.fuentes || {});
    for(const fuente of estados) {
      const item=el("li",fuente.nombre+": "+fuente.estado+(fuente.fecha ? " ("+fuente.fecha.split("-").reverse().join("/")+")" : ""));
      fuentes.append(item);
    }
    detallesFuentes.hidden = estados.length === 0;
    const fallos = estados.some(f => f.estado !== "Revisada" && f.estado !== "Línea de base registrada");
    estadoNovedades.textContent = listaNovedades.children.length ? "Últimas novedades detectadas." : "Todavía no hay novedades detectadas desde el inicio del seguimiento.";
    if(fallos) estadoNovedades.textContent += " Algunas fuentes aún están pendientes o no pudieron comprobarse.";
    if(location.hash.startsWith("#novedad-")) document.getElementById(location.hash.slice(1))?.scrollIntoView({block:"start"});
  }).catch(() => { estadoNovedades.textContent = "Por el momento no se pudo consultar la lista de novedades."; });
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
