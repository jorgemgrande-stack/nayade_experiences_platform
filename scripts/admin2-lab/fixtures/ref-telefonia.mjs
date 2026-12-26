/** Telefonía simulada: solo en el escenario «telefonia». El widget es un script de laboratorio, sin Zadarma ni audio. */
export default (esc) => (esc.id === "telefonia"
  ? {
      "zadarma.webPhoneSession": { enabled: true, available: true, key: "lab", login: "lab-100", scripts: ["/__lab/zadarma-simulado.js"] },
      "zadarma.webPhoneIdentify": { found: true, name: "Marta López", path: "/admin/crm/clientes/1" },
      "zadarma.phoneSchema": { checked: true, ready: true },
    }
  : {});
