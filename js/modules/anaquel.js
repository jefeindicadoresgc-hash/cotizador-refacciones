import { db } from "../config/firebase.js";
import { doc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, cleanPartNumber, getTodayDDMMYYYY } from "../utils/formatters.js";

// Todas las zonas y anaqueles están habilitados para acomodo por nivel y sección
const CONFIG_ZONAS = {
    C1C2:     { niveles: 5, secciones: 14 },
    ACEITES1: { niveles: 4, secciones: 6 },
    ACEITES2: { niveles: 4, secciones: 6 },
    ADUANA:   { niveles: 4, secciones: 6 },
    BATERIAS: { niveles: 3, secciones: 6 },
    METAL:    { niveles: 4, secciones: 7 },
    FACIAS:   { niveles: 4, secciones: 7 },
    RACK:     { niveles: 3, secciones: 7 }
};

export function getConfigZona(anaquelKey) {
    return CONFIG_ZONAS[anaquelKey] || { niveles: 5, secciones: 7 };
}

window.getConfigZona = getConfigZona;
window.cambiosPendientesAnaquel = false;
let snapshotUbicacionesAnaquel = null;

window.cerrarModalAnaquel = async function () {
    const modal = document.getElementById("modal-ver-anaquel");
    if (!modal) return;
    if (window.cambiosPendientesAnaquel) {
        const res = await Swal.fire({
            title: "Movimientos sin guardar",
            text: "Tienes movimientos en el anaquel pendientes de sincronizar. ¿Deseas descartarlos?",
            icon: "warning",
            showCancelButton: true,
            confirmButtonText: "Sí, descartar",
            cancelButtonText: "Seguir editando"
        });
        if (!res.isConfirmed) return;
        if (snapshotUbicacionesAnaquel) {
            window.ubicacionesAlmacen = JSON.parse(snapshotUbicacionesAnaquel);
        }
        window.cambiosPendientesAnaquel = false;
    }
    modal.style.display = "none";
};

// =========================================================================
// FUNCIONES AUXILIARES Y AUDITORÍA ESTRICTA
// =========================================================================
window.obtenerPiezaEnCoordenada = function (anaquelKey, nivel, seccion) {
    if (!window.ubicacionesAlmacen) return null;
    for (const numParte in window.ubicacionesAlmacen) {
        const ubi = window.ubicacionesAlmacen[numParte];
        if (ubi && ubi.anaquelKey === anaquelKey && ubi.extra === `NIVEL ${nivel} - S${seccion}`) {
            return numParte;
        }
    }
    return null;
};

function buscarEnInventario(cleanSerie) {
    if (window.inventarioMap && window.inventarioMap.size > 0) {
        return window.inventarioMap.get(cleanSerie) || null;
    }
    if (Array.isArray(window.piezasInventario)) {
        return window.piezasInventario.find(inv => inv.cleanSerie === cleanSerie) || null;
    }
    return null;
}

