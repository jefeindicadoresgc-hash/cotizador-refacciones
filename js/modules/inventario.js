import { db } from "../config/firebase.js";
import { doc, setDoc, getDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, cleanPartNumber, getTodayDDMMYYYY, isSameDayEsMX, readExcelAsMatrix } from "../utils/formatters.js";

window.piezasInventario = [];
window.inventarioMap = new Map();
window.inventarioAlDia = false;
window.inventarioAlDiaReal = false;
window.fechaUltimoInventario = "Nunca";
window.ubicacionesAlmacen = {};

function reconstruirIndiceInventario() {
    const mapa = new Map();
    window.piezasInventario.forEach(p => {
        p.cleanSerie = cleanPartNumber(p.serie);
        p.searchKey = `${p.serie || ""} ${p.descripcion || ""}`.toUpperCase();
        if (p.cleanSerie && !mapa.has(p.cleanSerie)) {
            mapa.set(p.cleanSerie, p);
        }
    });
    window.inventarioMap = mapa;
}

const HEADER_KEYWORDS = new Set(["NO. PARTE", "NO PARTE", "PARTE", "CLAVE", "SERIE", "NUMERO DE PARTE", "NÚMERO DE PARTE", "CODIGO", "CÓDIGO"]);

export function actualizarBannerInventario() {
    const lblFecha = document.getElementById("fecha-ultima-carga-lbl");
    const menu = document.getElementById("main-menu");
    const alDiaEfectivo = window.inventarioAlDia || window.modoPrueba;

    if (menu) {
        menu.classList.toggle("menu-bloqueado", !alDiaEfectivo);
    }

    if (!lblFecha) return;

    if (window.modoPrueba) {
        lblFecha.innerText = `Última vez que se subió: HOY (Modo Prueba 2099)`;
        lblFecha.style.color = "var(--color-ok)";
        lblFecha.parentElement.style.background = "#e4f2e8";
        lblFecha.parentElement.style.borderColor = "var(--color-ok)";
    } else if (window.inventarioAlDiaReal) {
        lblFecha.innerText = `Última vez que se subió: HOY (${window.fechaUltimoInventario})`;
        lblFecha.style.color = "var(--color-ok)";
        lblFecha.parentElement.style.background = "#e4f2e8";
        lblFecha.parentElement.style.borderColor = "var(--color-ok)";
    } else {
        lblFecha.innerText = `Última vez que se subió: ${window.fechaUltimoInventario} (Desactualizado)`;
        lblFecha.style.color = "var(--color-error)";
        lblFecha.parentElement.style.background = "#fbeae8";
        lblFecha.parentElement.style.borderColor = "var(--color-error)";
    }
}

window.actualizarBannerInventario = actualizarBannerInventario;

export async function cargarInventarioDesdeDB() {
    try {
        const ubiDoc = await getDoc(doc(db, "configuracion", "ubicaciones_almacen"));
        if (ubiDoc.exists()) {
            const rawUbi = ubiDoc.data().datos || {};
            window.ubicacionesAlmacen = {};
            for (const key in rawUbi) {
                const cleanKey = cleanPartNumber(key);
                if (cleanKey) window.ubicacionesAlmacen[cleanKey] = rawUbi[key];
            }
        }

        const metaDoc = await getDoc(doc(db, "configuracion", "inventario_meta"));
        if (metaDoc.exists()) {
            const dataMeta = metaDoc.data();
            const numPartes = dataMeta.partes || 0;

            window.fechaUltimoInventario = dataMeta.fechaActualizacion || "Nunca";
            window.inventarioAlDiaReal = isSameDayEsMX(dataMeta.fechaActualizacion);
            window.inventarioAlDia = window.inventarioAlDiaReal || window.modoPrueba;

            actualizarBannerInventario();

            // Carga de chunks en paralelo para mayor velocidad
            const promesas = [];
            for (let i = 0; i < numPartes; i++) {
                promesas.push(getDoc(doc(db, "configuracion", `inventario_parte_${i}`)));
            }
            const snapshots = await Promise.all(promesas);

            window.piezasInventario = [];
            snapshots.forEach(docSnap => {
                if (docSnap.exists() && Array.isArray(docSnap.data().lista)) {
                    window.piezasInventario = window.piezasInventario.concat(docSnap.data().lista);
                }
            });

            reconstruirIndiceInventario();

            if (window.renderTablaInventario) window.renderTablaInventario();
        } else {
            actualizarBannerInventario();
        }
    } catch (e) {
        console.error("Error al cargar inventario:", e);
        actualizarBannerInventario();
    }
}

