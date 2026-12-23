import { describe, expect, it } from "vitest";
import {
  decryptText,
  deriveConversationKey,
  encryptText,
  fingerprint,
} from "@/lib/e2e";

/** Приватный ключ в PKCS8 (base64) — как хранится у клиента. */
async function makeKeyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const pub = await crypto.subtle.exportKey("spki", pair.publicKey);
  const priv = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const toB64 = (buf: ArrayBuffer) =>
    btoa(String.fromCharCode(...new Uint8Array(buf)));
  return { pub: toB64(pub), priv: toB64(priv) };
}

describe("E2EE (ECDH → HKDF → AES-GCM)", () => {
  it("обе стороны выводят одинаковый ключ и расшифровывают сообщение", async () => {
    const a = await makeKeyPair();
    const b = await makeKeyPair();

    const keyA = await deriveConversationKey("conv-1", a.priv, b.pub);
    const keyB = await deriveConversationKey("conv-1", b.priv, a.pub);

    const encrypted = await encryptText(keyA, "Привет, это секрет!");
    expect(encrypted).toContain(".");
    expect(encrypted).not.toContain("Привет");

    const decrypted = await decryptText(keyB, encrypted);
    expect(decrypted).toBe("Привет, это секрет!");
  });

  it("третья сторона с другим ключом не расшифровывает", async () => {
    const a = await makeKeyPair();
    const b = await makeKeyPair();
    const eve = await makeKeyPair();

    const keyA = await deriveConversationKey("conv-2", a.priv, b.pub);
    const eveKey = await deriveConversationKey("conv-2", eve.priv, b.pub);

    const encrypted = await encryptText(keyA, "секрет");
    expect(await decryptText(eveKey, encrypted)).toBeNull();
  });

  it("разные диалоги дают разные ключи (разный salt/info)", async () => {
    const a = await makeKeyPair();
    const b = await makeKeyPair();
    const k1 = await deriveConversationKey("c1", a.priv, b.pub);
    const k2 = await deriveConversationKey("c2", a.priv, b.pub);

    const enc = await encryptText(k1, "x");
    expect(await decryptText(k2, enc)).toBeNull();
  });

  it("битые данные возвращают null, а не бросают", async () => {
    const a = await makeKeyPair();
    const b = await makeKeyPair();
    const key = await deriveConversationKey("c3", a.priv, b.pub);
    expect(await decryptText(key, "мусор")).toBeNull();
    expect(await decryptText(key, "")).toBeNull();
  });

  it("отпечаток ключа стабилен и разрезан на группы", async () => {
    const a = await makeKeyPair();
    const fp1 = await fingerprint(a.pub);
    const fp2 = await fingerprint(a.pub);
    expect(fp1).toBe(fp2);
    expect(fp1.split(" ").length).toBe(12);
    expect(fp1).toMatch(/^[0-9A-F ]+$/);
  });
});
