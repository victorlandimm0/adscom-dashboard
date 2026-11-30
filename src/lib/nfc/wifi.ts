// 08F.3: contrato puro do Wi-Fi Inteligente (sem IO). Perfis aprovados pelo usuario em 25/11/2026: rede COM SENHA
// (WPA/WPA2/WPA3 pessoal; no QR, T:WPA) e rede ABERTA (T:nopass). WEP e rede oculta ficam fora.
// SSID e senha sao preservados EXATAMENTE (espacos inclusive): o aparelho do visitante precisa do texto identico.
// Formato do QR: WIFI:T:<perfil>;S:<ssid>;P:<senha>;; com escape de \ ; , : " (convencao ZXing, lida pelas cameras
// nativas do Android e do iOS). Erros nunca incluem SSID ou senha.
import qrcode from "qrcode-generator";

export type WifiSecurity = "WPA" | "OPEN";
export const wifiSecurities: readonly WifiSecurity[] = ["WPA", "OPEN"];
export type WifiNetwork = Readonly<{ security: WifiSecurity; ssid: string; password: string | null }>;

export class WifiValidationError extends Error {
  readonly field: "security" | "ssid" | "password" | "network";
  constructor(field: WifiValidationError["field"]) {
    super(`Invalid Wi-Fi field: ${field}`);
    this.name = "WifiValidationError";
    this.field = field;
  }
}

const controls = /[\u0000-\u001f\u007f-\u009f]/u;
export function normalizeWifiNetwork(input: unknown): WifiNetwork {
  if (typeof input !== "object" || input === null || Array.isArray(input)
    || Object.keys(input).sort().join(",") !== "password,security,ssid") throw new WifiValidationError("network");
  const { security, ssid, password } = input as Record<string, unknown>;
  if (security !== "WPA" && security !== "OPEN") throw new WifiValidationError("security");
  // SSID: 1 a 32 bytes (IEEE 802.11), texto UTF-8 sem caracteres de controle; nao pode ser so espacos.
  if (typeof ssid !== "string" || !ssid.trim() || controls.test(ssid) || Buffer.byteLength(ssid, "utf8") > 32
    || ssid.isWellFormed?.() === false) throw new WifiValidationError("ssid");
  if (security === "OPEN") {
    if (password !== null && password !== "" && password !== undefined) throw new WifiValidationError("password");
    return { security, ssid, password: null };
  }
  // WPA pessoal: frase de 8 a 63 caracteres ASCII imprimiveis, ou chave de 64 hexadecimais.
  if (typeof password !== "string" || !(/^[\x20-\x7e]{8,63}$/.test(password) || /^[0-9A-Fa-f]{64}$/.test(password)))
    throw new WifiValidationError("password");
  return { security, ssid, password };
}

const escape = (value: string) => value.replace(/[\\;,:"]/g, (char) => `\\${char}`);
export function serializeWifiQr(input: unknown): string {
  const network = normalizeWifiNetwork(input);
  return network.security === "OPEN"
    ? `WIFI:T:nopass;S:${escape(network.ssid)};;`
    : `WIFI:T:WPA;S:${escape(network.ssid)};P:${escape(network.password as string)};;`;
}

export type WifiQr = { size: number; d: string };
// Matriz do QR gerada no servidor (mesmo formato do Pix: caminho SVG de modulos 1x1, desenhado por DOM no navegador).
// Correcao M, margem de 4 modulos aplicada no desenho. Bytes em UTF-8 (a biblioteca, por padrao, usa so o byte baixo
// de cada caractere: a string passa ja convertida para bytes).
export function wifiQrMatrix(input: unknown): WifiQr {
  const payload = serializeWifiQr(input);
  const qr = qrcode(0, "M");
  qr.addData(Buffer.from(payload, "utf8").toString("latin1"), "Byte");
  qr.make();
  const size = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return { size, d };
}
