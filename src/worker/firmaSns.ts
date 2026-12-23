// Verificación de la firma de AWS de los avisos de SES que llegan por SNS (envio.ts, recibirSes).
//
// El webhook de rebotes/quejas es público (lo llama AWS). Hasta ahora alcanzaba con una clave secreta en la dirección;
// si esa dirección se filtra (queda en un log, un historial, un referer), cualquiera podría mandar un aviso falso y, por
// ejemplo, dar de baja de marketing a cualquier email. AWS firma cada mensaje de SNS con su clave privada, así que acá
// comprobamos esa firma: solo seguimos si el mensaje viene de verdad de AWS.
//
// Cómo decidimos, pensando en NO perder rebotes reales de las campañas:
//  - Firma válida  -> seguimos (los mensajes reales de AWS siempre la tienen).
//  - Firma inválida (forjada) -> la rechazamos.
//  - No pudimos traer/leer el certificado (problema pasajero) -> tiramos error: SNS reintenta durante horas, no se pierde.
//
// Este archivo no importa nada del Worker para poder probarlo directo.

export interface MensajeSns {
  Type?: string;
  Message?: string;
  MessageId?: string;
  Subject?: string;
  SubscribeURL?: string;
  Timestamp?: string;
  Token?: string;
  TopicArn?: string;
  Signature?: string;
  SignatureVersion?: string;
  SigningCertURL?: string;
}

// El texto que AWS firma: ciertos campos, en este orden, cada uno como "Clave\nValor\n".
const CAMPOS: Record<string, string[]> = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
  UnsubscribeConfirmation: ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
};

export function textoFirmado(msg: MensajeSns): string {
  const campos = CAMPOS[msg.Type ?? ''];
  if (!campos) throw new Error(`Tipo de SNS que no se firma: ${msg.Type}`);
  let texto = '';
  for (const campo of campos) {
    const valor = (msg as Record<string, unknown>)[campo];
    // «Subject» solo entra si vino; el resto siempre.
    if (campo === 'Subject' && (valor === undefined || valor === null)) continue;
    texto += `${campo}\n${valor ?? ''}\n`;
  }
  return texto;
}

// La dirección del certificado tiene que ser de AWS (https y host sns.<region>.amazonaws.com), como la de SubscribeURL.
// Así nadie nos hace traer un certificado de cualquier lado.
export function certUrlDeAws(url: string | undefined): boolean {
  if (!url) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && /^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(u.hostname);
}

function base64ABytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// --- Sacar la clave pública (SubjectPublicKeyInfo, en formato SPKI) de un certificado X.509 en PEM ---
// Caminamos el DER: Certificate ::= SEQUENCE { tbsCertificate SEQUENCE { ... subjectPublicKeyInfo SEQUENCE { ... } } }.
// El SubjectPublicKeyInfo es el hijo SEQUENCE del tbs cuyo primer hijo (AlgorithmIdentifier) arranca con el OID de RSA.
const OID_RSA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]; // 1.2.840.113549.1.1.1 rsaEncryption

// Un TLV (tag-longitud-valor) del DER, con posiciones ABSOLUTAS dentro del buffer que se le pasa a leerTlv.
interface Tlv { tag: number; inicio: number; inicioContenido: number; fin: number; }

function leerTlv(buf: Uint8Array, off: number): Tlv {
  if (off + 2 > buf.length) throw new Error('DER: fuera de rango');
  const tag = buf[off];
  let i = off + 1;
  let len = buf[i++];
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Error('DER: longitud no soportada');
    len = 0;
    for (let k = 0; k < n; k++) len = (len << 8) | buf[i++];
  }
  const fin = i + len;
  if (fin > buf.length) throw new Error('DER: longitud fuera de rango');
  return { tag, inicio: off, inicioContenido: i, fin };
}

// ¿El SEQUENCE que empieza en `off` es un SubjectPublicKeyInfo de RSA? Su primer hijo (AlgorithmIdentifier) arranca con el OID de RSA.
function esSpkiRsa(buf: Uint8Array, seq: Tlv): boolean {
  try {
    const algId = leerTlv(buf, seq.inicioContenido);
    if (algId.tag !== 0x30) return false;
    const oid = leerTlv(buf, algId.inicioContenido);
    if (oid.tag !== 0x06 || oid.fin - oid.inicioContenido !== OID_RSA.length) return false;
    return OID_RSA.every((b, i) => buf[oid.inicioContenido + i] === b);
  } catch { return false; }
}

export function spkiDeCertificado(pem: string): Uint8Array {
  const base64 = pem.replace(/-----BEGIN CERTIFICATE-----/g, '').replace(/-----END CERTIFICATE-----/g, '').replace(/\s+/g, '');
  if (!base64) throw new Error('Certificado vacío');
  const der = base64ABytes(base64);
  const cert = leerTlv(der, 0);
  if (cert.tag !== 0x30) throw new Error('Certificado: se esperaba SEQUENCE');
  const tbs = leerTlv(der, cert.inicioContenido);
  if (tbs.tag !== 0x30) throw new Error('Certificado: tbsCertificate inválido');
  let off = tbs.inicioContenido;
  while (off < tbs.fin) {
    const hijo = leerTlv(der, off);
    if (hijo.tag === 0x30 && esSpkiRsa(der, hijo)) {
      // El SEQUENCE completo (con su cabecera) es exactamente el SPKI que pide importKey('spki').
      return der.subarray(hijo.inicio, hijo.fin);
    }
    off = hijo.fin;
  }
  throw new Error('No encontré la clave pública RSA en el certificado');
}

// Verifica la firma. `traerCert` trae el PEM del certificado (se puede cachear afuera). Devuelve true/false; tira error
// solo si no se pudo traer/leer el certificado (problema pasajero -> conviene reintentar).
export async function firmaValida(
  msg: MensajeSns,
  traerCert: (url: string) => Promise<string>,
  subtle: SubtleCrypto = crypto.subtle,
): Promise<boolean> {
  if (!msg.Signature || !certUrlDeAws(msg.SigningCertURL)) return false;
  const hash = msg.SignatureVersion === '2' ? 'SHA-256' : 'SHA-1';
  const pem = await traerCert(msg.SigningCertURL!); // si falla, propaga el error (reintento)
  const spki = spkiDeCertificado(pem);
  const key = await subtle.importKey('spki', bufferDe(spki), { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
  const firma = base64ABytes(msg.Signature);
  const datos = new TextEncoder().encode(textoFirmado(msg));
  return subtle.verify('RSASSA-PKCS1-v1_5', key, bufferDe(firma), datos);
}

// Copia a un ArrayBuffer «limpio» (algunas implementaciones de WebCrypto no aceptan una vista con offset).
function bufferDe(u: Uint8Array): ArrayBuffer {
  return u.slice().buffer;
}
