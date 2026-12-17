# Contexto da Sessão - Vertex Agro Hub

> Fonte única para retomar o trabalho entre sessões. Atualizado automaticamente pelo assistente.

## Status atual
- **Objetivo:** Ajustes do documento "ajustes sistema" (2026-12-08) e cadastros editáveis de estimulação (tabela de concentração e produtos).
- **Última ação:** Criado cadastro de concentrações de estimulação por empresa (tabela `stimulation_concentrations`: percent, dose_ml, ratio). Botão "Concentrações" na tela Estimulações abre a tabela para incluir/editar/excluir; seletores do painel, Agenda, consultor e app de campo passaram a usar o cadastro. Também criado cadastro de produtos (`stimulation_products`, com ativo/inativo) no botão "Produtos"; só ativos aparecem nos seletores.
- **Estado:** Cadastro de concentrações implementado, ainda não commitado. Type-check do frontend sem erros nos arquivos alterados; schema Prisma validado; backend sem type-check local (node_modules do backend incompleto).
- **Branch:** claude/sistema-ajustes-2b57b6

## Offline com sinal fraco (2026-12-17)
- **Relato:** monitor abre o app em casa e, na roça, o offline não funciona. Tela/mensagem exata e modelo do celular não informados.
- **Produção em 2026-12-17:** SW `v17-c783270807d4206f` (build de 14/12) está no ar; os 243 arquivos offline baixam sem erro.
- **Reproduzido no Chrome com API fictícia:** sem rede, a v17 abre em 1–3 s. Com o aparelho "conectado" mas sem resposta, cada consulta esperava 12 s em sequência: 49 s para abrir, 74 s na sangria, e `/campo?_v=` não abria em 45 s.
- **Correção:** `apiRequest({ quick })` espera 4 s quando há cópia salva e, após uma falha, lê direto do aparelho por 45 s (`isNetworkWeak`); gravações vão direto para a fila nesse período; página `_v` tem limite de 5 s no SW; `applyUpdate` só recarrega com a versão nova instalada (retorna false caso contrário); SW mantém os arquivos da versão anterior; falha de atualização não apaga o preparo válido do dia (aviso "Pronto… dados das HH:MM"); reinstala o SW se a primeira instalação falhou; pede armazenamento persistente.
- **Depois da correção:** abrir 5,0 s, sangria 5,9 s, `_v` 9,9 s; sangria salva na fila em 0,1 s e enviada uma vez quando o sinal volta.
- **Fotos, áudio e registros rápidos:** `src/lib/offline/attachments.ts` guarda o arquivo no aparelho (banco IndexedDB `vertex-files`), reduz a foto para até 1600 px e devolve a referência `local-file:<id>`; sobe em segundo plano e a fila troca pela URL antes de enviar. `submit` espera no máximo 1,5 s pelas fotos e 3 s pelo servidor; depois o registro vai para a fila.
- **Teste de foto + sangria (foto de 3,3 MB virou 477 KB):** salvar levou 0,2 s com sinal bom, 2,0 s com servidor lento (8 s por resposta) e 0,1–0,2 s sem sinal; um envio e uma foto em cada caso.
- **Todas as telas do campo offline:** em `/campo`, `apiRequest` guarda toda consulta no aparelho (`src/lib/offline/read-copies.ts`) e, sem rede, usa a cópia exata ou filtra um período maior já salvo. O preparo baixa também frota, insumos, equipe, ocorrências, histórico (60 dias), pré-cadastros e painel do consultor; recusa do servidor nesses itens não bloqueia o "Pronto".
- **Envios na fila:** `src/lib/offline/submit.ts` é o ponto único (pré-cadastro com fotos, operação de máquina, agendamentos, justificativas, fichas e correções). Início de operação sem rede recebe id `queued:<chave>`, trocado pelo id real antes de enviar a finalização.
- **Publicação:** os commits `b62b1c7` e `5fbe45e` estão no ar desde 2026-12-17 (SW `v17-964a669973584be9`).
- **Erro `Error creating UUID ... found _`:** a tela Alertas do consultor pedia o histórico com a fazenda `__alertas__`; corrigido na tela e validado em `field/history` e `historico` (responde 400).
- **Não verificado:** celular real, iPhone, `scripts/test-field-offline.py` (texto do passo PARTIAL ajustado, não executado aqui).
- **Limites conhecidos:** login, troca de senha e períodos anteriores a 60 dias exigem internet; deduplicação de reenvio no backend fica em memória e se perde ao reiniciar.

