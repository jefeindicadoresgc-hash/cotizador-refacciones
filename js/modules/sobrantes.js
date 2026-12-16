import { db } from "../config/firebase.js";
import { doc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { escapeHTML, cleanPartNumber } from "../utils/formatters.js";

window.piezasSobrantes = [];
window.sobrantesMap = new Map();

function reconstruirMapaSobrantes() {
    const mapa = new Map();
    window.piezasSobrantes.forEach(p => {
        p.cleanSerie = cleanPartNumber(p.serie);
        if (p.cleanSerie && !mapa.has(p.cleanSerie)) mapa.set(p.cleanSerie, p);
    });
    window.sobrantesMap = mapa;
}

export async function cargarSobrantesDesdeDB() {
    try {
        const docSnap = await getDoc(doc(db, "configuracion", "almacen"));
        if (docSnap.exists()) {
            window.piezasSobrantes = docSnap.data().lista || [];
            reconstruirMapaSobrantes();
            if (window.renderTablaSobrantes) window.renderTablaSobrantes();
        }
    } catch (e) {
        console.error("Error al cargar sobrantes:", e);
    }
}

window.procesarExcelSobrantes = function (event) {
    const file = event.target.files[0];
    if (!file) return;

    Swal.fire({ title: "Cargando Sobrantes...", allowOutsideClick: false, didOpen: () => Swal.showLoading() });

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: "array" });
            const sheet = workbook.Sheets[workbook.SheetNames[0]];
            const json = XLSX.utils.sheet_to_json(sheet);

            const sobrantesArray = json.map(row => {
                const keySerie = Object.keys(row).find(k => k.toLowerCase().includes("serie"));
                const keyDesc = Object.keys(row).find(k => k.toLowerCase().includes("descripc"));
                const keyCant = Object.keys(row).find(k => k.toLowerCase().includes("cantidad"));

                return {
                    serie: (row[keySerie] || "").toString().trim(),
                    descripcion: (row[keyDesc] || "").toString().trim(),
                    cantidad: row[keyCant] || 1
                };
            }).filter(item => item.serie !== "");

            await setDoc(doc(db, "configuracion", "almacen"), { lista: sobrantesArray });

            window.piezasSobrantes = sobrantesArray;
            reconstruirMapaSobrantes();

            if (window.renderTablaSobrantes) window.renderTablaSobrantes();
            Swal.fire("¡Éxito!", `Se guardaron ${sobrantesArray.length} piezas sobrantes.`, "success");
        } catch (error) {
            console.error("Error leyendo sobrantes:", error);
            Swal.fire("Error", "Hubo un problema leyendo el archivo Excel.", "error");
        } finally {
            event.target.value = "";
        }
    };
    reader.readAsArrayBuffer(file);
};

window.renderTablaSobrantes = function () {
    const tbody = document.querySelector("#tabla-sobrantes-db tbody");
    if (!tbody) return;
    tbody.innerHTML = "";

    const fragment = document.createDocumentFragment();
    window.piezasSobrantes.forEach(p => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td style="font-weight:bold; border-bottom:1px solid #ddd; padding:8px;">${escapeHTML(p.serie)}</td>
            <td style="border-bottom:1px solid #ddd; padding:8px;">${escapeHTML(p.descripcion)}</td>
            <td style="border-bottom:1px solid #ddd; padding:8px; text-align:center; font-weight:bold;">${escapeHTML(p.cantidad)}</td>
        `;
        fragment.appendChild(tr);
    });
    tbody.appendChild(fragment);
};