// =========================================================================
// 1. MODO ASIGNAR (Todas las zonas habilitadas con niveles y secciones)
// =========================================================================
window.dibujarMicroGridAsignacion = function (anaquelKey) {
    const contenedor = document.getElementById("contenedor-micro-grid-asignar");
    const btnGuardar = document.getElementById("btn-guardar-coordenada");
    if (!contenedor || !btnGuardar) return;

    const { niveles, secciones } = getConfigZona(anaquelKey);
    const piezaActualLimpia = cleanPartNumber(window.piezaEnEdicion);

    let html = `<p style="font-size:12px; margin-bottom:10px; color:var(--texto-secundario); text-align:center;"><b>2. Selecciona el nivel y sección exactos (${niveles} niveles × ${secciones} secciones):</b></p>`;
    html += `<div class="rack-mini-frame">`;

    for (let nivel = niveles; nivel >= 1; nivel--) {
        html += `<div class="rack-mini-shelf">`;
        html += `<div class="rack-mini-row">`;

        for (let sec = secciones; sec >= 1; sec--) {
            const ocupante = window.obtenerPiezaEnCoordenada(anaquelKey, nivel, sec);
            const esPropia = ocupante && ocupante === piezaActualLimpia;
            let estiloCelda = "background: #fff; border: 1px solid #cfc7b2; color: #181818; cursor: pointer;";
            let subTexto = '<span style="font-size:9px; color:var(--color-ok); font-weight:700;">Libre</span>';

            if (esPropia) {
                estiloCelda = "background: #e8eefc; border: 2px solid var(--color-info); color: var(--color-info); cursor: pointer;";
                subTexto = '<span style="font-size:9px; font-weight:700;">Actual</span>';
            } else if (ocupante) {
                estiloCelda = "background: #fbeae8; border: 1px solid var(--color-error); color: var(--color-error); cursor: not-allowed;";
                subTexto = '<span style="font-size:9px;">Ocupado</span>';
            }

            html += `<div class="micro-sec" style="flex: 1; min-width: 46px; justify-content: center; ${estiloCelda}" onclick="window.verificarYSeleccionarSeccion('${escapeHTML(anaquelKey)}', ${nivel}, ${sec}, this)">
                        <span style="font-size:11px; font-weight:700;">S${sec}</span>
                        ${subTexto}
                     </div>`;
        }
        html += `<div class="rack-mini-lvl">N${nivel}</div>`;
        html += `</div><div class="rack-mini-beam"></div></div>`;
    }
    html += `</div>`;

    contenedor.innerHTML = html;
    contenedor.style.display = "block";
    btnGuardar.style.display = "none";
};

window.verificarYSeleccionarSeccion = function (anaquelKey, nivel, sec, divDOM) {
    const ocupante = window.obtenerPiezaEnCoordenada(anaquelKey, nivel, sec);
    const piezaActualLimpia = cleanPartNumber(window.piezaEnEdicion);

    if (ocupante && ocupante !== piezaActualLimpia) {
        Swal.fire({
            icon: "error",
            title: "UBICACIÓN OCUPADA",
            html: `La sección <b>S${sec}</b> está reservada para:<br><br><b style="font-size:20px; color:#181818;">${escapeHTML(ocupante)}</b>`,
            showCancelButton: true,
            confirmButtonText: `Modificar ${ocupante}`,
            cancelButtonText: "Cancelar"
        }).then((result) => {
            if (result.isConfirmed) {
                const matchInv = buscarEnInventario(ocupante);
                window.abrirModalAsignacion(matchInv ? matchInv.serie : ocupante);
            }
        });
        return;
    }

    document.querySelectorAll("#contenedor-micro-grid-asignar .micro-sec").forEach(d => {
        d.style.boxShadow = "none";
        if (!d.style.cursor.includes("not-allowed")) {
            d.style.borderColor = "#cfc7b2";
        }
    });

    divDOM.style.boxShadow = "0 0 0 3px rgba(24, 24, 24, 0.16)";
    divDOM.style.borderColor = "#181818";

    document.getElementById("modal-ubi-extra").value = `NIVEL ${nivel} - S${sec}`;
    document.getElementById("btn-guardar-coordenada").style.display = "block";
};

// =========================================================================
// 2. MODO ZOOM — COMMAND CENTER ANAQUEL FÍSICO + ANCHO HORIZONTAL INTELIGENTE
// =========================================================================
window.abrirModalZoomAnaquel = function (anaquelKey, nombreMostrar) {
    window.cambiosPendientesAnaquel = false;
    snapshotUbicacionesAnaquel = JSON.stringify(window.ubicacionesAlmacen || {});
    document.getElementById("titulo-ver-anaquel").innerHTML = `🔍 COMMAND CENTER: <span style="color:var(--color-ok);">${escapeHTML(nombreMostrar)}</span>`;
    window.renderizarInteriorAnaquel(anaquelKey, nombreMostrar);
    document.getElementById("modal-ver-anaquel").style.display = "flex";
};

