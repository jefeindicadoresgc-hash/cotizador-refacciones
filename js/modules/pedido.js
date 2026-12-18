import { db } from "../config/firebase.js";
import { doc, setDoc, getDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, sanitizeExcelCell, cleanPartNumber, getTodayDDMMYYYY, readExcelAsMatrix } from "../utils/formatters.js";

window.pedidosGenerados = [];
window.estadisticoMap = new Map();
window.fechaUltimoEstadistico = "Nunca";

export function actualizarBannerEstadistico() {
    const el = document.getElementById("estado-estadistico-nube");
    if (!el) return;
    const total = window.estadisticoMap?.size || 0;
    if (total > 0) {
        el.innerHTML = `☁️ Promedio 6M activo en cotizador: <strong>${total.toLocaleString("es-MX")}</strong> partes · Última carga: <strong>${escapeHTML(window.fechaUltimoEstadistico)}</strong>`;
        el.style.color = "var(--color-ok)";
    } else {
        el.innerHTML = `ℹ️ Aún no hay promedios de 6 meses guardados en la nube. Sube <code>rptestadistico.xls</code> para activar alertas de stock bajo al cotizar.`;
        el.style.color = "var(--texto-secundario)";
    }
}
window.actualizarBannerEstadistico = actualizarBannerEstadistico;

export async function cargarEstadisticoDesdeDB() {
    try {
        const metaDoc = await getDoc(doc(db, "configuracion", "estadistico_meta"));
        const mapa = new Map();
        if (metaDoc.exists()) {
            const meta = metaDoc.data();
            const numPartes = Number(meta.partes) || 0;
            window.fechaUltimoEstadistico = meta.fechaActualizacion || "Nunca";

            const promesas = [];
            for (let i = 0; i < numPartes; i++) {
                promesas.push(getDoc(doc(db, "configuracion", `estadistico_parte_${i}`)));
            }
            const snaps = await Promise.all(promesas);
            snaps.forEach((snap) => {
                const raw = snap.exists() ? snap.data().mapa : null;
                if (!raw || typeof raw !== "object") return;
                for (const [k, v] of Object.entries(raw)) {
                    if (!v || typeof v !== "object") continue;
                    mapa.set(k, {
                        avg: Number(v.a) || 0,
                        hits: Number(v.h) || 0,
                        target: Number(v.t) || 0
                    });
                }
            });
        }
        window.estadisticoMap = mapa;
        actualizarBannerEstadistico();
    } catch (err) {
        console.error("Error cargando estadístico de 6 meses:", err);
    }
}

export function obtenerEvaluacionStockPromedio(cleanSerie, existenciaActual, cantidadCotizada = 1) {
    if (!cleanSerie || !window.estadisticoMap || window.estadisticoMap.size === 0) return null;
    const est = window.estadisticoMap.get(cleanSerie);
    if (!est) return null;

    const avg = Number(est.avg) || 0;
    const hits = Number(est.hits) || 0;
    const target = Number(est.target) || 0;
    const umbral = target > 0 ? target : (avg >= 1 ? Math.ceil(avg) : 0);
    if (umbral <= 0) return null;

    const exist = Math.max(0, Number(existenciaActual) || 0);
    const cant = Math.max(1, Number(cantidadCotizada) || 1);
    const restante = Math.max(0, exist - cant);
    const debajoAhora = exist < umbral;
    const debajoAlSurtir = !debajoAhora && restante < umbral;
    const sugeridoPedir = Math.max(0, umbral - restante);

    return {
        avg,
        hits,
        target,
        umbral,
        exist,
        cant,
        restante,
        debajoAhora,
        debajoAlSurtir,
        sugeridoPedir,
        requierePedir: debajoAhora || debajoAlSurtir
    };
}
window.obtenerEvaluacionStockPromedio = obtenerEvaluacionStockPromedio;

