import { db } from "../config/firebase.js";
import { collection, addDoc, query, where, getDocs, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, cleanPartNumber, getTodayDDMMYYYY } from "../utils/formatters.js";
import {
    normalizarModeloCarpeta,
    asegurarModeloCargado,
    obtenerInfoCarpetaModelo,
    buscarEnCatalogoCotizadas,
    registrarPiezasSinExistencia
} from "./catalogoCotizadas.js";
import { obtenerEvaluacionStockPromedio } from "./pedido.js";
import {
    inferirVehiculoDesdeVin,
    aprenderRelacionVinModelo,
    registrarUsoPiezasCotizadas,
    renderPanelPiezasComunes,
    esPiezaFavoritaModelo,
    alternarFavoritoPiezaComun
} from "./cotizadorInteligente.js";

window.sistemaDesbloqueado = false;
window.cotizacionGuardadaEnNube = false;

let quickResults = [];
let quickActiveIndex = -1;
let modeloSyncTimer = null;

function obtenerModeloActualInput() {
    return (document.getElementById("modelo")?.value || "").trim();
}

function obtenerAnioActualInput() {
    return (document.getElementById("anio-vehiculo")?.value || "").trim();
}

function pintarSmartBadgeVin(texto = "", tipo = "") {
    const el = document.getElementById("vin-smart-badge");
    if (!el) return;
    if (!texto) {
        el.style.display = "none";
        el.textContent = "";
        el.className = "vin-smart-badge";
        return;
    }
    el.style.display = "inline-flex";
    el.textContent = texto;
    el.className = `vin-smart-badge ${tipo}`;
}

window.refrescarDisponibilidadCotizador = function () {
    const tbody = document.querySelector("#tabla-refacciones tbody");
    if (!tbody || !window.sistemaDesbloqueado) return;
    tbody.querySelectorAll("tr").forEach((tr) => {
        const npInput = tr.querySelector(".num-parte");
        if (npInput && npInput.value.trim()) {
            window.verificarPieza(npInput, true);
        }
    });
};

function pintarPillCarpetaModelo(modeloRaw) {
    const pill = document.getElementById("modelo-carpeta-pill");
    if (!pill) return;
    const raw = String(modeloRaw || "").trim();
    if (!raw) {
        pill.style.display = "none";
        pill.textContent = "";
        return;
    }
    const info = obtenerInfoCarpetaModelo(raw);
    pill.style.display = "inline-flex";
    pill.textContent = info.count > 0
        ? `📁 ${info.label} (${info.count})`
        : `📁 ${info.label}`;
    pill.title = info.pendiente
        ? `Cargando carpeta ${info.label} desde la nube...`
        : `Carpeta activa para piezas sin stock: ${info.label}`;
}

async function sincronizarModeloActivoCotizador(modeloRaw) {
    const raw = String(modeloRaw || "").trim();
    pintarPillCarpetaModelo(raw);
    renderPanelPiezasComunes(raw, obtenerAnioActualInput());
    if (!raw) return;

    const res = await asegurarModeloCargado(raw);
    pintarPillCarpetaModelo(raw);
    renderPanelPiezasComunes(raw, obtenerAnioActualInput());

    // Si acaba de descargar piezas nuevas de este vehículo, re-verifica filas no encontradas sin precio
    if (res && res.descargado) {
        document.querySelectorAll("#tabla-refacciones tbody tr").forEach((tr) => {
            const npInput = tr.querySelector(".num-parte");
            const descInput = tr.querySelector(".descripcion");
            const precioInput = tr.querySelector(".precio");
            if (npInput && npInput.value.trim() && (!descInput?.value.trim() || !(parseFloat(precioInput?.value) > 0))) {
                window.verificarPieza(npInput);
            }
        });
        window.calcularTotales();
    }
}
window.sincronizarModeloActivoCotizador = sincronizarModeloActivoCotizador;

function buscarPiezaO1(cleanSerie) {
    if (window.inventarioMap && window.inventarioMap.size > 0) {
        return window.inventarioMap.get(cleanSerie) || null;
    }
    if (Array.isArray(window.piezasInventario)) {
        return window.piezasInventario.find(p => p.cleanSerie === cleanSerie) || null;
    }
    return null;
}

window.generarFolioYFecha = function () {
    const date = new Date();
    const yy = date.getFullYear().toString().slice(-2);
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    const random = Math.floor(Math.random() * 9000) + 1000;

    const folioTxt = document.getElementById("folio-txt");
    const fecha = document.getElementById("fecha");

    if (folioTxt) folioTxt.innerText = `COT-${yy}${mm}${dd}-${random}`;
    if (fecha) fecha.value = getTodayDDMMYYYY(date);
};

window.limpiarFormularioCotizacion = function () {
    const vinInput = document.getElementById("vin");
    const counter = document.getElementById("vin-counter");
    const histBadge = document.getElementById("vin-historial-badge");
    const modelo = document.getElementById("modelo");
    const anio = document.getElementById("anio-vehiculo");
    const tel = document.getElementById("telefono-cliente");
    const tipo = document.getElementById("tipo-cotizacion");
    const quickInput = document.getElementById("quick-search-pieza");
    const tbody = document.querySelector("#tabla-refacciones tbody");

    if (vinInput) {
        vinInput.value = "";
        vinInput.style.borderColor = "";
    }
    if (counter) {
        counter.innerText = "0/17";
        counter.style.color = "#888";
    }
    if (histBadge) {
        histBadge.style.display = "none";
        histBadge.innerHTML = "";
    }
    if (modelo) modelo.value = "";
    if (anio) anio.value = "";
    pintarPillCarpetaModelo("");
    pintarSmartBadgeVin("");
    renderPanelPiezasComunes("", "");
    if (tel) tel.value = "";
    if (tipo) tipo.selectedIndex = 0;
    if (quickInput) quickInput.value = "";
    cerrarQuickDropdown();

    if (tbody) {
        tbody.innerHTML = "";
        window.agregarFila();
    }

    window.cotizacionGuardadaEnNube = false;
    window.bloquearSistema();
    window.generarFolioYFecha();
    window.calcularTotales();
    if (vinInput) vinInput.focus();
};

// =========================================================================
// BÚSQUEDA RÁPIDA INSTANTÁNEA (OMNIBOX + TECLADO)
// =========================================================================
function cerrarQuickDropdown() {
    const dd = document.getElementById("quick-search-dropdown");
    if (dd) {
        dd.style.display = "none";
        dd.innerHTML = "";
    }
    quickResults = [];
    quickActiveIndex = -1;
}