function renderBinCard(p, anaquelKey, nombreMostrar) {
    let estadoClase = "rack-bin-gray";
    let dispTxt = "? pz";
    let descCorta = "Sin registro en inventario";

    if (p.inv) {
        dispTxt = `${p.inv.disponible} pz`;
        estadoClase = p.inv.disponible > 0 ? "rack-bin-green" : "rack-bin-red";
        descCorta = p.inv.descripcion || "";
    }

    const safeParte = escapeHTML(p.numParte);
    const safeDesc = escapeHTML(descCorta);
    const safeKey = escapeHTML(anaquelKey);
    const safeNombre = escapeHTML(nombreMostrar);

    return `
        <div class="rack-bin ${estadoClase}"
             draggable="true"
             ondragstart="window.iniciarArrastre(event, '${safeParte}')"
             title="${safeParte} — ${safeDesc} (${escapeHTML(dispTxt)}) | Arrastra para mover">
            <div class="rack-bin-top">
                <span class="rack-bin-handle"></span>
                <span class="rack-bin-delete" onclick="window.borrarUbicacionRapida('${safeParte}', '${safeKey}', '${safeNombre}')" title="Liberar ubicación">✖</span>
            </div>
            <div class="rack-bin-body-flex">
                <div style="min-width:0; flex:1;">
                    <div class="rack-bin-code">${safeParte}</div>
                    <div class="rack-bin-desc">${safeDesc}</div>
                </div>
                <div class="rack-bin-qty">${escapeHTML(dispTxt)}</div>
            </div>
        </div>
    `;
}