async function guardarEstadisticoEnNube(entries) {
    if (window.modoPrueba) return;
    let partesAnteriores = 0;
    try {
        const prevMeta = await getDoc(doc(db, "configuracion", "estadistico_meta"));
        if (prevMeta.exists()) partesAnteriores = Number(prevMeta.data().partes) || 0;
    } catch (_) { /* no bloqueante */ }

    const chunkSize = 3500;
    const numChunks = Math.ceil(entries.length / chunkSize);
    const fechaHoy = getTodayDDMMYYYY();

    await setDoc(doc(db, "configuracion", "estadistico_meta"), {
        fechaActualizacion: fechaHoy,
        totalPiezas: entries.length,
        partes: numChunks
    });

    for (let i = 0; i < numChunks; i++) {
        const slice = entries.slice(i * chunkSize, (i + 1) * chunkSize);
        const mapaChunk = {};
        for (const [k, v] of slice) mapaChunk[k] = v;
        await setDoc(doc(db, "configuracion", `estadistico_parte_${i}`), { mapa: mapaChunk });
    }

    for (let i = numChunks; i < partesAnteriores; i++) {
        await deleteDoc(doc(db, "configuracion", `estadistico_parte_${i}`)).catch(() => {});
    }

    window.fechaUltimoEstadistico = fechaHoy;
}