function buscarEnInventarioRapido(queryRaw) {
    const terms = String(queryRaw || "").trim().toUpperCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    const cleanTerms = terms.map(t => cleanPartNumber(t));

    const modeloRaw = obtenerModeloActualInput();
    const carpetaActiva = modeloRaw ? normalizarModeloCarpeta(modeloRaw) : "";

    const matches = [];
    const seen = new Set();

    const evaluarLista = (lista, esCatalogoNube, esModeloActivo = false) => {
        if (!lista) return;
        for (const p of lista) {
            const cleanS = p.cleanSerie || cleanPartNumber(p.serie);
            if (cleanS && seen.has(cleanS)) continue;

            const key = p.searchKey || `${p.serie || ""} ${p.descripcion || ""}`.toUpperCase();
            let ok = true;
            for (let t = 0; t < terms.length; t++) {
                const matchRaw = key.includes(terms[t]);
                const matchClean = cleanTerms[t] && cleanS && cleanS.includes(cleanTerms[t]);
                if (!matchRaw && !matchClean) {
                    ok = false;
                    break;
                }
            }
            if (ok) {
                if (cleanS) seen.add(cleanS);
                matches.push(esCatalogoNube
                    ? { ...p, disponible: 0, _fromCloudCatalog: true, _esModeloActivo: esModeloActivo }
                    : p);
                if (matches.length >= 12) break;
            }
        }
    };

    // 1. Inventario físico primero
    evaluarLista(window.piezasInventario, false, false);

    // 2. Carpeta del vehículo actual (prioridad si ya eligió modelo)
    if (matches.length < 12 && carpetaActiva && window.catalogoPorModeloMap?.has(carpetaActiva)) {
        evaluarLista(window.catalogoPorModeloMap.get(carpetaActiva).values(), true, true);
    }

    // 3. Resto de carpetas de vehículos en caché local
    if (matches.length < 12) {
        evaluarLista(window.piezasCotizadasSinStock, true, false);
    }
    return matches;
}

function renderQuickDropdown() {
    const dd = document.getElementById("quick-search-dropdown");
    if (!dd) return;

    if (quickResults.length === 0) {
        dd.style.display = "none";
        dd.innerHTML = "";
        return;
    }

    dd.innerHTML = quickResults.map((p, idx) => {
        const ubiFisica = window.ubicacionesAlmacen?.[p.cleanSerie]?.ubicacionStr;
        const carpetaLbl = p.modeloLabel || "GENERAL";
        const ubi = ubiFisica || (p._fromCloudCatalog ? `Carpeta ${carpetaLbl}` : "Sin ubic.");
        const dispInfo = p._fromCloudCatalog
            ? { disponibleReal: 0, consumidoHoy: 0 }
            : (typeof window.obtenerDisponibleReal === "function"
                ? window.obtenerDisponibleReal(p)
                : { disponibleReal: Number(p.disponible || 0), consumidoHoy: 0 });
        const stockBadge = p._fromCloudCatalog
            ? `<span class="qs-stock-cloud${p._esModeloActivo ? " qs-stock-cloud-match" : ""}">🚗 ${escapeHTML(carpetaLbl)}${p.fecha ? ` · ${escapeHTML(p.fecha)}` : ""}</span>`
            : dispInfo.disponibleReal > 0
                ? `<span class="qs-stock-ok">${escapeHTML(dispInfo.disponibleReal)} pz${dispInfo.consumidoHoy > 0 ? ` (−${dispInfo.consumidoHoy})` : ""}</span>`
                : `<span class="qs-stock-zero">Agotado${dispInfo.consumidoHoy > 0 ? ` (−${dispInfo.consumidoHoy} ase.)` : ""}</span>`;
        const evalQs = obtenerEvaluacionStockPromedio(p.cleanSerie, dispInfo.disponibleReal, 1);
        const pedirBadge = evalQs?.requierePedir
            ? ` <span class="qs-stock-low" title="Prom. 6M: ${evalQs.avg.toFixed(1)}/mes · Meta: ${evalQs.umbral} · Sugerido pedir: ${evalQs.sugeridoPedir} pz">📦 Pedir</span>`
            : "";
        return `
            <div class="quick-search-item ${idx === quickActiveIndex ? "active" : ""}" data-qs-idx="${idx}">
                <div style="min-width:0; flex:1;">
                    <div class="qs-title">
                        <strong>${escapeHTML(p.serie)}</strong>
                        <span class="qs-ubi">${p._fromCloudCatalog && !ubiFisica ? "📁" : "📍"} ${escapeHTML(ubi)}</span>
                    </div>
                    <div class="qs-desc">${escapeHTML(p.descripcion || "SIN DESCRIPCIÓN")}</div>
                </div>
                <div class="qs-right">
                    <div class="qs-price">$${Number(p.precio || 0).toFixed(2)}</div>
                    ${stockBadge}${pedirBadge}
                </div>
            </div>
        `;
    }).join("");

    dd.style.display = "block";
}

window.insertarPiezaRapida = function (serie, cantidad = 1) {
    const tbody = document.querySelector("#tabla-refacciones tbody");
    if (!tbody) return;

    const cleanTarget = cleanPartNumber(serie);
    if (!cleanTarget) return;

    // 1. Si la pieza ya está en la tabla, incrementa cantidad en lugar de duplicar fila
    const filas = Array.from(tbody.querySelectorAll("tr"));
    for (const fila of filas) {
        const npInput = fila.querySelector(".num-parte");
        if (npInput && cleanPartNumber(npInput.value) === cleanTarget) {
            const cantInput = fila.querySelector(".canti");
            const nuevaCant = (parseFloat(cantInput.value) || 0) + cantidad;
            cantInput.value = nuevaCant;
            window.verificarPieza(npInput, true);
            window.calcularTotales();
            fila.classList.add("row-flash");
            setTimeout(() => fila.classList.remove("row-flash"), 700);
            Swal.fire({ toast: true, position: "top-end", icon: "info", title: `${serie}: cantidad actualizada a ${nuevaCant}`, showConfirmButton: false, timer: 1600 });
            return;
        }
    }

    // 2. Buscar una fila vacía o crear una nueva
    let filaDestino = filas.find(f => {
        const np = (f.querySelector(".num-parte")?.value || "").trim();
        const desc = (f.querySelector(".descripcion")?.value || "").trim();
        return !np && !desc;
    });

    if (!filaDestino) {
        window.agregarFila();
        filaDestino = tbody.lastElementChild;
    }

    const cantInput = filaDestino.querySelector(".canti");
    const npInput = filaDestino.querySelector(".num-parte");
    if (cantInput) cantInput.value = cantidad;
    if (npInput) {
        npInput.value = serie.toUpperCase();
        window.verificarPieza(npInput);
    }
    window.calcularTotales();
    filaDestino.classList.add("row-flash");
    setTimeout(() => filaDestino.classList.remove("row-flash"), 700);
};

