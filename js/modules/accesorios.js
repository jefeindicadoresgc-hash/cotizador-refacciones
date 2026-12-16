import { dbCorporativo } from "../config/firebase.js";
import { ref, set, get, remove } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { escapeHTML, sanitizeExcelCell, isValidFirebaseKey, formatMoney, readExcelAsMatrix } from "../utils/formatters.js";

const MESES = [
    "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
    "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"
];

let diccionarioVendedores = {};
let datosTemporales = [];
let eventosInicializados = false;

function getPeriodoSeleccionado() {
    const anio = document.getElementById("acc-anio-reporte")?.value || String(new Date().getFullYear());
    const mes = document.getElementById("acc-mes-reporte")?.value || MESES[new Date().getMonth()];
    return { anio, mes };
}

function normalizarListaFirebase(valor) {
    if (!valor) return [];
    if (Array.isArray(valor)) return valor.filter(Boolean);
    if (typeof valor === "object") return Object.values(valor).filter(Boolean);
    return [];
}

function poblarSelectoresAnio() {
    const anioActual = new Date().getFullYear();
    const anios = [];
    const inicio = Math.min(2025, anioActual - 1);
    const fin = Math.max(2028, anioActual + 2);
    for (let y = inicio; y <= fin; y++) anios.push(y);

    ["acc-anio-reporte", "acc-filtro-anio-kpi"].forEach((id) => {
        const sel = document.getElementById(id);
        if (!sel) return;
        const valorPrevio = sel.value;
        sel.innerHTML = anios.map(y => `<option value="${y}">${y}</option>`).join("");
        sel.value = valorPrevio || String(anioActual);
    });
}

window.inicializarAccesorios = async function () {
    poblarSelectoresAnio();

    const mesSelect = document.getElementById("acc-mes-reporte");
    if (mesSelect && !mesSelect.dataset.initialized) {
        mesSelect.value = MESES[new Date().getMonth()];
        mesSelect.dataset.initialized = "true";
    }

    if (!eventosInicializados) {
        registrarEventosAccesorios();
        eventosInicializados = true;
    }

    await cargarAsesoresFirebase();
    await cargarMesDesdeNube();
};

function registrarEventosAccesorios() {
    document.addEventListener("click", async (e) => {
        if (e.target.closest("#btn-acc-fake-clientes")) {
            document.getElementById("acc-file-clientes")?.click();
            return;
        }
        if (e.target.closest("#btn-acc-fake-utilidades")) {
            document.getElementById("acc-file-utilidades")?.click();
            return;
        }
        if (e.target.closest("#btn-acc-abrir-asesores")) {
            const modal = document.getElementById("modal-acc-asesores");
            if (modal) modal.style.display = "flex";
            await cargarAsesoresFirebase();
            return;
        }
        if (e.target.closest("#btn-acc-cerrar-asesores")) {
            const modal = document.getElementById("modal-acc-asesores");
            if (modal) modal.style.display = "none";
            return;
        }
        if (e.target.closest("#btn-acc-guardar-asesor")) {
            await guardarAsesor();
            return;
        }
        if (e.target.closest("#btn-acc-procesar")) {
            await procesarArchivosAccesorios();
            return;
        }
        if (e.target.closest("#btn-acc-guardar-mes")) {
            await guardarMesEnNube();
            return;
        }
        if (e.target.closest("#btn-acc-borrar-mes")) {
            await borrarMesEnNube();
            return;
        }
        if (e.target.closest("#btn-acc-exportar-excel")) {
            exportarAccesoriosExcel();
            return;
        }
        if (e.target.closest("#btn-acc-abrir-kpi")) {
            poblarSelectoresAnio();
            const modal = document.getElementById("modal-acc-kpi");
            if (modal) modal.style.display = "flex";
            await generarReporteKPIAccesorios();
            return;
        }
        if (e.target.closest("#btn-acc-cerrar-kpi")) {
            const modal = document.getElementById("modal-acc-kpi");
            if (modal) modal.style.display = "none";
            return;
        }
    });

    document.addEventListener("change", async (e) => {
        if (!e.target) return;

        if (e.target.id === "acc-file-clientes") {
            const span = document.getElementById("acc-name-clientes");
            if (span) {
                const tieneArchivo = e.target.files.length > 0;
                span.textContent = tieneArchivo ? e.target.files[0].name : "Ningún archivo seleccionado";
                span.style.color = tieneArchivo ? "var(--hyundai-blue)" : "var(--text-muted)";
            }
            return;
        }
        if (e.target.id === "acc-file-utilidades") {
            const span = document.getElementById("acc-name-utilidades");
            if (span) {
                const tieneArchivo = e.target.files.length > 0;
                span.textContent = tieneArchivo ? e.target.files[0].name : "Ningún archivo seleccionado";
                span.style.color = tieneArchivo ? "var(--hyundai-blue)" : "var(--text-muted)";
            }
            return;
        }
        if (e.target.id === "acc-mes-reporte" || e.target.id === "acc-anio-reporte") {
            const f1 = document.getElementById("acc-file-clientes");
            const f2 = document.getElementById("acc-file-utilidades");
            if (f1) f1.value = "";
            if (f2) f2.value = "";
            const n1 = document.getElementById("acc-name-clientes");
            const n2 = document.getElementById("acc-name-utilidades");
            if (n1) { n1.textContent = "Ningún archivo seleccionado"; n1.style.color = "var(--texto-secundario)"; }
            if (n2) { n2.textContent = "Ningún archivo seleccionado"; n2.style.color = "var(--texto-secundario)"; }
            await cargarMesDesdeNube();
            return;
        }
        if (e.target.id === "acc-filtro-mes-kpi" || e.target.id === "acc-filtro-anio-kpi") {
            await generarReporteKPIAccesorios();
        }
    });

    document.addEventListener("keydown", async (e) => {
        if (e.target && e.target.id === "acc-input-nombre" && e.key === "Enter") {
            e.preventDefault();
            await guardarAsesor();
        }
    });
}