window.renderizarInteriorAnaquel = function (anaquelKey, nombreMostrar) {
    const contenedor = document.getElementById("contenedor-micro-grid-ver");
    if (!contenedor) return;

    const { niveles, secciones } = getConfigZona(anaquelKey);
    const totalEspacios = secciones * niveles;
    const piezasEnEsteAnaquel = [];
    const coordenadasValidas = new Set();

    for (let n = 1; n <= niveles; n++) {
        for (let s = 1; s <= secciones; s++) {
            coordenadasValidas.add(`NIVEL ${n} - S${s}`);
        }
    }

    let countConStock = 0;
    let countAgotado = 0;

    for (const numParte in window.ubicacionesAlmacen) {
        if (window.ubicacionesAlmacen[numParte]?.anaquelKey === anaquelKey) {
            const inv = buscarEnInventario(numParte);
            if (inv) {
                if (inv.disponible > 0) countConStock++;
                else countAgotado++;
            }
            piezasEnEsteAnaquel.push({
                numParte: numParte,
                extra: window.ubicacionesAlmacen[numParte].extra || "",
                inv
            });
        }
    }

    // Piezas que estaban asignadas solo a zona general (sin nivel/sección): no se pierden y se pueden arrastrar al rack
    const piezasSinCajon = piezasEnEsteAnaquel.filter(p => !coordenadasValidas.has(p.extra));

    const ocupacionPct = Math.round((piezasEnEsteAnaquel.length / totalEspacios) * 100);
    const safeKey = escapeHTML(anaquelKey);
    const safeNombre = escapeHTML(nombreMostrar);

    let html = `
        <div class="rack-toolbar">
            <div class="rack-stats">
                <span class="rack-stat-pill">📦 <strong>${piezasEnEsteAnaquel.length} / ${totalEspacios}</strong> espacios (${ocupacionPct}%)</span>
                <span class="rack-stat-pill rack-pill-green">🟢 ${countConStock} con stock</span>
                <span class="rack-stat-pill rack-pill-red">🔴 ${countAgotado} agotadas</span>
            </div>
            <div class="rack-hint">↔️ Ancho inteligente: las cajas ocupan el espacio horizontal disponible · Arrastra para reubicar</div>
        </div>

        <div id="btn-guardar-movs" class="rack-save-banner" style="display:${window.cambiosPendientesAnaquel ? "flex" : "none"};" onclick="window.confirmarMovimientosDragDrop('${safeKey}')">
            <span>⚠️ Movimientos detectados en ${safeNombre}. Clic aquí para guardar en la Nube.</span>
            <span class="rack-save-cta">💾 Guardar Cambios</span>
        </div>
    `;

    if (piezasSinCajon.length > 0) {
        html += `
            <div class="rack-unassigned-tray">
                <div class="rack-unassigned-head">
                    <span>📥 Piezas en zona general sin entrepaño asignado (${piezasSinCajon.length}) — Arrastra hacia un nivel del anaquel:</span>
                </div>
                <div class="rack-unassigned-grid">
                    ${piezasSinCajon.map(p => renderBinCard(p, anaquelKey, nombreMostrar)).join("")}
                </div>
            </div>
        `;
    }

    html += `
        <div class="rack-scroll-wrapper">
            <div class="rack-unit">
                <!-- Cabezal metálico superior -->
                <div class="rack-top-plate">
                    <span class="rack-rivet"></span>
                    <div class="rack-plate-title">
                        ${safeNombre}
                        <small>${niveles} NIVELES · ${secciones} SECCIONES · ANCHO INTELIGENTE</small>
                    </div>
                    <span class="rack-rivet"></span>
                </div>

                <!-- Cuerpo con postes metálicos verticales -->
                <div class="rack-frame-body">
                    <div class="rack-post rack-post-left"></div>
                    <div class="rack-shelves-column">
    `;

    for (let nivel = niveles; nivel >= 1; nivel--) {
        let ocupadasEnNivel = 0;
        const baysData = [];

        for (let sec = secciones; sec >= 1; sec--) {
            const binsHtml = window.obtenerChipsDePiezas(piezasEnEsteAnaquel, nivel, sec, anaquelKey, nombreMostrar);
            const ocupada = binsHtml !== "";
            if (ocupada) ocupadasEnNivel++;
            baysData.push({ sec, binsHtml, ocupada });
        }

        const rowClass = ocupadasEnNivel === 0 ? "rack-bays-row rack-row-all-empty" : "rack-bays-row rack-row-smart";

        html += `<div class="rack-shelf-level">`;
        html += `<div class="${rowClass}">`;

        baysData.forEach(({ sec, binsHtml, ocupada }) => {
            const bayClass = ocupada
                ? "rack-bay rack-bay-occupied"
                : (ocupadasEnNivel > 0 ? "rack-bay rack-bay-empty-slim" : "rack-bay rack-bay-empty");

            html += `
                <div class="${bayClass}"
                     ondragover="event.preventDefault(); this.classList.add('rack-drag-over');"
                     ondragleave="this.classList.remove('rack-drag-over');"
                     ondrop="this.classList.remove('rack-drag-over'); window.soltarPieza(event, ${nivel}, ${sec}, '${safeKey}', '${safeNombre}')"
                     title="Nivel ${nivel} - Sección S${sec}">
                    <div class="rack-bay-code">${ocupada || ocupadasEnNivel === 0 ? `N${nivel}·S${sec}` : `S${sec}`}</div>
                    <div class="rack-bay-slot">
                        ${ocupada ? binsHtml : `<span class="rack-empty-slot">${ocupadasEnNivel === 0 ? "LIBRE" : "+"}</span>`}
                    </div>
                </div>
            `;
        });

        html += `</div>`;
        html += `
                <div class="rack-beam">
                    <span class="rack-beam-bolt"></span>
                    <span class="rack-beam-label">ENTREPAÑO · NIVEL ${nivel} ${ocupadasEnNivel > 0 ? `(${ocupadasEnNivel} ${ocupadasEnNivel === 1 ? "pieza" : "piezas"})` : "(Vacío)"}</span>
                    <span class="rack-beam-bolt"></span>
                </div>
            </div>
        `;
    }

    html += `
                    </div>
                    <div class="rack-post rack-post-right"></div>
                </div>

                <div class="rack-floor-line">
                    <div class="rack-foot"></div>
                    <span class="rack-floor-label">NIVEL DE PISO · ALMACÉN HYUNDAI</span>
                    <div class="rack-foot"></div>
                </div>
            </div>
        </div>
    `;

    contenedor.innerHTML = html;
};