async function abrirModalPegarLista() {
    const { value: texto } = await Swal.fire({
        title: "📋 Pegar Lista de Refacciones",
        html: `<p style="font-size:13px; color:#64748b; margin-top:0;">Pega varios números de parte (uno por línea). Opcionalmente incluye la cantidad al inicio o final (ej. <code>2 26300-35505</code> o <code>26300-35505 x3</code>).</p>`,
        input: "textarea",
        inputPlaceholder: "26300-35505\n2 28113-D3300\n97133-F2000 x2",
        inputAttributes: { rows: 7, style: "font-family:monospace; font-size:13px;" },
        showCancelButton: true,
        confirmButtonText: "⚡ Agregar Todas",
        cancelButtonText: "Cancelar"
    });

    if (!texto || !texto.trim()) return;

    const lineas = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let agregadas = 0;

    lineas.forEach((linea) => {
        let cantidad = 1;
        let parte = linea;

        // Formato: "2 26300-35505" o "2x 26300-35505"
        let match = linea.match(/^(\d+)\s*[xX*,\t ]\s*(.+)$/);
        if (match) {
            cantidad = Math.max(1, parseInt(match[1], 10) || 1);
            parte = match[2].trim();
        } else {
            // Formato: "26300-35505 x2" o "26300-35505, 2"
            match = linea.match(/^(.+?)\s*(?:[xX*,]|\t)\s*(\d+)$/);
            if (match) {
                parte = match[1].trim();
                cantidad = Math.max(1, parseInt(match[2], 10) || 1);
            }
        }

        if (cleanPartNumber(parte)) {
            window.insertarPiezaRapida(parte, cantidad);
            agregadas++;
        }
    });

    if (agregadas > 0) {
        Swal.fire({ toast: true, position: "top-end", icon: "success", title: `${agregadas} refacciones cargadas`, showConfirmButton: false, timer: 2200 });
    }
}

// =========================================================================
// EVENTOS GLOBALES DE COTIZACIÓN Y ATAJOS DE TECLADO
// =========================================================================
document.addEventListener("input", async (e) => {
    if (!e.target) return;

    if (e.target.id === "vin") {
        const inputElement = e.target;

        if (!window.inventarioAlDia && !window.modoPrueba) {
            Swal.fire({
                icon: "error",
                title: "🔒 Sistema Bloqueado",
                html: `Sube el inventario de hoy.<br><br>Última vez que se subió: <b>${escapeHTML(window.fechaUltimoInventario || "Nunca")}</b>`
            });
            inputElement.value = "";
            return;
        }

        // Limpia espacios, guiones o basura al pegar un VIN
        const vinLimpio = inputElement.value.replace(/[^A-Z0-9]/ig, "").toUpperCase().slice(0, 17);
        inputElement.value = vinLimpio;
        const longitud = vinLimpio.length;
        const counter = document.getElementById("vin-counter");
        if (counter) counter.innerText = `${longitud}/17`;

        if (longitud === 17) {
            inputElement.style.borderColor = "#008A4B";
            if (counter) counter.style.color = "#008A4B";
            window.desbloquearSistema();

            // 1. Inferencia inteligente inmediata desde relaciones del VIN (Año + Modelo/Versión)
            const inferido = inferirVehiculoDesdeVin(vinLimpio);
            const modInput = document.getElementById("modelo");
            const anioInput = document.getElementById("anio-vehiculo");

            if (anioInput && inferido.anio) {
                anioInput.value = inferido.anio;
            }
            if (modInput && inferido.modelo && !modInput.value.trim()) {
                modInput.value = inferido.modelo;
                sincronizarModeloActivoCotizador(inferido.modelo);
            }

            if (inferido.origen === "aprendido_exacto") {
                pintarSmartBadgeVin(`🧠 VIN reconocido (${inferido.modelo} ${inferido.anio})`, "exacto");
            } else if (inferido.origen === "aprendido_plataforma") {
                pintarSmartBadgeVin(`🧠 Plataforma VIN (${inferido.modelo} ${inferido.anio})`, "plataforma");
            } else if (inferido.origen === "wmi_hyundai") {
                pintarSmartBadgeVin(`⚡ Auto VIN (${inferido.modelo} ${inferido.anio})`, "wmi");
            } else if (inferido.anio) {
                pintarSmartBadgeVin(`📅 Año ${inferido.anio} por VIN`, "anio");
            } else {
                pintarSmartBadgeVin("");
            }

            // 2. Verificar historial exacto de ese VIN en Firestore (prioridad si ya se cotizó antes)
            await window.verificarHistorialVIN(vinLimpio);
            renderPanelPiezasComunes(modInput?.value || "", anioInput?.value || "");

            // Enfocar buscador rápido si el modelo ya quedó lleno
            const quickInput = document.getElementById("quick-search-pieza");
            if (modInput && modInput.value.trim() && quickInput) {
                quickInput.focus();
            } else if (modInput) {
                modInput.focus();
            }
        } else {
            inputElement.style.borderColor = "var(--hyundai-blue)";
            if (counter) counter.style.color = "#888";
            const histBadge = document.getElementById("vin-historial-badge");
            if (histBadge) {
                histBadge.style.display = "none";
                histBadge.innerHTML = "";
            }
            pintarSmartBadgeVin("");
            renderPanelPiezasComunes("", "");
            window.bloquearSistema();
        }
        return;
    }

    if (e.target.id === "modelo" || e.target.id === "anio-vehiculo") {
        const val = obtenerModeloActualInput();
        pintarPillCarpetaModelo(val);
        renderPanelPiezasComunes(val, obtenerAnioActualInput());
        if (e.target.id === "modelo") {
            if (modeloSyncTimer) clearTimeout(modeloSyncTimer);
            modeloSyncTimer = setTimeout(() => {
                sincronizarModeloActivoCotizador(val);
            }, 350);
        }
        return;
    }

    if (e.target.id === "quick-search-pieza") {
        const val = e.target.value;
        if (val.trim().length < 2) {
            cerrarQuickDropdown();
            return;
        }
        quickResults = buscarEnInventarioRapido(val);
        quickActiveIndex = quickResults.length > 0 ? 0 : -1;
        renderQuickDropdown();
    }
});