## Lógica / Domínio
### Talhões
- **Tabelas envolvidas:** fazendas, talhões, tabelas (subdivisão A–E de cada talhão), sangradores/alocação, registros de sangria.
- **Campos relevantes:** fazenda_id, talhao_id, tabela (A–E), quantidade de plantas por tabela, sangrador_id, alocação, data, forma de sangria.
- **Regras/validações:**
  - Cada talhão possui 5 tabelas (A, B, C, D, E).
  - Sangrador é alocado a uma fazenda; ganha acesso aos talhões/tabelas da fazenda.
  - Cada sangrador sangra as 5 tabelas (A–E), independentemente do talhão; uma mesma tabela pode estar em talhões diferentes (ex.: Tabela E com 800 plantas no talhão 16 e 300 no talhão 15).
  - Cadastro da tabela informa a quantidade de plantas.
  - Ciclo diário por sangrador: seg=A, ter=B, qua=C, qui=D, sex=E, sab=A, dom=B, seg=C... (ordem fixa A,B,C,D,E).
  - Se um dia não for feito (ex.: chuva), no dia seguinte segue a tabela do dia; é permitido repor a tabela atrasada no mesmo dia se houver tempo.
  - App Monitor: seleciona fazenda → sangrador → exibe quantidade de árvores a sangrar e tabela sugerida do dia + quantidade sangrada hoje (baseado no cadastro da tabela).
  - Após selecionar a tabela, informa a forma: 6 opções em matriz 3x2:
    - Linha 1: Tabela completa, Adiantamento Completo, Reposição Completa
    - Linha 2: Meia Tabela, Meio Adiantamento, Meia Reposição
  - Cores: adiantamentos (completo e meio) uma cor; reposições (completa e meia) outra cor.
  - Monitor ativa a "ordem do dia"; uma vez ativada, a sugestão do dia aparece no dia seguinte.
- **Relacionamentos:** fazenda → talhões → tabelas(A–E); sangrador → fazenda (alocação); sangria → sangrador + tabela + data + forma.

### Outras tabelas
| Tabela | Campos relevantes | Observações |
| --- | --- | --- |
|  |  |  |

