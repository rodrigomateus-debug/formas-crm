// Verificación de la firma de AWS de los avisos de SES por SNS (src/worker/firmaSns.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { textoFirmado, certUrlDeAws, spkiDeCertificado, firmaValida } from '../src/worker/firmaSns.ts';

// Certificado y clave de PRUEBA (autofirmados, descartables; no son de producción).
const CERT = `-----BEGIN CERTIFICATE-----
MIIDGTCCAgGgAwIBAgIUIITnGjdWMWjiFxZwax3R4jL26MwwDQYJKoZIhvcNAQEL
BQAwHDEaMBgGA1UEAwwRc25zLmFtYXpvbmF3cy5jb20wHhcNMjYxMjIyMTgxODQ5
WhcNMzYxMjE5MTgxODQ5WjAcMRowGAYDVQQDDBFzbnMuYW1hem9uYXdzLmNvbTCC
ASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAJz+dd5h1cVtXPWOBy1/YVc0
VyP4tVTx8thEVaR46jn9n/EhQFBn7iRA8FDfwmRx5gRVaBgKpPc58crl92Kh5H9Z
R75+7AvqeVG85SLPVOuJWfeazx90D/ZsfncOyYh6JgxguUBV3EoLXdMwUjNVlmJo
ze8MazsPw3ztz2dH6vIXgvYQwOchXyETvWTOz0NIfZwRUy4mB5wwRCqWBE6gLjXx
8I9ScngFyw2gupHh+SXAElxd4u49xxmcge8mUktYlTzKiIYwpCHkuDrJ5ru9BWUV
Pn5BQ61NrIssMKhax2zOHUiuhVrNdfbCszvK9oJ560vo1k3TGQQmo5UdDF8pb20C
AwEAAaNTMFEwHQYDVR0OBBYEFNQn3Akp7CDpD+l3dh0o4/Yz5Tt0MB8GA1UdIwQY
MBaAFNQn3Akp7CDpD+l3dh0o4/Yz5Tt0MA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZI
hvcNAQELBQADggEBAF2hF8AXdnV1+Y0KobgqSB0JgP9zN70Giq38Mo1HiBli4A7j
JppnNyMqRaZK6+oPeSW+/M2atyWwAWkXAmCagATicovbjNyhzfBEnE3RFjO2FbIb
8K8LORsFZv8JtPqXTjhZ0FuO2iQkysIdkbact7X6FHZFyK5l99FL2YNrkOFYS1Pf
dXp0DCBCK5aVbxOoLYwSum8+Wlqv98YEGvb22vyQBVYIsEx/PFhPaWbgIYXRPvJW
IzO0GgjwR7sOdOHywMBT0HWbcQjeQLleGm9jqntmFKqYFDcNbsKX4foxYb7RwCSj
HVbXneMYqFnjSeakbq3qqy47cFKAdga9Fif6o+4=
-----END CERTIFICATE-----`;
const KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCc/nXeYdXFbVz1
jgctf2FXNFcj+LVU8fLYRFWkeOo5/Z/xIUBQZ+4kQPBQ38JkceYEVWgYCqT3OfHK
5fdioeR/WUe+fuwL6nlRvOUiz1TriVn3ms8fdA/2bH53DsmIeiYMYLlAVdxKC13T
MFIzVZZiaM3vDGs7D8N87c9nR+ryF4L2EMDnIV8hE71kzs9DSH2cEVMuJgecMEQq
lgROoC418fCPUnJ4BcsNoLqR4fklwBJcXeLuPccZnIHvJlJLWJU8yoiGMKQh5Lg6
yea7vQVlFT5+QUOtTayLLDCoWsdszh1IroVazXX2wrM7yvaCeetL6NZN0xkEJqOV
HQxfKW9tAgMBAAECggEAH7YurOrqOWTr4BX+USxnxyulZni4eB4fRZwYCI78ERaw
Fg73ZMZ5jg0n/c4VACEZq0ptKl4MEHw94RQusletRiQMn+gXWhjUxLP5PNzQdHtc
Fu3IZLwW9VnY+cec4dp6kQmAogQ16Sb+nsgl8oSZSeuNnXnOtzFp9XQ77srSJHBW
W7xproMLQ18hGFOOfSs6Lp+EwunrSkDhEAziOBaeuYX4a5Qjf2Non+5c4CgAUaCc
gO15rcaWxL1OI8UvlbPkMJsHsn+6v20DiSAO6gZUl5WDhLW42T2DyV0zVPZ42QSN
YKYIQRPvIopRCIrUZlvthHsUs14u58csaStivRl2aQKBgQDMsTeDIOMuHhaFh9tl
a1LSJCEMIFbthOGEg5BW9dCXFLM+7F3u3iuXcmVzU/LL+xgZnEBg++z8MVEMQNLZ
k8bCHfERHbjyzT5MneIWxFZ/BNzR1lbhPO9PH5VXgjj7ob6+Oy3qAddrr0SaIiw5
8a/0QmSM3CNgETvCFLTlfpAUPwKBgQDEWIUhj7Hqfw5N4Wy52fAJG3gBY557SCce
UIrfuUEDTixwjXqVtfPh7y3hb2xc+l6tVxH4Y3pb/v8YX1Kr/Cc79oZiJSSNfmzj
xzm6f9PGMZz2TSgLIJxODHbtOAsE7aYCPpgktIE7nxEdpbWJmwgoxG3LAHaNocXJ
UnaKk3lhUwKBgE6kS5qimQXP44E7+AvYFwLLhLLe/ebVZbt+vIbcfF5/QnqLX291
hjPybI3Jk//Qoaq9QHLCd4NRAz187kVPpE5SKJsV20fVmPjgs8thdYXpfVlVSx3Q
RnUUwlDTpEbxFpKJtBMyz+v8c5PwSyOb+qkSlQUVUrYHCPmA8Rs26+4LAoGBAIP4
w7MlNH7bW6/5Pu1EkVRtxCGa5eETREfZ9x4dFJe2KaSVU7nhDMXlz77g98Me/hgg
mBGOO6YuJSQqnhS/bVeeggDh2knImkQXmrPCS4PBwTDD95BTIPxM4Hrd2no7igOk
Mvso4FxEtGprATQ2oitUrD9wVj8oZxrEdKz8Ju/FAoGAQUdbpHMeO2uwaJz9bAL6
aLb4AceDDQLr50xQfEUVp2XLldyV4c2ayhrOsH7V/mENcp2e/tw7tNH6sIwxlyW/
jtmS4a+mvX/qlG6+/zdmF1lfVoWb19qc2mLQuOlwsau1YVVE99N+wR+7iEn1/2xQ
oFIrtq/eMAqdbXmNsNePDpc=
-----END PRIVATE KEY-----`;
const SPKI_B64 = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnP513mHVxW1c9Y4HLX9hVzRXI/i1VPHy2ERVpHjqOf2f8SFAUGfuJEDwUN/CZHHmBFVoGAqk9znxyuX3YqHkf1lHvn7sC+p5UbzlIs9U64lZ95rPH3QP9mx+dw7JiHomDGC5QFXcSgtd0zBSM1WWYmjN7wxrOw/DfO3PZ0fq8heC9hDA5yFfIRO9ZM7PQ0h9nBFTLiYHnDBEKpYETqAuNfHwj1JyeAXLDaC6keH5JcASXF3i7j3HGZyB7yZSS1iVPMqIhjCkIeS4Osnmu70FZRU+fkFDrU2siywwqFrHbM4dSK6FWs119sKzO8r2gnnrS+jWTdMZBCajlR0MXylvbQIDAQAB';

const traerCert = async () => CERT;

test('el texto firmado de una Notification lleva los campos en orden', () => {
  const msg = { Type: 'Notification', Message: 'hola', MessageId: 'm1', Timestamp: 't1', TopicArn: 'arn:x', SigningCertURL: 'u' };
  assert.equal(textoFirmado(msg), 'Message\nhola\nMessageId\nm1\nTimestamp\nt1\nTopicArn\narn:x\nType\nNotification\n');
});

test('Subject entra solo si vino', () => {
  const con = { Type: 'Notification', Message: 'a', MessageId: 'm', Subject: 'asunto', Timestamp: 't', TopicArn: 'arn' };
  assert.ok(textoFirmado(con).includes('Subject\nasunto\n'));
  const sin = { Type: 'Notification', Message: 'a', MessageId: 'm', Timestamp: 't', TopicArn: 'arn' };
  assert.ok(!textoFirmado(sin).includes('Subject'));
});

test('SubscriptionConfirmation lleva SubscribeURL y Token', () => {
  const msg = { Type: 'SubscriptionConfirmation', Message: 'a', MessageId: 'm', SubscribeURL: 'https://s', Timestamp: 't', Token: 'tok', TopicArn: 'arn' };
  assert.equal(textoFirmado(msg), 'Message\na\nMessageId\nm\nSubscribeURL\nhttps://s\nTimestamp\nt\nToken\ntok\nTopicArn\narn\nType\nSubscriptionConfirmation\n');
});

test('la dirección del certificado tiene que ser de AWS', () => {
  assert.ok(certUrlDeAws('https://sns.us-east-1.amazonaws.com/cert.pem'));
  assert.ok(!certUrlDeAws('http://sns.us-east-1.amazonaws.com/cert.pem')); // no https
  assert.ok(!certUrlDeAws('https://sns.us-east-1.amazonaws.com.malo.com/c')); // host falso
  assert.ok(!certUrlDeAws('https://malo.com/c'));
  assert.ok(!certUrlDeAws(undefined));
});

test('saca la clave pública (SPKI) del certificado', () => {
  const spki = spkiDeCertificado(CERT);
  assert.equal(Buffer.from(spki).toString('base64'), SPKI_B64);
});

function firmar(msg, version) {
  const algo = version === '2' ? 'RSA-SHA256' : 'RSA-SHA1';
  const s = crypto.createSign(algo);
  s.update(textoFirmado(msg));
  return s.sign(KEY, 'base64');
}

test('una firma válida (v1/SHA-1) pasa', async () => {
  const msg = { Type: 'Notification', Message: 'rebote', MessageId: 'm1', Timestamp: 't1', TopicArn: 'arn', SignatureVersion: '1', SigningCertURL: 'https://sns.us-east-1.amazonaws.com/c.pem' };
  msg.Signature = firmar(msg, '1');
  assert.equal(await firmaValida(msg, traerCert), true);
});

test('una firma válida (v2/SHA-256) pasa', async () => {
  const msg = { Type: 'Notification', Message: 'rebote', MessageId: 'm2', Timestamp: 't2', TopicArn: 'arn', SignatureVersion: '2', SigningCertURL: 'https://sns.us-east-1.amazonaws.com/c.pem' };
  msg.Signature = firmar(msg, '2');
  assert.equal(await firmaValida(msg, traerCert), true);
});

test('un mensaje manoseado NO pasa', async () => {
  const msg = { Type: 'Notification', Message: 'rebote', MessageId: 'm1', Timestamp: 't1', TopicArn: 'arn', SignatureVersion: '1', SigningCertURL: 'https://sns.us-east-1.amazonaws.com/c.pem' };
  msg.Signature = firmar(msg, '1');
  const forjado = { ...msg, Message: 'otra-cosa' };
  assert.equal(await firmaValida(forjado, traerCert), false);
});

test('sin firma o con cert que no es de AWS, no pasa', async () => {
  const base = { Type: 'Notification', Message: 'x', MessageId: 'm', Timestamp: 't', TopicArn: 'arn', SignatureVersion: '1' };
  assert.equal(await firmaValida({ ...base, SigningCertURL: 'https://sns.us-east-1.amazonaws.com/c.pem' }, traerCert), false); // sin Signature
  const conFirma = { ...base, SigningCertURL: 'https://malo.com/c.pem' };
  conFirma.Signature = firmar(base, '1');
  assert.equal(await firmaValida(conFirma, traerCert), false); // cert no AWS
});

test('si no se puede traer el certificado, tira error (para reintentar)', async () => {
  const msg = { Type: 'Notification', Message: 'x', MessageId: 'm', Timestamp: 't', TopicArn: 'arn', SignatureVersion: '1', SigningCertURL: 'https://sns.us-east-1.amazonaws.com/c.pem' };
  msg.Signature = firmar(msg, '1');
  await assert.rejects(firmaValida(msg, async () => { throw new Error('red caída'); }));
});