document.addEventListener("keydown", (e) => {
    const secNueva = document.getElementById("sec-nueva");
    const enVistaNueva = secNueva && secNueva.style.display === "block";
    if (!enVistaNueva) return;

    // Atajos rápidos en Generar Cotización
    if (window.sistemaDesbloqueado) {
        if (e.key === "F2") {
            e.preventDefault();
            const qs = document.getElementById("quick-search-pieza");
            if (qs) { qs.focus(); qs.select(); }
            return;
        }
        if (e.key === "F4") {
            e.preventDefault();
            window.agregarFila(true);
            return;
        }
        if (e.ctrlKey && e.key === "Enter") {
            e.preventDefault();
            document.getElementById("btn-generar-pdf")?.click();
            return;
        }
    }

    // Navegación del dropdown de búsqueda rápida
    if (e.target && e.target.id === "quick-search-pieza") {
        if (e.key === "ArrowDown" && quickResults.length > 0) {
            e.preventDefault();
            quickActiveIndex = (quickActiveIndex + 1) % quickResults.length;
            renderQuickDropdown();
            return;
        }
        if (e.key === "ArrowUp" && quickResults.length > 0) {
            e.preventDefault();
            quickActiveIndex = (quickActiveIndex - 1 + quickResults.length) % quickResults.length;
            renderQuickDropdown();
            return;
        }
        if (e.key === "Escape") {
            cerrarQuickDropdown();
            return;
        }
        if (e.key === "Enter") {
            e.preventDefault();
            const val = e.target.value.trim();
            if (quickActiveIndex >= 0 && quickResults[quickActiveIndex]) {
                window.insertarPiezaRapida(quickResults[quickActiveIndex].serie, 1);
                e.target.value = "";
                cerrarQuickDropdown();
            } else if (val) {
                // Si escribió un número de parte exacto aunque no esté en inventario, lo inserta igual
                window.insertarPiezaRapida(val, 1);
                e.target.value = "";
                cerrarQuickDropdown();
            }
            return;
        }
    }

    // Enter dentro de filas de la tabla → salta a siguiente fila o crea nueva automáticamente
    if (e.key === "Enter" && e.target && e.target.closest("#tabla-refacciones")) {
        if (e.target.classList.contains("num-parte") || e.target.classList.contains("precio") || e.target.classList.contains("canti")) {
            e.preventDefault();
            const tr = e.target.closest("tr");
            const nextTr = tr?.nextElementSibling;
            if (nextTr) {
                nextTr.querySelector(".num-parte")?.focus();
            } else {
                window.agregarFila(true);
            }
        }
    }
});

document.addEventListener("click", async (e) => {
    const btnAplicarCloud = e.target.closest(".btn-aplicar-precio-cloud");
    if (btnAplicarCloud) {
        const tr = btnAplicarCloud.closest("tr");
        const precioCloud = parseFloat(btnAplicarCloud.dataset.precioCloud);
        const precioInput = tr?.querySelector(".precio");
        if (precioInput && Number.isFinite(precioCloud)) {
            precioInput.value = precioCloud.toFixed(2);
            window.calcularTotales();
            tr.classList.add("row-flash");
            setTimeout(() => tr.classList.remove("row-flash"), 700);
        }
        return;
    }

    const qsItem = e.target.closest(".quick-search-item");
    if (qsItem) {
        const idx = parseInt(qsItem.dataset.qsIdx, 10);
        if (!Number.isNaN(idx) && quickResults[idx]) {
            window.insertarPiezaRapida(quickResults[idx].serie, 1);
            const qsInput = document.getElementById("quick-search-pieza");
            if (qsInput) {
                qsInput.value = "";
                qsInput.focus();
            }
            cerrarQuickDropdown();
        }
        return;
    }

    if (!e.target.closest(".quick-search-wrap")) {
        cerrarQuickDropdown();
    }

    if (e.target.closest("#btn-pegar-lista")) {
        await abrirModalPegarLista();
        return;
    }

    const btnPdf = e.target.closest("#btn-generar-pdf");
    if (btnPdf) {
        const exito = await window.procesarCotizacion(true);
        if (exito) {
            setTimeout(() => window.limpiarFormularioCotizacion(), 1200);
        }
        return;
    }

    const btnNueva = e.target.closest("#btn-nueva-cotizacion");
    if (btnNueva) {
        if (!window.cotizacionGuardadaEnNube && window.sistemaDesbloqueado) {
            await window.procesarCotizacion(false);
        }
        window.limpiarFormularioCotizacion();
    }
});

window.desbloquearSistema = function () {
    window.sistemaDesbloqueado = true;
    const candado = document.getElementById("candado-status");
    if (candado) {
        candado.innerHTML = "<i class='bx bx-lock-open-alt'></i> Sistema Desbloqueado";
        candado.style.color = "#008A4B";
    }
    document.querySelectorAll(".disabled-until-vin").forEach(el => el.classList.add("unlocked"));
    document.querySelectorAll(".unlocked input, .unlocked select, .unlocked button").forEach(el => {
        el.disabled = false;
    });
};

window.bloquearSistema = function () {
    window.sistemaDesbloqueado = false;
    const candado = document.getElementById("candado-status");
    if (candado) {
        candado.innerHTML = "<i class='bx bx-lock-alt'></i> Candado VIN Activo";
        candado.style.color = "var(--text-muted)";
    }
    document.querySelectorAll(".disabled-until-vin").forEach(el => el.classList.remove("unlocked"));
    document.querySelectorAll(".disabled-until-vin input, .disabled-until-vin select, .disabled-until-vin button").forEach(el => {
        el.disabled = true;
    });
};

window.verificarHistorialVIN = async function (vin) {
    try {
        const q = query(collection(db, "cotizaciones"), where("vin", "==", vin));
        const qs = await getDocs(q);
        const histBadge = document.getElementById("vin-historial-badge");

        if (!qs.empty) {
            let ultimoModelo = "";
            let ultimoAnio = "";
            qs.forEach((docSnap) => {
                const d = docSnap.data();
                if (d.modelo) ultimoModelo = d.modelo;
                if (d.anio) ultimoAnio = d.anio;
            });
            const modInput = document.getElementById("modelo");
            const anioInput = document.getElementById("anio-vehiculo");
            if (ultimoModelo && modInput) {
                modInput.value = ultimoModelo;
                sincronizarModeloActivoCotizador(ultimoModelo);
            }
            if (ultimoAnio && anioInput && !anioInput.value.trim()) {
                anioInput.value = ultimoAnio;
            }
            if (histBadge) {
                const count = qs.size;
                histBadge.style.display = "inline-flex";
                histBadge.innerHTML = `<button type="button" class="vin-history-pill" onclick="window.buscarVinEnBuscador('${escapeHTML(vin)}')">📜 ${count} ${count === 1 ? "cotización previa" : "cotizaciones previas"} · Ver</button>`;
            }
        } else if (histBadge) {
            histBadge.style.display = "none";
            histBadge.innerHTML = "";
        }
    } catch (e) {
        console.error("Error consultando historial VIN:", e);
    }
};