// =========================================================================
// GESTIÓN DE ASESORES (FIREBASE RTDB: accesorios/vendedores)
// =========================================================================
async function cargarAsesoresFirebase() {
    try {
        const snapshot = await get(ref(dbCorporativo, "accesorios/vendedores"));
        diccionarioVendedores = snapshot.exists() ? (snapshot.val() || {}) : {};
        renderizarListaAsesores();
    } catch (error) {
        console.error("Error al cargar asesores de Firebase:", error);
    }
}

async function guardarAsesor() {
    const idInput = document.getElementById("acc-input-id");
    const nombreInput = document.getElementById("acc-input-nombre");
    const id = (idInput?.value || "").trim();
    const nombre = (nombreInput?.value || "").trim().toUpperCase();

    if (!id || !nombre) {
        Swal.fire("Datos incompletos", "Ingresa tanto el ID como el nombre completo del asesor.", "warning");
        return;
    }

    // Validación estricta para prevenir path traversal o caracteres inválidos en Firebase RTDB
    if (!isValidFirebaseKey(id)) {
        Swal.fire("ID no válido", "El ID solo puede contener letras, números, guiones o guiones bajos (sin /, ., #, $, [, ]).", "error");
        return;
    }

    try {
        await set(ref(dbCorporativo, `accesorios/vendedores/${id}`), nombre);
        if (idInput) idInput.value = "";
        if (nombreInput) nombreInput.value = "";
        await cargarAsesoresFirebase();
        Swal.fire({ toast: true, position: "top-end", icon: "success", title: `Asesor ${id} guardado`, showConfirmButton: false, timer: 2000 });
    } catch (error) {
        console.error("Error guardando asesor:", error);
        Swal.fire("Error", "No se pudo guardar el asesor en la nube.", "error");
    }
}

