import { apiRequest, isNetworkWeak, offlineUserId } from "@/lib/api";
import { attachmentIds, deleteAttachments, resolveAttachments } from "./attachments";
import { enqueueMutation, flushOutbox, mutationKey, resolveQueuedPath } from "./queue";

export type SubmitResult<T> = { queued: false; data: T } | { queued: true; key: string };

// Quem registra no campo não espera a rede: passado esse tempo, o registro
// fica na fila do aparelho e sobe sozinho (a chave evita envio em dobro).
const SUBMIT_TIMEOUT_MS = 3000;

// Fotos costumam terminar de subir enquanto o formulário é preenchido. Se não
// terminaram, o registro vai para a fila com elas.
async function bodyReadyToSend(body: any) {
  if (!attachmentIds(body).length) return body;
  return Promise.race([
    resolveAttachments(body).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
  ]);
}

export async function submit<T = unknown>(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body: any, label: string, tapperKey?: string): Promise<SubmitResult<T>> {
  const owner = offlineUserId();
  if (!owner) throw new Error("Entre novamente para registrar dados de campo.");
  const key = mutationKey();
  // Se já está online, tenta enviar direto — só cai na fila offline se a
  // tentativa falhar (rede caiu na hora, servidor fora) ou se o dispositivo
  // já estiver offline. Antes, todo registro ia direto pra fila e só saía
  // de lá com uma ação manual ou uma transição offline→online do navegador,
  // então ficava "pendente" mesmo com internet normal.
  const target = await resolveQueuedPath(path);
  const ready = isNetworkWeak() || !target ? null : await bodyReadyToSend(body);
  if (ready && target) {
    try {
      const data = await apiRequest<T>(target, {
        method, body: JSON.stringify(ready), headers: { "x-idempotency-key": key },
        signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
      });
      void deleteAttachments(attachmentIds(body)).catch(() => undefined);
      return { queued: false, data };
    } catch (error: any) {
      // Conflitos e erros de validação foram recebidos pelo servidor: não devem
      // virar fila offline, pois isso mascara o erro e pode duplicar operações.
      if (error?.status >= 400 && error.status < 500) throw error;
      // Falhas de rede/servidor ficam na fila para replay posterior.
    }
  }
  if (owner !== offlineUserId()) throw new Error("Sessão alterada");
  await enqueueMutation({ key, path, method, body, label, tapperKey });
  if (!isNetworkWeak()) void flushOutbox().catch(() => undefined);
  return { queued: true, key };
}