window.verificarPieza = function (inputElement, mantenerPrecio = false) {
    const tr = inputElement.closest("tr");
    if (!tr) return;

    const numLimpio = cleanPartNumber(inputElement.value);

    let container = tr.querySelector(".alertas-pieza");
    if (!container) {
        container = document.createElement("div");
        container.className = "alertas-pieza";
        inputElement.parentNode.appendChild(container);
    }

    const descInput = tr.querySelector(".descripcion");
    const ubiInput = tr.querySelector(".ubi-pieza");
    const tdDisp = tr.querySelector(".td-disp");
    const precioInput = tr.querySelector(".precio");

    if (!numLimpio) {
        container.innerHTML = "";
        descInput.value = "";
        ubiInput.value = "";
        tr.dataset.lastCleanSerie = "";
        tdDisp.innerHTML = `<input type="text" class="disp-pieza" readonly placeholder="-" style="text-align:center; background:#f4f4f4; width:100%; border:none;">`;
        actualizarResumenPartidas();
        return;
    }

    const cambioDePieza = tr.dataset.lastCleanSerie !== numLimpio;
    tr.dataset.lastCleanSerie = numLimpio;

    let alertasHTML = "";
    let encontrada = false;
    let ubicacionFisica = "";

    if (window.ubicacionesAlmacen && window.ubicacionesAlmacen[numLimpio]) {
        ubicacionFisica = window.ubicacionesAlmacen[numLimpio].ubicacionStr || window.ubicacionesAlmacen[numLimpio].ubicacion;
    }
    ubiInput.value = ubicacionFisica || "N/A";

    const inv = buscarPiezaO1(numLimpio);
    const dispInfo = inv && typeof window.obtenerDisponibleReal === "function"
        ? window.obtenerDisponibleReal(inv)
        : { disponibleBase: inv ? (Number(inv.disponible) || 0) : 0, consumidoHoy: 0, disponibleReal: inv ? (Number(inv.disponible) || 0) : 0 };
    const modeloActual = obtenerModeloActualInput();
    const catCloud = buscarEnCatalogoCotizadas(numLimpio, modeloActual);
    const cantCotizada = Math.max(1, parseFloat(tr.querySelector(".canti")?.value) || 1);
    const evalStock = obtenerEvaluacionStockPromedio(numLimpio, dispInfo.disponibleReal, cantCotizada);

    const btnFavRow = tr.querySelector(".btn-fav-row");
    if (btnFavRow) {
        const esFav = esPiezaFavoritaModelo(modeloActual, inputElement.value);
        btnFavRow.classList.toggle("activa", esFav);
        btnFavRow.textContent = esFav ? "★" : "☆";
        btnFavRow.title = esFav ? "Quitar de piezas comunes del modelo" : "Fijar como pieza común para este modelo/año";
    }

    if (inv) {
        encontrada = true;
        const descInvValida = inv.descripcion && inv.descripcion !== "SIN DESCRIPCIÓN";
        if (!mantenerPrecio || !descInput.value.trim()) {
            descInput.value = descInvValida ? inv.descripcion : (catCloud?.descripcion || inv.descripcion || "");
        }

        if (dispInfo.disponibleReal > 0) {
            if (!mantenerPrecio && (cambioDePieza || precioInput.value === "" || parseFloat(precioInput.value) === 0)) {
                precioInput.value = Number(inv.precio || 0).toFixed(2);
            }
            const estiloDisp = evalStock?.requierePedir
                ? "text-align:center; background:#fff7ed; color:#b45309; font-weight:bold; width:100%; border:1px solid #d97706; padding:4px;"
                : "text-align:center; background:#e6ffe6; color:#008A4B; font-weight:bold; width:100%; border:1px solid #008A4B; padding:4px;";
            tdDisp.innerHTML = `<input type="text" class="disp-pieza" value="${escapeHTML(dispInfo.disponibleReal)}" readonly style="${estiloDisp}">`;
            alertasHTML += `<div style="color:${evalStock?.requierePedir ? "#b45309" : "#008A4B"}; font-size:11px; font-weight:bold;">${evalStock?.requierePedir ? "⚠️" : "✅"} ALMACÉN: ${escapeHTML(dispInfo.disponibleReal)} pz</div>`;
            if (dispInfo.consumidoHoy > 0) {
                alertasHTML += `<div class="alerta-consumo-asesor">⚡ −${dispInfo.consumidoHoy} pz descontada(s) hoy por adicional de asesor (base: ${dispInfo.disponibleBase})</div>`;
            }
        } else {
            const precioInv = Number(inv.precio) || 0;
            const precioCloud = Number(catCloud?.precio) || 0;
            if (!mantenerPrecio && (cambioDePieza || precioInput.value === "" || parseFloat(precioInput.value) === 0)) {
                precioInput.value = (precioInv > 0 ? precioInv : precioCloud).toFixed(2);
            }
            tdDisp.innerHTML = `<select class="disp-pieza" style="text-align:center; background:#ffe6e6; color:#E63312; font-weight:bold; width:100%; border:1px solid #E63312; padding:4px;">
                <option value="0">0</option><option value="BO">BO</option><option value="PDC">PDC</option>
            </select>`;
            alertasHTML += `<div style="color:#888; font-size:11px; font-weight:bold;">❌ Agotado (BO/PDC)</div>`;
            if (dispInfo.consumidoHoy > 0) {
                alertasHTML += `<div class="alerta-consumo-asesor">⚡ Sin stock hoy: −${dispInfo.consumidoHoy} pz vendida(s) como adicional por asesor</div>`;
            }

            if (catCloud && precioCloud > 0) {
                const modTag = escapeHTML(catCloud.modeloLabel || "GENERAL");
                if (precioInv <= 0) {
                    alertasHTML += `<div class="alerta-cloud-hit">☁️ ${modTag} (${escapeHTML(catCloud.fecha || "previo")}): $${precioCloud.toFixed(2)}</div>`;
                } else if (Math.abs(precioCloud - precioInv) >= 0.01) {
                    alertasHTML += `<div class="alerta-cloud-ref">☁️ ${modTag} (${escapeHTML(catCloud.fecha || "previo")}): <b>$${precioCloud.toFixed(2)}</b> <button type="button" class="btn-aplicar-precio-cloud" data-precio-cloud="${precioCloud.toFixed(2)}">Usar</button></div>`;
                }
            }
        }
    }

    if (!encontrada) {
        if (catCloud) {
            if (!mantenerPrecio && (cambioDePieza || !descInput.value.trim())) {
                descInput.value = catCloud.descripcion || "";
            }
            if (!mantenerPrecio && (cambioDePieza || precioInput.value === "" || parseFloat(precioInput.value) === 0)) {
                precioInput.value = Number(catCloud.precio || 0).toFixed(2);
            }
            tdDisp.innerHTML = `<select class="disp-pieza" style="text-align:center; background:#fbeae8; color:var(--color-error); font-weight:bold; width:100%; border:1px solid var(--color-error); padding:4px;">
                <option value="PDC">PDC</option><option value="BO">BO</option>
            </select>`;
            alertasHTML += `<div class="alerta-cloud-hit">☁️ ${escapeHTML(catCloud.modeloLabel || "GENERAL")} (${escapeHTML(catCloud.fecha || "previa")}) · Últ. $${Number(catCloud.precio || 0).toFixed(2)}</div>`;
        } else {
            if (!mantenerPrecio && cambioDePieza) {
                descInput.value = "";
                precioInput.value = "";
            }
            tdDisp.innerHTML = `<select class="disp-pieza" style="text-align:center; background:#fbeae8; color:var(--color-error); font-weight:bold; width:100%; border:1px solid var(--color-error); padding:4px;">
                <option value="PDC">PDC</option><option value="BO">BO</option>
            </select>`;
            const carpetaDestino = obtenerInfoCarpetaModelo(modeloActual).label;
            alertasHTML += `<div style="color:var(--color-alerta); font-size:11px; font-weight:bold;">ℹ️ No registrada (se guardará en 📁 ${escapeHTML(carpetaDestino)}).</div>`;
        }
    }

    if (evalStock && evalStock.requierePedir) {
        const promFmt = evalStock.avg.toFixed(1).replace(/\.0$/, "");
        if (evalStock.debajoAhora) {
            alertasHTML += `<div class="alerta-stock-bajo urgente">📦 <b>Pedir pieza</b> · Exist: ${escapeHTML(evalStock.exist)} · Prom. 6M: ${escapeHTML(promFmt)}/mes · Meta: ${escapeHTML(evalStock.umbral)} · <b>Sugerido: ${escapeHTML(evalStock.sugeridoPedir)} pz</b></div>`;
        } else {
            alertasHTML += `<div class="alerta-stock-bajo aviso">📦 <b>Pedir al surtir</b> · Quedarían ${escapeHTML(evalStock.restante)} pz (Prom. 6M: ${escapeHTML(promFmt)}/mes · Meta: ${escapeHTML(evalStock.umbral)}) · <b>Sugerido: ${escapeHTML(evalStock.sugeridoPedir)} pz</b></div>`;
        }
    }

    const sob = window.sobrantesMap?.get(numLimpio);
    if (sob) {
        alertasHTML += `<div style="color:var(--color-error); font-size:10px; font-weight:800;">🚨 SOBRANTE (${escapeHTML(sob.cantidad)} pz)</div>`;
    }
    const obs = window.obsoletosMap?.get(numLimpio);
    if (obs) {
        alertasHTML += `<div style="color:var(--color-alerta); font-size:10px; font-weight:800;">⚠️ OBSOLETO (${escapeHTML(obs.clasificacion)})</div>`;
    }

    container.innerHTML = alertasHTML;
    actualizarResumenPartidas();
};