## Arquivos envolvidos
| Arquivo | Motivo da alteração/uso | Status |
| --- | --- | --- |
| `backend/src/field/field.{controller,service}.ts`, `dto.ts` | CRUD `/stimulation-concentrations` por empresa; semeia a tabela padrão na primeira listagem | alterado |
| `src/lib/stim-concentrations.ts` | API, cache offline (IDB), tabela padrão e hook `useStimConcentrations` para os seletores | criado |
| `src/components/vertex/stim-concentrations-dialog.tsx` | Tela de cadastro/edição da tabela de concentração (aberta pelo botão "Concentrações" em Estimulações) | criado |
| `src/lib/stim-products.ts`, `src/components/vertex/stim-products-dialog.tsx` | Cadastro de produtos de estimulação (ativar/desativar) e hook `useStimProducts` para os seletores | criado |
| `src/routes/campo/index.tsx` | Resumo de sangrias do monitor: período padrão "Hoje"; soma `rainDaysCount` (dias com ocorrência clima/chuva no período por fazenda) e exibe card "Dias de chuva" | alterado |
| `src/routes/campo/historico.tsx` | Histórico do campo: opção "15 dias" no filtro; ícone dedicado para chuva (`CloudRain`) e para outras ocorrências (`AlertTriangle`) na linha do tempo | alterado |
| `src/routes/_authenticated/historico.tsx` | Histórico autenticado: ícone/cor/badge separado para chuva vs ocorrência | alterado |
| `src/lib/tappers.functions.ts` | `TAPPER_CONTRACT_TYPES`: "Meeiro" renomeado para "Parceiro" | alterado |
| `src/components/vertex/field/role-pre-cadastro-form.tsx` | Label "% da tarefa" renomeado para "% da parceria" no pré-cadastro de sangrador | alterado |
| `src/lib/api.ts` | Login mantém sessão local caso a tentativa online falhe | alterado |
| `src/lib/field.functions.ts` | Enfileira correção de registro existente como PATCH | alterado |
| `src/lib/sangrias.functions.ts` | Cache/fallback do histórico, tipos de auditoria e PATCH direto para correção | alterado |
| `src/routes/campo/sangria.tsx` | Envia a data operacional selecionada e avisa sobre registro retroativo | alterado |
| `src/routes/campo/index.tsx` | Home do campo: total previsto, saldo, realizadas, atrasadas, justificadas por chuva, adiantamento e reposição | alterado |
| `src/routes/campo/historico.tsx` | Mantém janela de 7 dias, mostra período/tarefa, permite corrigir e apresenta auditoria/retroatividade | alterado |
| `backend/src/field/field.service.ts` | Inclui auditoria e datas de entrada, além de rótulos claros para clima/chuva na linha do tempo | alterado |
| `backend/src/operations/operations.service.ts` | Retorna autoria da última edição e metadados do lançamento retroativo | alterado |
| `src/lib/ocorrencias.functions.ts` | Centraliza rótulos de chuva, intensidade, status e detecção de lançamento posterior | alterado |
| `src/routes/campo/chuva.tsx` | Valida milímetros/período, explica intensidade e avisa sobre data retroativa | alterado |
| `src/routes/_authenticated/ocorrencias.tsx` | Exibe valores de chuva, rótulos climáticos e indicador de lançamento posterior | alterado |
| `src/components/vertex/farm-detail-dialog.tsx` | Usa os mesmos rótulos e indicador de retroatividade no detalhe da fazenda | alterado |
| `src/routes/index.tsx` | Rota `/` redireciona para `/campo`; verificada no diagnóstico dos domínios | verificado, sem alteração |
| `src/lib/field.functions.ts` | Encaminha `allowDuplicate` da sangria à API e fila de sincronização | alterado |
| `src/lib/sangrias.functions.ts` | Aplica filtros de fazenda/talhão/data também ao resultado do cache offline | alterado |
| `src/lib/offline/prepare-field-data.ts` | Baixa dados de campo/frota e sequência para todos os atribuídos | novo |
| `src/lib/offline/cached-request.ts` | GET com cache IndexedDB e fallback offline | novo |
| `src/routes/campo/sincronizacao.tsx` | Ação de preparar dados offline; mostra data/hora dos itens com falha | alterado |
| `src/lib/offline/queue.ts` | Fila de mutações offline; registra `lastFailedAt` | alterado |
| `src/routes/campo/operacao-maquina.tsx` | Início local e envio da operação ao finalizar offline | alterado |
| `src/routes/campo/chuva.tsx` | Mensagem explícita e tratamento de erro no salvamento | alterado |
| `src/routes/campo/abastecimento.tsx` | Cache de tanques e tratamento de erro no salvamento | alterado |
| `src/lib/frota.functions.ts` / `src/lib/frota-ops.functions.ts` | Cache de listas usadas nas operações de campo | alterado |
| `public/sw.js` | Atualiza cache do app, fallback offline/5xx e rotas de campo | alterado |
| `public/manifest.webmanifest` | Define `/campo` como entrada do PWA | alterado |
| `vite.config.ts` | Emite manifesto de assets do cliente para pré-cache offline | alterado |
| `src/routes/__root.tsx` | Exibe detalhe técnico no boundary para diagnosticar erro de render/rota | alterado |
| `docs/plano-offline.md` | Diagnóstico, escopo offline e pendências | alterado |
| `src/components/vertex/field/sangria-summary.tsx` | `SangriaSummarySection`: resumo de sangrias (cards + diálogos) compartilhado por monitor e consultor; prop `farms` e render-prop com período/`tapperCount` | novo |
| `src/components/vertex/field/farm-productivity-card.tsx` | kg/árvore da fazenda: árvores = soma `plannedTreeCount` de `/plots/tapping-summary`; realizado = `netWeightKg` das entregas; previsto = "Prevista: N kg" na observação da entrega | novo |
| `src/lib/field-notifications.ts` | Store da contagem de alertas e pedido de abrir a lista (sino do topo ↔ painel do consultor) | novo |
| `src/routes/campo/route.tsx` | Sino do topo com contador; no consultor abre a tela Alertas | alterado |
| `src/routes/campo/consultor/index.tsx` | Resumo do dia, sangradores, kg/árvore, alertas como notificação (filtro por fazenda), tabela obrigatória na estimulação | alterado |