window.obtenerChipsDePiezas = function (piezasDelAnaquel, nivel, sec, anaquelKey, nombreMostrar) {
    let bins = "";
    piezasDelAnaquel.forEach(p => {
        if (p.extra === `NIVEL ${nivel} - S${sec}`) {
            bins += renderBinCard(p, anaquelKey, nombreMostrar);
        }
    });
    return bins;
};

// =========================================================================
// 3. LÓGICA DE DRAG & DROP
// =========================================================================
window.iniciarArrastre = function (e, numParte) {
    e.dataTransfer.setData("text/plain", numParte);
};

window.soltarPieza = function (e, nivelDestino, secDestino, anaquelKey, nombreMostrar) {
    e.preventDefault();
    const numParte = e.dataTransfer.getData("text/plain");
    if (!numParte || !window.ubicacionesAlmacen || !window.ubicacionesAlmacen[numParte]) return;

    const ocupante = window.obtenerPiezaEnCoordenada(anaquelKey, nivelDestino, secDestino);
    if (ocupante && ocupante !== numParte) {
        Swal.fire({ toast: true, position: "top", icon: "error", title: `N${nivelDestino}·S${secDestino} ocupado por ${ocupante}`, showConfirmButton: false, timer: 3000 });
        return;
    }

    window.ubicacionesAlmacen[numParte].anaquelKey = anaquelKey;
    window.ubicacionesAlmacen[numParte].extra = `NIVEL ${nivelDestino} - S${secDestino}`;
    window.ubicacionesAlmacen[numParte].ubicacionStr = `${nombreMostrar} - NIVEL ${nivelDestino} - S${secDestino}`;
    window.ubicacionesAlmacen[numParte].fecha = getTodayDDMMYYYY();
    window.cambiosPendientesAnaquel = true;

    window.renderizarInteriorAnaquel(anaquelKey, nombreMostrar);
};

window.confirmarMovimientosDragDrop = async function () {
    Swal.fire({ title: "Sincronizando Nube...", didOpen: () => Swal.showLoading() });
    try {
        await setDoc(doc(db, "configuracion", "ubicaciones_almacen"), { datos: window.ubicacionesAlmacen }, { merge: true });
        window.cambiosPendientesAnaquel = false;
        snapshotUbicacionesAnaquel = JSON.stringify(window.ubicacionesAlmacen || {});

        if (window.renderTablaInventario) window.renderTablaInventario();
        Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Movimientos Sincronizados", showConfirmButton: false, timer: 2000 });
        const btnMovs = document.getElementById("btn-guardar-movs");
        if (btnMovs) btnMovs.style.display = "none";
    } catch (e) {
        console.error("Error sincronizando drag&drop:", e);
        Swal.fire("Error", "Fallo de red al sincronizar.", "error");
    }
};

window.borrarUbicacionRapida = function (numParte, anaquelKey, nombreMostrar) {
    Swal.fire({
        title: "¿LIBERAR ESPACIO?",
        text: `La pieza ${numParte} quedará "Sin Asignar".`,
        icon: "warning",
        showCancelButton: true,
        confirmButtonText: "Sí, liberar",
        cancelButtonText: "Cancelar"
    }).then(async (result) => {
        if (result.isConfirmed) {
            delete window.ubicacionesAlmacen[numParte];
            Swal.fire({ title: "Liberando...", didOpen: () => Swal.showLoading() });
            try {
                await setDoc(doc(db, "configuracion", "ubicaciones_almacen"), { datos: window.ubicacionesAlmacen }, { merge: false });
                window.renderizarInteriorAnaquel(anaquelKey, nombreMostrar);
                if (window.renderTablaInventario) window.renderTablaInventario();
                Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Espacio Liberado", showConfirmButton: false, timer: 2000 });
            } catch (e) {
                console.error("Error liberando ubicación:", e);
                Swal.fire("Error", "Fallo al borrar ubicación.", "error");
            }
        }
    });
};
