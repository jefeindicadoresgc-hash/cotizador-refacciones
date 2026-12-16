import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

// =========================================================================
// 1. BASE DE DATOS PRINCIPAL: FIRESTORE (Refacciones, Cotizaciones, Almacén)
// =========================================================================
const refaccionesConfig = {
    apiKey: "AIzaSyCcA4WzZolfHyfVE7YZso37iAZn5Ppt7hI",
    authDomain: "refacciones-hyundai.firebaseapp.com",
    projectId: "refacciones-hyundai",
    storageBucket: "refacciones-hyundai.firebasestorage.app",
    messagingSenderId: "866017744551",
    appId: "1:866017744551:web:32e03be4b8152f504aad82"
};

const appRefacciones = initializeApp(refaccionesConfig);
export const db = getFirestore(appRefacciones);

// =========================================================================
// 2. BASE DE DATOS CORPORATIVA: REALTIME DB (ACME Ventas/Compras + Accesorios)
//    Centralizada en una sola instancia para evitar duplicación de apps.
// =========================================================================
const corporativoConfig = {
    apiKey: "AIzaSyA-x8ZZvJXAOK7Q18PVWPybmfPZ7xDBNHo",
    authDomain: "tablero-pruebas.firebaseapp.com",
    databaseURL: "https://tablero-pruebas-default-rtdb.firebaseio.com",
    projectId: "tablero-pruebas",
    storageBucket: "tablero-pruebas.firebasestorage.app",
    messagingSenderId: "900913447132",
    appId: "1:900913447132:web:fd3b5cc73af4263d69b419"
};

const appCorporativo = initializeApp(corporativoConfig, "CorporativoApp");
export const dbCorporativo = getDatabase(appCorporativo);