## Decisões tomadas
- Falha de login online sem mensagem/log não permite concluir se é URL, rede, credencial ou backend; não alterar configuração de API por suposição.
- Login offline significa retomar sessão previamente autenticada, não validar senha sem servidor.
- Foco de implementação desta sessão: telas de campo de sangria; disponibilidade offline dos módulos administrativos permanece fora do escopo já implementado.
- Antes de ficar offline, abrir Campo → Sincronização e usar "Baixar dados para uso offline"; a preparação percorre os sangradores/talhões atribuídos e listas da frota para popular o IndexedDB.
- Usuário relata que, mesmo após preparo de 1 fazenda, 12 sangradores e 16 talhões, abrir "Registrar sangria" exibe tela genérica de erro; a exceção original não estava visível. Nova versão mostra `name/message` em "Detalhe técnico do erro".
- A mensagem literal `Sem conexão` é o fallback de navegação do Service Worker. O build possui chunks separados para Sangria, chuva, abastecimento e operação de máquina; antes do ajuste, esses chunks só eram cacheados depois de serem visitados.
- Os avisos de sangria já realizada comparavam `tapperId === null` para identificadores sintéticos `rh:<userId>`, causando correspondência com qualquer registro sem vínculo legado. Agora a comparação usa o ID quando existe e recorre ao nome do sangrador nos registros legados sem ID.
- A preparação offline guarda sangrias recentes numa janela de 60 dias. O fallback offline validava que essa janela cobria a data pedida, mas devolvia todos os registros da janela sem filtrar o dia; assim, registros antigos podiam bloquear cada sangrador como se já tivesse sangrado hoje. Agora todos os resultados são limitados pelos filtros solicitados.
- A tela mantinha resultados de validação enquanto mudava sangrador, talhão, tarefa ou data, e requisições assíncronas antigas podiam sobrescrever a seleção atual. Agora o resultado só é exibido se sua chave ainda corresponder à seleção e callbacks obsoletos são ignorados.
- O shell do app usa Cache Storage do Service Worker (não o IndexedDB, que guarda dados de aplicação). Navegações servem primeiro essa cópia e, quando offline segundo `navigator.onLine`, não iniciam requisição de rede.
- O endereço confirmado pelo usuário é `vertex.gleego.com.br`; o domínio `vertex.gleeglo.com.br` foi apenas um erro de digitação. No teste de 2026-11-05, a raiz do domínio correto respondeu 307 para `/campo`, que respondeu 200. Não foi feita alteração de código nem de configuração externa.
- Na home, `Previstas` é o total fixo de dias/sangrador no período; `Saldo` mantém os dias ainda sem registro. A visão padrão segue os últimos 7 dias, como no histórico.
- "Atrasadas" são as previstas que passaram e não foram realizadas sem apontamento de chuva; quando existe ocorrência de clima com chuva na fazenda e no dia, o item entra em "Justificada por chuva" (continua no saldo, mas sai de atrasadas).
- "Adiantamento" e "Reposição" são classificadas pelo nome/código da tarefa no catálogo (`/` e `1` como fallback legado). Reposição conta como realizada; adiantamento pode se sobrepor a outras categorias do mesmo dia.
- A fila offline (`IndexedDB vertex-offline`, store `outbox`) guarda `createdAt`, `attempts`, `lastError` e `lastFailedAt`. Um item vira `permanentlyFailed` ao receber erro de texto com 400/401/403/404 ou após 5 tentativas; esses itens são pulados pelo auto-flush. Na tela do aparelho é possível tentar novamente um item específico, descartar um item ou apagar todos os itens com falha (com confirmação); o retry manual aplica a mesma regra de falha permanente.
- A suspeita para os 8 itens 404 é `PATCH /tapping-records/:id` ("Correção de sangria") com ID antigo/de outro aparelho/apagado: `operations.service.ts` devolve `NotFoundException` e o frontend torna a falha permanente. Confirmação depende de ver o rótulo/path no aparelho após a atualização que mostra datas.
- Presença do app de campo: `src/lib/field-presence.ts` gera um UUID estável por aparelho no localStorage e chama `POST /field/presence` a cada minuto, ao voltar online e ao abrir o app. Backend atualiza uma linha em `sync_session` com `note='presença'`; `/sync/health` devolve `online` quando essa linha tem menos de 24 h. A tela administrativa Sincronização mostra "Online" ou "Último acesso" e a data/hora da última atividade.
- A tela administrativa "Dispositivos" continua derivando contadores de `device_id`/`sync_status`/`updated_at` das entidades; para presença em tempo real, use a tela Sincronização.
- Ambiente de produção confirmado: PostgreSQL local no EasyPanel; variáveis Supabase presentes no repositório não são usadas pelo fluxo atual.
- O histórico de sangrias usa `taskExtent` para o nome da tarefa e `endPeriod` para manhã/tarde/noite; o endpoint da linha do tempo agora inclui `endPeriod` em `meta`.
- A correção de sangrias no histórico usa PATCH online direto: uma falha de conexão é informada e não é apresentada como sucesso até sincronizar. O servidor incrementa `version`, registra `updatedById`/`updatedAt` e a interface mostra nome e horário.
- A data operacional de uma sangria permanece separada de `recordedAt`; lançamentos em data posterior ficam agrupados pela data operacional e mostram quando foram efetivamente enviados. Registros legados com `recordedAt` à meia-noite UTC usam `createdAt` como fallback.
- Para clima/chuva, a interface usa “Chuva”, mostra milímetros e intensidade (baixa: <15 mm; média: 15–49,9 mm; alta: ≥50 mm) e traduz status “aberta” para “em aberto”. A marcação de lançamento posterior compara a data operacional com `createdAt` em `America/Sao_Paulo`.
- Para abrir sem rede, o aparelho precisa ter instalado o Service Worker e os chunks enquanto ainda estava online. O login offline retoma sessão anterior; não é possível validar credenciais novas sem o servidor. O app de campo depende de dados previamente baixados, e os módulos administrativos ainda exigem conexão.
- Uma página “Vertex temporariamente indisponível” não corresponde ao HTML do fallback local do worker; a versão v12 passou a tentar servir o shell cacheado também quando o servidor responde HTTP 5xx. A entrada esperada do app é `/campo`; a própria rota envia para `/auth` quando não há sessão.
- Se a raiz do host responder 404 enquanto `/campo` funciona, o worker usa o shell de `/campo` para a navegação raiz. Navegação agora é cache-first: deve servir primeiro o HTML já instalado, sem esperar por fetch online.
- Kg/árvore do consultor: produção prevista não tem campo próprio; o app grava "Prevista: N kg" em `deliveries.notes`, e o card lê dali. Se surgir campo estruturado, trocar a leitura.
- Concentrações de estimulação agora são cadastro por empresa (`stimulation_concentrations`). Na primeira listagem a API semeia a tabela padrão (1,0%·13,9 mL·9/1 … 3,3%·46,3 mL·2/1). O campo `stimulations.concentration` continua texto e grava "1,0% (9/1)"; registros antigos ("9/1") seguem exibidos. Front cai na tabela padrão sem rede/cache. Produtos de estimulação também viraram cadastro (`stimulation_products`: name, active); semeados com Ethephon 48%/25%/5% e Outro; desativar esconde dos seletores sem apagar histórico; o campo `stimulations.product` continua texto.