window.procesarExcelInventario = async function (event) {
    const file = event.target.files[0];
    if (!file) return;

    Swal.fire({ title: "Procesando Inventario...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });

    try {
        const rows = await readExcelAsMatrix(file);
        const inventarioArray = [];

        rows.forEach((row) => {
            if (row && row.length >= 6 && row[0]) {
                const numParte = String(row[0]).trim();
                const upper = numParte.toUpperCase();
                if (
                    HEADER_KEYWORDS.has(upper) ||
                    upper === "TOTAL" ||
                    upper.includes("ACCESORIOS") ||
                    upper.includes("ALM.")
                ) {
                    return;
                }

                const desc = row[1] ? String(row[1]).trim() : "SIN DESCRIPCIÓN";
                inventarioArray.push({
                    serie: numParte,
                    descripcion: desc,
                    precio: parseFloat(row[3]) || 0,
                    costoPromedio: parseFloat(row[4]) || 0,
                    disponible: parseFloat(row[5]) || 0
                });
            }
        });

        if (inventarioArray.length === 0) {
            Swal.fire("Error", "No se encontraron piezas válidas en el archivo.", "error");
            event.target.value = "";
            return;
        }

        // Revisar cuántos chunks había antes para limpiar huérfanos si disminuye el tamaño
        let partesAnteriores = 0;
        try {
            const prevMeta = await getDoc(doc(db, "configuracion", "inventario_meta"));
            if (prevMeta.exists()) partesAnteriores = prevMeta.data().partes || 0;
        } catch (_) { /* no bloqueante */ }

        const chunkSize = 3000;
        const numOfChunks = Math.ceil(inventarioArray.length / chunkSize);
        const fechaHoy = getTodayDDMMYYYY();

        await setDoc(doc(db, "configuracion", "inventario_meta"), {
            fechaActualizacion: fechaHoy,
            totalPiezas: inventarioArray.length,
            partes: numOfChunks
        });

        for (let i = 0; i < numOfChunks; i++) {
            const chunk = inventarioArray.slice(i * chunkSize, (i + 1) * chunkSize);
            await setDoc(doc(db, "configuracion", `inventario_parte_${i}`), { lista: chunk });
        }

        for (let i = numOfChunks; i < partesAnteriores; i++) {
            await deleteDoc(doc(db, "configuracion", `inventario_parte_${i}`)).catch(() => {});
        }

        window.piezasInventario = inventarioArray;
        reconstruirIndiceInventario();

        window.inventarioAlDiaReal = true;
        window.inventarioAlDia = true;
        window.fechaUltimoInventario = fechaHoy;

        actualizarBannerInventario();
        if (window.renderTablaInventario) window.renderTablaInventario();
        if (window.renderTablaCatalogoSinStock) window.renderTablaCatalogoSinStock();
        if (window.evaluarAlertasLepa) window.evaluarAlertasLepa(false);

        Swal.fire("¡Éxito!", "Inventario actualizado de hoy.\nCandado Desbloqueado.", "success");

        const uploadStatus = document.getElementById("upload-status-inv");
        if (uploadStatus) uploadStatus.innerText = `✅ Actualizado hoy (${inventarioArray.length.toLocaleString("es-MX")} pz).`;

        event.target.value = "";

        const candadoStatus = document.getElementById("candado-status");
        const vinInput = document.getElementById("vin");
        if (candadoStatus && candadoStatus.innerText.includes("Candado") && vinInput && vinInput.value.length === 17) {
            vinInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
    } catch (error) {
        console.error("Error procesando Excel de inventario:", error);
        Swal.fire("Error", "Fallo al procesar el Excel.", "error");
        event.target.value = "";
    }
};

let filtroInvTimer = null;
window.filtrarTablaInventario = function () {
    if (filtroInvTimer) clearTimeout(filtroInvTimer);
    filtroInvTimer = setTimeout(() => window.renderTablaInventario(), 120);
};

window.renderTablaInventario = function () {
    actualizarBannerInventario();

    const tbody = document.querySelector("#tabla-inventario-db tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const filtroEl = document.getElementById("filtro-inventario");
    const termino = (filtroEl ? filtroEl.value : "").trim().toUpperCase();

    const filtradas = termino
        ? window.piezasInventario.filter(p =>
            String(p.serie || "").toUpperCase().includes(termino) ||
            String(p.descripcion || "").toUpperCase().includes(termino) ||
            (window.ubicacionesAlmacen[p.cleanSerie]?.ubicacionStr || "").toUpperCase().includes(termino)
        )
        : window.piezasInventario;

    const piezasMostrar = filtradas.slice(0, 300);
    const fragment = document.createDocumentFragment();

    piezasMostrar.forEach(p => {
        const infoUbi = window.ubicacionesAlmacen[p.cleanSerie] || { ubicacionStr: "Sin Asignar", fecha: "Nunca" };
        const textoMostrar = infoUbi.ubicacionStr || infoUbi.ubicacion || "Sin Asignar";

        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td style="font-weight:bold; border-bottom: 1px solid #ddd; padding: 8px;">${escapeHTML(p.serie)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px;">${escapeHTML(p.descripcion)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px;">$${Number(p.precio || 0).toFixed(2)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; font-weight:bold; text-align:center;">${escapeHTML(p.disponible)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; text-align:center; font-weight:bold; color:#005c32;" id="txt-ubi-${escapeHTML(p.cleanSerie)}">${escapeHTML(textoMostrar)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; text-align:center; font-size:11px; color:#888;" id="fec-${escapeHTML(p.cleanSerie)}">${escapeHTML(infoUbi.fecha || "Nunca")}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; text-align:center;"></td>
        `;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn-pildora";
        btn.style.cssText = "padding:5px 12px; font-size:12px;";
        btn.textContent = "⚙️ Asignar";
        btn.addEventListener("click", () => window.abrirModalAsignacion(p.serie));

        tr.lastElementChild.appendChild(btn);
        fragment.appendChild(tr);
    });

    if (filtradas.length === 0) {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td colspan="7" style="text-align:center; padding:16px; color:#666;">No se encontraron piezas.</td>`;
        fragment.appendChild(tr);
    } else if (filtradas.length > 300) {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td colspan="7" style="text-align:center; padding:10px; color:#666;">Mostrando 300 de ${filtradas.length.toLocaleString("es-MX")} registros. Usa el filtro superior para buscar una pieza específica.</td>`;
        fragment.appendChild(tr);
    }

    tbody.appendChild(fragment);
};