function actualizarResumenPartidas() {
    const el = document.getElementById("cot-resumen-partidas");
    if (!el) return;
    let total = 0;
    let enStock = 0;
    let agotadas = 0;
    let porPedir = 0;

    document.querySelectorAll("#tabla-refacciones tbody tr").forEach((tr) => {
        const np = (tr.querySelector(".num-parte")?.value || "").trim();
        const desc = (tr.querySelector(".descripcion")?.value || "").trim();
        if (!np && !desc) return;
        total++;
        const dispVal = parseInt(tr.querySelector(".disp-pieza")?.value, 10);
        if (!Number.isNaN(dispVal) && dispVal > 0) enStock++;
        else agotadas++;
        if (tr.querySelector(".alerta-stock-bajo")) porPedir++;
    });

    const extraPedir = porPedir > 0
        ? ` · <span style="color:#c2410c; font-weight:700;">📦 ${porPedir} bajo promedio</span>`
        : "";

    el.innerHTML = total === 0
        ? "0 partidas"
        : `<b>${total}</b> ${total === 1 ? "partida" : "partidas"} · <span style="color:var(--success);">${enStock} en stock</span> · <span style="color:var(--danger);">${agotadas} BO/PDC</span>${extraPedir}`;
}

window.agregarFila = function (enfocarNuevo = false) {
    const tbody = document.querySelector("#tabla-refacciones tbody");
    if (!tbody) return;
    const disabledAttr = window.sistemaDesbloqueado ? "" : "disabled";
    const tr = document.createElement("tr");
    tr.innerHTML = `
        <td style="vertical-align: top;"><input type="number" class="canti" value="1" min="1" ${disabledAttr} oninput="window.actualizarCantidadCotizacion(this)"></td>
        <td style="vertical-align: top;"><input type="text" class="num-parte" placeholder="NÚMERO" ${disabledAttr} oninput="this.value = this.value.toUpperCase(); window.verificarPieza(this); window.calcularTotales();"></td>
        <td style="vertical-align: top;"><input type="text" class="descripcion" placeholder="ESCRIBE Y 'TAB' PARA BUSCAR..." ${disabledAttr} style="text-transform: uppercase;"></td>
        <td style="vertical-align: top;"><input type="text" class="ubi-pieza" readonly placeholder="-" style="text-align:center; background:#f9f9f9; font-weight:bold; border:none; width:100%;"></td>
        <td class="td-disp" style="vertical-align: top;"><input type="text" class="disp-pieza" readonly placeholder="-" style="text-align:center; background:#f4f4f4; width:100%; border:none;"></td>
        <td style="vertical-align: top;"><input type="number" class="precio" min="0" step="0.01" placeholder="0.00" ${disabledAttr} oninput="window.calcularTotales()" style="text-align: right;"></td>
        <td class="importe-lbl" style="text-align: right; font-weight:bold; vertical-align: middle;">$0.00</td>
        <td style="text-align: center; vertical-align: top;">
            <div style="display:inline-flex; gap:3px; align-items:center; justify-content:center; flex-wrap:wrap;">
                <button type="button" class="btn-fav-row" title="Fijar como pieza común para este modelo/año" ${disabledAttr} onclick="window.fijarFilaComoComun(this)">☆</button>
                <button type="button" class="btn-pildora" title="Localizar en Mapa" ${disabledAttr} style="padding:4px 7px; font-size:12px;" onclick="window.localizarPiezaCotizador(this)">📍</button>
                <button type="button" class="btn-danger" ${disabledAttr} style="padding:4px 8px;" onclick="window.eliminarFilaCotizacion(this)">X</button>
            </div>
        </td>
    `;
    const descInput = tr.querySelector(".descripcion");
    descInput.addEventListener("keydown", function (e) {
        if (e.key === "Tab" && this.value.trim() !== "") {
            e.preventDefault();
            window.abrirBuscadorPiezas(this.value.trim().toUpperCase(), tr);
        }
    });
    tbody.appendChild(tr);

    if (enfocarNuevo && window.sistemaDesbloqueado) {
        tr.querySelector(".num-parte")?.focus();
    }
};

window.actualizarCantidadCotizacion = function (cantiInput) {
    const tr = cantiInput?.closest("tr");
    const npInput = tr?.querySelector(".num-parte");
    if (npInput && npInput.value.trim()) {
        window.verificarPieza(npInput, true);
    }
    window.calcularTotales();
};

window.eliminarFilaCotizacion = function (btn) {
    const tbody = document.querySelector("#tabla-refacciones tbody");
    btn.closest("tr")?.remove();
    if (tbody && tbody.children.length === 0) {
        window.agregarFila(true);
    }
    window.calcularTotales();
};

window.fijarFilaComoComun = async function (btn) {
    const tr = btn?.closest("tr");
    if (!tr) return;
    const serie = (tr.querySelector(".num-parte")?.value || "").trim().toUpperCase();
    const desc = (tr.querySelector(".descripcion")?.value || "").trim().toUpperCase();
    if (!serie) {
        Swal.fire({ toast: true, position: "top-end", icon: "warning", title: "Escribe primero un número de parte.", showConfirmButton: false, timer: 1800 });
        return;
    }
    const esFav = await alternarFavoritoPiezaComun({
        modeloRaw: obtenerModeloActualInput(),
        anioRaw: obtenerAnioActualInput(),
        serie,
        descripcion: desc
    });
    btn.classList.toggle("activa", Boolean(esFav));
    btn.textContent = esFav ? "★" : "☆";
};

