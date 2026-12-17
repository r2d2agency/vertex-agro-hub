/**
 * Fotos e áudios do campo: ficam salvos no aparelho na hora e sobem depois.
 *
 * O formulário recebe uma referência (`local-file:<id>`) no lugar da URL. Ela
 * pode ir em qualquer texto do registro; a fila troca pela URL definitiva
 * antes de enviar. Usa um banco próprio para a fila e o cache de leituras não
 * carregarem os arquivos junto.
 */
import { isNetworkWeak, offlineUserId, uploadFile } from "@/lib/api";
import { idbGetAll } from "./idb";

type Attachment = { id: string; owner: string | null; name: string; type: string; data: ArrayBuffer; at: number; url?: string };

const REF = /local-file:([\w-]+)/g;
const MAX_SIDE = 1600;
const ORPHAN_MS = 2 * 86400000;

let dbPromise: Promise<IDBDatabase> | null = null;

function openFiles(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("vertex-files", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((error) => { dbPromise = null; throw error; });
  return dbPromise;
}

async function files<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await openFiles()).transaction("files", mode);
  const req = run(t.objectStore("files"));
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve(req.result);
    t.onabort = () => reject(t.error ?? new Error("Sem espaço no aparelho para guardar o arquivo"));
  });
}

const previews = new Map<string, string>();

/** Endereço para exibir o anexo na tela, ainda não enviado ou já no servidor. */
export function attachmentSrc(ref: string) {
  return previews.get(ref) ?? ref;
}

// A foto da câmera tem vários MB; reduzida, sobe em segundos mesmo com sinal ruim.
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size < 400_000) return file;
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file; // formato que o navegador não abre: segue o original
  } finally {
    URL.revokeObjectURL(src);
  }
}

/** Guarda o arquivo no aparelho e já começa a enviar, se houver sinal. */
export async function attachFile(original: File): Promise<{ url: string }> {
  const file = await shrinkImage(original);
  const id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  const item: Attachment = { id, owner: offlineUserId(), name: file.name, type: file.type, data: await file.arrayBuffer(), at: Date.now() };
  await files("readwrite", (s) => s.put(item));
  const ref = "local-file:" + id;
  previews.set(ref, URL.createObjectURL(file));
  if (!isNetworkWeak()) void upload(id).catch(() => undefined);
  void removeOrphans().catch(() => undefined);
  return { url: ref };
}

const uploading = new Map<string, Promise<string>>();

function upload(id: string): Promise<string> {
  const current = uploading.get(id);
  if (current) return current;
  const job = (async () => {
    const item = await files<Attachment | undefined>("readonly", (s) => s.get(id));
    if (!item) return ""; // apagado pelo navegador: não prende o registro na fila
    if (item.url) return item.url;
    const { url } = await uploadFile(new File([item.data], item.name, { type: item.type }));
    await files("readwrite", (s) => s.put({ ...item, url }));
    return url;
  })().finally(() => uploading.delete(id));
  uploading.set(id, job);
  return job;
}

export function attachmentIds(body: unknown): string[] {
  return body == null ? [] : [...new Set([...JSON.stringify(body).matchAll(REF)].map((m) => m[1]))];
}

/** Envia os anexos pendentes e devolve o registro com as URLs definitivas. */
export async function resolveAttachments<T>(body: T): Promise<T> {
  const ids = attachmentIds(body);
  if (!ids.length) return body;
  const urls = new Map<string, string>();
  for (const id of ids) urls.set(id, await upload(id));
  const swap = (value: any): any => {
    if (typeof value === "string") return value.replace(REF, (_, id) => urls.get(id) ?? "");
    if (Array.isArray(value)) return value.map(swap).filter((v) => v !== "");
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, swap(v)]));
    return value;
  };
  return swap(body);
}

export async function deleteAttachments(ids: string[]) {
  for (const id of ids) await files("readwrite", (s) => s.delete(id));
}

// Anexos de formulários abandonados. Os que estão na fila nunca são apagados.
async function removeOrphans() {
  const used = new Set(attachmentIds(await idbGetAll("outbox")));
  const ids = await files("readonly", (s) => s.getAllKeys()) as string[];
  const old = ids.filter((id) => !used.has(id) && Date.now() - parseInt(id.split("-")[0], 36) > ORPHAN_MS);
  await deleteAttachments(old);
}