function renderizarListaAsesores() {
    const tbodyAsesores = document.getElementById("acc-lista-asesores");
    if (!tbodyAsesores) return;
    tbodyAsesores.innerHTML = "";

    const entradas = Object.entries(diccionarioVendedores).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));

    if (entradas.length === 0) {
        tbodyAsesores.innerHTML = `<tr><td colspan="3" style="text-align:center; color:var(--text-muted); padding:16px;">No hay asesores registrados.</td></tr>`;
        return;
    }

    const fragment = document.createDocumentFragment();
    entradas.forEach(([id, nombre]) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td style="font-weight:700;">${escapeHTML(id)}</td>
            <td>${escapeHTML(nombre)}</td>
            <td style="text-align:center;"></td>
        `;

        const btnEliminar = document.createElement("button");
        btnEliminar.type = "button";
        btnEliminar.className = "btn-danger";
        btnEliminar.style.cssText = "padding: 5px 12px; font-size: 12px;";
        btnEliminar.textContent = "Eliminar";
        btnEliminar.addEventListener("click", async () => {
            const conf = await Swal.fire({
                title: "¿Eliminar asesor?",
                text: `Se eliminará del directorio a ${id} - ${nombre}.`,
                icon: "warning",
                showCancelButton: true,
                confirmButtonText: "Sí, eliminar",
                cancelButtonText: "Cancelar"
            });
            if (!conf.isConfirmed) return;

            try {
                await remove(ref(dbCorporativo, `accesorios/vendedores/${id}`));
                await cargarAsesoresFirebase();
                Swal.fire({ toast: true, position: "top-end", icon: "success", title: "Asesor eliminado", showConfirmButton: false, timer: 2000 });
            } catch (err) {
                console.error("Error eliminando asesor:", err);
                Swal.fire("Error", "No se pudo eliminar el asesor.", "error");
            }
        });

        tr.lastElementChild.appendChild(btnEliminar);
        fragment.appendChild(tr);
    });
    tbodyAsesores.appendChild(fragment);
}

// =========================================================================
// CARGA DE PERIODO GUARDADO EN NUBE
// =========================================================================
async function cargarMesDesdeNube() {
    const { anio, mes } = getPeriodoSeleccionado();
    const estadoEl = document.getElementById("acc-estado-periodo");
    if (estadoEl) {
        estadoEl.textContent = "Consultando nube...";
        estadoEl.style.color = "var(--text-muted)";
    }

    try {
        const snapshot = await get(ref(dbCorporativo, `accesorios/ventas_${anio}/${mes}`));
        if (snapshot.exists()) {
            datosTemporales = normalizarListaFirebase(snapshot.val());
            renderTablaResultados();
            if (estadoEl) {
                estadoEl.textContent = `☁️ ${datosTemporales.length} registros guardados en nube`;
                estadoEl.style.color = "var(--success)";
            }
        } else {
            datosTemporales = [];
            renderTablaResultados();
            if (estadoEl) {
                estadoEl.textContent = `Sin datos guardados para ${mes} ${anio}`;
                estadoEl.style.color = "var(--text-muted)";
            }
        }
    } catch (error) {
        console.error("Error cargando mes de accesorios:", error);
        if (estadoEl) {
            estadoEl.textContent = "Error al consultar nube";
            estadoEl.style.color = "var(--danger)";
        }
    }
}

// =========================================================================
// PROCESAMIENTO EXCEL PRINCIPAL
// =========================================================================
async function procesarArchivosAccesorios() {
    const fileClientes = document.getElementById("acc-file-clientes")?.files[0];
    const fileUtilidades = document.getElementById("acc-file-utilidades")?.files[0];

    if (!fileClientes || !fileUtilidades) {
        Swal.fire("Faltan archivos", "Por favor carga ambos archivos: Clientes (rptvendetmov) y Utilidades (rptvenrefasedet).", "warning");
        return;
    }

    Swal.fire({ title: "Procesando Accesorios...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });

    try {
        await cargarAsesoresFirebase();
        const [dataClientes, dataUtilidades] = await Promise.all([
            readExcelAsMatrix(fileClientes),
            readExcelAsMatrix(fileUtilidades)
        ]);

        const mapaClientes = {};
        for (const row of dataClientes) {
            const colA = row && row[0] ? String(row[0]).trim() : "";
            if (colA.toUpperCase().startsWith("CRF")) {
                mapaClientes[colA] = row[1] ? String(row[1]).trim() : "SIN NOMBRE";
            }
        }

        let vendedorActual = "";
        const resultado = [];

        for (const row of dataUtilidades) {
            const colA = row && row[0] ? String(row[0]).trim() : "";
            const colAUpper = colA.toUpperCase();

            if (colAUpper.startsWith("VENTAS")) {
                const match = colAUpper.match(/VENTAS\s+(\d+)/);
                if (match) vendedorActual = match[1];
            } else if (colAUpper.startsWith("CRF")) {
                const factura = colA;
                const clienteCruce = mapaClientes[factura] || "NO ENCONTRADO";
                const nombreAsesor = diccionarioVendedores[vendedorActual] || "NO REGISTRADO";

                const valorM = parseFloat(row[12]) || 0;
                const valorJ = parseFloat(row[9]) || 0;
                const valorL = parseFloat(row[11]) || 0;
                const valorN = parseFloat(row[13]) || 0;

                resultado.push({
                    factura,
                    cliente: clienteCruce,
                    idAsesor: vendedorActual,
                    nombreAsesor,
                    costo_M: valorM,
                    venta_J: valorJ,
                    ventaIva_L: valorL,
                    utilidad_N: valorN
                });
            }
        }

        datosTemporales = resultado;
        renderTablaResultados();

        const estadoEl = document.getElementById("acc-estado-periodo");
        if (estadoEl) {
            estadoEl.textContent = `📝 ${resultado.length} registros procesados (pendiente de guardar)`;
            estadoEl.style.color = "#d97706";
        }

        if (resultado.length === 0) {
            Swal.fire("Sin registros CRF", "Los archivos se leyeron pero no se encontraron facturas CRF válidas.", "info");
        } else {
            Swal.fire("Procesado correctamente", `Se cruzaron ${resultado.length} facturas. Revisa la tabla y presiona 'Guardar Información en Nube' si todo es correcto.`, "success");
        }
    } catch (error) {
        console.error("Error procesando archivos de accesorios:", error);
        Swal.fire("Error al procesar", "Asegúrate de subir archivos Excel (.xlsx/.xls) válidos.", "error");
    }
}

function renderTablaResultados() {
    const tbody = document.getElementById("acc-tbody-resultados");
    if (!tbody) return;

    let totalCosto = 0;
    let totalVenta = 0;
    let totalVentaIva = 0;
    let totalUtilidad = 0;

    if (datosTemporales.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:24px;">No hay registros para mostrar en este periodo.</td></tr>`;
    } else {
        const fragment = document.createDocumentFragment();
        datosTemporales.forEach((item) => {
            const costo = Number(item.costo_M) || 0;
            const venta = Number(item.venta_J) || 0;
            const ventaIva = Number(item.ventaIva_L) || 0;
            const utilidad = Number(item.utilidad_N) || 0;

            totalCosto += costo;
            totalVenta += venta;
            totalVentaIva += ventaIva;
            totalUtilidad += utilidad;

            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td><strong>${escapeHTML(item.factura)}</strong></td>
                <td>${escapeHTML(item.cliente)}</td>
                <td style="text-align:center;">${escapeHTML(item.idAsesor)}</td>
                <td>${escapeHTML(item.nombreAsesor)}</td>
                <td style="text-align:right;">${formatMoney(costo)}</td>
                <td style="text-align:right;">${formatMoney(venta)}</td>
                <td style="text-align:right;">${formatMoney(ventaIva)}</td>
                <td style="text-align:right; font-weight:700; color:${utilidad < 0 ? "var(--danger)" : "var(--success)"};">${formatMoney(utilidad)}</td>
            `;
            fragment.appendChild(tr);
        });
        tbody.innerHTML = "";
        tbody.appendChild(fragment);
    }

    const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = val;
    };

    setText("acc-kpi-facturas", datosTemporales.length.toLocaleString("es-MX"));
    setText("acc-kpi-costo", formatMoney(totalCosto));
    setText("acc-kpi-venta", formatMoney(totalVenta));
    setText("acc-kpi-venta-iva", formatMoney(totalVentaIva));
    setText("acc-kpi-utilidad", formatMoney(totalUtilidad));
}

// =========================================================================
// FIREBASE GUARDAR Y BORRAR MES
// =========================================================================
async function guardarMesEnNube() {
    if (datosTemporales.length === 0) {
        Swal.fire("Sin datos", "No hay datos en la tabla. Primero procesa los archivos.", "warning");
        return;
    }

    const { anio, mes } = getPeriodoSeleccionado();
    const ruta = `accesorios/ventas_${anio}/${mes}`;

    try {
        const existente = await get(ref(dbCorporativo, ruta));
        if (existente.exists()) {
            const conf = await Swal.fire({
                title: `¿Sobrescribir ${mes} ${anio}?`,
                text: "Ya existe información guardada en la nube para este periodo. ¿Deseas reemplazarla con la tabla actual?",
                icon: "warning",
                showCancelButton: true,
                confirmButtonText: "Sí, reemplazar",
                cancelButtonText: "Cancelar"
            });
            if (!conf.isConfirmed) return;
        }

        Swal.fire({ title: "Guardando en la Nube...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        await set(ref(dbCorporativo, ruta), datosTemporales);

        const estadoEl = document.getElementById("acc-estado-periodo");
        if (estadoEl) {
            estadoEl.textContent = `☁️ ${datosTemporales.length} registros guardados en nube`;
            estadoEl.style.color = "var(--success)";
        }

        Swal.fire("¡Éxito!", `Los datos de ${mes} ${anio} se han guardado en Firebase.`, "success");
    } catch (error) {
        console.error("Error guardando accesorios:", error);
        Swal.fire("Error", "Ocurrió un error al guardar en la base de datos.", "error");
    }
}

async function borrarMesEnNube() {
    const { anio, mes } = getPeriodoSeleccionado();
    const conf = await Swal.fire({
        title: `¿Borrar ${mes} ${anio}?`,
        text: `Esta acción eliminará PERMANENTEMENTE todo el registro de ${mes} ${anio} en Firebase.`,
        icon: "warning",
        showCancelButton: true,
        confirmButtonColor: "#ff4757",
        confirmButtonText: "Sí, borrar mes",
        cancelButtonText: "Cancelar"
    });

    if (!conf.isConfirmed) return;

    try {
        await remove(ref(dbCorporativo, `accesorios/ventas_${anio}/${mes}`));
        datosTemporales = [];
        renderTablaResultados();

        const estadoEl = document.getElementById("acc-estado-periodo");
        if (estadoEl) {
            estadoEl.textContent = `Sin datos guardados para ${mes} ${anio}`;
            estadoEl.style.color = "var(--text-muted)";
        }

        Swal.fire("Eliminado", `El periodo ${mes} ${anio} ha sido purgado de la base de datos.`, "success");
    } catch (error) {
        console.error("Error borrando mes de accesorios:", error);
        Swal.fire("Error", "No se pudo borrar el mes en Firebase.", "error");
    }
}

// =========================================================================
// EXPORTAR A EXCEL INTELIGENTE (DETALLE + RESUMEN POR ASESOR)
// =========================================================================
function exportarAccesoriosExcel() {
    if (datosTemporales.length === 0) {
        Swal.fire("Sin datos", "No hay datos para exportar. Procesa archivos o selecciona un mes guardado.", "warning");
        return;
    }

    const resumen = {};
    for (const fila of datosTemporales) {
        const nombre = fila.nombreAsesor || "NO REGISTRADO";
        if (!resumen[nombre]) {
            resumen[nombre] = { ventaNeta: 0, ventaIva: 0, utilidad: 0 };
        }
        resumen[nombre].ventaNeta += Number(fila.venta_J) || 0;
        resumen[nombre].ventaIva += Number(fila.ventaIva_L) || 0;
        resumen[nombre].utilidad += Number(fila.utilidad_N) || 0;
    }

    const arrayResumen = Object.entries(resumen)
        .map(([nombre, totales]) => ({ nombre, ...totales }))
        .sort((a, b) => b.utilidad - a.utilidad);

    const wsData = [[
        "Factura (CRF)", "Cliente", "ID Vendedor", "Nombre Asesor", "Costo", "Venta Neta", "Venta con IVA", "Utilidad",
        "",
        "RESUMEN POR ASESOR", "TOTAL VENTA NETA", "TOTAL VENTA CON IVA", "TOTAL UTILIDAD"
    ]];

    const totalFilas = Math.max(datosTemporales.length, arrayResumen.length);

    for (let i = 0; i < totalFilas; i++) {
        const row = [];

        if (i < datosTemporales.length) {
            const d = datosTemporales[i];
            row.push(
                sanitizeExcelCell(d.factura),
                sanitizeExcelCell(d.cliente),
                sanitizeExcelCell(d.idAsesor),
                sanitizeExcelCell(d.nombreAsesor),
                Number(d.costo_M) || 0,
                Number(d.venta_J) || 0,
                Number(d.ventaIva_L) || 0,
                Number(d.utilidad_N) || 0
            );
        } else {
            row.push("", "", "", "", "", "", "", "");
        }

        row.push("");

        if (i < arrayResumen.length) {
            const r = arrayResumen[i];
            row.push(sanitizeExcelCell(r.nombre), r.ventaNeta, r.ventaIva, r.utilidad);
        } else {
            row.push("", "", "", "");
        }

        wsData.push(row);
    }

    const ws = XLSX.utils.aoa_to_sheet(wsData);
    const wb = XLSX.utils.book_new();
    const { anio, mes } = getPeriodoSeleccionado();

    XLSX.utils.book_append_sheet(wb, ws, mes);
    XLSX.writeFile(wb, `Reporte_CRF_${mes}_${anio}.xlsx`);
}

// =========================================================================
// ANALÍTICA KPI DE ACCESORIOS (MODAL)
// =========================================================================
async function generarReporteKPIAccesorios() {
    const anio = document.getElementById("acc-filtro-anio-kpi")?.value || String(new Date().getFullYear());
    const filtro = document.getElementById("acc-filtro-mes-kpi")?.value || "ANUAL";
    const tbodyKPI = document.getElementById("acc-tbody-kpi");
    if (!tbodyKPI) return;

    tbodyKPI.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">Descargando historial de la nube...</td></tr>`;

    try {
        const snapshot = await get(ref(dbCorporativo, `accesorios/ventas_${anio}`));
        if (!snapshot.exists()) {
            tbodyKPI.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">No hay historial de ventas registrado para ${escapeHTML(anio)}.</td></tr>`;
            return;
        }

        const dataFirebase = snapshot.val() || {};
        let datosAProcesar = [];

        if (filtro === "ANUAL") {
            for (const mes in dataFirebase) {
                datosAProcesar = datosAProcesar.concat(normalizarListaFirebase(dataFirebase[mes]));
            }
        } else if (dataFirebase[filtro]) {
            datosAProcesar = normalizarListaFirebase(dataFirebase[filtro]);
        }

        if (datosAProcesar.length === 0) {
            tbodyKPI.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-muted);">No hay datos para el periodo seleccionado.</td></tr>`;
            return;
        }

        const kpiAsesores = {};
        for (const operacion of datosAProcesar) {
            const nombre = operacion.nombreAsesor || "NO REGISTRADO";
            if (!kpiAsesores[nombre]) {
                kpiAsesores[nombre] = { facturas: 0, costo: 0, venta: 0, ventaIva: 0, utilidad: 0 };
            }
            kpiAsesores[nombre].facturas += 1;
            kpiAsesores[nombre].costo += Number(operacion.costo_M) || 0;
            kpiAsesores[nombre].venta += Number(operacion.venta_J) || 0;
            kpiAsesores[nombre].ventaIva += Number(operacion.ventaIva_L) || 0;
            kpiAsesores[nombre].utilidad += Number(operacion.utilidad_N) || 0;
        }

        const arrayKpi = Object.entries(kpiAsesores)
            .map(([nombre, datos]) => ({ nombre, ...datos }))
            .sort((a, b) => b.utilidad - a.utilidad);

        let sumFacturas = 0;
        let sumCosto = 0;
        let sumVenta = 0;
        let sumVentaIva = 0;
        let sumUtilidad = 0;

        let htmlKPI = "";
        for (const kpi of arrayKpi) {
            sumFacturas += kpi.facturas;
            sumCosto += kpi.costo;
            sumVenta += kpi.venta;
            sumVentaIva += kpi.ventaIva;
            sumUtilidad += kpi.utilidad;

            htmlKPI += `
                <tr>
                    <td><strong>${escapeHTML(kpi.nombre)}</strong></td>
                    <td style="text-align:center;">${kpi.facturas}</td>
                    <td style="text-align:right;">${formatMoney(kpi.costo)}</td>
                    <td style="text-align:right;">${formatMoney(kpi.venta)}</td>
                    <td style="text-align:right;">${formatMoney(kpi.ventaIva)}</td>
                    <td style="text-align:right; font-weight:700; color:${kpi.utilidad < 0 ? "var(--danger)" : "var(--success)"};">${formatMoney(kpi.utilidad)}</td>
                </tr>
            `;
        }

        htmlKPI += `
            <tr style="background: #f1f5f9; font-weight: 800;">
                <td style="color: var(--hyundai-blue);">TOTAL GENERAL</td>
                <td style="text-align:center; color: var(--hyundai-blue);">${sumFacturas}</td>
                <td style="text-align:right; color: var(--hyundai-blue);">${formatMoney(sumCosto)}</td>
                <td style="text-align:right; color: var(--hyundai-blue);">${formatMoney(sumVenta)}</td>
                <td style="text-align:right; color: var(--hyundai-blue);">${formatMoney(sumVentaIva)}</td>
                <td style="text-align:right; color: var(--success);">${formatMoney(sumUtilidad)}</td>
            </tr>
        `;

        tbodyKPI.innerHTML = htmlKPI;
    } catch (error) {
        console.error("Error generando KPI de accesorios:", error);
        tbodyKPI.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--danger);">Error al descargar KPIs.</td></tr>`;
    }
}