window.localizarPiezaCotizador = function (btn) {
    const tr = btn.closest("tr");
    const numRaw = tr.querySelector(".num-parte").value;
    const numLimpio = cleanPartNumber(numRaw);

    const info = window.ubicacionesAlmacen ? window.ubicacionesAlmacen[numLimpio] : null;
    const claveParaMapear = info ? (info.anaquelKey || info.ubicacion) : null;
    const nombreMostrar = info ? (info.ubicacionStr || info.ubicacion) : null;

    if (!claveParaMapear) {
        Swal.fire("Atención", "Esta pieza no tiene ubicación asignada.", "warning");
        return;
    }

    document.getElementById("mapa-pieza-info").innerText = `Pieza: ${numRaw} | Ubicación: ${nombreMostrar}`;
    if (window.resaltarAnaquelEnMapa) {
        const exito = window.resaltarAnaquelEnMapa(claveParaMapear, "modal-");
        if (exito) document.getElementById("modal-mapa").style.display = "flex";
        else Swal.fire("Info", "El área no es mapeable en el plano.", "info");
    }
};

window.abrirBuscadorPiezas = function (texto, trActual) {
    const termino = texto.toUpperCase();
    const cleanTerm = cleanPartNumber(termino);
    const modeloRaw = obtenerModeloActualInput();
    const carpetaActiva = modeloRaw ? normalizarModeloCarpeta(modeloRaw) : "";
    const resultados = [];
    const seen = new Set();

    const agregarCoincidencias = (lista, esCatalogoNube) => {
        if (!lista) return;
        for (const p of lista) {
            const cleanS = p.cleanSerie || cleanPartNumber(p.serie);
            if (cleanS && seen.has(cleanS)) continue;
            const key = p.searchKey || `${p.serie} ${p.descripcion}`.toUpperCase();
            if (key.includes(termino) || (cleanTerm && cleanS && cleanS.includes(cleanTerm))) {
                if (cleanS) seen.add(cleanS);
                resultados.push(esCatalogoNube ? { ...p, disponible: 0, _fromCloudCatalog: true } : p);
                if (resultados.length >= 50) break;
            }
        }
    };

    agregarCoincidencias(window.piezasInventario, false);
    if (resultados.length < 50 && carpetaActiva && window.catalogoPorModeloMap?.has(carpetaActiva)) {
        agregarCoincidencias(window.catalogoPorModeloMap.get(carpetaActiva).values(), true);
    }
    if (resultados.length < 50) {
        agregarCoincidencias(window.piezasCotizadasSinStock, true);
    }

    if (resultados.length === 0) {
        Swal.fire({ toast: true, position: "top-end", icon: "info", title: "Sin coincidencias en inventario ni catálogo nube", showConfirmButton: false, timer: 2000 });
        return;
    }

    const tbody = document.getElementById("modal-resultados-body");
    tbody.innerHTML = "";
    resultados.forEach(p => {
        const row = document.createElement("tr");
        row.style.cursor = "pointer";
        const dispReal = !p._fromCloudCatalog && typeof window.obtenerDisponibleReal === "function"
            ? window.obtenerDisponibleReal(p).disponibleReal
            : Number(p.disponible || 0);
        const dispCell = p._fromCloudCatalog
            ? `<td style="color:var(--color-info); font-weight:bold; font-size:11px;">🚗 ${escapeHTML(p.modeloLabel || "GENERAL")}${p.fecha ? `<br><small>${escapeHTML(p.fecha)}</small>` : ""}</td>`
            : `<td style="color:${dispReal > 0 ? "green" : "red"}; font-weight:bold;">${escapeHTML(dispReal)}</td>`;
        row.innerHTML = `
            <td style="font-weight:bold;">${escapeHTML(p.serie)}</td>
            <td>${escapeHTML(p.descripcion || "SIN DESCRIPCIÓN")}</td>
            <td>$${Number(p.precio || 0).toFixed(2)}</td>
            ${dispCell}
        `;
        row.onclick = () => {
            const numInput = trActual.querySelector(".num-parte");
            numInput.value = p.serie;
            window.verificarPieza(numInput);
            window.calcularTotales();
            document.getElementById("modal-buscador").style.display = "none";
        };
        tbody.appendChild(row);
    });
    document.getElementById("modal-buscador").style.display = "flex";
};