## Pendências / Próximos passos
- [x] Validar build após instalar as dependências locais ausentes (Node 22).
- [ ] Obter mensagem exata do erro de login online e logs correlatos para identificar causa de ambiente/backend.
- [ ] Obter detalhe técnico exibido ao abrir a rota de sangria offline e corrigir a causa específica.
- [x] Validar build do manifesto offline e conferir que todos os assets listados existem.
- [ ] Testar instalação/abertura da rota Sangria sem rede no aparelho após publicar.
- [ ] Testar registro offline de sangrias para múltiplos sangradores após publicar, incluindo repetição autorizada do mesmo contexto.
- [ ] Completar cache de dados locais pendentes para duplicidade/resumo e fila de upload de fotos/áudios.
- [ ] Associar cache offline à identidade do usuário para evitar mistura de dados ao alternar contas.
- [ ] Avaliar suporte offline dos módulos administrativos; hoje apenas o app de campo tem fila/cache parcial.
- [ ] Validar abertura offline em iOS e Android após instalar o Service Worker v11 e preparar dados.
- [ ] Revalidar builds do frontend e backend após restaurar dependências locais (`lucide-react`/`date-fns` incompletos no frontend; Nest CLI ausente no backend).
- [ ] Validar em aparelho a correção de marcações, especialmente usuário/horário da auditoria, registro de domingo lançado na segunda-feira e valores de chuva no histórico.
- [ ] Validar no aparelho do consultor: Resumo do dia, kg/árvore, sino com contador e estimulação com tabela obrigatória.
- [x] Concentração de estimulação virou cadastro por empresa.
- [x] Produto de estimulação virou cadastro com ativar/desativar.
- [ ] Após deploy, conferir migration `20261208120000_stimulation_concentrations` e a tela Estimulações → Concentrações.

