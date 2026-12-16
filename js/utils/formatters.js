/**
 * Utilidades compartidas de sanitización, formato de moneda, fechas y Excel.
 */

/**
 * Escapa caracteres especiales de HTML para prevenir inyección XSS al renderizar en innerHTML.
 * @param {unknown} str
 * @returns {string}
 */
export function escapeHTML(str) {
    if (str === null || str === undefined) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/**
 * Neutraliza valores que comienzan con caracteres de fórmula (=, +, -, @, \t, \r)
 * para prevenir CSV/Excel Formula Injection al exportar hojas de cálculo.
 * @param {unknown} value
 * @returns {string|number}
 */
export function sanitizeExcelCell(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    if (value === null || value === undefined) return "";
    const str = String(value);
    if (/^[=+\-@\t\r]/.test(str)) {
        return `'${str}`;
    }
    return str;
}

/**
 * Limpia un número de parte dejando solo caracteres alfanuméricos en mayúsculas.
 * @param {unknown} serie
 * @returns {string}
 */
export function cleanPartNumber(serie) {
    return String(serie || "").replace(/[^A-Z0-9]/ig, "").toUpperCase();
}

/**
 * Valida una clave para Firebase Realtime Database (evita path traversal y caracteres prohibidos).
 * Solo permite letras, números, guion medio y guion bajo.
 * @param {unknown} key
 * @returns {boolean}
 */
export function isValidFirebaseKey(key) {
    const str = String(key || "").trim();
    return /^[A-Za-z0-9_-]{1,50}$/.test(str);
}

/**
 * Formatea un monto numérico como moneda ($1,234.56).
 * @param {unknown} amount
 * @returns {string}
 */
export function formatMoney(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num)) return "$0.00";
    const sign = num < 0 ? "-" : "";
    return sign + "$" + Math.abs(num).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

/**
 * Convierte texto con comas o símbolos monetarios a número seguro.
 * @param {unknown} val
 * @returns {number}
 */
export function parseNum(val) {
    if (typeof val === "number") return Number.isFinite(val) ? val : 0;
    const cleaned = String(val ?? "").replace(/[^0-9.-]+/g, "");
    const num = parseFloat(cleaned);
    return Number.isFinite(num) ? num : 0;
}

/**
 * Devuelve la fecha local normalizada DD/MM/YYYY (independiente de la configuración regional del SO).
 * @param {Date} [date]
 * @returns {string}
 */
export function getTodayDDMMYYYY(date = new Date()) {
    const dd = String(date.getDate()).padStart(2, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const yyyy = date.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
}

/**
 * Compara una fecha almacenada (puede venir como D/M/YYYY o DD/MM/YYYY) contra la fecha de hoy.
 * @param {string} storedDate
 * @param {Date} [today]
 * @returns {boolean}
 */
export function isSameDayEsMX(storedDate, today = new Date()) {
    if (!storedDate || typeof storedDate !== "string") return false;
    const parts = storedDate.trim().split("/");
    if (parts.length !== 3) return false;
    const [d, m, y] = parts.map(p => parseInt(p, 10));
    const fullYear = y < 100 ? 2000 + y : y;
    return d === today.getDate() && m === (today.getMonth() + 1) && fullYear === today.getFullYear();
}

/**
 * Convierte DD/MM/YYYY a timestamp numérico para ordenar cronológicamente.
 * @param {string} dateStr
 * @returns {number}
 */
export function parseDDMMYYYYToTime(dateStr) {
    if (!dateStr || typeof dateStr !== "string") return 0;
    const parts = dateStr.trim().split("/");
    if (parts.length !== 3) return 0;
    const [d, m, y] = parts.map(p => parseInt(p, 10));
    const fullYear = y < 100 ? 2000 + y : y;
    const dt = new Date(fullYear, (m || 1) - 1, d || 1);
    return Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
}

/**
 * Devuelve información de la semana ISO (Lunes a Domingo) para un timestamp.
 * @param {number} ts
 * @returns {{ key: string, year: number, week: number, label: string, startTs: number, endTs: number } | null}
 */
export function getWeekInfoFromTime(ts) {
    if (!ts) return null;
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return null;

    // Lunes de esta semana (00:00:00)
    const day = d.getDay(); // 0=Dom, 1=Lun..6=Sab
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);

    // Cálculo de número de semana ISO
    const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = target.getUTCDay() || 7;
    target.setUTCDate(target.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((target - yearStart) / 86400000) + 1) / 7);
    const isoYear = target.getUTCFullYear();

    const fmtCorto = (dt) => `${String(dt.getDate()).padStart(2, "0")}/${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const key = `${isoYear}-W${String(weekNo).padStart(2, "0")}`;
    const label = `Sem ${String(weekNo).padStart(2, "0")} (${fmtCorto(monday)}-${fmtCorto(sunday)})`;

    return {
        key,
        year: isoYear,
        week: weekNo,
        label,
        startTs: monday.getTime(),
        endTs: sunday.getTime()
    };
}

/**
 * Lee un archivo Excel/CSV usando SheetJS y retorna matriz de filas (header: 1).
 * @param {File} file
 * @returns {Promise<Array<Array<unknown>>>}
 */
export function readExcelAsMatrix(file) {
    return new Promise((resolve, reject) => {
        if (!file) {
            reject(new Error("No se seleccionó archivo."));
            return;
        }
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = new Uint8Array(e.target.result);
                const workbook = XLSX.read(data, { type: "array" });
                const firstSheet = workbook.SheetNames[0];
                if (!firstSheet) {
                    reject(new Error("El libro de Excel no contiene hojas."));
                    return;
                }
                const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet], { header: 1 });
                resolve(rows);
            } catch (err) {
                reject(new Error("Archivo Excel no válido o dañado."));
            }
        };
        reader.onerror = () => reject(new Error("Error al leer el archivo del disco."));
        reader.readAsArrayBuffer(file);
    });
}
