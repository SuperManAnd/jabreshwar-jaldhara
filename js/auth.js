// Local sign-in. PBKDF2-SHA512 through the platform's WebCrypto (browser and Node).
// This keeps casual users out; it does not encrypt the data on the device.
const ITER = 210000; // OWASP 2023 figure for PBKDF2-SHA512
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export async function hashPassword(pw, salt){
  salt = salt || b64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-512', salt: unb64(salt), iterations: ITER}, key, 256);
  return {salt, hash: b64(bits)};
}
export async function verify(pw, rec){
  if (!rec?.salt || !rec?.hash) return false;
  return (await hashPassword(pw, rec.salt)).hash === rec.hash;
}
export function recoveryCode(){
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I to misread
  const r = crypto.getRandomValues(new Uint8Array(8));
  const s = [...r].map(v => abc[v % abc.length]).join('');
  return s.slice(0, 4) + '-' + s.slice(4);
}
