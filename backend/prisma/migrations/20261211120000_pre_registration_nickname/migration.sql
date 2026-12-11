-- Pré-cadastro só com apelido e WhatsApp: CPF passa a ser opcional e o
-- apelido ganha coluna própria. Sem nome completo, full_name guarda o apelido.
ALTER TABLE "tapper_pre_registration" ADD COLUMN "nickname" TEXT;
ALTER TABLE "tapper_pre_registration" ALTER COLUMN "cpf" DROP NOT NULL;