## Migrations / Banco
- **Migrations relevantes:** `20261208120000_stimulation_concentrations` (tabelas `stimulation_concentrations`: company_id, percent, dose_ml, ratio, sort_order, is_deleted; e `stimulation_products`: company_id, name, active, sort_order, is_deleted).
- **Tipos/Enums:** 
- **RLS/Permissões:** 

## Histórico resumido
| Data (UTC) | Resumo |
| --- | --- |
| 2026-10-27 | Arquivo criado com instrução no AGENTS.md para leitura/atualização automática. |
| 2026-10-27 | Registrada solicitação completa de lógica de sangria por tabelas (A–E), ciclo diário, formas de sangria (6 opções) e fluxo do app Monitor. |
| 2026-11-03 | Analisado suporte offline: cache para histórico/resumo de sangria, PATCH enfileirado e preservação de tokens em falha de login; escopo e limites registrados em `docs/plano-offline.md`. |
| 2026-11-03 | Preparação offline para sangradores, sequências, frota e sangrias recentes; operação de máquina iniciada localmente e rotas de campo adicionadas ao Service Worker. |
| 2026-11-03 | Relato de erro genérico ao abrir sangria offline; adicionado detalhe técnico visível no error boundary e estado de erro no carregamento inicial. Build passou; diagnóstico raiz depende da nova mensagem no aparelho. |
| 2026-11-03 | Erro "Sem conexão" rastreado ao fallback do Service Worker; criado manifesto de assets no build e pré-cache em lotes no worker v9 para incluir chunks lazy antes de desconectar. |
| 2026-11-03 | Build Node 22 passou; `dist/client/offline-assets.json` contém 242 caminhos e todos os arquivos existem. |
| 2026-11-03 | Corrigido falso alerta de duplicidade quando sangradores não têm `tapperId` (cadastros RH): registros legados passam a ser associados pelo nome. A confirmação de duplicidade agora segue no payload e na fila para validação do servidor. |
| 2026-11-03 | Build de produção passou após a correção de duplicidade offline. Lint direcionado segue apontando CRLF/prettier em massa nos arquivos existentes. |
| 2026-11-03 | Causa raiz da falha persistente: fallback offline retornava a janela inteira de sangrias (até 60 dias) mesmo em consultas por um dia. Resultado do cache agora é filtrado por fazenda, talhão e datas solicitadas. |
| 2026-11-04 | Usuário confirmou que a sincronização da fila ao voltar online funciona; build passou após filtrar os registros do cache offline por data, fazenda e talhão para impedir falsos alertas locais. |
| 2026-11-04 | Relato persistente levou à correção de estado obsoleto na tela: validações de data e duplicidade passam a ser identificadas pela seleção e descartam respostas atrasadas; RH compara sangrador pelo nome mesmo quando o registro retornado tem tapperId legado. |
| 2026-11-04 | Corrigido `ReferenceError: Cannot access '2' before initialization`: as chaves do cache de validação usavam `farm` antes da declaração; `farm` e `tapper` agora são definidos antes dos valores derivados. |
| 2026-11-04 | Incrementada versão do Service Worker v9→v10 para forçar atualização/precache dos bundles corrigidos; usuário reportava comportamento antigo ao testar offline. |
| 2026-11-04 | Usuário confirmou que a atualização do app resolveu o alerta falso de duplicidade offline; build do Service Worker v10 passou. |
| 2026-11-05 | Usuário relata que o app não abre offline no iPhone/Android. PWA inicia agora em `/auth`, fallback do worker inclui a tela de login e versão v11 exige cache dos assets críticos; esclarecido limite de autenticação offline e necessidade de preparar dados online. |
| 2026-11-05 | Investigada página “Vertex temporariamente indisponível”: não existe literal correspondente no app. Worker v12 agora usa fallback local também para respostas HTTP 5xx; `/auth` é intencional, pois `/campo` requer sessão. |
| 2026-11-05 | Usuário confirmou que a raiz deve direcionar a `/campo`. Corrigidos o redirect da raiz, `start_url` PWA e a prioridade de fallback offline; Service Worker incrementado para v13. |
| 2026-11-05 | Usuário ainda não consegue abrir o domínio raiz, mas `/campo` funciona. Worker v14 agora cai no shell cacheado de `/campo` quando a raiz recebe 404 do host/proxy. |
| 2026-11-05 | Usuário esclarece que offline o PWA tenta a internet para abrir. Service Worker v15 passa navegações para cache-first, com atualização do HTML em segundo plano quando online. |
| 2026-11-05 | Worker v15 evita pedidos de rede de navegação quando offline e serve o app shell do Cache Storage imediatamente; APIs mantêm estratégia de cache própria. |
| 2026-11-05 | Verificações estáticas do SW/manifesto passaram. Build bloqueado por instalação local de node_modules incompleta/corrompida (arquivos ausentes de lucide-react e Tailwind wasm); tentativa de restaurar dependência falhou com ENOENT/EPERM. |
| 2026-11-05 | Domínio atual `vertex.gleego.com.br` validado: `/` retorna 307 para `/campo` e `/campo` retorna 200. Domínio desejado informado como `vertex.gleeglo.com.br` não resolve DNS; pendente confirmar grafia/configurar domínio no provedor. |
| 2026-11-05 | Usuário confirmou que o domínio correto é `vertex.gleego.com.br`; `gleeglo` foi erro de digitação. Sem pendência de DNS para o domínio correto; redirect da raiz para `/campo` já foi verificado. |
| 2026-11-18 | Home de campo ajustada para manter previstas e mostrar saldo separado, com últimos 7 dias por padrão; histórico passa a exibir período, tarefa/tabela e a nomenclatura "Antecipada". Lint direcionado sem erros; builds/type-check aguardam reparo das dependências locais. Código commitado e enviado para `origin/main` em `c00ffe9`. |
| 2026-11-18 | Adicionada correção de sangrias pelo histórico com autoria/horário, registro retroativo agrupado pela data operacional e rótulos claros de chuva com milímetros/intensidade. `git diff --check` passou; type-check/build continuam bloqueados por dependências locais incompletas. |
| 2026-11-18 | Histórico de campo agora oferece "Data específica" com calendário de dia único, além de Hoje, 7 dias, 30 dias e Personalizado. |
| 2026-11-18 | Filtro de dia único renomeado para "Escolher data", com seletor de mês/ano no calendário e contagem de 1 dia no resumo "Por sangrador"; relato do usuário indica que o PWA pode estar servindo bundle antigo. |
| 2026-11-18 | Histórico de campo ganhou correção de chuva na linha do tempo, com atualização da ocorrência, recálculo da intensidade e preservação dos demais dados da descrição original. |
| 2026-11-19 | Home do campo: "Antecipadas" renomeado para "Adiantamento"; dias não realizados com chuva passaram a "Justificada por chuva" e foram separados de "Atrasadas"; novo contador/diálogo "Reposição" para atrasadas realizadas com tarefa de reposição. |
| 2026-11-24 | Diagnosticados 8 itens com falha 404 na fila do aparelho: o frontend marca erro 400/401/403/404 como permanente e não tenta novamente; a tela agora mostra data/hora de criação e da última falha. Confirmado que "dispositivos conectados" no admin vinha de `sync_session`/`/sync/push`, que o app de campo não alimentava. |
| 2026-11-24 | App de campo passou a informar presença do aparelho (`POST /field/presence`) e admin mostra online/última atividade; implementação usa `sync_session` com `note='presença'`, sem migration nova. |
| 2026-11-25 | Tela de sincronização do app ganhou retry individual e limpeza de todos os itens com falha; funções `retryOutboxItem`/`clearFailedOutboxItems` adicionadas à fila. |
| 2026-12-03 | Monitor/campo: filtro de período padrão "Hoje"; card "Dias de chuva" soma dias com ocorrência clima/chuva no período. Histórico campo/autenticado: ícones separados para chuva e ocorrência. Pré-cadastro sangrador: "Meeiro"→"Parceiro" e "% da tarefa"→"% da parceria". |
| 2026-12-08 | Ajustes do documento "ajustes sistema": consultor ganhou Resumo do dia igual ao monitor (componente compartilhado), quantidade de sangradores, produtividade kg/árvore (previsto/realizado), alertas como notificação no sino e tabela obrigatória ao agendar estimulação. |
| 2026-12-08 | Cadastro editável da tabela de concentração de estimulação (concentração %, dosagem mL, relação) por empresa, com a tabela recebida como padrão; usado no painel, Agenda, consultor e app de campo. | Produtos de estimulação também viraram cadastro com ativar/desativar.
| 2026-12-09 | Resumo de sangrias (monitor e consultor): períodos Hoje (padrão), Ontem, 7, 15, 30 dias e Personalizado (datas De/Até). |
| 2026-12-11 | Consultor: atalho "Ocorrências" (ocorrências abertas) na home e no painel da fazenda, ao lado de Alertas; lista com filtro Todos/Ocorrências e botão Registrar. Histórico (monitor e consultor) ganhou filtro "Chuva" após Estimulação e Ocorrência; chuva = ocorrência clima com "chuva"/"mm", fora do filtro Ocorrência. |
| 2026-12-11 | Pré-cadastro (sangrador/monitor/operador) aceita só apelido + WhatsApp: sem nome completo, CPF e fotos do documento ficam opcionais. Migration `20261211120000_pre_registration_nickname` (coluna `nickname`, `cpf` nullable; sem nome, `full_name` guarda o apelido). No RH o card mostra "Incompleto", link do WhatsApp e campos para completar nome e CPF antes de "Criar no RH" (criação da pessoa exige CPF ou e-mail). |
| 2026-12-11 | Consultor "Sangrias de hoje": deixou de usar o código fixo "X" (tudo aparecia "incompleta"); mostra tabela · nome da tarefa do catálogo (`listTappingTasks`), destacando só tarefas meia/meio. Diálogo do resumo mostra o período escolhido em vez de "Mês atual". |
| 2026-12-11 | Consultor: Alertas mostra só alertas do sistema e Ocorrências só ocorrências abertas (antes Alertas incluía as ocorrências e as duas listas ficavam iguais). Chuva (ocorrência clima com "chuva"/"mm") saiu das duas listas e do contador do sino. |