window.procesarReporteEstadistico = async function (event) {
    const file = event.target.files[0];
    if (!file) return;

    Swal.fire({
        title: "Analizando Ventas...",
        html: "<b>Calculando promedio de 6 meses y cruce de stock...</b>",
        showConfirmButton: false,
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        const rows = await readExcelAsMatrix(file);

        const currentMonth = new Date().getMonth();
        const previousMonths = [];
        for (let i = 1; i <= 6; i++) {
            let m = currentMonth - i;
            if (m < 0) m += 12;
            previousMonths.push(m);
        }

        const pedidos = [];
        const nuevoMapa = new Map();
        const entriesNube = [];

        for (let r = 1; r < rows.length; r++) {
            const row = rows[r];
            if (!row || row.length < 18) continue;

            const numParte = row[0];
            if (!numParte || numParte.toString().toUpperCase().includes("TOTAL")) continue;

            const descripcion = row[1] || "";
            const disponible = parseFloat(row[2]) || 0;
            const costo = parseFloat(row[4]) || 0;
            const precioLista = parseFloat(row[5]) || 0;

            let freq = 0;
            let totalVentas = 0;

            previousMonths.forEach(m => {
                const colIndex = m + 6;
                const ventaMes = parseFloat(row[colIndex]) || 0;
                if (ventaMes > 0) {
                    freq++;
                    totalVentas += ventaMes;
                }
            });

            const avg = totalVentas / 6;
            let target = 0;

            if (freq >= 5) {
                target = Math.ceil(avg * 1.5);
            } else if (freq === 4) {
                target = Math.ceil(avg * 1.0);
            }

            const cleanS = cleanPartNumber(numParte);
            if (cleanS && totalVentas > 0 && !nuevoMapa.has(cleanS)) {
                const avgFix = Number(avg.toFixed(2));
                nuevoMapa.set(cleanS, { avg: avgFix, hits: freq, target });
                entriesNube.push([cleanS, { a: avgFix, h: freq, t: target }]);
            }

            const toOrder = target - disponible;

            if (toOrder > 0) {
                pedidos.push({
                    numParte: String(numParte).trim(),
                    descripcion: String(descripcion).trim(),
                    disponible,
                    hits: freq,
                    avg: avg.toFixed(2),
                    toOrder,
                    costo,
                    precioLista,
                    total: toOrder * costo
                });
            }
        }

        window.pedidosGenerados = pedidos;
        window.estadisticoMap = nuevoMapa;
        if (entriesNube.length > 0) {
            await guardarEstadisticoEnNube(entriesNube);
        }
        actualizarBannerEstadistico();
        renderTablaPedidos();
        Swal.fire(
            "Completado",
            `Análisis terminado.\nSe sugiere pedir ${pedidos.length} números de parte distintos.\n☁️ ${entriesNube.length.toLocaleString("es-MX")} promedios de 6 meses guardados para alertas en el cotizador.`,
            "success"
        );
    } catch (error) {
        console.error("Error procesando reporte estadístico:", error);
        Swal.fire("Error", "Fallo al leer el reporte estadístico.", "error");
    } finally {
        event.target.value = "";
    }
};

function renderTablaPedidos() {
    const tbody = document.querySelector("#tabla-pedidos-db tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const fragment = document.createDocumentFragment();
    window.pedidosGenerados.forEach(p => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td style="font-weight:bold; border-bottom: 1px solid #ddd; padding: 8px;">${escapeHTML(p.numParte)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px;">${escapeHTML(p.descripcion)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; text-align:center;">${escapeHTML(p.disponible)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; text-align:center; color:#E63312; font-weight:bold;">${escapeHTML(p.hits)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; text-align:center;">${escapeHTML(p.avg)}</td>
            <td style="border-bottom: 1px solid #ddd; padding: 8px; text-align:center; font-weight:bold; color:#00AAD2;">${escapeHTML(p.toOrder)}</td>
        `;
        fragment.appendChild(tr);
    });
    tbody.appendChild(fragment);
}

// ==== GENERADOR DE EXCEL PROFESIONAL CON EXCELJS ====
window.exportarPedidoExcel = async function () {
    if (!window.pedidosGenerados || window.pedidosGenerados.length === 0) {
        Swal.fire("Atención", "Sube el reporte estadístico primero para generar datos.", "warning");
        return;
    }

    Swal.fire({
        title: "Generando Formato...",
        html: "Aplicando diseño corporativo y colores de Hyundai...",
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Pedido Stock");

        ws.columns = [
            { width: 4 },  // A (Espacio)
            { width: 8 },  // B (items)
            { width: 14 }, // C (TIPO DE PEDIDO)
            { width: 18 }, // D (UNIDAD EN TALLER)
            { width: 15 }, // E (ASEGURADORA)
            { width: 8 },  // F (NO)
            { width: 10 }, // G (COMPRA)
            { width: 14 }, // H (FICHA INGRESO)
            { width: 12 }, // I (CLIENTE)
            { width: 22 }, // J (No. PARTE)
            { width: 40 }, // K (DESCRIPCION)
            { width: 12 }, // L (CANTIDAD)
            { width: 18 }, // M (COSTO)
            { width: 18 }, // N (PRECIO LISTA)
            { width: 18 }  // O (P.TOTAL)
        ];

        // Fila 2: Título Principal
        ws.mergeCells("B2:O2");
        const titleCell = ws.getCell("B2");
        titleCell.value = "PEDIDO PARTES STOCK HYUNDAI COATZACOALCOS";
        titleCell.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
        titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF002C5F" } };
        titleCell.alignment = { horizontal: "center", vertical: "middle" };
        ws.getRow(2).height = 25;

        // Fila 3: Fecha
        ws.mergeCells("L3:M3");
        ws.getCell("L3").value = "FECHA:";
        ws.getCell("L3").font = { bold: true };
        ws.getCell("L3").alignment = { horizontal: "right" };
        ws.mergeCells("N3:O3");
        ws.getCell("N3").value = getTodayDDMMYYYY();
        ws.getCell("N3").alignment = { horizontal: "center" };

        // Estructura de cabeceras complejas (Filas 4, 5 y 6)
        ws.getCell("B4").value = "items";
        ws.getCell("C4").value = "TIPO DE PEDIDO";
        ws.getCell("H4").value = "FICHA DE INGRESO / ORDEN DE SERV.";
        ws.getCell("I4").value = "CLIENTE";
        ws.getCell("J4").value = "No. PARTE";
        ws.getCell("K4").value = "DESCRIPCION";
        ws.getCell("L4").value = "CANTIDAD";
        ws.getCell("M4").value = "PRECIO UNIT COSTO";
        ws.getCell("N4").value = "PRECIO LISTA";
        ws.getCell("O4").value = "P.TOTAL";

        ws.getCell("C5").value = "STOCK";
        ws.getCell("D5").value = "UNIDAD EN TALLER";
        ws.getCell("E5").value = "ASEGURADORA";
        ws.getCell("H5").value = "ORDEN";

        ws.getCell("D6").value = "MOSTRADOR";
        ws.getCell("E6").value = "COTIZACION";
        ws.getCell("F6").value = "NO";
        ws.getCell("G6").value = "COMPRA";

        ws.mergeCells("B4:B6");
        ws.mergeCells("C4:G4");
        ws.mergeCells("H5:H6");
        ws.mergeCells("I4:I6");
        ws.mergeCells("J4:J6");
        ws.mergeCells("K4:K6");
        ws.mergeCells("L4:L6");
        ws.mergeCells("M4:M6");
        ws.mergeCells("N4:N6");
        ws.mergeCells("O4:O6");

        for (let r = 4; r <= 6; r++) {
            ws.getRow(r).eachCell({ includeEmpty: true }, (cell, colNumber) => {
                if (colNumber >= 2 && colNumber <= 15) {
                    cell.font = { bold: true, color: { argb: "FF000000" }, size: 9 };
                    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
                    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9D9D9" } };
                    cell.border = {
                        top: { style: "thin" }, left: { style: "thin" },
                        bottom: { style: "thin" }, right: { style: "thin" }
                    };
                }
            });
        }

        let currentRow = 7;
        let totalCosto = 0;
        let totalLista = 0;
        let totalP = 0;

        window.pedidosGenerados.forEach((p, idx) => {
            const r = ws.getRow(currentRow);
            r.getCell(2).value = idx + 1; // Col B (item)
            r.getCell(9).value = "STOCK";
            r.getCell(10).value = sanitizeExcelCell(p.numParte);
            r.getCell(11).value = sanitizeExcelCell(p.descripcion);
            r.getCell(12).value = p.toOrder;
            r.getCell(13).value = p.costo;
            r.getCell(14).value = p.precioLista;
            r.getCell(15).value = p.total;

            for (let c = 2; c <= 15; c++) {
                const cell = r.getCell(c);
                cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
                cell.alignment = { vertical: "middle" };
                if (c >= 13 && c <= 15) {
                    cell.numFmt = '"$"#,##0.00';
                }
                if (c === 2 || c === 12 || c === 9) {
                    cell.alignment = { horizontal: "center", vertical: "middle" };
                }
            }
            totalCosto += p.costo;
            totalLista += p.precioLista;
            totalP += p.total;
            currentRow++;
        });

        const rowTotal = ws.getRow(currentRow);
        rowTotal.getCell(11).value = "TOTAL:";
        rowTotal.getCell(13).value = totalCosto;
        rowTotal.getCell(14).value = totalLista;
        rowTotal.getCell(15).value = totalP;

        for (let c = 11; c <= 15; c++) {
            rowTotal.getCell(c).font = { bold: true };
            rowTotal.getCell(c).border = { top: { style: "medium" }, bottom: { style: "medium" } };
            if (c >= 13) rowTotal.getCell(c).numFmt = '"$"#,##0.00';
        }
        rowTotal.getCell(11).alignment = { horizontal: "right" };

        currentRow += 4;
        ws.mergeCells(`D${currentRow}:E${currentRow}`);
        ws.mergeCells(`L${currentRow}:M${currentRow}`);

        ws.getCell(`D${currentRow}`).value = "ELABORO:";
        ws.getCell(`L${currentRow}`).value = "VB GERENTE POSTVENTA";

        [ws.getCell(`D${currentRow}`), ws.getCell(`L${currentRow}`)].forEach(cell => {
            cell.font = { bold: true };
            cell.alignment = { horizontal: "center" };
            cell.border = { top: { style: "medium" } };
        });

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
        const url = window.URL.createObjectURL(blob);

        const a = document.createElement("a");
        a.href = url;
        a.download = `Pedido_Stock_${new Date().getTime()}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);

        Swal.fire("¡Listo!", "El documento Excel ha sido generado con el diseño corporativo.", "success");
    } catch (error) {
        console.error("Error generando Excel de pedido:", error);
        Swal.fire("Error", "Hubo un problema al generar el archivo Excel.", "error");
    }
};
