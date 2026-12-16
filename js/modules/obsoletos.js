import { db } from "../config/firebase.js";
import { doc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, cleanPartNumber, getTodayDDMMYYYY, readExcelAsMatrix } from "../utils/formatters.js";

window.piezasObsoletas = [];
window.obsoletosMap = new Map();
window.alertaObsoletos7Dias = false;

function reconstruirMapaObsoletos() {
    const mapa = new Map();
    window.piezasObsoletas.forEach(p => {
        p.cleanSerie = cleanPartNumber(p.serie);
        if (p.cleanSerie && !mapa.has(p.cleanSerie)) mapa.set(p.cleanSerie, p);
    });
    window.obsoletosMap = mapa;
}

export async function cargarObsoletosDesdeDB() {
    try {
        const docSnap = await getDoc(doc(db, "configuracion", "obsoletos"));
        if (docSnap.exists()) {
            const data = docSnap.data();
            window.piezasObsoletas = data.lista || [];
            reconstruirMapaObsoletos();

            if (data.fechaActualizacionTS) {
                const diasPasados = (Date.now() - data.fechaActualizacionTS) / (1000 * 60 * 60 * 24);
                window.alertaObsoletos7Dias = diasPasados > 7;
            } else {
                window.alertaObsoletos7Dias = true;
            }

            if (window.renderTablaObsoletos) window.renderTablaObsoletos();
        } else {
            window.alertaObsoletos7Dias = true;
        }
    } catch (e) {
        console.error("Error al cargar obsoletos:", e);
    }
}

window.procesarExcelObsoletos = async function (event) {
    const file = event.target.files[0];
    if (!file) return;

    Swal.fire({
        title: "Cargando Obsoletos...",
        html: "Leyendo y guardando en la nube...",
        showConfirmButton: false,
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        const rows = await readExcelAsMatrix(file);
        const obsoletosArray = [];

        rows.forEach(row => {
            if (row && row.length >= 10 && row[0] && row[9]) {
                const numParte = String(row[0]).trim();
                const clasif = String(row[9]).trim().toUpperCase();

                if (clasif.includes("G3") || clasif.includes("G4")) {
                    obsoletosArray.push({ serie: numParte, clasificacion: clasif });
                }
            }
        });

        await setDoc(doc(db, "configuracion", "obsoletos"), {
            lista: obsoletosArray,
            fechaActualizacionTS: Date.now(),
            fechaActualizacionStr: getTodayDDMMYYYY()
        });

        window.piezasObsoletas = obsoletosArray;
        reconstruirMapaObsoletos();
        window.alertaObsoletos7Dias = false;

        if (window.renderTablaObsoletos) window.renderTablaObsoletos();
        if (window.evaluarAlertasLepa) window.evaluarAlertasLepa(false);
        Swal.fire("¡Éxito!", `Se registraron ${obsoletosArray.length} piezas como obsoletas (G3 y G4).`, "success");
    } catch (error) {
        console.error("Error procesando obsoletos:", error);
        Swal.fire("Error", "No se pudo leer el archivo Excel.", "error");
    } finally {
        event.target.value = "";
    }
};

window.renderTablaObsoletos = function () {
    const banner = document.getElementById("alerta-obsoletos-banner");
    if (banner) {
        banner.style.display = window.alertaObsoletos7Dias ? "block" : "none";
    }

    const tbody = document.querySelector("#tabla-obsoletos-db tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const fragment = document.createDocumentFragment();
    const mostrar = window.piezasObsoletas.slice(0, 100);
    mostrar.forEach(p => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td style="font-weight:bold; border-bottom:1px solid #ddd; padding:8px;">${escapeHTML(p.serie)}</td>
            <td style="border-bottom:1px solid #ddd; padding:8px;">${escapeHTML(p.clasificacion)}</td>
        `;
        fragment.appendChild(tr);
    });

    if (window.piezasObsoletas.length > 100) {
        const tr = document.createElement("tr");
        tr.innerHTML = `<td colspan="2" style="text-align:center; padding:8px; color:#666;">Mostrando 100 de ${window.piezasObsoletas.length} registros.</td>`;
        fragment.appendChild(tr);
    }

    tbody.appendChild(fragment);
};