## Notas rápidas
- Solicitação original do usuário preservada na mensagem da sessão; resumo estruturado acima. 

## 2026-12-14 — Uso offline no campo

- Objetivo e estado atual — Acesso sem sinal após uma sessão online. O app prepara a agenda de hoje e amanhã, catálogo de tarefas, sangradores, talhões, tabelas e rotações ao abrir o campo. A previsão de amanhã depende da tabela efetivamente realizada. O botão manual continua incluindo frota.
- Implementação — `src/lib/offline/prepare-field-data.ts`, `src/components/vertex/field/offline-preparation.tsx`, funções de campo, agenda e sangria, fila IndexedDB, rotas de campo e `public/sw.js`. O indicador depende do download e das páginas em cache. Registros novos na fila têm identificação do usuário. O check-in local dura 12 horas e é removido ao sair.
- API — `backend/src/field` aceita o instante original do check-in, grava o dia civil de Brasília em Occurrence.date e o instante em resolvedAt. GPS e raio continuam sujeitos às regras da empresa. Sem mudança de schema.
- Validação — Builds do frontend e backend, TypeScript, proxy /api/health, cinco testes em `node --test scripts/test-field-checkin.cjs` após build do backend e teste de produção em `python scripts/test-field-offline.py` com Chromium, Playwright, GPS e API simulados. Para reproduzir, usar VITE_API_URL=/api no build e servir com node server.mjs na porta 8080.
- Pendente — Publicar backend e frontend e validar em telefone real com conta de campo. Antes de sair da cobertura, abrir online e aguardar a confirmação de disponibilidade. O primeiro acesso requer internet.

## 2026-12-14 — Reabertura sem internet

- Conferido em vertex.gleego.com.br o service worker v16 e a mensagem de preparo. No Chromium local, a versão anterior falhou em / e /dashboard sem rede e voltou ao login em /auth com navegador online e API inacessível. Em /auth com rede totalmente desligada e sessão salva, o teste anterior passou.
- Ajustes em public/sw.js, vite.config.ts, src/lib/app-update.ts, route-after-auth.ts e rotas de autenticação. O navegador conserva a versão anterior até instalar a próxima e encaminha para /campo quando a API do painel está inacessível. O primeiro login ainda exige internet.
- Build, TypeScript e scripts/test-field-offline.py passaram com login simulado, falha de conexão e diferentes rotas. Teste adicional com perfil persistente do Chromium fechado e reaberto offline em /auth chegou ao check-in. Pendente publicar a correção do frontend e confirmar no aparelho do usuário.