window.calcularTotales = function () {
    let subtotal = 0;
    window.cotizacionGuardadaEnNube = false;

    document.querySelectorAll("#tabla-refacciones tbody tr").forEach(fila => {
        const canti = Math.max(0, parseFloat(fila.querySelector(".canti")?.value) || 0);
        const precio = Math.max(0, parseFloat(fila.querySelector(".precio")?.value) || 0);
        const importe = canti * precio;
        const importeEl = fila.querySelector(".importe-lbl");
        if (importeEl) importeEl.innerText = "$" + importe.toFixed(2);
        subtotal += importe;
    });

    const iva = subtotal * 0.16;
    const total = subtotal + iva;

    const lblSub = document.getElementById("lbl-subtotal");
    const lblIva = document.getElementById("lbl-iva");
    const lblTot = document.getElementById("lbl-total");

    if (lblSub) {
        lblSub.dataset.raw = subtotal.toFixed(2);
        lblSub.innerText = "$" + subtotal.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    if (lblIva) {
        lblIva.dataset.raw = iva.toFixed(2);
        lblIva.innerText = "$" + iva.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    if (lblTot) {
        lblTot.dataset.raw = total.toFixed(2);
        lblTot.innerText = "$" + total.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    actualizarResumenPartidas();
};

window.procesarCotizacion = async function (generarPDF = false) {
    window.calcularTotales();

    const folio = document.getElementById("folio-txt")?.innerText || "";
    const fecha = document.getElementById("fecha")?.value || getTodayDDMMYYYY();
    const vin = document.getElementById("vin")?.value || "";
    const modelo = document.getElementById("modelo")?.value || "";
    const anio = obtenerAnioActualInput();
    const tipo = document.getElementById("tipo-cotizacion")?.value || "MOSTRADOR";

    const refaccionesParaPDF = [];
    const refaccionesParaDB = [];

    document.querySelectorAll("#tabla-refacciones tbody tr").forEach(fila => {
        const c = parseFloat(fila.querySelector(".canti")?.value) || 0;
        const np = (fila.querySelector(".num-parte")?.value || "").trim();
        const desc = (fila.querySelector(".descripcion")?.value || "").trim();
        const dispRaw = fila.querySelector(".disp-pieza")?.value || "0";
        const p = parseFloat(fila.querySelector(".precio")?.value) || 0;

        if (np || desc) {
            const cantDisp = parseInt(dispRaw, 10);
            const dispTexto = (!Number.isNaN(cantDisp) && cantDisp > 0) ? "SÍ" : "NO";
            const importe = c * p;

            refaccionesParaPDF.push([String(c), np, desc, dispTexto, `$${p.toFixed(2)}`, `$${importe.toFixed(2)}`]);
            refaccionesParaDB.push({
                cantidad: c,
                numeroParte: np,
                descripcion: desc,
                disponibilidad: dispRaw,
                precioUnitario: p,
                importe: importe
            });
        }
    });

    if (refaccionesParaDB.length === 0) {
        if (generarPDF) {
            Swal.fire("Atención", "Agrega al menos una refacción antes de generar el PDF.", "warning");
        }
        return false;
    }

    const subtotal = parseFloat(document.getElementById("lbl-subtotal")?.dataset.raw) || 0;
    const iva = parseFloat(document.getElementById("lbl-iva")?.dataset.raw) || 0;
    const total = parseFloat(document.getElementById("lbl-total")?.dataset.raw) || 0;

    let resCatalogo = { guardadas: 0, escrituras: 0 };

    if (!window.modoPrueba) {
        Swal.fire({ title: "Guardando en la Nube...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        try {
            await addDoc(collection(db, "cotizaciones"), {
                folio,
                fecha,
                vin,
                modelo,
                anio,
                tipoCotizacion: tipo,
                refacciones: refaccionesParaDB,
                totales: { subtotal, iva, total },
                timestamp: serverTimestamp()
            });
        } catch (e) {
            console.error("Error guardando cotización:", e);
            Swal.fire("Error", "No se pudo guardar en la nube.", "error");
            return false;
        }

        // Aprendizaje automático VIN → Modelo/Año + ranking de piezas frecuentes (no bloquean el PDF)
        aprenderRelacionVinModelo(vin, modelo, anio).catch(() => {});
        registrarUsoPiezasCotizadas(modelo, anio, refaccionesParaDB).catch(() => {});

        // Guardar/actualizar en lote las piezas sin existencia en la carpeta del modelo (no bloquea el PDF)
        try {
            resCatalogo = await registrarPiezasSinExistencia(refaccionesParaDB, fecha, modelo);
        } catch (errCat) {
            console.error("Error guardando piezas sin existencia en catálogo:", errCat);
        }
    }

    window.cotizacionGuardadaEnNube = true;

    if (generarPDF) {
        const { jsPDF } = window.jspdf;
        const docPdf = new jsPDF();

        docPdf.setFillColor(0, 44, 95);
        docPdf.rect(0, 0, 210, 26, "F");
        docPdf.setTextColor(255, 255, 255);
        docPdf.setFont("helvetica", "bold");
        docPdf.setFontSize(18);
        docPdf.text("COTIZACIÓN DE REFACCIONES", 14, 17);

        docPdf.setTextColor(45, 55, 72);
        docPdf.setFontSize(10);
        docPdf.setFont("helvetica", "normal");
        docPdf.text(`Folio: ${folio}`, 14, 38);
        docPdf.text(`Fecha: ${fecha}`, 14, 44);
        docPdf.text(`VIN: ${vin}`, 14, 50);
        const vehiculoPdf = anio && !modelo.includes(anio) ? `${modelo.toUpperCase()} ${anio}` : modelo.toUpperCase();
        docPdf.text(`Vehículo: ${vehiculoPdf}`, 14, 56);
        docPdf.text(`Tipo: ${tipo}`, 145, 38);

        docPdf.autoTable({
            startY: 64,
            head: [["CANT.", "NO. PARTE", "DESCRIPCIÓN", "DISP.", "P. UNITARIO", "IMPORTE"]],
            body: refaccionesParaPDF,
            theme: "grid",
            headStyles: { fillColor: [0, 44, 95], textColor: 255, fontStyle: "bold", fontSize: 8 },
            styles: { fontSize: 8, textColor: [45, 55, 72] },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            columnStyles: {
                0: { cellWidth: 15, halign: "center" },
                1: { cellWidth: 35 },
                2: { cellWidth: "auto" },
                3: { cellWidth: 15, halign: "center" },
                4: { cellWidth: 25, halign: "right" },
                5: { cellWidth: 25, halign: "right" }
            }
        });

        let finalY = docPdf.lastAutoTable.finalY + 10;

        if (finalY > 225) {
            docPdf.addPage();
            finalY = 20;
        }

        docPdf.setFontSize(10);
        docPdf.setFont("helvetica", "normal");
        docPdf.setTextColor(71, 85, 105);
        docPdf.text(`Subtotal: ${document.getElementById("lbl-subtotal").innerText}`, 196, finalY, { align: "right" });
        finalY += 6;
        docPdf.text(`IVA (16%): ${document.getElementById("lbl-iva").innerText}`, 196, finalY, { align: "right" });
        finalY += 8;
        docPdf.setFontSize(12);
        docPdf.setFont("helvetica", "bold");
        docPdf.setTextColor(0, 44, 95);
        docPdf.text(`TOTAL: ${document.getElementById("lbl-total").innerText}`, 196, finalY, { align: "right" });

        finalY += 12;
        docPdf.setDrawColor(226, 232, 240);
        docPdf.setLineWidth(0.5);
        docPdf.line(14, finalY, 196, finalY);

        finalY += 8;
        docPdf.setFontSize(8);
        docPdf.setFont("helvetica", "bold");
        docPdf.setTextColor(113, 128, 150);
        docPdf.text("TÉRMINOS Y CONDICIONES IMPORTANTES:", 14, finalY);

        docPdf.setFont("helvetica", "normal");
        const terminos = [
            "1. No se aceptan cambios ni devoluciones una vez entregadas las refacciones.",
            "2. Las piezas eléctricas no tienen garantía.",
            "3. Precios expresados en Moneda Nacional (MXN) con I.V.A. incluido.",
            "4. Precios y existencias sujetos a cambio sin previo aviso. Vigencia de 5 días hábiles.",
            "5. La disponibilidad mostrada es de carácter informativo y está sujeta a venta previa.",
            "6. Tiempos de entrega en Backorder sujetos a logística del fabricante.",
            "7. Para todos los pedidos se requiere un anticipo del 100% del valor de la pieza.",
            "8. Una vez pagada la refacción o el anticipo, no se aceptan cancelaciones del pedido."
        ];

        finalY += 6;
        terminos.forEach(term => {
            const lineas = docPdf.splitTextToSize(term, 182);
            docPdf.text(lineas, 14, finalY);
            finalY += lineas.length * 4;
        });

        docPdf.save(`${folio}_${vin}${window.modoPrueba ? "_PRUEBA" : ""}.pdf`);
    }

    const notaCatalogo = resCatalogo.guardadas > 0
        ? `\n📁 ${resCatalogo.guardadas} ${resCatalogo.guardadas === 1 ? "pieza sin stock guardada" : "piezas sin stock guardadas"} en carpeta ${resCatalogo.modeloLabel || resCatalogo.modelo}.`
        : "";

    Swal.fire("¡Listo!", `${generarPDF ? "PDF generado." : "Cotización procesada."}${notaCatalogo}`, "success");
    return true;
};
